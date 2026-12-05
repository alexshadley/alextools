// Browser actions are the browser's email drafts. Fetch never makes a click that acts for the user (sending a
// message, changing a setting); it proposes the click instead. The proposal, with a screenshot of the page,
// waits in the drafts pane until the user approves it, which makes the click, or dismisses it.
import { browserStub } from './fetch-browser.js';

export const PROPOSE_ACTION_TOOL = 'browser_propose_action';
const MAX_DESCRIPTION = 500;
const encoder = new TextEncoder();

export class ActionError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function parseHighlight(value) {
  try {
    const box = JSON.parse(value);
    return ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(box?.[key])) ? box : null;
  } catch {
    return null;
  }
}

export function actionFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    description: row.description,
    target: row.target,
    tabId: row.tab_id,
    url: row.page_url,
    title: row.page_title,
    hasScreenshot: Boolean(row.has_screenshot),
    highlight: parseHighlight(row.highlight),
    status: row.status,
    error: row.error,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  };
}

// Screenshots are served on their own, so chat updates stay small.
const COLUMNS = `id, chat_id, description, target, tab_id, page_url, page_title, highlight, status, error, version,
  created_at, updated_at, completed_at, screenshot IS NOT NULL AS has_screenshot`;

export async function listActions(env, chatId) {
  const { results } = await env.DB.prepare(
    `SELECT ${COLUMNS} FROM browser_actions WHERE chat_id = ? AND status != 'dismissed' ORDER BY created_at, id`,
  ).bind(chatId).all();
  return results.map(actionFromRow);
}

export async function getAction(env, chatId, actionId) {
  return actionFromRow(await env.DB.prepare(
    `SELECT ${COLUMNS} FROM browser_actions WHERE id = ? AND chat_id = ?`,
  ).bind(actionId, chatId).first());
}

async function touchChat(env, chatId) {
  await env.DB.prepare('UPDATE chats SET version = version + 1 WHERE id = ?').bind(chatId).run();
}

async function setStatus(env, chatId, actionId, from, to, { error = null, completedAt = null } = {}) {
  const now = new Date().toISOString();
  const result = await env.DB.prepare(`
    UPDATE browser_actions SET status = ?, error = ?, completed_at = COALESCE(?, completed_at),
      version = version + 1, updated_at = ?
    WHERE id = ? AND chat_id = ? AND status = ?
  `).bind(to, error, completedAt, now, actionId, chatId, from).run();
  if (result.meta.changes) await touchChat(env, chatId);
  return Boolean(result.meta.changes);
}

async function unchangedReason(env, chatId, actionId) {
  const action = await getAction(env, chatId, actionId);
  if (!action) return new ActionError('Action not found in this conversation.', 404);
  if (action.status === 'dismissed') return new ActionError('This action was dismissed.', 409);
  if (action.status === 'done') return new ActionError('This action was already done.', 409);
  return new ActionError('This action is already being done.', 409);
}

export async function dismissAction(env, chatId, actionId) {
  if (!await setStatus(env, chatId, actionId, 'proposed', 'dismissed')) throw await unchangedReason(env, chatId, actionId);
  return getAction(env, chatId, actionId);
}

/** Makes the click the user approved, in their browser. A failure leaves the action proposed, with the reason. */
export async function approveAction(env, chatId, actionId, email) {
  if (!await setStatus(env, chatId, actionId, 'proposed', 'running')) throw await unchangedReason(env, chatId, actionId);
  const row = await env.DB.prepare(
    'SELECT tab_id, page_url, loader_id, backend_node_id FROM browser_actions WHERE id = ?',
  ).bind(actionId).first();
  let outcome;
  try {
    outcome = env.FETCH_BROWSER
      ? await browserStub(env, email).performClick({
        tabId: row.tab_id, url: row.page_url, loaderId: row.loader_id, backendNodeId: row.backend_node_id,
      })
      : { error: 'Browser control is not configured.' };
  } catch (error) {
    console.error('Approving a browser action failed:', error);
    outcome = { error: 'The browser could not be reached. Try again.' };
  }
  if (outcome.error) {
    await setStatus(env, chatId, actionId, 'running', 'proposed', { error: String(outcome.error).slice(0, 500) });
  } else {
    await setStatus(env, chatId, actionId, 'running', 'done', { completedAt: new Date().toISOString() });
  }
  return { action: await getAction(env, chatId, actionId), error: outcome.error ?? null };
}

/** The action's screenshot as image bytes, or null. */
export async function actionScreenshot(env, chatId, actionId) {
  const row = await env.DB.prepare('SELECT screenshot FROM browser_actions WHERE id = ? AND chat_id = ?')
    .bind(actionId, chatId).first();
  const match = /^data:(image\/(?:jpeg|png));base64,(.+)$/.exec(row?.screenshot ?? '');
  if (!match) return null;
  return { type: match[1], bytes: Uint8Array.from(atob(match[2]), (char) => char.charCodeAt(0)) };
}

export const ACTION_TOOLS = [{
  type: 'function',
  function: {
    name: PROPOSE_ACTION_TOOL,
    description: 'Propose a click that would act for the user (send, post, save, submit, buy, delete, change a setting) instead of making it. Saves the proposal with a screenshot of the page and the element highlighted to the panel beside the chat, where the user can approve it. This never clicks anything.',
    parameters: {
      type: 'object',
      properties: {
        tab: { type: 'integer', description: 'Tab id. Defaults to the tab Fetch used last.' },
        ref: { type: 'string', description: 'Ref of the element to click, from the latest snapshot of the tab, e.g. e123.' },
        description: {
          type: 'string',
          description: 'What the click will do, in a short sentence the user will read, e.g. "Send “See you at 7” to Sam in Slack".',
        },
      },
      required: ['ref', 'description'],
      additionalProperties: false,
    },
  },
}];

export const ACTION_TOOL_STATUSES = { [PROPOSE_ACTION_TOOL]: 'Proposing an action…' };

/** A retried tool step must not create a second proposal, so IDs derive from the tool call. */
async function actionIdFor(runId, callId) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`action\n${runId}\n${callId}`));
  return [...new Uint8Array(digest).slice(0, 16)]
    .map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function publicAction(action) {
  return { id: action.id, description: action.description, target: action.target, url: action.url, status: action.status };
}

async function propose(env, { chatId, runId, callId, email }, args) {
  const description = typeof args.description === 'string' ? args.description.replace(/\s+/g, ' ').trim() : '';
  if (!description) throw new ActionError('Describe what the click will do.');
  if (description.length > MAX_DESCRIPTION) throw new ActionError('The description is too long.');
  if (typeof args.ref !== 'string' || !args.ref) throw new ActionError('ref is required.');
  const id = await actionIdFor(runId, callId);
  const existing = await getAction(env, chatId, id);
  if (existing) return existing;
  if (!env.FETCH_BROWSER) throw new ActionError('Browser control is not configured.');

  const { proposal, error } = await browserStub(env, email).proposeClick({ tab: args.tab, ref: args.ref });
  if (error) throw new ActionError(error);
  const now = new Date().toISOString();
  await env.DB.prepare(`
    INSERT OR IGNORE INTO browser_actions
      (id, chat_id, description, target, tab_id, page_url, page_title, backend_node_id, loader_id, screenshot,
       highlight, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    id, chatId, description, proposal.target ?? '', proposal.tabId, proposal.url ?? '', proposal.title ?? '',
    proposal.backendNodeId, proposal.loaderId, proposal.screenshot ?? null, JSON.stringify(proposal.highlight ?? null),
    now, now,
  ).run();
  await touchChat(env, chatId);
  return getAction(env, chatId, id);
}

export async function executeActionTool(env, context, argumentsJson) {
  let result;
  try {
    let args;
    try {
      args = JSON.parse(argumentsJson || '{}');
    } catch {
      throw new ActionError('Tool arguments were not valid JSON.');
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new ActionError('Tool arguments must be a JSON object.');
    const action = await propose(env, context, args);
    result = {
      action: publicAction(action),
      note: 'Saved for the user to approve in the panel beside the chat. Nothing was clicked. Do not click it yourself; tell the user it is waiting for their approval.',
    };
  } catch (error) {
    if (!(error instanceof ActionError)) console.error('Proposing a browser action failed:', error);
    result = { error: error instanceof ActionError ? error.message : 'The action could not be proposed.' };
  }
  return JSON.stringify(result);
}

/** Describes the chat's proposed actions for the system prompt. */
export function describeActions(actions) {
  if (!actions.length) return '';
  const label = { proposed: 'waiting for the user’s approval', running: 'being clicked now', done: 'approved by the user and clicked' };
  return [
    'Browser actions you proposed in this conversation, as of this message:',
    ...actions.slice(-10).map((action) => `- ${action.description} (${action.target} on ${action.url}): ${label[action.status] ?? action.status}`),
  ].join('\n');
}
