import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleFetchApi } from './fetch-api.js';
import { executeFactTool, factsPrompt, listFacts } from './fetch-facts.js';
import { applyRunEvent } from './fetch-store.js';

const EMAIL = 'alex@example.com';

function setup(t, { signedIn = true, failStart = false } = {}) {
  const database = new DatabaseSync(':memory:');
  for (const migration of ['0001_create_chats.sql', '0002_encrypt_workflow_oauth.sql', '0003_create_user_facts.sql']) {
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
  assert.equal(app.calls[0].params.email, EMAIL);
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

test('users can list, add, edit, soft-delete, and restore facts', async (t) => {
  const app = setup(t);
  const send = async (path, method, body) => {
    const response = await app.call(path, {
      method,
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, data: await response.json() };
  };

  const created = await send('/fetch/api/facts', 'POST', { content: '  Lives in   Brooklyn ' });
  assert.equal(created.status, 201);
  const { fact } = created.data;
  assert.equal(fact.content, 'Lives in Brooklyn');
  assert.equal(fact.source, 'user');
  assert.equal((await send('/fetch/api/facts', 'POST', { content: '   ' })).status, 400);

  const edited = await send(`/fetch/api/facts/${fact.id}`, 'PATCH', { content: 'Lives in Queens' });
  assert.equal(edited.data.fact.content, 'Lives in Queens');

  const deleted = await send(`/fetch/api/facts/${fact.id}`, 'DELETE');
  assert.ok(deleted.data.fact.deletedAt);
  assert.equal((await listFacts(app.env, EMAIL)).length, 0);
  const all = await send('/fetch/api/facts', 'GET');
  assert.equal(all.data.facts.length, 1);
  assert.equal(all.data.facts[0].content, 'Lives in Queens');
  assert.equal((await send(`/fetch/api/facts/${fact.id}`, 'PATCH', { content: 'Nope' })).status, 409);

  const restored = await send(`/fetch/api/facts/${fact.id}/restore`, 'POST');
  assert.equal(restored.data.fact.deletedAt, null);
  assert.equal((await listFacts(app.env, EMAIL))[0].content, 'Lives in Queens');
  assert.equal((await send('/fetch/api/facts/missing', 'DELETE')).status, 404);
});

test('facts tools record idempotently, stay scoped to the user, and soft-delete', async (t) => {
  const app = setup(t);
  const record = () => executeFactTool(app.env, EMAIL, 'facts_record', '{"fact":"Works at Acme"}', {
    newFactId: 'run-1:call-1', chatId: 'chat-1',
  });
  const first = JSON.parse(await record());
  assert.deepEqual(first, { recorded: true, fact: { id: 'run-1:call-1', content: 'Works at Acme' } });
  await record();
  const facts = await listFacts(app.env, EMAIL);
  assert.equal(facts.length, 1);
  assert.equal(facts[0].source, 'fetch');
  assert.equal(facts[0].chatId, 'chat-1');
  assert.match(factsPrompt(facts), /- run-1:call-1: Works at Acme/);

  const other = JSON.parse(await executeFactTool(app.env, 'someone@example.com', 'facts_delete', '{"fact_id":"run-1:call-1"}'));
  assert.match(other.error, /No fact/);

  const updated = JSON.parse(await executeFactTool(app.env, EMAIL, 'facts_update', '{"fact_id":"run-1:call-1","fact":"Works at Initech"}'));
  assert.equal(updated.fact.content, 'Works at Initech');
  const deleted = JSON.parse(await executeFactTool(app.env, EMAIL, 'facts_delete', '{"fact_id":"run-1:call-1"}'));
  assert.equal(deleted.deleted, true);
  assert.equal((await listFacts(app.env, EMAIL)).length, 0);
  assert.equal((await listFacts(app.env, EMAIL, { includeDeleted: true }))[0].content, 'Works at Initech');
  assert.match(JSON.parse(await executeFactTool(app.env, EMAIL, 'facts_record', '{"fact":""}')).error, /empty/);
});
