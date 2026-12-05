import { listActions } from './fetch-actions.js';
import { listDrafts } from './fetch-drafts.js';
import { DEFAULT_MODEL } from './fetch-models.js';

function parseTurns(value) {
  try {
    const turns = JSON.parse(value);
    return Array.isArray(turns) ? turns : [];
  } catch {
    return [];
  }
}

export function chatFromRow(row, includeTurns = true) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    ...(includeTurns ? { turns: parseTurns(row.turns) } : {}),
    status: row.status,
    statusDetail: row.status_detail,
    progress: row.progress ?? 'in_progress',
    scheduledJobId: row.scheduled_job_id ?? null,
    model: row.model ?? DEFAULT_MODEL,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function findChat(env, id, email) {
  const row = await env.DB.prepare(
    'SELECT * FROM chats WHERE id = ? AND user_email = ?',
  ).bind(id, email).first();
  const chat = chatFromRow(row);
  if (chat) {
    chat.drafts = await listDrafts(env, id);
    chat.actions = await listActions(env, id);
  }
  return chat;
}

async function saveTurns(env, chatId, runId, turns, finished) {
  await env.DB.prepare(`
    UPDATE chats
    SET turns = ?, status = ?, status_detail = NULL, active_run_id = ?,
        active_oauth_token = CASE WHEN ? = 1 THEN NULL ELSE active_oauth_token END,
        version = version + 1, updated_at = ?
    WHERE id = ? AND active_run_id = ?
  `).bind(
    JSON.stringify(turns), finished ? 'idle' : 'running',
    finished ? null : runId, finished ? 1 : 0,
    new Date().toISOString(), chatId, runId,
  ).run();
}

/** Applies a run update only if this Workflow is still the active run for the chat. */
export async function applyRunEvent(env, chatId, runId, event) {
  if (event.type === 'delta' && event.thinking) {
    // A streaming update carries both the iteration's reasoning so far and its visible text.
    return applyRunEvent(env, chatId, runId, { type: 'step', steps: [event.thinking], content: event.content ?? '' });
  }
  if (event.type === 'status') {
    const result = await env.DB.prepare(`
      UPDATE chats SET status_detail = ?, version = version + 1, updated_at = ?
      WHERE id = ? AND active_run_id = ?
    `).bind(
      String(event.detail ?? '').slice(0, 160), new Date().toISOString(), chatId, runId,
    ).run();
    return Boolean(result.meta.changes);
  }

  const row = await env.DB.prepare(
    'SELECT turns FROM chats WHERE id = ? AND active_run_id = ?',
  ).bind(chatId, runId).first();
  if (!row) return false;
  const turns = parseTurns(row.turns);
  const assistant = turns.find((turn) => turn.id === runId && turn.role === 'assistant');
  if (!assistant) return false;

  if (event.type === 'step') {
    // Steps (thinking, interim text, tool calls) are upserted by id so Workflow step retries
    // replace earlier attempts instead of duplicating them.
    const steps = Array.isArray(assistant.steps) ? assistant.steps : [];
    for (const step of event.steps ?? []) {
      const index = steps.findIndex((existing) => existing.id === step.id);
      if (index === -1) steps.push(step);
      else steps[index] = { ...steps[index], ...step };
    }
    assistant.steps = steps;
    if (typeof event.content === 'string') assistant.content = event.content.slice(0, 1_000_000);
    await saveTurns(env, chatId, runId, turns, false);
    return true;
  }
  if (event.type === 'cost') {
    // Keyed by model call so a retried Workflow step replaces its earlier cost.
    const amount = Number(event.amount);
    if (!Number.isFinite(amount) || amount < 0) return false;
    assistant.costs = { ...assistant.costs, [String(event.key)]: amount };
    await saveTurns(env, chatId, runId, turns, false);
    return true;
  }
  if (event.type === 'delta' || event.type === 'done') {
    assistant.content = String(event.content ?? '').slice(0, 1_000_000);
    if (event.type === 'done') delete assistant.error;
    await saveTurns(env, chatId, runId, turns, event.type === 'done');
    return true;
  }
  if (event.type === 'stopped') {
    assistant.stopped = true;
    delete assistant.error;
    await saveTurns(env, chatId, runId, turns, true);
    return true;
  }
  if (event.type === 'error') {
    assistant.error = String(event.error || 'The agent stopped unexpectedly.').slice(0, 1000);
    if (!assistant.content) assistant.content = 'I couldn’t complete this request.';
    await saveTurns(env, chatId, runId, turns, true);
    return true;
  }
  return false;
}

/** Keeps complete history in D1 but bounds the Workflow event to its 1 MiB payload limit. */
export function modelTurnsFor(turns) {
  const modelTurns = [];
  let modelCharacters = 0;
  for (let index = turns.length - 1; index >= 0; index--) {
    const turn = turns[index];
    if (modelTurns.length && (modelTurns.length >= 80 || modelCharacters + turn.content.length > 190_000)) break;
    modelTurns.unshift(turn);
    modelCharacters += turn.content.length;
  }
  return modelTurns;
}

/** Starts the agent Workflow for a chat already marked running, failing the turn on error. */
export async function startWorkflow(env, chatId, runId, turns, { timeZone, now }) {
  try {
    await env.FETCH_AGENT.create({
      id: runId,
      params: { chatId, runId, turns: modelTurnsFor(turns), timeZone, now },
    });
    return true;
  } catch (error) {
    console.error('Could not start Fetch Workflow:', error);
    await applyRunEvent(env, chatId, runId, {
      type: 'error', error: 'The agent service is unavailable.',
    });
    return false;
  }
}
