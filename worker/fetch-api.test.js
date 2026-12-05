import test from 'node:test';
import assert from 'node:assert/strict';
import { describeActions, executeActionTool } from './fetch-actions.js';
import { describeDrafts, executeDraftTool } from './fetch-drafts.js';
import { executeFactTool, factsPrompt, listFacts } from './fetch-facts.js';
import { EMAIL, setup } from './fetch-harness.test.js';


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

test('stopping a run terminates its Workflow and keeps partial output', async (t) => {
  const app = setup(t);
  const chat = await app.create();
  await app.start(chat);
  const runId = app.calls[0].id;
  await app.callback(chat, { runId, type: 'delta', content: 'Partial answer' });

  const response = await app.stop(chat);
  assert.equal(response.status, 200);
  const stopped = (await response.json()).chat;
  assert.deepEqual(app.terminated, [runId]);
  assert.equal(stopped.status, 'idle');
  assert.equal(stopped.turns.at(-1).content, 'Partial answer');
  assert.equal(stopped.turns.at(-1).stopped, true);
  const cleared = await app.env.DB.prepare('SELECT active_run_id, active_oauth_token FROM chats WHERE id = ?')
    .bind(chat.id).first();
  assert.equal(cleared.active_run_id, null);
  assert.equal(cleared.active_oauth_token, null);

  // Late Workflow writes are rejected and the chat accepts a new message.
  assert.equal((await app.callback(chat, { runId, type: 'done', content: 'Too late' })).status, 409);
  await app.start(chat, 'Try again');
  assert.equal(app.calls.length, 2);
});

test('stopping tolerates finished Workflows and idle chats', async (t) => {
  const app = setup(t, { failTerminate: true });
  const chat = await app.create();
  assert.equal((await app.stop(chat)).status, 200);
  assert.equal(app.terminated.length, 0);

  await app.start(chat);
  const response = await app.stop(chat);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).chat.status, 'idle');
  assert.equal((await app.call('/fetch/api/chats/missing/stop', { method: 'POST' })).status, 404);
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

test('a chat picks its model before its first message and keeps it after', async (t) => {
  const app = setup(t);
  const models = await (await app.call('/fetch/api/models')).json();
  assert.equal(models.default, 'deepseek-ai/DeepSeek-V4.1-Flash');
  assert.ok(models.models.some((model) => model.id === 'Qwen/Qwen3.8-27B' && model.outputPrice > 0));
  assert.equal(models.models[0].params, undefined);

  const chat = await app.create();
  assert.equal(chat.model, 'deepseek-ai/DeepSeek-V4.1-Flash');
  const send = (body) => app.call(`/fetch/api/chats/${chat.id}/messages`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await send({ content: 'Hi', model: 'gpt-nope' })).status, 400);
  assert.equal((await send({ content: 'Hi', model: 'Qwen/Qwen3.8-27B' })).status, 202);
  assert.equal((await app.get(chat)).model, 'Qwen/Qwen3.8-27B');
  const list = await (await app.call('/fetch/api/chats')).json();
  assert.equal(list.chats[0].model, 'Qwen/Qwen3.8-27B');

  await app.callback(chat, { runId: app.calls[0].id, type: 'done', content: 'Hello' });
  assert.equal((await send({ content: 'Again', model: 'deepseek-ai/DeepSeek-V4.1-Flash' })).status, 409);
  assert.equal((await send({ content: 'Again', model: 'Qwen/Qwen3.8-27B' })).status, 202);
  assert.equal((await app.get(chat)).model, 'Qwen/Qwen3.8-27B');
});

test('a new chat can be created on a chosen model', async (t) => {
  const app = setup(t);
  const create = (body) => app.call('/fetch/api/chats', { method: 'POST', body: JSON.stringify(body) });
  assert.equal((await create({ model: 'gpt-nope' })).status, 400);
  const response = await create({ model: 'Qwen/Qwen3.8-27B' });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).chat.model, 'Qwen/Qwen3.8-27B');
});

test('a chat gets a generated title that fits the sidebar in a separate request', async (t) => {
  const app = setup(t);
  app.env.DEEPINFRA_API_KEY = 'deepinfra-key';
  const chat = await app.create();
  const message = 'Can you look through my inbox and find every receipt from the hardware store last month?';
  assert.equal((await app.start(chat, message)).title, 'Can you look through my inbox and find every receipt fr…');

  const requests = [];
  let reply = '"Hardware store receipts from last month and also some other things."';
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, body: JSON.parse(init.body) });
    return Response.json({ choices: [{ message: { content: reply } }] });
  });
  const title = () => app.call(`/fetch/api/chats/${chat.id}/title`, { method: 'POST' });
  const response = await title();
  assert.equal(response.status, 200);
  const generated = (await response.json()).title;
  assert.equal(generated, 'Hardware store receipts from');
  assert.ok(generated.length <= 32);
  assert.equal(requests[0].body.model, 'deepseek-ai/DeepSeek-V4.1-Flash');
  assert.equal(requests[0].body.messages[1].content, message);
  assert.equal((await app.get(chat)).title, generated);
  // The agent's Workflow was started by the message request, not held up by the title.
  assert.equal(app.calls.length, 1);

  // A chat that already has a generated title keeps it.
  reply = 'Something else';
  assert.equal((await (await title()).json()).title, generated);
  assert.equal(requests.length, 1);
  assert.equal((await app.call('/fetch/api/chats/missing/title', { method: 'POST' })).status, 404);
});

test('chats are in progress until marked done and reopen on a new message', async (t) => {
  const app = setup(t);
  const chat = await app.create();
  assert.equal(chat.progress, 'in_progress');
  const patch = (body) => app.call(`/fetch/api/chats/${chat.id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await patch({ progress: 'archived' })).status, 400);
  const before = await app.get(chat);
  const done = await patch({ progress: 'done' });
  assert.equal(done.status, 200);
  assert.equal((await done.json()).chat.progress, 'done');
  const list = await (await app.call('/fetch/api/chats')).json();
  assert.equal(list.chats[0].progress, 'done');
  assert.equal(list.chats[0].updatedAt, before.updatedAt);

  assert.equal((await app.start(chat)).progress, 'in_progress');
  assert.equal((await app.call('/fetch/api/chats/missing', {
    method: 'PATCH', body: JSON.stringify({ progress: 'done' }),
  })).status, 404);
});

function fakeBrowserBinding({ clickError } = {}) {
  const calls = [];
  const stub = {
    async proposeClick(args) {
      calls.push(['propose', args]);
      if (args.ref === 'e0') return { error: 'e0 is not in the latest snapshot of tab 3.' };
      return {
        proposal: {
          tabId: 3, url: 'https://chat.example.com/sam', title: 'Sam – Chat', loaderId: 'L1', backendNodeId: 52,
          target: 'button "Send"', screenshot: 'data:image/jpeg;base64,SU1H',
          highlight: { x: 0.5, y: 0.9, width: 0.1, height: 0.05 },
        },
      };
    },
    async performClick(action) {
      calls.push(['perform', action]);
      return clickError ? { error: clickError } : { result: { url: action.url } };
    },
  };
  return { calls, binding: { idFromName: (name) => name, get: () => stub } };
}

async function propose(app, chat, args, callId = 'call-1') {
  return JSON.parse(await executeActionTool(
    app.env, { chatId: chat.id, runId: 'run-1', callId, email: EMAIL }, JSON.stringify(args),
  ));
}

test('proposed browser actions are saved with a screenshot and shown with the chat, never clicked', async (t) => {
  const app = setup(t);
  const browser = fakeBrowserBinding();
  app.env.FETCH_BROWSER = browser.binding;
  const chat = await app.create();
  const args = { tab: 3, ref: 'e52', description: 'Send “See you at 7” to Sam' };
  const result = await propose(app, chat, args);
  assert.equal(result.action.status, 'proposed');
  assert.match(result.note, /Nothing was clicked/);
  assert.equal(JSON.stringify(result).includes('SU1H'), false);
  assert.equal((await propose(app, chat, args)).action.id, result.action.id);
  assert.deepEqual(browser.calls.map(([kind]) => kind), ['propose']);

  const [listed] = (await app.get(chat)).actions;
  assert.equal(listed.target, 'button "Send"');
  assert.equal(listed.hasScreenshot, true);
  assert.equal(listed.screenshot, undefined);
  assert.deepEqual(listed.highlight, { x: 0.5, y: 0.9, width: 0.1, height: 0.05 });
  assert.match(describeActions([listed]), /Send “See you at 7” to Sam .*waiting for the user’s approval/);

  const image = await app.call(`/fetch/api/chats/${chat.id}/actions/${listed.id}/screenshot`);
  assert.equal(image.headers.get('content-type'), 'image/jpeg');
  assert.equal(new TextDecoder().decode(await image.arrayBuffer()), 'IMG');

  assert.match((await propose(app, chat, { ref: 'e0', description: 'x' }, 'call-2')).error, /latest snapshot/);
  assert.match((await propose(app, chat, { ref: 'e52' }, 'call-3')).error, /Describe/);
});

test('users approve a proposed action, which clicks it once, or dismiss it', async (t) => {
  const app = setup(t);
  const browser = fakeBrowserBinding();
  app.env.FETCH_BROWSER = browser.binding;
  const chat = await app.create();
  const { action } = await propose(app, chat, { ref: 'e52', description: 'Send it' });
  const url = `/fetch/api/chats/${chat.id}/actions/${action.id}`;

  const approved = await app.call(`${url}/approve`, { method: 'POST' });
  assert.equal(approved.status, 200);
  assert.equal((await approved.json()).action.status, 'done');
  assert.deepEqual(browser.calls.at(-1), ['perform', { tabId: 3, url: 'https://chat.example.com/sam', loaderId: 'L1', backendNodeId: 52 }]);
  assert.equal((await app.call(`${url}/approve`, { method: 'POST' })).status, 409);
  assert.equal((await app.call(url, { method: 'DELETE' })).status, 409);
  assert.equal(browser.calls.filter(([kind]) => kind === 'perform').length, 1);

  const second = (await propose(app, chat, { ref: 'e52', description: 'Save settings' }, 'call-2')).action;
  assert.equal((await app.call(`/fetch/api/chats/${chat.id}/actions/${second.id}`, { method: 'DELETE' })).status, 200);
  assert.deepEqual((await app.get(chat)).actions.map((item) => item.id), [action.id]);

  const other = await app.create();
  assert.equal((await app.call(`/fetch/api/chats/${other.id}/actions/${action.id}/approve`, { method: 'POST' })).status, 404);
});

test('a failed approval leaves the action proposed with the reason', async (t) => {
  const app = setup(t);
  app.env.FETCH_BROWSER = fakeBrowserBinding({ clickError: 'The page changed since Fetch proposed this.' }).binding;
  const chat = await app.create();
  const { action } = await propose(app, chat, { ref: 'e52', description: 'Send it' });
  const response = await app.call(`/fetch/api/chats/${chat.id}/actions/${action.id}/approve`, { method: 'POST' });
  assert.equal(response.status, 502);
  const body = await response.json();
  assert.match(body.error, /page changed/);
  assert.equal(body.action.status, 'proposed');
  assert.match(body.action.error, /page changed/);
});
