import test from 'node:test';
import assert from 'node:assert/strict';
import { elideOlderSnapshots, handleBrowserConnect, isBrowserTool } from './fetch-browser.js';
import { browserTools, renderAxTree, SNAPSHOT_MARKER } from './fetch-browser-tools.js';
import { EMAIL, setup } from './fetch-harness.test.js';

const text = (value) => ({ type: 'string', value });
const prop = (name, value) => ({ name, value: { type: 'booleanOrUndefined', value } });

// A small page: a title, a search form, a link, and text inside wrappers that should flatten away.
const PAGE = [
  { nodeId: '1', role: text('RootWebArea'), name: text('Inbox – Mail'), childIds: ['2', '3', '8'], backendDOMNodeId: 1 },
  { nodeId: '2', parentId: '1', role: text('heading'), name: text('Inbox'), properties: [{ name: 'level', value: { type: 'integer', value: 1 } }], childIds: ['20'], backendDOMNodeId: 2 },
  { nodeId: '20', parentId: '2', role: text('StaticText'), name: text('Inbox'), childIds: [] },
  { nodeId: '3', parentId: '1', role: text('generic'), name: text(''), childIds: ['4', '5'], backendDOMNodeId: 3 },
  { nodeId: '4', parentId: '3', role: text('textbox'), name: text('Search mail'), value: text('invoices'), properties: [prop('focusable', true), prop('focused', true)], childIds: [], backendDOMNodeId: 41 },
  { nodeId: '5', parentId: '3', role: text('button'), name: text('Search'), properties: [prop('focusable', true)], childIds: ['6'], backendDOMNodeId: 52 },
  { nodeId: '6', parentId: '5', role: text('StaticText'), name: text('Search'), childIds: ['7'] },
  { nodeId: '7', parentId: '6', role: text('InlineTextBox'), name: text('Search'), childIds: [] },
  { nodeId: '8', parentId: '1', role: text('paragraph'), name: text(''), childIds: ['9', '10'], backendDOMNodeId: 8 },
  { nodeId: '9', parentId: '8', role: text('StaticText'), name: text('You have   3 new messages.'), childIds: [] },
  { nodeId: '10', parentId: '8', role: text('link'), name: text('Settings'), properties: [{ name: 'url', value: text('https://mail.example.com/settings') }, prop('focusable', true)], childIds: ['11'], backendDOMNodeId: 100 },
  { nodeId: '11', parentId: '10', role: text('StaticText'), name: text('Settings'), childIds: [] },
  { nodeId: '12', parentId: '1', ignored: true, role: text('none'), childIds: [] },
];

test('the snapshot outlines the accessibility tree with refs on elements that can be acted on', () => {
  assert.equal(renderAxTree(PAGE), [
    '- document "Inbox – Mail"',
    '  - heading "Inbox" [level=1]',
    '  - textbox "Search mail" [focused] [ref=e41]: "invoices"',
    '  - button "Search" [ref=e52]',
    '  - text: "You have 3 new messages."',
    '  - link "Settings" [url=https://mail.example.com/settings] [ref=e100]',
  ].join('\n'));
  assert.ok(renderAxTree(PAGE, 'https://mail.example.com/inbox').endsWith('- link "Settings" [url=/settings] [ref=e100]'));
});

/** A fake CDP connection to one tab showing PAGE. Records every command. */
function fakeBrowser({ tabs = [{ tabId: 7, sessionId: 's7', targetId: 't7', url: 'https://mail.example.com/', title: 'Inbox', active: true }], loader = 'L1' } = {}) {
  const sent = [];
  const store = new Map();
  const page = { loader };
  const send = async (method, params = {}, sessionId) => {
    sent.push({ method, params, sessionId });
    switch (method) {
      case 'Fetch.listTabs': return { tabs };
      case 'Page.getFrameTree': return { frameTree: { frame: { loaderId: page.loader, url: 'https://mail.example.com/' } } };
      case 'Accessibility.getFullAXTree': return { nodes: PAGE };
      case 'Runtime.evaluate':
        if (params.expression === 'document.readyState') return { result: { value: 'complete' } };
        return { result: { value: null } };
      case 'DOM.getContentQuads': return { quads: [[10, 20, 30, 20, 30, 40, 10, 40]] };
      case 'DOM.resolveNode': return { object: { objectId: `obj-${params.backendNodeId}` } };
      case 'Runtime.callFunctionOn': return { result: { value: 'ok' } };
      case 'Target.createTarget':
        tabs.push({ tabId: 9, sessionId: 's9', targetId: 'new-target', url: 'about:blank', title: '', active: false });
        return { targetId: 'new-target' };
      case 'Page.navigate': return { frameId: 'f', loaderId: 'L2' };
      case 'Page.getLayoutMetrics': return { cssVisualViewport: { pageX: 0, pageY: 0, clientWidth: 200, clientHeight: 100 } };
      case 'Page.captureScreenshot': return { data: 'SU1H' };
      case 'Accessibility.getPartialAXTree': return { nodes: [PAGE.find((node) => node.backendDOMNodeId === params.backendNodeId)] };
      default: return {};
    }
  };
  const state = { get: async (key) => store.get(key), put: async (key, value) => void store.set(key, value) };
  return { tools: browserTools(send, state), sent, page };
}

test('clicking a ref scrolls to the element, checks nothing covers it, and sends a real mouse click', async () => {
  const browser = fakeBrowser();
  await browser.tools.browser_snapshot({});
  browser.sent.length = 0;
  const result = await browser.tools.browser_click({ ref: 'e52' });

  const mouse = browser.sent.filter((command) => command.method === 'Input.dispatchMouseEvent');
  assert.deepEqual(mouse.map((command) => [command.params.type, command.params.x, command.params.y, command.sessionId]), [
    ['mouseMoved', 20, 30, 's7'],
    ['mousePressed', 20, 30, 's7'],
    ['mouseReleased', 20, 30, 's7'],
  ]);
  const hitTest = browser.sent.find((command) => command.method === 'Runtime.callFunctionOn');
  assert.equal(hitTest.params.objectId, 'obj-52');
  assert.deepEqual(hitTest.params.arguments, [{ value: 20 }, { value: 30 }]);
  assert.match(result, /^Clicked e52\.\nTab 7: Inbox – Mail\nURL: https:\/\/mail\.example\.com\//);
  assert.ok(result.includes(`${SNAPSHOT_MARKER}- document "Inbox – Mail"`));
});

test('a ref from before a navigation is refused', async () => {
  const browser = fakeBrowser();
  await browser.tools.browser_snapshot({});
  browser.page.loader = 'L2';
  await assert.rejects(browser.tools.browser_click({ ref: 'e52' }), /changed since the last snapshot/);
  assert.equal(browser.sent.some((command) => command.method === 'Input.dispatchMouseEvent'), false);
});

test('only refs from the latest snapshot of the tab are accepted', async () => {
  const browser = fakeBrowser();
  await assert.rejects(browser.tools.browser_click({ ref: 'e52' }), /Take a snapshot of tab 7 first/);
  await browser.tools.browser_snapshot({});
  await assert.rejects(browser.tools.browser_click({ ref: 'e8' }), /e8 is not in the latest snapshot of tab 7/);
  await assert.rejects(browser.tools.browser_click({ ref: 'button' }), /not a ref/);
});

test('typing focuses the field, replaces its text, and can submit with Enter', async () => {
  const browser = fakeBrowser();
  await browser.tools.browser_snapshot({});
  await browser.tools.browser_type({ ref: 'e41', text: 'receipts', submit: true });
  const methods = browser.sent.map((command) => command.method);
  const focus = methods.indexOf('DOM.focus');
  const select = methods.indexOf('Runtime.callFunctionOn');
  const insert = methods.indexOf('Input.insertText');
  assert.ok(focus !== -1 && focus < select && select < insert);
  assert.equal(browser.sent[insert].params.text, 'receipts');
  const keys = browser.sent.filter((command) => command.method === 'Input.dispatchKeyEvent');
  assert.deepEqual(keys.map((command) => [command.params.type, command.params.key]), [['keyDown', 'Enter'], ['keyUp', 'Enter']]);
});

test('opening a page creates a background tab, then navigates it', async () => {
  const browser = fakeBrowser({ tabs: [] });
  const result = await browser.tools.browser_open({ url: 'example.com/path' });
  const create = browser.sent.find((command) => command.method === 'Target.createTarget');
  assert.deepEqual(create.params, { url: 'about:blank', background: true });
  const navigate = browser.sent.find((command) => command.method === 'Page.navigate');
  assert.deepEqual([navigate.params.url, navigate.sessionId], ['https://example.com/path', 's9']);
  assert.match(result, /^Opened tab 9\./);
});

test('only http and https pages can be opened', async () => {
  const browser = fakeBrowser();
  await assert.rejects(browser.tools.browser_navigate({ url: 'javascript:alert(1)' }), /Only http and https/);
  await assert.rejects(browser.tools.browser_navigate({ url: 'file:///etc/passwd' }), /Only http and https/);
});

test('tools explain when Fetch has no tabs or the tab is not its own', async () => {
  await assert.rejects(fakeBrowser({ tabs: [] }).tools.browser_snapshot({}), /no tabs yet/);
  await assert.rejects(fakeBrowser().tools.browser_snapshot({ tab: 99 }), /Tab 99 is not one of Fetch's tabs/);
});

test('find returns only matching lines with their refs', async () => {
  const result = await fakeBrowser().tools.browser_find({ text: 'search' });
  assert.equal(result, 'Matches on tab 7:\n- textbox "Search mail" [focused] [ref=e41]: "invoices"\n- button "Search" [ref=e52]');
});

test('older browser snapshots are dropped from the conversation', () => {
  const page = (note) => `${note}\nTab 7: Inbox\nURL: https://mail.example.com/${SNAPSHOT_MARKER}- document "Inbox"`;
  const messages = [
    { role: 'tool', tool_call_id: 'a', content: page('Opened tab 7.') },
    { role: 'tool', tool_call_id: 'gmail', content: `not a browser result${SNAPSHOT_MARKER}kept` },
    { role: 'tool', tool_call_id: 'b', content: page('Clicked e52.') },
  ];
  elideOlderSnapshots(messages, new Set(['a', 'b']));
  assert.equal(messages[0].content, 'Opened tab 7.\nTab 7: Inbox\nURL: https://mail.example.com/\n[Older snapshot omitted. Its refs may be stale; use the latest snapshot.]');
  assert.ok(messages[1].content.endsWith('kept'));
  assert.equal(messages[2].content, page('Clicked e52.'));
  assert.equal(isBrowserTool('browser_click'), true);
  assert.equal(isBrowserTool('notion__search'), false);
});

/** A stand-in for the FetchBrowser Durable Object namespace. */
function fakeNamespace() {
  const object = {
    connected: true,
    requests: [],
    disconnected: [],
    async status() { return { connected: this.connected, connectedAt: '2026-12-05T00:00:00.000Z' }; },
    async disconnect(reason) { this.disconnected.push(reason); },
    async fetch(request) {
      this.requests.push(request);
      return new Response('upgraded');
    },
  };
  return {
    object,
    idFromName: (name) => `id:${name}`,
    get: (id) => {
      object.lastId = id;
      return object;
    },
  };
}

async function pair(app) {
  const response = await app.call('/fetch/api/browser/pair', { method: 'POST' });
  assert.equal(response.status, 201);
  return (await response.json()).token;
}

function connect(env, protocols) {
  return handleBrowserConnect(new Request('https://alextools.io/fetch/browser/connect', {
    headers: { Upgrade: 'websocket', 'Sec-WebSocket-Protocol': protocols },
  }), env);
}

test('pairing issues a token, stores only its hash, and reports status', async (t) => {
  const app = setup(t);
  const namespace = fakeNamespace();
  app.env.FETCH_BROWSER = namespace;
  app.env.ALLOWED_EMAIL = EMAIL;

  const unpaired = await (await app.call('/fetch/api/browser')).json();
  assert.deepEqual(unpaired.browser, { paired: false, connected: false });

  const token = await pair(app);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  const row = await app.env.DB.prepare('SELECT * FROM browser_tokens WHERE user_email = ?').bind(EMAIL).first();
  assert.notEqual(row.token_hash, token);
  assert.equal(row.token_hash.length, 64);

  const status = await (await app.call('/fetch/api/browser')).json();
  assert.equal(status.browser.paired, true);
  assert.equal(status.browser.connected, true);
  assert.equal(namespace.object.lastId, `id:${EMAIL}`);
});

test('the extension connects with its token, and pairing again revokes the old one', async (t) => {
  const app = setup(t);
  const namespace = fakeNamespace();
  app.env.FETCH_BROWSER = namespace;
  app.env.ALLOWED_EMAIL = EMAIL;
  const first = await pair(app);

  const accepted = await connect(app.env, `fetch-browser.v1, token.${first}`);
  assert.equal(await accepted.text(), 'upgraded');
  assert.equal(namespace.object.lastId, `id:${EMAIL}`);
  const used = await app.env.DB.prepare('SELECT last_used_at FROM browser_tokens').first();
  assert.ok(used.last_used_at);

  assert.equal((await connect(app.env, `token.${first}`)).status, 400);
  assert.equal((await connect(app.env, 'fetch-browser.v1, token.not-a-real-token-at-all-000')).status, 401);

  const second = await pair(app);
  assert.equal((await connect(app.env, `fetch-browser.v1, token.${first}`)).status, 401);
  assert.equal((await connect(app.env, `fetch-browser.v1, token.${second}`)).status, 200);
  assert.equal(namespace.object.requests.length, 2);
});

test('unpairing deletes the token and closes the connection', async (t) => {
  const app = setup(t);
  const namespace = fakeNamespace();
  app.env.FETCH_BROWSER = namespace;
  app.env.ALLOWED_EMAIL = EMAIL;
  const token = await pair(app);

  const response = await app.call('/fetch/api/browser', { method: 'DELETE' });
  assert.deepEqual((await response.json()).browser, { paired: false, connected: false });
  assert.deepEqual(namespace.object.disconnected, ['Unpaired']);
  assert.equal((await connect(app.env, `fetch-browser.v1, token.${token}`)).status, 401);
});

test('a plain request to the connect URL is not upgraded', async () => {
  const response = await handleBrowserConnect(new Request('https://alextools.io/fetch/browser/connect'), {});
  assert.equal(response.status, 426);
});

test('proposing a click captures the page and the element without clicking it', async () => {
  const browser = fakeBrowser();
  await browser.tools.browser_snapshot({});
  const proposal = await browser.tools.proposeClick({ ref: 'e52' });
  assert.deepEqual({ ...proposal, highlight: undefined }, {
    tabId: 7, url: 'https://mail.example.com/', title: 'Inbox', loaderId: 'L1', backendNodeId: 52,
    target: 'button "Search"', screenshot: 'data:image/jpeg;base64,SU1H', highlight: undefined,
  });
  assert.deepEqual(proposal.highlight, { x: 0.05, y: 0.2, width: 0.1, height: 0.2 });
  const capture = browser.sent.find((command) => command.method === 'Page.captureScreenshot');
  assert.deepEqual(capture.params.clip, { x: 0, y: 0, width: 200, height: 100, scale: 1 });
  assert.equal(browser.sent.some((command) => command.method.startsWith('Input.')), false);
  await assert.rejects(browser.tools.proposeClick({ ref: 'e8' }), /not in the latest snapshot/);
});

test('an approved click is made only while the page is the one Fetch proposed it on', async () => {
  const browser = fakeBrowser();
  await browser.tools.browser_snapshot({});
  const proposal = await browser.tools.proposeClick({ ref: 'e52' });
  await browser.tools.performClick(proposal);
  const clicks = browser.sent.filter((command) => command.method === 'Input.dispatchMouseEvent');
  assert.deepEqual(clicks.map((command) => command.params.type), ['mouseMoved', 'mousePressed', 'mouseReleased']);

  browser.sent.length = 0;
  browser.page.loader = 'L2';
  await assert.rejects(browser.tools.performClick(proposal), /page changed since Fetch proposed this/);
  await assert.rejects(browser.tools.performClick({ ...proposal, tabId: 99 }), /tab was closed/);
  assert.equal(browser.sent.some((command) => command.method === 'Input.dispatchMouseEvent'), false);
});
