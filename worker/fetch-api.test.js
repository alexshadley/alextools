import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleFetchApi } from './fetch-api.js';
import { describeDrafts, executeDraftTool } from './fetch-drafts.js';
import { applyRunEvent } from './fetch-store.js';

const EMAIL = 'alex@example.com';

function setup(t, { signedIn = true, failStart = false } = {}) {
  const database = new DatabaseSync(':memory:');
  for (const migration of ['0001_create_chats.sql', '0002_encrypt_workflow_oauth.sql', '0003_create_email_drafts.sql']) {
    database.exec(readFileSync(new URL(`../migrations/${migration}`, import.meta.url), 'utf8'));
  }
  t.after(() => database.close());
  const calls = [];
  const env = {
    DB: {
      prepare(sql) {
        let args = [];
        return {
          bind(...values) { args = values; return this; },
          async first() { return database.prepare(sql).get(...args) ?? null; },
          async all() { return { results: database.prepare(sql).all(...args) }; },
          async run() {
            const result = database.prepare(sql).run(...args);
            return { meta: { changes: result.changes } };
          },
        };
      },
    },
    FETCH_AGENT: {
      async create(event) {
        if (failStart) throw new Error('Workflow unavailable');
        calls.push(event);
        return { id: event.id };
      },
    },
  };
  const session = { email: EMAIL, exp: Date.now() / 1000 + 3600, refreshToken: 'refresh-token' };
  const auth = {
    readSession: async () => signedIn ? session : null,
    googleAccessToken: async () => 'short-lived-google-token',
    sealSession: async () => 'encrypted-oauth-token',
  };

  const call = (path, init = {}) => handleFetchApi(
    new Request(`https://alextools.io${path}`, init), env, path, auth,
  );
  const create = async () => {
    const response = await call('/fetch/api/chats', { method: 'POST' });
    assert.equal(response.status, 201);
    return (await response.json()).chat;
  };
  const start = async (chat, content = 'Check my inbox') => {
    const response = await call(`/fetch/api/chats/${chat.id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    });
    assert.equal(response.status, 202);
    return (await response.json()).chat;
  };
  const callback = async (chat, event) => {
    const applied = await applyRunEvent(env, chat.id, event.runId, event);
    return { status: applied ? 200 : 409 };
  };
  const get = async (chat) => (await (await call(`/fetch/api/chats/${chat.id}`)).json()).chat;
  return { call, calls, create, start, callback, get, env };
}

test('chat APIs require a session and persist chats for their owner', async (t) => {
  const anonymous = setup(t, { signedIn: false });
  const denied = await anonymous.call('/fetch/api/chats');
  assert.equal(denied.status, 401);

  const app = setup(t);
  const chat = await app.create();
  assert.equal(chat.title, 'New chat');
  assert.deepEqual(chat.turns, []);

  const list = await (await app.call('/fetch/api/chats')).json();
  assert.equal(list.chats.length, 1);
  assert.equal(list.chats[0].turns, undefined);
  assert.equal((await app.get(chat)).id, chat.id);
});

test('separate chats create independent Workflows without exposing OAuth tokens', async (t) => {
  const app = setup(t);
  const first = await app.create();
  const second = await app.create();
  const firstRun = await app.start(first, 'Summarize unread mail');
  await app.start(second, 'Find my receipts');

  assert.equal(app.calls.length, 2);
  assert.notEqual(app.calls[0].id, app.calls[1].id);
  assert.equal(app.calls[0].params.chatId, first.id);
  assert.equal(app.calls[1].params.chatId, second.id);
  assert.equal(app.calls[0].params.accessToken, undefined);
  assert.equal(app.calls[0].params.refreshToken, undefined);
  assert.equal(firstRun.turns.at(-1).content, '');
  assert.match(firstRun.title, /Summarize unread/);
  const stored = await app.env.DB.prepare('SELECT active_oauth_token FROM chats WHERE id = ?')
    .bind(first.id).first();
  assert.equal(stored.active_oauth_token, 'encrypted-oauth-token');

  const runId = app.calls[0].id;
  assert.equal((await app.callback(first, { runId, type: 'status', detail: 'Searching Gmail…' })).status, 200);
  await app.callback(first, { runId, type: 'delta', content: 'Three messages' });
  await app.callback(first, { runId, type: 'done', content: 'Three messages need attention.' });

  assert.equal((await app.get(first)).status, 'idle');
  assert.equal((await app.get(first)).turns.at(-1).content, 'Three messages need attention.');
  assert.equal((await app.get(second)).status, 'running');
  assert.equal((await app.callback(first, { runId, type: 'delta', content: 'Too late' })).status, 409);
  const cleared = await app.env.DB.prepare('SELECT active_oauth_token FROM chats WHERE id = ?')
    .bind(first.id).first();
  assert.equal(cleared.active_oauth_token, null);
});

test('a running chat stream reconnects, emits updates, and finishes', async (t) => {
  const app = setup(t);
  const chat = await app.create();
  await app.start(chat);
  const runId = app.calls[0].id;
  const response = await app.call(`/fetch/api/chats/${chat.id}/stream`);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const first = await reader.read();
  let output = decoder.decode(first.value, { stream: true });
  assert.match(output, /Starting agent/);

  await app.callback(chat, { runId, type: 'delta', content: 'Working' });
  const update = await reader.read();
  output += decoder.decode(update.value, { stream: true });
  await app.callback(chat, { runId, type: 'done', content: 'All done' });
  while (true) {
    const chunk = await reader.read();
    output += decoder.decode(chunk.value, { stream: !chunk.done });
    if (chunk.done) break;
  }
  assert.match(output, /Working/);
  assert.match(output, /All done/);
  assert.match(output, /"status":"idle"/);
});

test('long chats retain their D1 history but bound the Workflow context', async (t) => {
  const app = setup(t);
  const chat = await app.create();
  const history = Array.from({ length: 100 }, (_, index) => ({
    id: `old-${index}`,
    role: index % 2 ? 'assistant' : 'user',
    content: `Message ${index}`,
    createdAt: new Date().toISOString(),
  }));
  await app.env.DB.prepare('UPDATE chats SET turns = ? WHERE id = ?')
    .bind(JSON.stringify(history), chat.id).run();
  await app.start(chat, 'Latest question');
  assert.equal(app.calls[0].params.turns.length, 80);
  assert.equal(app.calls[0].params.turns.at(-2).content, 'Latest question');
  assert.equal((await app.get(chat)).turns.length, 102);
});

test('Workflow start errors finish the turn and clear OAuth state', async (t) => {
  const app = setup(t, { failStart: true });
  const chat = await app.create();
  const response = await app.call(`/fetch/api/chats/${chat.id}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: 'Hello' }),
  });
  assert.equal(response.status, 502);
  const result = (await response.json()).chat;
  assert.equal(result.status, 'idle');
  assert.match(result.turns.at(-1).error, /unavailable/);
  const cleared = await app.env.DB.prepare('SELECT active_oauth_token FROM chats WHERE id = ?')
    .bind(chat.id).first();
  assert.equal(cleared.active_oauth_token, null);
});

async function agentDraft(app, chat, args, callId = 'call-1') {
  const result = JSON.parse(await executeDraftTool(
    app.env, { chatId: chat.id, runId: 'run-1', callId }, 'create_email_draft', JSON.stringify(args),
  ));
  assert.equal(result.error, undefined);
  return result.draft;
}

function draftRequest(app, chat, draft, suffix, method, body) {
  return app.call(`/fetch/api/chats/${chat.id}/drafts/${draft.id}${suffix}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('agent draft tools create idempotently and update drafts shown with the chat', async (t) => {
  const app = setup(t);
  const chat = await app.create();
  const args = { to: 'sam@example.com', subject: 'Re: Lunch', body: 'Tuesday works.', reply_to_message_id: 'msg-1' };
  const draft = await agentDraft(app, chat, args);
  assert.equal((await agentDraft(app, chat, args)).id, draft.id);
  assert.equal(draft.replyToMessageId, 'msg-1');

  const listed = (await app.get(chat)).drafts;
  assert.equal(listed.length, 1);
  assert.equal(listed[0].body, 'Tuesday works.');
  assert.match(describeDrafts(listed), new RegExp(draft.id));

  const updated = JSON.parse(await executeDraftTool(app.env, { chatId: chat.id, runId: 'run-2', callId: 'c' },
    'update_email_draft', JSON.stringify({ draft_id: draft.id, body: 'Wednesday works better.' })));
  assert.equal(updated.draft.body, 'Wednesday works better.');
  assert.equal(updated.draft.subject, 'Re: Lunch');
  assert.ok(updated.draft.version > draft.version);

  const other = await app.create();
  const foreign = JSON.parse(await executeDraftTool(app.env, { chatId: other.id, runId: 'r', callId: 'c' },
    'update_email_draft', JSON.stringify({ draft_id: draft.id, body: 'Hijack' })));
  assert.match(foreign.error, /not found/);
  const injected = JSON.parse(await executeDraftTool(app.env, { chatId: chat.id, runId: 'r', callId: 'x' },
    'create_email_draft', JSON.stringify({ to: 'a@example.com\nBcc: b@example.com', subject: 's', body: 'b' })));
  assert.match(injected.error, /line breaks/);
});

test('users autosave, discard, and send drafts through Gmail', async (t) => {
  const app = setup(t);
  const chat = await app.create();
  const draft = await agentDraft(app, chat, { to: 'sam@example.com', subject: 'Hello', body: 'Hi' });

  const saved = await draftRequest(app, chat, draft, '', 'PATCH', { body: 'Hi Sam' });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).draft.body, 'Hi Sam');
  assert.equal((await draftRequest(app, chat, draft, '', 'PATCH', { subject: 'a\nb' })).status, 400);

  const sends = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    sends.push({ url: String(url), body: JSON.parse(init.body) });
    return Response.json({ id: 'gmail-sent-1', threadId: 'thread-1' });
  });
  t.after(() => t.mock.restoreAll());
  const sent = await draftRequest(app, chat, draft, '/send', 'POST', { body: 'Hi Sam, final' });
  assert.equal(sent.status, 200);
  const sentDraft = (await sent.json()).draft;
  assert.equal(sentDraft.status, 'sent');
  assert.equal(sentDraft.body, 'Hi Sam, final');
  assert.equal(sends.length, 1);
  assert.match(sends[0].url, /\/messages\/send$/);

  assert.equal((await draftRequest(app, chat, draft, '/send', 'POST', {})).status, 409);
  assert.equal((await draftRequest(app, chat, draft, '', 'PATCH', { body: 'late' })).status, 409);
  assert.equal((await draftRequest(app, chat, draft, '', 'DELETE')).status, 409);
  assert.equal(sends.length, 1);

  const second = await agentDraft(app, chat, { to: 'x@example.com', subject: 'Bye', body: 'Bye' }, 'call-2');
  assert.equal((await draftRequest(app, chat, second, '', 'DELETE')).status, 200);
  assert.deepEqual((await app.get(chat)).drafts.map((item) => item.id), [draft.id]);
  const kept = await app.env.DB.prepare('SELECT status, body FROM email_drafts WHERE id = ?').bind(second.id).first();
  assert.deepEqual({ ...kept }, { status: 'discarded', body: 'Bye' });
  const revived = JSON.parse(await executeDraftTool(app.env, { chatId: chat.id, runId: 'r', callId: 'c' },
    'update_email_draft', JSON.stringify({ draft_id: second.id, body: 'Back' })));
  assert.match(revived.error, /discarded/);
});

test('failed sends return the draft to an editable state', async (t) => {
  const app = setup(t);
  const chat = await app.create();
  const draft = await agentDraft(app, chat, { to: 'sam@example.com', subject: 'Hello', body: 'Hi' });
  assert.equal((await draftRequest(app, chat, draft, '/send', 'POST', { to: ' ' })).status, 400);

  t.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 500 }));
  t.after(() => t.mock.restoreAll());
  const failed = await draftRequest(app, chat, draft, '/send', 'POST', {});
  assert.equal(failed.status, 502);
  const result = await failed.json();
  assert.match(result.error, /HTTP 500/);
  assert.equal(result.draft.status, 'draft');
  assert.equal((await draftRequest(app, chat, draft, '', 'PATCH', { body: 'Retry' })).status, 200);
});

test('run steps record thinking and tool calls, upserting by id on retries', async (t) => {
  const app = setup(t);
  const chat = await app.create();
  await app.start(chat);
  const runId = app.calls[0].id;
  const thinking = (content) => ({ id: 'thinking-0', kind: 'thinking', content });

  await app.callback(chat, { runId, type: 'delta', content: '', thinking: thinking('Need to') });
  await app.callback(chat, { runId, type: 'delta', content: 'Let me look.', thinking: thinking('Need to search.') });
  await app.callback(chat, {
    runId, type: 'step', content: '', steps: [
      { id: 'text-0', kind: 'text', content: 'Let me look.' },
      { id: 'call-1', kind: 'tool', name: 'gmail_search', arguments: '{"query":"is:unread"}', status: 'pending' },
    ],
  });
  await app.callback(chat, { runId, type: 'step', steps: [{ id: 'call-1', status: 'running' }] });
  await app.callback(chat, { runId, type: 'step', steps: [{ id: 'call-1', status: 'done', result: '{"messages":[]}' }] });

  const turn = (await app.get(chat)).turns.at(-1);
  assert.equal(turn.content, '');
  assert.deepEqual(turn.steps.map((step) => step.id), ['thinking-0', 'text-0', 'call-1']);
  assert.equal(turn.steps[0].content, 'Need to search.');
  assert.equal(turn.steps[2].name, 'gmail_search');
  assert.equal(turn.steps[2].status, 'done');
  assert.equal(turn.steps[2].result, '{"messages":[]}');

  await app.callback(chat, { runId, type: 'done', content: 'No unread mail.' });
  const finished = (await app.get(chat)).turns.at(-1);
  assert.equal(finished.content, 'No unread mail.');
  assert.equal(finished.steps.length, 3);
});

test('model costs are recorded per call, replacing retried calls', async (t) => {
  const app = setup(t);
  const chat = await app.create();
  await app.start(chat);
  const runId = app.calls[0].id;

  await app.callback(chat, { runId, type: 'cost', key: 'model-0', amount: 0.004 });
  await app.callback(chat, { runId, type: 'cost', key: 'model-0', amount: 0.005 });
  await app.callback(chat, { runId, type: 'cost', key: 'model-1', amount: 0.002 });
  assert.equal((await app.callback(chat, { runId, type: 'cost', key: 'model-2', amount: 'nope' })).status, 409);
  await app.callback(chat, { runId, type: 'done', content: 'Done.' });

  assert.deepEqual((await app.get(chat)).turns.at(-1).costs, { 'model-0': 0.005, 'model-1': 0.002 });
});
