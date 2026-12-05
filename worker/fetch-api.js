import { isValidTimeZone } from './cron.js';
import { ActionError, actionScreenshot, approveAction, dismissAction } from './fetch-actions.js';
import {
  DraftError, discardDraft, draftFields, finishSend, getDraft, updateDraft,
} from './fetch-drafts.js';
import {
  cleanFact, createFact, deleteFact, FactError, findFact, listFacts, restoreFact, updateFact,
} from './fetch-facts.js';
import { handleBrowserApi } from './fetch-browser.js';
import { handleJobsApi } from './fetch-jobs.js';
import { handleMcpApi } from './fetch-mcp.js';
import { DEFAULT_MODEL, isModel, publicModels } from './fetch-models.js';
import { applyRunEvent, chatFromRow, findChat, startWorkflow } from './fetch-store.js';
import { placeholderTitle, titleChat } from './fetch-titles.js';
import { GmailToolError, sendEmail } from './gmail.js';

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const textEncoder = new TextEncoder();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

async function startAgent(request, env, chat, email, auth) {
  if (chat.status === 'running') return json({ error: 'This chat is already working.' }, 409);
  if (!env.FETCH_AGENT) return json({ error: 'The agent is not configured yet.' }, 503);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (!content || content.length > 32_000) {
    return json({ error: 'Enter a message under 32,000 characters.' }, 400);
  }

  let accessToken;
  try {
    accessToken = await auth.googleAccessToken(env, auth.session);
  } catch {
    return json({ error: 'Google authorization failed. Reconnect Gmail and try again.' }, 502);
  }
  if (!accessToken) return json({ error: 'Reconnect Gmail to run the agent.' }, 409);
  const encryptedOauth = await auth.sealSession(env, {
    email: auth.session.email,
    exp: auth.session.exp,
    refreshToken: auth.session.refreshToken,
  });

  // The model can be chosen until the chat's first message and is fixed after that.
  let model = chat.model;
  if (body.model !== undefined && body.model !== chat.model) {
    if (!isModel(body.model)) return json({ error: 'Choose a supported model.' }, 400);
    if (chat.turns.length) return json({ error: 'A chat’s model can’t change after it starts.' }, 409);
    model = body.model;
  }

  const now = new Date().toISOString();
  const runId = crypto.randomUUID();
  const turns = [...chat.turns,
    { id: crypto.randomUUID(), role: 'user', content, createdAt: now },
    { id: runId, role: 'assistant', content: '', createdAt: now },
  ];
  const title = chat.title === 'New chat' ? placeholderTitle(content) : chat.title;
  const result = await env.DB.prepare(`
    UPDATE chats
    SET title = ?, model = ?, turns = ?, status = 'running', status_detail = 'Starting agent…', progress = 'in_progress',
        active_run_id = ?, active_oauth_token = ?, version = version + 1, updated_at = ?
    WHERE id = ? AND user_email = ? AND status = 'idle'
  `).bind(title, model, JSON.stringify(turns), runId, encryptedOauth, now, chat.id, email).run();
  if (!result.meta.changes) return json({ error: 'This chat is already working.' }, 409);

  const timeZone = isValidTimeZone(body.timeZone) ? body.timeZone : 'UTC';
  if (!await startWorkflow(env, chat.id, runId, turns, { timeZone, now })) {
    return json({ error: 'The agent service is unavailable.', chat: await findChat(env, chat.id, email) }, 502);
  }

  return json({ chat: await findChat(env, chat.id, email) }, 202);
}

/** Marks a chat in progress or done without reordering the chat list. */
async function updateChat(request, env, chatId, email) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }
  if (!['in_progress', 'done'].includes(body?.progress)) {
    return json({ error: 'Progress must be in_progress or done.' }, 400);
  }
  const result = await env.DB.prepare(`
    UPDATE chats SET progress = ?, version = version + 1 WHERE id = ? AND user_email = ?
  `).bind(body.progress, chatId, email).run();
  if (!result.meta.changes) return json({ error: 'Chat not found' }, 404);
  return json({ chat: await findChat(env, chatId, email) });
}

async function stopAgent(env, chatId, email) {
  const row = await env.DB.prepare(
    'SELECT active_run_id FROM chats WHERE id = ? AND user_email = ?',
  ).bind(chatId, email).first();
  if (!row) return json({ error: 'Chat not found' }, 404);
  const runId = row.active_run_id;
  // Release the chat first so the Workflow cannot write or refresh Gmail tokens again.
  if (runId && await applyRunEvent(env, chatId, runId, { type: 'stopped' })) {
    try {
      await (await env.FETCH_AGENT?.get(runId))?.terminate();
    } catch (error) {
      // The instance may already be finishing; its later writes are rejected by active_run_id.
      console.warn('Could not terminate Fetch Workflow:', error);
    }
  }
  return json({ chat: await findChat(env, chatId, email) });
}

function streamChat(request, env, chatId, email) {
  let stopped = false;
  let closeTimer;
  let wake;
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event, data) => {
        if (stopped) return;
        controller.enqueue(textEncoder.encode(
          `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
        ));
      };
      const abort = () => {
        stopped = true;
        wake?.();
      };
      request.signal.addEventListener('abort', abort, { once: true });
      let lastVersion = -1;
      let lastHeartbeat = Date.now();
      try {
        while (!stopped) {
          const chat = await findChat(env, chatId, email);
          if (!chat) {
            send('error', { error: 'Chat not found' });
            break;
          }
          if (chat.version !== lastVersion) {
            send('chat', chat);
            lastVersion = chat.version;
          }
          if (chat.status !== 'running') break;
          if (Date.now() - lastHeartbeat > 15_000) {
            controller.enqueue(textEncoder.encode(': keep-alive\n\n'));
            lastHeartbeat = Date.now();
          }
          await new Promise((resolve) => {
            wake = resolve;
            closeTimer = setTimeout(resolve, 750);
          });
        }
      } catch (error) {
        console.error('Chat stream failed:', error);
        send('error', { error: 'Live updates disconnected' });
      } finally {
        clearTimeout(closeTimer);
        request.signal.removeEventListener('abort', abort);
        if (!stopped) controller.close();
      }
    },
    cancel() {
      stopped = true;
      clearTimeout(closeTimer);
      wake?.();
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store',
      'X-Accel-Buffering': 'no',
    },
  });
}

async function readFactBody(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    throw new FactError('Invalid JSON');
  }
  return cleanFact(body?.content);
}

async function handleFacts(request, env, path, email) {
  try {
    if (path === '/fetch/api/facts') {
      if (request.method === 'GET') {
        return json({ facts: await listFacts(env, email, { includeDeleted: true }) });
      }
      if (request.method === 'POST') {
        return json({ fact: await createFact(env, email, await readFactBody(request), { source: 'user' }) }, 201);
      }
      return json({ error: 'Method not allowed' }, 405);
    }

    const restore = /^\/fetch\/api\/facts\/([^/]+)\/restore$/.exec(path);
    if (restore) {
      if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
      const fact = await restoreFact(env, email, decodeURIComponent(restore[1]));
      return fact ? json({ fact }) : json({ error: 'Fact not found' }, 404);
    }

    const detail = /^\/fetch\/api\/facts\/([^/]+)$/.exec(path);
    if (!detail) return;
    const id = decodeURIComponent(detail[1]);
    if (request.method === 'PATCH') {
      const content = await readFactBody(request);
      const fact = await updateFact(env, email, id, content);
      if (fact) return json({ fact });
      return (await findFact(env, email, id))
        ? json({ error: 'Restore this fact before editing it.' }, 409)
        : json({ error: 'Fact not found' }, 404);
    }
    if (request.method === 'DELETE') {
      const fact = await deleteFact(env, email, id);
      return fact ? json({ fact }) : json({ error: 'Fact not found' }, 404);
    }
    return json({ error: 'Method not allowed' }, 405);
  } catch (error) {
    if (error instanceof FactError) return json({ error: error.message }, 400);
    throw error;
  }
}

async function readFields(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    throw new DraftError('Invalid JSON');
  }
  return draftFields(body);
}

async function sendDraft(request, env, chatId, draftId, auth) {
  // The editor sends its latest text with the request so no pending autosave is lost.
  const fields = await readFields(request);
  const current = await getDraft(env, chatId, draftId);
  if (!current) throw new DraftError('Draft not found in this conversation.', 404);
  if (!(fields.to ?? current.to).trim()) throw new DraftError('Add at least one recipient.');
  const draft = await updateDraft(env, chatId, draftId, fields, { status: 'sending' });

  let sentId = null;
  try {
    const accessToken = await auth.googleAccessToken(env, auth.session).catch(() => null);
    if (!accessToken) {
      return json({ error: 'Reconnect Gmail to send email.', draft: await finishSend(env, chatId, draftId, null) }, 409);
    }
    const sent = await sendEmail(accessToken, draft);
    sentId = sent.id;
  } catch (error) {
    if (!(error instanceof GmailToolError)) console.error('Sending draft failed:', error);
    const message = error instanceof GmailToolError ? error.message : 'The email could not be sent. Please try again.';
    return json({ error: message, draft: await finishSend(env, chatId, draftId, null) }, 502);
  }
  return json({ draft: await finishSend(env, chatId, draftId, sentId) });
}

async function handleDraft(request, env, chatId, draftId, action, auth) {
  try {
    if (action === 'send') {
      if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
      return await sendDraft(request, env, chatId, draftId, auth);
    }
    if (request.method === 'PATCH') {
      return json({ draft: await updateDraft(env, chatId, draftId, await readFields(request)) });
    }
    if (request.method === 'DELETE') {
      return json({ draft: await discardDraft(env, chatId, draftId) });
    }
    return json({ error: 'Method not allowed' }, 405);
  } catch (error) {
    if (!(error instanceof DraftError)) throw error;
    return json({ error: error.message }, error.status);
  }
}

async function handleAction(request, env, chatId, actionId, action, email) {
  try {
    if (action === 'screenshot') {
      if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
      const image = await actionScreenshot(env, chatId, actionId);
      if (!image) return json({ error: 'Screenshot not found' }, 404);
      // A proposal's screenshot never changes.
      return new Response(image.bytes, {
        headers: { 'Content-Type': image.type, 'Cache-Control': 'private, max-age=31536000, immutable' },
      });
    }
    if (action === 'approve') {
      if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
      const result = await approveAction(env, chatId, actionId, email);
      return json(result.error ? { error: result.error, action: result.action } : { action: result.action }, result.error ? 502 : 200);
    }
    if (request.method === 'DELETE') return json({ action: await dismissAction(env, chatId, actionId) });
    return json({ error: 'Method not allowed' }, 405);
  } catch (error) {
    if (!(error instanceof ActionError)) throw error;
    return json({ error: error.message }, error.status);
  }
}

export async function handleFetchApi(request, env, path, auth) {
  const session = await auth.readSession(request, env);
  if (!session) return json({ error: 'Not signed in' }, 401);
  const email = session.email;

  if (path.startsWith('/fetch/api/facts')) return handleFacts(request, env, path, email);
  if (path === '/fetch/api/browser' || path === '/fetch/api/browser/pair') {
    return handleBrowserApi(request, env, path, email);
  }
  if (path === '/fetch/mcp/callback' || path === '/fetch/api/mcp' || path.startsWith('/fetch/api/mcp/')) {
    return handleMcpApi(request, env, path, email);
  }

  if (path === '/fetch/api/models') {
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
    return json({ models: publicModels(), default: DEFAULT_MODEL });
  }

  if (path === '/fetch/api/chats') {
    if (request.method === 'GET') {
      const { results } = await env.DB.prepare(`
        SELECT id, title, model, status, status_detail, progress, scheduled_job_id, version, created_at, updated_at
        FROM chats WHERE user_email = ? ORDER BY updated_at DESC
      `).bind(email).all();
      return json({ chats: results.map((row) => chatFromRow(row, false)) });
    }
    if (request.method === 'POST') {
      let body = {};
      try {
        body = await request.json();
      } catch {
        // A body is optional; without one the chat uses the default model.
      }
      const model = body?.model ?? DEFAULT_MODEL;
      if (!isModel(model)) return json({ error: 'Choose a supported model.' }, 400);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      await env.DB.prepare(`
        INSERT INTO chats (id, user_email, title, model, turns, created_at, updated_at)
        VALUES (?, ?, 'New chat', ?, '[]', ?, ?)
      `).bind(id, email, model, now, now).run();
      return json({ chat: await findChat(env, id, email) }, 201);
    }
    return json({ error: 'Method not allowed' }, 405);
  }

  const stream = /^\/fetch\/api\/chats\/([^/]+)\/stream$/.exec(path);
  if (stream) {
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
    if (!await findChat(env, stream[1], email)) return json({ error: 'Chat not found' }, 404);
    return streamChat(request, env, stream[1], email);
  }

  const messages = /^\/fetch\/api\/chats\/([^/]+)\/messages$/.exec(path);
  if (messages) {
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    const chat = await findChat(env, messages[1], email);
    if (!chat) return json({ error: 'Chat not found' }, 404);
    return startAgent(request, env, chat, email, { ...auth, session });
  }

  const draft = /^\/fetch\/api\/chats\/([^/]+)\/drafts\/([^/]+?)(?:\/(send))?$/.exec(path);
  if (draft) {
    if (!await findChat(env, draft[1], email)) return json({ error: 'Chat not found' }, 404);
    return handleDraft(request, env, draft[1], draft[2], draft[3], { ...auth, session });
  }

  const action = /^\/fetch\/api\/chats\/([^/]+)\/actions\/([^/]+?)(?:\/(approve|screenshot))?$/.exec(path);
  if (action) {
    if (!await findChat(env, action[1], email)) return json({ error: 'Chat not found' }, 404);
    return handleAction(request, env, action[1], action[2], action[3], email);
  }

  if (path === '/fetch/api/jobs' || path.startsWith('/fetch/api/jobs/')) {
    return handleJobsApi(request, env, path, { ...auth, session });
  }

  const stop = /^\/fetch\/api\/chats\/([^/]+)\/stop$/.exec(path);
  if (stop) {
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    return stopAgent(env, stop[1], email);
  }

  const title = /^\/fetch\/api\/chats\/([^/]+)\/title$/.exec(path);
  if (title) {
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    if (!env.DEEPINFRA_API_KEY) return json({ error: 'The model service is not configured.' }, 503);
    try {
      const result = await titleChat(env, title[1], email);
      return result === null ? json({ error: 'Chat not found' }, 404) : json({ title: result });
    } catch (error) {
      console.warn('Could not title chat:', error);
      return json({ error: 'Could not title this chat.' }, 502);
    }
  }

  const detail = /^\/fetch\/api\/chats\/([^/]+)$/.exec(path);
  if (detail) {
    if (request.method === 'PATCH') return updateChat(request, env, detail[1], email);
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
    const chat = await findChat(env, detail[1], email);
    return chat ? json({ chat }) : json({ error: 'Chat not found' }, 404);
  }
}
