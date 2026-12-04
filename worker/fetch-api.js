import {
  cleanFact, createFact, deleteFact, FactError, findFact, listFacts, restoreFact, updateFact,
} from './fetch-facts.js';
import { applyRunEvent, chatFromRow, findChat } from './fetch-store.js';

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
      params: { chatId: chat.id, runId, email, turns: modelTurns },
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

export async function handleFetchApi(request, env, path, auth) {
  const session = await auth.readSession(request, env);
  if (!session) return json({ error: 'Not signed in' }, 401);
  const email = session.email;

  if (path.startsWith('/fetch/api/facts')) return handleFacts(request, env, path, email);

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

  const detail = /^\/fetch\/api\/chats\/([^/]+)$/.exec(path);
  if (detail) {
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
    const chat = await findChat(env, detail[1], email);
    return chat ? json({ chat }) : json({ error: 'Chat not found' }, 404);
  }
}
