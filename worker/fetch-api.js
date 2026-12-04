import {
  DraftError, discardDraft, draftFields, finishSend, getDraft, updateDraft,
} from './fetch-drafts.js';
import { applyRunEvent, chatFromRow, findChat } from './fetch-store.js';
import { GmailToolError, sendEmail } from './gmail.js';

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const textEncoder = new TextEncoder();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function titleFor(message) {
  const title = message.replace(/\s+/g, ' ').trim();
  return title.length > 56 ? `${title.slice(0, 55)}…` : title;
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

  const now = new Date().toISOString();
  const runId = crypto.randomUUID();
  const turns = [...chat.turns,
    { id: crypto.randomUUID(), role: 'user', content, createdAt: now },
    { id: runId, role: 'assistant', content: '', createdAt: now },
  ];
  const title = chat.title === 'New chat' ? titleFor(content) : chat.title;
  // Keep complete history in D1 and bound the Workflow event to its 1 MiB payload limit.
  const modelTurns = [];
  let modelCharacters = 0;
  for (let index = turns.length - 1; index >= 0; index--) {
    const turn = turns[index];
    if (modelTurns.length && (modelTurns.length >= 80 || modelCharacters + turn.content.length > 190_000)) break;
    modelTurns.unshift(turn);
    modelCharacters += turn.content.length;
  }
  const result = await env.DB.prepare(`
    UPDATE chats
    SET title = ?, turns = ?, status = 'running', status_detail = 'Starting agent…',
        active_run_id = ?, active_oauth_token = ?, version = version + 1, updated_at = ?
    WHERE id = ? AND user_email = ? AND status = 'idle'
  `).bind(title, JSON.stringify(turns), runId, encryptedOauth, now, chat.id, email).run();
  if (!result.meta.changes) return json({ error: 'This chat is already working.' }, 409);

  try {
    await env.FETCH_AGENT.create({
      id: runId,
      params: { chatId: chat.id, runId, turns: modelTurns },
    });
  } catch (error) {
    console.error('Could not start Fetch Workflow:', error);
    await applyRunEvent(env, chat.id, runId, {
      type: 'error', error: 'The agent service is unavailable.',
    });
    return json({ error: 'The agent service is unavailable.', chat: await findChat(env, chat.id, email) }, 502);
  }

  return json({ chat: await findChat(env, chat.id, email) }, 202);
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

export async function handleFetchApi(request, env, path, auth) {
  const session = await auth.readSession(request, env);
  if (!session) return json({ error: 'Not signed in' }, 401);
  const email = session.email;

  if (path === '/fetch/api/chats') {
    if (request.method === 'GET') {
      const { results } = await env.DB.prepare(`
        SELECT id, title, status, status_detail, version, created_at, updated_at
        FROM chats WHERE user_email = ? ORDER BY updated_at DESC
      `).bind(email).all();
      return json({ chats: results.map((row) => chatFromRow(row, false)) });
    }
    if (request.method === 'POST') {
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      await env.DB.prepare(`
        INSERT INTO chats (id, user_email, title, turns, created_at, updated_at)
        VALUES (?, ?, 'New chat', '[]', ?, ?)
      `).bind(id, email, now, now).run();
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

  const detail = /^\/fetch\/api\/chats\/([^/]+)$/.exec(path);
  if (detail) {
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
    const chat = await findChat(env, detail[1], email);
    return chat ? json({ chat }) : json({ error: 'Chat not found' }, 404);
  }
}
