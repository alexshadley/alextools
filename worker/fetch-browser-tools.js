// Browser tools for the Fetch agent, written against a CDP connection to the user's Chrome.
//
// The Fetch Browser extension gives the server a CDP endpoint that holds only the tabs in the "Fetch"
// tab group. The agent sees a page as a text outline of its accessibility tree, where each element it
// can act on carries a ref such as `e1234`. A ref is the element's backend DOM node id, so no state is
// needed to map refs back to elements. Clicks and typing are real input events, not DOM calls.

export const SNAPSHOT_MARKER = '\n--- page snapshot ---\n';
const MAX_SNAPSHOT = 40_000;
const MAX_TEXT = 400;
const MAX_FIND_RESULTS = 60;
const SETTLE_TIMEOUT_MS = 10_000;
// Screenshots of proposed actions are stored in D1, so they are kept small.
const SCREENSHOT_WIDTH = 960;
const SCREENSHOT_QUALITY = 60;
const SCREENSHOT_TIMEOUT_MS = 8_000;

export class BrowserToolError extends Error {}

const fail = (message) => {
  throw new BrowserToolError(message);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// --- Snapshot -------------------------------------------------------------------------------

const SKIP_ROLES = new Set(['InlineTextBox', 'LineBreak', 'ListMarker']);
// Wrappers that add nothing when they have no name: their children take their place.
const FLATTEN_ROLES = new Set([
  'generic', 'none', 'presentation', 'paragraph', 'strong', 'emphasis', 'mark', 'time', 'Abbr',
  'superscript', 'subscript', 'LayoutTable', 'LayoutTableRow', 'LayoutTableCell', 'LayoutTableColumn',
  'group', 'Section', 'sectionheader', 'sectionfooter', 'LabelText', 'DescriptionListDetail', 'blockquote',
  'MenuListPopup',
]);
// Tables used for layout: Chrome names them after all their text, which only repeats it.
const LAYOUT_ROLES = new Set(['LayoutTable', 'LayoutTableRow', 'LayoutTableCell', 'LayoutTableColumn']);
const UNNAMED_SKIP_ROLES = new Set(['image', 'img', 'graphics-symbol', 'graphics-document', 'Canvas', 'svg', 'separator']);
const INTERACTIVE_ROLES = new Set([
  'button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox', 'listbox', 'option',
  'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'switch', 'slider', 'spinbutton', 'treeitem',
  'PopUpButton', 'MenuListOption', 'DisclosureTriangle', 'ToggleButton',
]);
// Roles whose name comes from their text, so the same text below them would repeat it.
const NAME_FROM_CONTENT_ROLES = new Set([
  'button', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'option', 'heading', 'cell',
  'gridcell', 'row', 'columnheader', 'rowheader', 'checkbox', 'radio', 'switch', 'treeitem', 'listitem',
  'label', 'legend', 'caption', 'figcaption', 'tooltip', 'MenuListOption', 'ToggleButton',
]);
const VALUE_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton', 'slider']);
// The value already shows what is inside these fields.
const FIELD_ROLES = new Set(['textbox', 'searchbox', 'spinbutton']);

function clean(value, max = MAX_TEXT) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

const quote = (text) => JSON.stringify(text);

function properties(node) {
  const props = {};
  for (const property of node.properties ?? []) props[property.name] = property.value?.value;
  return props;
}

// Links on the page's own site are shown as paths, which saves many tokens.
function shortUrl(value, base) {
  if (base) {
    try {
      const url = new URL(value);
      if (url.origin === base.origin) return url.pathname + url.search + url.hash;
    } catch {
      // Shown as is.
    }
  }
  return value;
}

function attributes(role, props, base) {
  const parts = [];
  if (role === 'heading' && props.level) parts.push(`level=${props.level}`);
  if (props.checked === 'true' || props.checked === true) parts.push('checked');
  if (props.checked === 'mixed') parts.push('checked=mixed');
  if (props.pressed === 'true' || props.pressed === true) parts.push('pressed');
  if (props.selected === true) parts.push('selected');
  if (props.expanded === true) parts.push('expanded');
  if (props.expanded === false) parts.push('collapsed');
  if (props.disabled === true) parts.push('disabled');
  if (props.required === true) parts.push('required');
  if (props.focused === true) parts.push('focused');
  if (role === 'link' && typeof props.url === 'string' && props.url && !props.url.startsWith('javascript:')) {
    parts.push(`url=${clean(shortUrl(props.url, base), 120)}`);
  }
  return parts.map((part) => ` [${part}]`).join('');
}

function hasRef(node, role, props) {
  if (!node.backendDOMNodeId || props.disabled === true || role === 'RootWebArea') return false;
  return INTERACTIVE_ROLES.has(role) || props.focusable === true || props.editable === 'plaintext' || props.editable === 'richtext';
}

/** Renders an Accessibility.getFullAXTree result as an indented outline. */
export function renderAxTree(nodes, pageUrl) {
  let base = null;
  try {
    base = pageUrl ? new URL(pageUrl) : null;
  } catch {
    // Links keep their full URLs.
  }
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const root = nodes.find((node) => !node.parentId) ?? nodes[0];
  if (!root) return '';

  const childrenOf = (node, depth, context) => (node.childIds ?? []).flatMap((id) => {
    const child = byId.get(id);
    return child ? render(child, depth, context) : [];
  });

  function render(node, depth, context) {
    if (node.ignored) return childrenOf(node, depth, context);
    const role = node.role?.value ?? '';
    const name = clean(node.name?.value);
    if (SKIP_ROLES.has(role)) return [];
    if (LAYOUT_ROLES.has(role)) return childrenOf(node, depth, context);
    if (role === 'StaticText') {
      if (!name || context.contentName?.includes(name)) return [];
      return [{ depth, line: `- text: ${quote(name)}`, text: name }];
    }
    const props = properties(node);
    const ref = hasRef(node, role, props) ? `e${node.backendDOMNodeId}` : null;
    if (!ref && !name && UNNAMED_SKIP_ROLES.has(role)) return [];
    // Inside a text field, Chrome's own editor element would add a second ref for the same field.
    if ((!ref || context.inField) && !name && FLATTEN_ROLES.has(role)) return childrenOf(node, depth, context);

    const label = role === 'RootWebArea' ? 'document' : role || 'node';
    let line = `- ${label}${name ? ` ${quote(name)}` : ''}${attributes(role, props, base)}${ref ? ` [ref=${ref}]` : ''}`;
    const value = clean(node.value?.value);
    if (VALUE_ROLES.has(role) && value) line += `: ${quote(value)}`;
    const children = FIELD_ROLES.has(role) && value ? [] : childrenOf(node, depth + 1, {
      contentName: NAME_FROM_CONTENT_ROLES.has(role) && name ? name : context.contentName,
      inField: context.inField || FIELD_ROLES.has(role),
    });
    if (!name && !value && !ref && !children.length && role !== 'RootWebArea') return [];
    // A node with no name and only text inside reads best on one line.
    if (!name && !value && children.length === 1 && children[0].text !== undefined) {
      return [{ depth, line: `${line}: ${quote(children[0].text)}` }];
    }
    return [{ depth, line }, ...children];
  }

  return render(root, 0, {}).map(({ depth, line }) => `${'  '.repeat(depth)}${line}`).join('\n');
}

// --- Input ----------------------------------------------------------------------------------

const KEYS = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { code: 'Tab', keyCode: 9 },
  Escape: { code: 'Escape', keyCode: 27 },
  Backspace: { code: 'Backspace', keyCode: 8 },
  Delete: { code: 'Delete', keyCode: 46 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  Home: { code: 'Home', keyCode: 36 },
  End: { code: 'End', keyCode: 35 },
  PageUp: { code: 'PageUp', keyCode: 33 },
  PageDown: { code: 'PageDown', keyCode: 34 },
  Space: { code: 'Space', keyCode: 32, text: ' ', key: ' ' },
};

// Runs in the page with `this` set to the element. Says what covers the element at its click point.
const HIT_TEST = `function (x, y) {
  let hit = document.elementFromPoint(x, y);
  while (hit && hit.shadowRoot) {
    const inner = hit.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === hit) break;
    hit = inner;
  }
  if (!hit) return 'nothing';
  for (let node = hit; node; node = node.parentNode || node.host) if (node === this) return 'ok';
  for (let node = this; node; node = node.parentNode || node.host) if (node === hit) return 'ok';
  return hit.outerHTML.slice(0, 160);
}`;

const SELECT_CONTENTS = `function () {
  if (typeof this.select === 'function') { this.select(); return; }
  const range = document.createRange();
  range.selectNodeContents(this);
  const selection = getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}`;

const SELECT_OPTION = `function (wanted) {
  if (this.tagName !== 'SELECT') return { error: 'This element is not a <select>. Click it, then click the option.' };
  const options = [...this.options];
  const key = wanted.trim().toLowerCase();
  const option = options.find((o) => o.value.toLowerCase() === key || o.label.trim().toLowerCase() === key)
    ?? options.find((o) => o.label.toLowerCase().includes(key));
  if (!option) return { error: 'No option matches. Options: ' + options.map((o) => o.label.trim()).join(', ').slice(0, 1000) };
  this.value = option.value;
  this.dispatchEvent(new Event('input', { bubbles: true }));
  this.dispatchEvent(new Event('change', { bubbles: true }));
  return { selected: option.label.trim() };
}`;

// Finds the visible element whose own text best matches, scrolls it into view, and gives its center.
const FIND_TEXT = `(wanted) => {
  const key = wanted.replace(/\\s+/g, ' ').trim().toLowerCase();
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  };
  let exact = null;
  let partial = null;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.data.replace(/\\s+/g, ' ').trim().toLowerCase();
    if (!text || !text.includes(key) || !node.parentElement || !visible(node.parentElement)) continue;
    if (text === key) { exact = node.parentElement; break; }
    partial = partial || node.parentElement;
  }
  if (!exact && !partial) {
    for (const el of document.querySelectorAll('[aria-label], [title], input[type=submit], input[type=button]')) {
      const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.value || '').trim().toLowerCase();
      if (label === key && visible(el)) { exact = el; break; }
    }
  }
  const el = exact || partial;
  if (!el) return null;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const rect = el.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}`;

function parseRef(ref) {
  const match = /^e(\d+)$/.exec(String(ref ?? '').trim());
  if (!match) fail(`"${ref}" is not a ref. Use a ref like e123 from the latest snapshot.`);
  return Number(match[1]);
}

function httpUrl(value) {
  let url;
  try {
    url = new URL(String(value ?? '').trim());
  } catch {
    try {
      url = new URL(`https://${String(value ?? '').trim()}`);
    } catch {
      fail('Enter a full web address, e.g. https://example.com.');
    }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') fail('Only http and https pages can be opened.');
  return url.toString();
}

// --- Tools ----------------------------------------------------------------------------------

/**
 * Creates the tool implementations.
 * `send(method, params, sessionId, timeoutMs)` sends one CDP command to the extension.
 * `state` stores small values between tool calls: `get(key)` and `put(key, value)`.
 */
export function browserTools(send, state) {
  async function listTabs() {
    const { tabs } = await send('Fetch.listTabs');
    return tabs ?? [];
  }

  async function tabFor(requested) {
    const tabs = await listTabs();
    const wanted = requested === undefined || requested === null || requested === '' ? null : Number(requested);
    let tab = wanted === null ? null : tabs.find((candidate) => candidate.tabId === wanted);
    if (wanted !== null && !tab) {
      fail(`Tab ${requested} is not one of Fetch's tabs. ${describeTabs(tabs)}`);
    }
    if (!tab) {
      const last = await state.get('lastTab');
      tab = tabs.find((candidate) => candidate.tabId === last) ?? tabs.find((candidate) => candidate.active) ?? tabs[0];
    }
    if (!tab) fail('Fetch has no tabs yet. Open one with browser_open, or ask the user to drag a tab into the “Fetch” tab group.');
    await state.put('lastTab', tab.tabId);
    await prepare(tab.sessionId);
    return tab;
  }

  // Idempotent setup, so a tab the user just shared works like one Fetch opened.
  async function prepare(session) {
    await Promise.all([
      send('Page.enable', {}, session),
      send('DOM.enable', {}, session),
      // Pages in background tabs then still see focus, which inputs and menus often need.
      send('Emulation.setFocusEmulationEnabled', { enabled: true }, session),
    ]);
  }

  async function evaluate(session, expression) {
    const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, session);
    if (response.exceptionDetails) fail(`The page raised an error: ${clean(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text, 300)}`);
    return response.result?.value;
  }

  async function callOn(session, backendNodeId, fn, args = []) {
    const { object } = await send('DOM.resolveNode', { backendNodeId }, session).catch(() => fail('That element is gone. Take a new snapshot.'));
    const response = await send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: fn,
      arguments: args.map((value) => ({ value })),
      returnByValue: true,
      awaitPromise: true,
    }, session);
    if (response.exceptionDetails) fail(`The page raised an error: ${clean(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text, 300)}`);
    return response.result?.value;
  }

  async function loaderId(session) {
    const { frameTree } = await send('Page.getFrameTree', {}, session);
    return frameTree.frame.loaderId;
  }

  // Remembers the refs of the outline the agent just got, so it can only act on those.
  async function remember(tab, loader, outline) {
    const refs = [...outline.matchAll(/\[ref=e(\d+)\]/g)].map((match) => Number(match[1]));
    await state.put(`snapshot:${tab.tabId}`, { loader, refs });
  }

  // Refs are node ids, which a new document in another renderer process can reuse. A ref from an older
  // outline, or from before a navigation, could then name a different element.
  async function nodeFor(tab, ref) {
    const backendNodeId = parseRef(ref);
    const latest = await state.get(`snapshot:${tab.tabId}`);
    if (!latest) fail(`Take a snapshot of tab ${tab.tabId} first, then use its refs.`);
    if (!latest.refs.includes(backendNodeId)) fail(`${ref} is not in the latest snapshot of tab ${tab.tabId}. Use a ref from the latest snapshot.`);
    if (latest.loader !== await loaderId(tab.sessionId)) {
      fail('The page changed since the last snapshot. Take a new snapshot and use its refs.');
    }
    return backendNodeId;
  }

  async function settle(session, { delay = 500 } = {}) {
    await sleep(delay);
    const deadline = Date.now() + SETTLE_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const readyState = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, session)
        .then((response) => response.result?.value, () => null);
      if (readyState === 'complete') return;
      await sleep(250);
    }
  }

  async function snapshot(tab) {
    const session = tab.sessionId;
    const [{ nodes }, { frameTree }] = await Promise.all([
      send('Accessibility.getFullAXTree', {}, session),
      send('Page.getFrameTree', {}, session),
    ]);
    const title = clean(nodes.find((node) => !node.parentId)?.name?.value ?? tab.title, 200);
    let outline = renderAxTree(nodes, frameTree.frame.url);
    await remember(tab, frameTree.frame.loaderId, outline);
    if (outline.length > MAX_SNAPSHOT) {
      outline = `${outline.slice(0, MAX_SNAPSHOT)}\n…[snapshot truncated: use browser_find to search the rest of the page, or scroll]`;
    }
    return { title, url: frameTree.frame.url, outline };
  }

  async function report(tab, note) {
    const page = await snapshot(tab);
    return `${note ? `${note}\n` : ''}Tab ${tab.tabId}: ${page.title}\nURL: ${page.url}${SNAPSHOT_MARKER}${page.outline}`;
  }

  async function center(session, backendNodeId) {
    await send('DOM.scrollIntoViewIfNeeded', { backendNodeId }, session).catch(() => {});
    const { quads } = await send('DOM.getContentQuads', { backendNodeId }, session)
      .catch(() => fail('That element is not visible on the page.'));
    const quad = quads?.find((points) => Math.abs((points[4] - points[0]) * (points[5] - points[1])) > 1) ?? quads?.[0];
    if (!quad) fail('That element is not visible on the page.');
    return {
      x: (quad[0] + quad[2] + quad[4] + quad[6]) / 4,
      y: (quad[1] + quad[3] + quad[5] + quad[7]) / 4,
    };
  }

  async function mouseClick(session, { x, y }) {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, session);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }, session);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }, session);
  }

  async function pressKey(session, name) {
    const key = KEYS[name] ?? (typeof name === 'string' && [...name].length === 1 ? { key: name, text: name } : null);
    if (!key) fail(`Unsupported key "${name}". Use one of: ${Object.keys(KEYS).join(', ')}, or a single character.`);
    const base = {
      key: key.key ?? name,
      code: key.code,
      windowsVirtualKeyCode: key.keyCode,
      nativeVirtualKeyCode: key.keyCode,
    };
    await send('Input.dispatchKeyEvent', {
      ...base, type: key.text ? 'keyDown' : 'rawKeyDown', ...(key.text ? { text: key.text, unmodifiedText: key.text } : {}),
    }, session);
    await send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' }, session);
  }

  async function navigate(tab, url) {
    const response = await send('Page.navigate', { url }, tab.sessionId);
    if (response.errorText) fail(`The page could not be loaded: ${response.errorText}`);
    await settle(tab.sessionId, { delay: 300 });
  }

  // The element's bounding box in viewport CSS pixels.
  async function box(session, backendNodeId) {
    const { quads } = await send('DOM.getContentQuads', { backendNodeId }, session)
      .catch(() => fail('That element is not visible on the page.'));
    if (!quads?.length) fail('That element is not visible on the page.');
    const xs = quads.flatMap((quad) => [quad[0], quad[2], quad[4], quad[6]]);
    const ys = quads.flatMap((quad) => [quad[1], quad[3], quad[5], quad[7]]);
    return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
  }

  // A small JPEG of the visible part of the page, or null if Chrome cannot take one (some background tabs).
  async function screenshot(session, viewport) {
    try {
      // The clip is in CSS pixels and its scale sets the image's size in those pixels, whatever the screen's density.
      const { data } = await send('Page.captureScreenshot', {
        format: 'jpeg',
        quality: SCREENSHOT_QUALITY,
        clip: {
          x: viewport.pageX,
          y: viewport.pageY,
          width: viewport.clientWidth,
          height: viewport.clientHeight,
          scale: Math.min(1, SCREENSHOT_WIDTH / viewport.clientWidth),
        },
      }, session, SCREENSHOT_TIMEOUT_MS);
      return typeof data === 'string' && data ? `data:image/jpeg;base64,${data}` : null;
    } catch {
      return null;
    }
  }

  // The element's role and accessible name, as the snapshot shows it, e.g. `button "Send"`.
  async function describeNode(session, backendNodeId) {
    const { nodes } = await send('Accessibility.getPartialAXTree', { backendNodeId, fetchRelatives: false }, session)
      .catch(() => ({ nodes: [] }));
    const node = nodes?.find((candidate) => candidate.backendDOMNodeId === backendNodeId && !candidate.ignored) ?? nodes?.[0];
    const role = node?.role?.value ?? 'element';
    const name = clean(node?.name?.value, 120);
    return `${role}${name ? ` ${quote(name)}` : ''}`;
  }

  return {
    /**
     * Not an agent tool. Records what clicking an element would do, without clicking it: a screenshot of
     * the tab, the element's box as fractions of the screenshot, and enough to click it later.
     */
    async proposeClick({ tab: tabId, ref }) {
      const tab = await tabFor(tabId);
      const session = tab.sessionId;
      const backendNodeId = await nodeFor(tab, ref);
      await send('DOM.scrollIntoViewIfNeeded', { backendNodeId }, session).catch(() => {});
      await sleep(150);
      const [{ frameTree }, { cssVisualViewport: viewport }, rect, target] = await Promise.all([
        send('Page.getFrameTree', {}, session),
        send('Page.getLayoutMetrics', {}, session),
        box(session, backendNodeId),
        describeNode(session, backendNodeId),
      ]);
      const fraction = (value, size) => Math.min(Math.max(value / size, 0), 1);
      const round = (value) => Math.round(value * 10_000) / 10_000;
      const left = fraction(rect.left, viewport.clientWidth);
      const top = fraction(rect.top, viewport.clientHeight);
      return {
        tabId: tab.tabId,
        url: frameTree.frame.url,
        title: clean(tab.title, 200),
        loaderId: frameTree.frame.loaderId,
        backendNodeId,
        target,
        screenshot: await screenshot(session, viewport),
        highlight: {
          x: round(left),
          y: round(top),
          width: round(fraction(rect.right, viewport.clientWidth) - left),
          height: round(fraction(rect.bottom, viewport.clientHeight) - top),
        },
      };
    },

    /** Not an agent tool. Clicks an element the user approved, if its page has not changed since. */
    async performClick({ tabId, url, loaderId: loader, backendNodeId }) {
      const tab = (await listTabs()).find((candidate) => candidate.tabId === tabId);
      if (!tab) fail('That tab was closed or left the “Fetch” tab group, so nothing was clicked.');
      const session = tab.sessionId;
      await prepare(session);
      const { frameTree } = await send('Page.getFrameTree', {}, session);
      if (frameTree.frame.loaderId !== loader || frameTree.frame.url !== url) {
        fail('The page changed since Fetch proposed this, so nothing was clicked. Ask Fetch to propose it again.');
      }
      const point = await center(session, backendNodeId)
        .catch(() => fail('The element is no longer on the page, so nothing was clicked. Ask Fetch to propose it again.'));
      const hit = await callOn(session, backendNodeId, HIT_TEST, [point.x, point.y]);
      if (hit !== 'ok') fail('Something on the page covers the element now, so nothing was clicked. Close it and try again.');
      await mouseClick(session, point);
      await settle(session);
      const after = await send('Page.getFrameTree', {}, session);
      return { url: after.frameTree.frame.url };
    },

    async browser_tabs() {
      const tabs = await listTabs();
      return describeTabs(tabs);
    },

    async browser_open({ url }) {
      const target = httpUrl(url);
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', background: true });
      const tab = (await listTabs()).find((candidate) => candidate.targetId === targetId);
      if (!tab) fail('The new tab could not be opened.');
      await state.put('lastTab', tab.tabId);
      await prepare(tab.sessionId);
      await navigate(tab, target);
      return report(tab, `Opened tab ${tab.tabId}.`);
    },

    async browser_navigate({ tab: tabId, url }) {
      const tab = await tabFor(tabId);
      await navigate(tab, httpUrl(url));
      return report(tab);
    },

    async browser_back({ tab: tabId }) {
      const tab = await tabFor(tabId);
      const { currentIndex, entries } = await send('Page.getNavigationHistory', {}, tab.sessionId);
      if (currentIndex < 1) fail('There is no previous page in this tab.');
      await send('Page.navigateToHistoryEntry', { entryId: entries[currentIndex - 1].id }, tab.sessionId);
      await settle(tab.sessionId, { delay: 300 });
      return report(tab);
    },

    async browser_snapshot({ tab: tabId }) {
      return report(await tabFor(tabId));
    },

    async browser_find({ tab: tabId, text }) {
      const query = clean(text, 200).toLowerCase();
      if (!query) fail('Enter the text to find.');
      const tab = await tabFor(tabId);
      const { nodes } = await send('Accessibility.getFullAXTree', {}, tab.sessionId);
      const { frameTree } = await send('Page.getFrameTree', {}, tab.sessionId);
      const outline = renderAxTree(nodes, frameTree.frame.url);
      await remember(tab, frameTree.frame.loaderId, outline);
      const matches = outline.split('\n').map((line) => line.trim())
        .filter((line) => line.toLowerCase().includes(query));
      if (!matches.length) return `No element on tab ${tab.tabId} mentions "${query}".`;
      const shown = matches.slice(0, MAX_FIND_RESULTS);
      return `Matches on tab ${tab.tabId}:\n${shown.join('\n')}${matches.length > shown.length ? `\n…and ${matches.length - shown.length} more` : ''}`;
    },

    async browser_click({ tab: tabId, ref, text }) {
      const tab = await tabFor(tabId);
      const session = tab.sessionId;
      let point;
      let what;
      if (ref) {
        const node = await nodeFor(tab, ref);
        point = await center(session, node);
        const hit = await callOn(session, node, HIT_TEST, [point.x, point.y]);
        if (hit !== 'ok') fail(`Element ${ref} is covered by ${hit}. Close or dismiss that first, or take a new snapshot.`);
        what = ref;
      } else if (text) {
        point = await evaluate(session, `(${FIND_TEXT})(${JSON.stringify(String(text))})`);
        if (!point) fail(`No visible element shows the text "${clean(text, 100)}".`);
        what = quote(clean(text, 100));
      } else {
        fail('Give the ref of the element to click, or its visible text.');
      }
      await mouseClick(session, point);
      await settle(session);
      return report(tab, `Clicked ${what}.`);
    },

    async browser_type({ tab: tabId, ref, text, submit = false, replace = true }) {
      const tab = await tabFor(tabId);
      const session = tab.sessionId;
      const node = await nodeFor(tab, ref);
      await send('DOM.scrollIntoViewIfNeeded', { backendNodeId: node }, session).catch(() => {});
      await send('DOM.focus', { backendNodeId: node }, session).catch(() => fail(`Element ${ref} cannot take text.`));
      if (replace) await callOn(session, node, SELECT_CONTENTS);
      if (text) await send('Input.insertText', { text: String(text) }, session);
      if (submit) await pressKey(session, 'Enter');
      await settle(session, { delay: submit ? 500 : 150 });
      return report(tab, `Typed into ${ref}${submit ? ' and pressed Enter' : ''}.`);
    },

    async browser_select({ tab: tabId, ref, option }) {
      const tab = await tabFor(tabId);
      const node = await nodeFor(tab, ref);
      const result = await callOn(tab.sessionId, node, SELECT_OPTION, [String(option ?? '')]);
      if (result?.error) fail(result.error);
      await settle(tab.sessionId, { delay: 300 });
      return report(tab, `Selected "${result.selected}" in ${ref}.`);
    },

    async browser_press({ tab: tabId, key }) {
      const tab = await tabFor(tabId);
      await pressKey(tab.sessionId, key);
      await settle(tab.sessionId, { delay: 300 });
      return report(tab, `Pressed ${key}.`);
    },

    async browser_scroll({ tab: tabId, direction = 'down', ref }) {
      const tab = await tabFor(tabId);
      const session = tab.sessionId;
      const viewport = await evaluate(session, '({ width: innerWidth, height: innerHeight })');
      const point = ref ? await center(session, await nodeFor(tab, ref)) : { x: viewport.width / 2, y: viewport.height / 2 };
      const amount = Math.round(viewport.height * 0.8) * (direction === 'up' ? -1 : 1);
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: point.x, y: point.y, deltaX: 0, deltaY: amount }, session);
      await settle(session, { delay: 600 });
      return report(tab, `Scrolled ${direction === 'up' ? 'up' : 'down'}.`);
    },

    async browser_wait({ tab: tabId, seconds = 2 }) {
      const tab = await tabFor(tabId);
      await sleep(Math.min(Math.max(Number(seconds) || 0, 0), 30) * 1000);
      return report(tab);
    },

    async browser_close({ tab: tabId }) {
      if (tabId === undefined || tabId === null) fail('Give the tab to close.');
      const tab = (await listTabs()).find((candidate) => candidate.tabId === Number(tabId));
      if (!tab) fail(`Tab ${tabId} is not one of Fetch's tabs.`);
      await send('Target.closeTarget', { targetId: tab.targetId });
      return `Closed tab ${tab.tabId}.`;
    },
  };
}

function describeTabs(tabs) {
  if (!tabs.length) return 'Fetch has no tabs. Open one with browser_open.';
  return `Fetch's tabs:\n${tabs.map((tab) => `- tab ${tab.tabId}: ${clean(tab.title, 120) || '(untitled)'} — ${clean(tab.url, 200)}`).join('\n')}`;
}

/** Replaces the page snapshot in an older tool result, keeping its summary lines. */
export function elideSnapshot(content) {
  const index = typeof content === 'string' ? content.indexOf(SNAPSHOT_MARKER) : -1;
  if (index === -1) return content;
  return `${content.slice(0, index)}\n[Older snapshot omitted. Its refs may be stale; use the latest snapshot.]`;
}
