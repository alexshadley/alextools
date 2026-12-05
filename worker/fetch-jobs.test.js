import test from 'node:test';
import assert from 'node:assert/strict';
import { sealSession } from './fetch-crypto.js';
import { setup, EMAIL } from './fetch-harness.test.js';
import { executeScheduleTool, runDueJobs } from './fetch-jobs.js';

const at = (value) => Date.parse(value);
const json = (body) => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

async function createJob(app, body = {}) {
  const response = await app.call('/fetch/api/jobs', json({
    title: 'Inbox digest', instructions: 'Summarize unread email', cron: '*/10 * * * *', timezone: 'UTC', ...body,
  }));
  assert.equal(response.status, 201);
  return (await response.json()).job;
}

const setNextRun = (app, id, value) => app.env.DB.prepare('UPDATE scheduled_jobs SET next_run_at = ? WHERE id = ?')
  .bind(value, id).run();
const jobChats = (app) => app.env.DB.prepare('SELECT * FROM chats WHERE scheduled_job_id IS NOT NULL ORDER BY created_at')
  .all().then(({ results }) => results);

test('jobs can be created, edited, soft-deleted and restored', async (t) => {
  const app = setup(t);
  const bad = await app.call('/fetch/api/jobs', json({ instructions: 'x', cron: '61 * * * *' }));
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /Minute/);

  const badModel = await app.call('/fetch/api/jobs', json({ instructions: 'x', cron: '0 * * * *', model: 'gpt-9' }));
  assert.equal(badModel.status, 400);
  assert.match((await badModel.json()).error, /Unknown model/);

  const job = await createJob(app, { cron: '0 8 * * 1-5', timezone: 'America/New_York' });
  assert.equal(job.model, 'deepseek-ai/DeepSeek-V4.1-Flash');
  assert.equal(job.upcoming.length, 3);
  assert.equal(job.nextRunAt, job.upcoming[0]);
  const credential = await app.env.DB.prepare('SELECT * FROM google_credentials').first();
  assert.equal(credential.user_email, EMAIL);

  const edited = await (await app.call(`/fetch/api/jobs/${job.id}`, {
    ...json({ instructions: 'Summarize starred email', cron: '0 9 * * *', model: 'Qwen/Qwen3.8-27B' }), method: 'PATCH',
  })).json();
  assert.equal(edited.job.instructions, 'Summarize starred email');
  assert.equal(edited.job.model, 'Qwen/Qwen3.8-27B');
  assert.equal(edited.job.title, 'Inbox digest');
  assert.notEqual(edited.job.nextRunAt, job.nextRunAt);

  const deleted = await (await app.call(`/fetch/api/jobs/${job.id}`, { method: 'DELETE' })).json();
  assert.ok(deleted.job.deletedAt);
  assert.equal(deleted.job.nextRunAt, null);
  const blocked = await app.call(`/fetch/api/jobs/${job.id}`, { ...json({ cron: '0 * * * *' }), method: 'PATCH' });
  assert.equal(blocked.status, 409);
  const listed = await (await app.call('/fetch/api/jobs')).json();
  assert.equal(listed.jobs.length, 1);
  assert.ok(listed.jobs[0].deletedAt);

  const restored = await (await app.call(`/fetch/api/jobs/${job.id}/restore`, { method: 'POST' })).json();
  assert.equal(restored.job.deletedAt, null);
  assert.ok(restored.job.nextRunAt);
});

test('due jobs start one normal chat per occurrence, even with overlapping ticks', async (t) => {
  const app = setup(t);
  const job = await createJob(app, { model: 'Qwen/Qwen3.8-27B' });
  await setNextRun(app, job.id, '2026-12-04T12:10:00.000Z');

  // The 12:00 tick is before the 12:10 occurrence.
  assert.deepEqual(await runDueJobs(app.env, at('2026-12-04T12:00:00Z')), []);
  // Two invocations of the same tick race; exactly one claims the occurrence.
  const [first, second] = await Promise.all([
    runDueJobs(app.env, at('2026-12-04T12:10:00Z')),
    runDueJobs(app.env, at('2026-12-04T12:10:00Z')),
  ]);
  assert.equal(first.length + second.length, 1);
  const row = await app.env.DB.prepare('SELECT * FROM scheduled_jobs WHERE id = ?').bind(job.id).first();
  assert.equal(row.next_run_at, '2026-12-04T12:20:00.000Z');
  assert.equal(row.last_run_at, '2026-12-04T12:10:00.000Z');

  const [chat] = await jobChats(app);
  assert.equal(chat.title, 'Inbox digest');
  assert.equal(chat.model, 'Qwen/Qwen3.8-27B');
  assert.equal(chat.status, 'running');
  assert.equal(chat.user_email, EMAIL);
  assert.equal(JSON.parse(chat.turns)[0].content, 'Summarize unread email');
  assert.equal(app.calls.length, 1);
  assert.equal(app.calls[0].params.chatId, chat.id);
  assert.equal(app.calls[0].params.timeZone, 'UTC');

  // The chat is an ordinary chat: listed, linked to its job, and the job links back to it.
  const { chats } = await (await app.call('/fetch/api/chats')).json();
  assert.equal(chats[0].scheduledJobId, job.id);
  const { job: detail } = await (await app.call(`/fetch/api/jobs/${job.id}`)).json();
  assert.deepEqual(detail.runs.map((run) => run.chatId), [chat.id]);

  assert.equal((await runDueJobs(app.env, at('2026-12-04T12:20:00Z'))).length, 1);
  assert.equal((await jobChats(app)).length, 2);
});

test('missed occurrences collapse into one run and deleted jobs never run', async (t) => {
  const app = setup(t);
  const job = await createJob(app);
  const deleted = await createJob(app, { title: 'Deleted' });
  await setNextRun(app, job.id, '2026-12-04T10:00:00.000Z');
  await setNextRun(app, deleted.id, '2026-12-04T10:00:00.000Z');
  await app.call(`/fetch/api/jobs/${deleted.id}`, { method: 'DELETE' });

  assert.equal((await runDueJobs(app.env, at('2026-12-04T12:10:00Z'))).length, 1);
  const chats = await jobChats(app);
  assert.equal(chats.length, 1);
  assert.equal(chats[0].scheduled_job_id, job.id);
});

test('a job without a stored Google credential records a failed chat', async (t) => {
  const app = setup(t);
  const job = await createJob(app);
  await app.env.DB.prepare('DELETE FROM google_credentials').run();
  await setNextRun(app, job.id, '2026-12-04T12:10:00.000Z');
  await runDueJobs(app.env, at('2026-12-04T12:10:00Z'));
  const [chat] = await jobChats(app);
  assert.equal(chat.status, 'idle');
  assert.match(JSON.parse(chat.turns)[1].error, /Reconnect Gmail/);
  assert.equal(app.calls.length, 0);
});

test('run now starts a chat immediately', async (t) => {
  const app = setup(t);
  const job = await createJob(app);
  const response = await app.call(`/fetch/api/jobs/${job.id}/run`, { method: 'POST' });
  assert.equal(response.status, 202);
  const { chatId } = await response.json();
  const chat = await app.get({ id: chatId });
  assert.equal(chat.scheduledJobId, job.id);
  assert.equal(chat.status, 'running');
});

test('the Fetch tool creates a job once and links it to its chat', async (t) => {
  const app = setup(t);
  const chat = await app.create();
  const runId = 'run-1';
  await app.env.DB.prepare('UPDATE chats SET model = ?, active_run_id = ?, active_oauth_token = ? WHERE id = ?').bind(
    'Qwen/Qwen3.8-27B', runId, await sealSession(app.env, { email: EMAIL, exp: Date.now() / 1000 + 60, refreshToken: 'refresh' }), chat.id,
  ).run();
  const context = { chatId: chat.id, runId, toolCallId: 'call-1', timeZone: 'America/Los_Angeles' };
  const args = JSON.stringify({ title: 'Receipts', instructions: 'Find new receipts', cron: '0 9 * * 1' });
  const result = JSON.parse(await executeScheduleTool(app.env, context, 'schedule_job_create', args));
  assert.equal(result.created, true);
  assert.equal(result.job.timezone, 'America/Los_Angeles');
  // Without a model the automation uses the chat's.
  assert.equal(result.job.model, 'Qwen/Qwen3.8-27B');
  assert.equal(result.job.nextRuns.length, 3);
  // A retried Workflow step reuses the same tool call ID and must not duplicate the job.
  await executeScheduleTool(app.env, context, 'schedule_job_create', args);

  const { jobs } = await (await app.call('/fetch/api/jobs')).json();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].sourceChatId, chat.id);
  assert.ok(await app.env.DB.prepare('SELECT 1 FROM google_credentials WHERE user_email = ?').bind(EMAIL).first());

  const invalid = JSON.parse(await executeScheduleTool(app.env, { ...context, toolCallId: 'call-2' }, 'schedule_job_create',
    JSON.stringify({ title: 'Bad', instructions: 'x', cron: 'every day' })));
  assert.match(invalid.error, /five cron fields/);

  const chosen = JSON.parse(await executeScheduleTool(app.env, { ...context, toolCallId: 'call-3' }, 'schedule_job_create',
    JSON.stringify({ ...JSON.parse(args), model: 'deepseek-ai/DeepSeek-V4.1-Flash' })));
  assert.equal(chosen.job.model, 'deepseek-ai/DeepSeek-V4.1-Flash');
});

test('the Fetch tools list, edit and delete jobs', async (t) => {
  const app = setup(t);
  const chat = await app.create();
  const runId = 'run-1';
  await app.env.DB.prepare('UPDATE chats SET active_run_id = ? WHERE id = ?').bind(runId, chat.id).run();
  const context = { chatId: chat.id, runId, toolCallId: 'call-1', timeZone: 'UTC' };
  const tool = async (name, args) => JSON.parse(await executeScheduleTool(app.env, context, name, JSON.stringify(args)));

  const job = await createJob(app, { cron: '0 8 * * *', timezone: 'America/New_York' });
  const gone = await createJob(app, { title: 'Gone' });
  await app.call(`/fetch/api/jobs/${gone.id}`, { method: 'DELETE' });

  const listed = await tool('schedule_job_list', {});
  assert.deepEqual(listed.jobs.map((item) => item.id), [job.id]);
  assert.equal(listed.jobs[0].instructions, 'Summarize unread email');
  assert.equal(listed.jobs[0].nextRuns.length, 3);

  assert.equal(listed.jobs[0].model, 'deepseek-ai/DeepSeek-V4.1-Flash');

  const updated = await tool('schedule_job_update', { job_id: job.id, cron: '30 9 * * 1', model: 'Qwen/Qwen3.8-27B' });
  assert.equal(updated.updated, true);
  assert.equal(updated.job.model, 'Qwen/Qwen3.8-27B');
  assert.equal(updated.job.timezone, 'America/New_York');
  const { job: detail } = await (await app.call(`/fetch/api/jobs/${job.id}`)).json();
  assert.equal(detail.cron, '30 9 * * 1');
  assert.equal(detail.title, 'Inbox digest');
  assert.equal(detail.instructions, 'Summarize unread email');
  assert.notEqual(detail.nextRunAt, job.nextRunAt);

  assert.match((await tool('schedule_job_update', { job_id: job.id, cron: 'nope' })).error, /five cron fields/);
  assert.match((await tool('schedule_job_update', { job_id: gone.id, title: 'Back' })).error, /No active automation/);
  assert.match((await tool('schedule_job_delete', { job_id: 'missing' })).error, /No active automation/);

  const deleted = await tool('schedule_job_delete', { job_id: job.id });
  assert.equal(deleted.deleted, true);
  const { job: after } = await (await app.call(`/fetch/api/jobs/${job.id}`)).json();
  assert.ok(after.deletedAt);
  assert.deepEqual((await tool('schedule_job_list', {})).jobs, []);

  // Another user's jobs are invisible to the tools.
  await app.env.DB.prepare('UPDATE scheduled_jobs SET user_email = ?, deleted_at = NULL').bind('other@example.com').run();
  assert.deepEqual((await tool('schedule_job_list', {})).jobs, []);
  assert.match((await tool('schedule_job_delete', { job_id: job.id })).error, /No active automation/);
});
