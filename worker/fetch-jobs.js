// Scheduled jobs: a cron expression, startup instructions, and the model each run uses. A Cron Trigger calls runDueJobs
// every 10 minutes. Each due job starts an ordinary Fetch chat whose first message is the job's
// instructions, so the run appears in the sidebar and the user can keep talking to it.
import { CronError, isValidTimeZone, nextRun, parseCron, upcomingRuns } from './cron.js';
import { openSession, sealSession } from './fetch-crypto.js';
import { isModel, MODELS, modelFor } from './fetch-models.js';
import { startWorkflow } from './fetch-store.js';

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const CREDENTIAL_TTL = 365 * 24 * 60 * 60;
const RECENT_RUNS = 5;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

class JobInputError extends Error {}

const iso = (ms) => new Date(ms).toISOString();

function nextRunAfter(job, afterMs) {
  try {
    const next = nextRun(job.cron, job.timezone, afterMs);
    return next === null ? null : iso(next);
  } catch {
    return null;
  }
}

function titleFor(text) {
  const title = text.replace(/\s+/g, ' ').trim();
  return title.length > 56 ? `${title.slice(0, 55)}…` : title;
}

/** Validates job fields, filling gaps from `existing`. Throws JobInputError with a readable message. */
export function validateJobInput(input, existing = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new JobInputError('Send the job as a JSON object.');
  const pick = (key) => (input[key] === undefined ? existing[key] : input[key]);
  const instructions = typeof pick('instructions') === 'string' ? pick('instructions').trim() : '';
  if (!instructions || instructions.length > 8000) {
    throw new JobInputError('Instructions are required and must be under 8,000 characters.');
  }
  const rawTitle = typeof pick('title') === 'string' ? pick('title').replace(/\s+/g, ' ').trim() : '';
  const title = rawTitle || titleFor(instructions);
  if (title.length > 120) throw new JobInputError('Keep the title under 120 characters.');
  const cron = typeof pick('cron') === 'string' ? pick('cron').trim().replace(/\s+/g, ' ') : '';
  const timezone = pick('timezone') || 'UTC';
  if (!isValidTimeZone(timezone)) throw new JobInputError(`Unknown time zone “${timezone}”. Use an IANA name such as America/New_York.`);
  try {
    parseCron(cron);
  } catch (error) {
    if (error instanceof CronError) throw new JobInputError(error.message);
    throw error;
  }
  if (nextRun(cron, timezone, Date.now()) === null) {
    throw new JobInputError('That schedule never runs in the next five years.');
  }
  // A stored model that is missing or no longer offered falls back to the default.
  const model = input.model ?? modelFor(existing.model).id;
  if (!isModel(model)) {
    throw new JobInputError(`Unknown model “${model}”. Choose one of: ${MODELS.map((entry) => entry.id).join(', ')}.`);
  }
  return { title, instructions, cron, timezone, model };
}

function jobFromRow(row, runs = []) {
  return {
    id: row.id,
    title: row.title,
    instructions: row.instructions,
    cron: row.cron,
    timezone: row.timezone,
    model: modelFor(row.model).id,
    nextRunAt: row.deleted_at ? null : row.next_run_at,
    lastRunAt: row.last_run_at,
    sourceChatId: row.source_chat_id,
    deletedAt: row.deleted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    upcoming: row.deleted_at ? [] : upcomingRuns(row.cron, row.timezone, Date.now(), 3).map(iso),
    runs,
  };
}

async function recentRuns(env, email, jobId = null) {
  const { results } = await env.DB.prepare(`
    SELECT job_id, scheduled_for, chat_id, title, status FROM (
      SELECT r.job_id, r.scheduled_for, r.chat_id, c.title, c.status,
             ROW_NUMBER() OVER (PARTITION BY r.job_id ORDER BY r.created_at DESC) AS position
      FROM scheduled_job_runs r
      JOIN scheduled_jobs j ON j.id = r.job_id
      LEFT JOIN chats c ON c.id = r.chat_id
      WHERE j.user_email = ? AND (? IS NULL OR r.job_id = ?)
    ) WHERE position <= ?
    ORDER BY scheduled_for DESC
  `).bind(email, jobId, jobId, RECENT_RUNS).all();
  const byJob = new Map();
  for (const row of results) {
    const runs = byJob.get(row.job_id) ?? [];
    runs.push({ scheduledFor: row.scheduled_for, chatId: row.chat_id, chatTitle: row.title, status: row.status });
    byJob.set(row.job_id, runs);
  }
  return byJob;
}

async function findJobRow(env, id, email) {
  return env.DB.prepare('SELECT * FROM scheduled_jobs WHERE id = ? AND user_email = ?').bind(id, email).first();
}

async function findJob(env, id, email) {
  const row = await findJobRow(env, id, email);
  return row ? jobFromRow(row, (await recentRuns(env, email, id)).get(id)) : null;
}

/** Stores the encrypted Google refresh token that scheduled runs use. */
async function saveCredential(env, email, sealed) {
  await env.DB.prepare(`
    INSERT INTO google_credentials (user_email, oauth_token, updated_at) VALUES (?, ?, ?)
    ON CONFLICT (user_email) DO UPDATE SET oauth_token = excluded.oauth_token, updated_at = excluded.updated_at
  `).bind(email, sealed, new Date().toISOString()).run();
}

function credentialPayload(email, refreshToken) {
  return { email, exp: Math.floor(Date.now() / 1000) + CREDENTIAL_TTL, refreshToken };
}

/** Called after Google sign-in: refreshes the stored credential for users who have live jobs. */
export async function refreshCredentialOnSignIn(env, email, refreshToken) {
  if (!env.DB || !refreshToken) return;
  const sealed = await sealSession(env, credentialPayload(email, refreshToken));
  await env.DB.prepare(`
    INSERT INTO google_credentials (user_email, oauth_token, updated_at)
    SELECT ?, ?, ? WHERE EXISTS (
      SELECT 1 FROM scheduled_jobs WHERE user_email = ? AND deleted_at IS NULL
    )
    ON CONFLICT (user_email) DO UPDATE SET oauth_token = excluded.oauth_token, updated_at = excluded.updated_at
  `).bind(email, sealed, new Date().toISOString(), email).run();
}

/**
 * Starts a new chat for one occurrence of a job. The (job_id, scheduled_for) primary key on
 * scheduled_job_runs means an occurrence can create at most one chat. Returns the chat ID, or
 * null when this occurrence already has one.
 */
export async function spawnJobChat(env, job, scheduledFor) {
  const now = new Date().toISOString();
  const chatId = crypto.randomUUID();
  const runId = crypto.randomUUID();
  const inserted = await env.DB.prepare(`
    INSERT OR IGNORE INTO scheduled_job_runs (job_id, scheduled_for, chat_id, created_at)
    VALUES (?, ?, ?, ?)
  `).bind(job.id, scheduledFor, chatId, now).run();
  if (!inserted.meta.changes) return null;

  const credential = await env.DB.prepare(
    'SELECT oauth_token FROM google_credentials WHERE user_email = ?',
  ).bind(job.user_email).first();
  const assistant = { id: runId, role: 'assistant', content: '', createdAt: now };
  if (!credential) {
    assistant.content = 'I couldn’t run this automation.';
    assistant.error = 'Google authorization is missing. Reconnect Gmail, then save the automation again.';
  }
  const turns = [
    { id: crypto.randomUUID(), role: 'user', content: job.instructions, createdAt: now, scheduledJobId: job.id, scheduledFor },
    assistant,
  ];
  await env.DB.prepare(`
    INSERT INTO chats (id, user_email, title, model, turns, status, status_detail, active_run_id,
                       active_oauth_token, scheduled_job_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    chatId, job.user_email, job.title, modelFor(job.model).id, JSON.stringify(turns),
    credential ? 'running' : 'idle', credential ? 'Starting automation…' : null,
    credential ? runId : null, credential?.oauth_token ?? null, job.id, now, now,
  ).run();
  if (credential) await startWorkflow(env, chatId, runId, turns, { timeZone: job.timezone, now });
  return chatId;
}

/**
 * Runs every job whose next occurrence is at or before the tick. `tickMs` is the Cron Trigger's
 * scheduledTime (an exact 10-minute boundary), not the wall clock, so an occurrence at exactly
 * 10:10 is due on the 10:10 tick and then next_run_at moves strictly past 10:10.
 */
export async function runDueJobs(env, tickMs) {
  const tick = iso(tickMs);
  const { results } = await env.DB.prepare(`
    SELECT * FROM scheduled_jobs
    WHERE deleted_at IS NULL AND next_run_at IS NOT NULL AND next_run_at <= ?
    ORDER BY next_run_at LIMIT 100
  `).bind(tick).all();
  const outcomes = await Promise.allSettled(results.map(async (job) => {
    // Claim the occurrence with compare-and-set: only the invocation that moves next_run_at
    // from the value it read gets to start a chat. Missed occurrences collapse into one run.
    const claimed = await env.DB.prepare(`
      UPDATE scheduled_jobs SET next_run_at = ?, last_run_at = ?
      WHERE id = ? AND next_run_at = ? AND deleted_at IS NULL
    `).bind(nextRunAfter(job, tickMs), job.next_run_at, job.id, job.next_run_at).run();
    if (!claimed.meta.changes) return null;
    return spawnJobChat(env, job, job.next_run_at);
  }));
  for (const outcome of outcomes) {
    if (outcome.status === 'rejected') console.error('Scheduled job failed to start:', outcome.reason);
  }
  return outcomes.filter((outcome) => outcome.status === 'fulfilled' && outcome.value).map((outcome) => outcome.value);
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    throw new JobInputError('Invalid JSON');
  }
}

async function saveSessionCredential(env, auth) {
  if (!auth.session.refreshToken) return false;
  await saveCredential(env, auth.session.email, await auth.sealSession(
    env, credentialPayload(auth.session.email, auth.session.refreshToken),
  ));
  return true;
}

export async function handleJobsApi(request, env, path, auth) {
  const email = auth.session.email;
  try {
    if (path === '/fetch/api/jobs') {
      if (request.method === 'GET') {
        const { results } = await env.DB.prepare(
          'SELECT * FROM scheduled_jobs WHERE user_email = ? ORDER BY created_at DESC',
        ).bind(email).all();
        const runs = await recentRuns(env, email);
        return json({ jobs: results.map((row) => jobFromRow(row, runs.get(row.id))) });
      }
      if (request.method === 'POST') {
        const fields = validateJobInput(await readJson(request));
        if (!await saveSessionCredential(env, auth)) return json({ error: 'Reconnect Gmail to schedule jobs.' }, 409);
        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        await env.DB.prepare(`
          INSERT INTO scheduled_jobs (id, user_email, title, instructions, cron, timezone, model, next_run_at, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(id, email, fields.title, fields.instructions, fields.cron, fields.timezone, fields.model,
          nextRunAfter(fields, Date.now()), now, now).run();
        return json({ job: await findJob(env, id, email) }, 201);
      }
      return json({ error: 'Method not allowed' }, 405);
    }

    if (path === '/fetch/api/jobs/preview') {
      const url = new URL(request.url);
      const timezone = url.searchParams.get('timezone') || 'UTC';
      if (!isValidTimeZone(timezone)) return json({ error: `Unknown time zone “${timezone}”.` }, 400);
      try {
        return json({ upcoming: upcomingRuns(url.searchParams.get('cron') ?? '', timezone, Date.now(), 3).map(iso) });
      } catch (error) {
        if (error instanceof CronError) return json({ error: error.message }, 400);
        throw error;
      }
    }

    const match = /^\/fetch\/api\/jobs\/([^/]+)(?:\/(restore|run))?$/.exec(path);
    if (!match) return json({ error: 'Not found' }, 404);
    const [, id, action] = match;
    const row = await findJobRow(env, id, email);
    if (!row) return json({ error: 'Automation not found' }, 404);
    const now = new Date().toISOString();

    if (!action && request.method === 'GET') return json({ job: await findJob(env, id, email) });

    if (!action && request.method === 'PATCH') {
      if (row.deleted_at) return json({ error: 'Restore this automation before editing it.' }, 409);
      const fields = validateJobInput(await readJson(request), row);
      await saveSessionCredential(env, auth);
      const scheduleChanged = fields.cron !== row.cron || fields.timezone !== row.timezone;
      await env.DB.prepare(`
        UPDATE scheduled_jobs SET title = ?, instructions = ?, cron = ?, timezone = ?, model = ?, next_run_at = ?, updated_at = ?
        WHERE id = ? AND user_email = ?
      `).bind(fields.title, fields.instructions, fields.cron, fields.timezone, fields.model,
        scheduleChanged ? nextRunAfter(fields, Date.now()) : row.next_run_at, now, id, email).run();
      return json({ job: await findJob(env, id, email) });
    }

    if (!action && request.method === 'DELETE') {
      await env.DB.prepare(`
        UPDATE scheduled_jobs SET deleted_at = COALESCE(deleted_at, ?), updated_at = ? WHERE id = ? AND user_email = ?
      `).bind(now, now, id, email).run();
      return json({ job: await findJob(env, id, email) });
    }

    if (action === 'restore' && request.method === 'POST') {
      await saveSessionCredential(env, auth);
      // Recompute from now so occurrences missed while deleted are not replayed.
      await env.DB.prepare(`
        UPDATE scheduled_jobs SET deleted_at = NULL, next_run_at = ?, updated_at = ? WHERE id = ? AND user_email = ?
      `).bind(nextRunAfter(row, Date.now()), now, id, email).run();
      return json({ job: await findJob(env, id, email) });
    }

    if (action === 'run' && request.method === 'POST') {
      if (row.deleted_at) return json({ error: 'Restore this automation before running it.' }, 409);
      if (!env.FETCH_AGENT) return json({ error: 'The agent is not configured yet.' }, 503);
      if (!await saveSessionCredential(env, auth)) return json({ error: 'Reconnect Gmail to run jobs.' }, 409);
      const chatId = await spawnJobChat(env, row, `manual:${now}`);
      await env.DB.prepare('UPDATE scheduled_jobs SET last_run_at = ? WHERE id = ?').bind(now, id).run();
      return json({ chatId, job: await findJob(env, id, email) }, 202);
    }

    return json({ error: 'Method not allowed' }, 405);
  } catch (error) {
    if (error instanceof JobInputError) return json({ error: error.message }, 400);
    throw error;
  }
}

// Agent tools ----------------------------------------------------------------------------------

const JOB_ID = { type: 'string', description: 'The automation ID from schedule_job_list.' };
const JOB_FIELDS = {
  title: { type: 'string', description: 'A short name for the automation, under 60 characters.' },
  instructions: {
    type: 'string',
    description: 'Self-contained startup instructions for each run, written as the user would ask them. Each run starts with no memory of this chat.',
  },
  cron: {
    type: 'string',
    description: 'A five-field cron schedule (minute hour day-of-month month day-of-week), e.g. "0 8 * * 1-5" for weekdays at 8:00.',
  },
  timezone: { type: 'string', description: 'IANA time zone for the schedule.' },
  model: {
    type: 'string',
    enum: MODELS.map((model) => model.id),
    description: `The model each run uses: ${MODELS.map((model) => `${model.id} (${model.name})`).join(', ')}.`,
  },
};

export const SCHEDULE_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'schedule_job_create',
      description: 'Create an automation: a scheduled task. At each scheduled time Fetch starts a new chat whose first message is the instructions and runs it with the same tools. Automations are checked every 10 minutes, so runs start within about 10 minutes of the scheduled time and run at most once per check. The user can edit or archive automations under the Automations tab in the sidebar.',
      parameters: {
        type: 'object',
        properties: {
          ...JOB_FIELDS,
          timezone: { ...JOB_FIELDS.timezone, description: "IANA time zone for the schedule. Defaults to the user's current time zone." },
          model: {
            ...JOB_FIELDS.model,
            description: `${JOB_FIELDS.model.description} Defaults to the model this chat runs on; set it only when the user asks for a different one.`,
          },
        },
        required: ['title', 'instructions', 'cron'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'schedule_job_list',
      description: "List the user's active automations with their IDs, schedules, models, instructions, and next runs. Use it to find an automation before editing or archiving it.",
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'schedule_job_update',
      description: 'Edit an automation. Pass only the fields to change; the others keep their current values.',
      parameters: {
        type: 'object',
        properties: { job_id: JOB_ID, ...JOB_FIELDS },
        required: ['job_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'schedule_job_delete',
      description: 'Archive an automation so it stops running. The user can restore it from the Archived section of the Automations tab in the sidebar.',
      parameters: {
        type: 'object',
        properties: { job_id: JOB_ID },
        required: ['job_id'],
        additionalProperties: false,
      },
    },
  },
];

export const SCHEDULE_TOOL_NAMES = new Set(SCHEDULE_TOOLS.map((tool) => tool.function.name));

export const SCHEDULE_TOOL_STATUSES = {
  schedule_job_create: 'Creating automation…',
  schedule_job_list: 'Checking automations…',
  schedule_job_update: 'Editing automation…',
  schedule_job_delete: 'Archiving automation…',
};

async function deterministicId(...parts) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('\n'))));
  const hex = [...digest.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function describeTime(ms, timeZone) {
  return new Date(ms).toLocaleString('en-US', { timeZone, dateStyle: 'full', timeStyle: 'short' });
}

function describeJob(job, { instructions = false } = {}) {
  return {
    id: job.id,
    title: job.title,
    cron: job.cron,
    timezone: job.timezone,
    model: modelFor(job.model).id,
    ...(instructions ? { instructions: job.instructions } : {}),
    nextRuns: upcomingRuns(job.cron, job.timezone, Date.now(), 3).map((ms) => describeTime(ms, job.timezone)),
  };
}

/** Stores the running chat's Google refresh token so scheduled runs can use Gmail. */
async function saveChatCredential(env, chat) {
  if (!chat.active_oauth_token) return;
  const session = await openSession(env, chat.active_oauth_token);
  if (session.refreshToken) {
    await saveCredential(env, chat.user_email, await sealSession(env, credentialPayload(chat.user_email, session.refreshToken)));
  }
}

async function liveJobRow(env, email, jobId) {
  if (typeof jobId !== 'string' || !jobId) throw new JobInputError('job_id is required. Find it with schedule_job_list.');
  const row = await findJobRow(env, jobId, email);
  if (!row || row.deleted_at) throw new JobInputError('No active automation has that ID. Find it with schedule_job_list.');
  return row;
}

/** Runs a schedule tool for the chat that called it. Returns a JSON string for the model. */
export async function executeScheduleTool(env, { chatId, runId, toolCallId, timeZone }, name, argumentsJson) {
  try {
    if (!SCHEDULE_TOOL_NAMES.has(name)) return JSON.stringify({ error: `Unknown tool: ${name}` });
    let args;
    try {
      args = JSON.parse(argumentsJson || '{}');
    } catch {
      throw new JobInputError('Tool arguments were not valid JSON.');
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new JobInputError('Tool arguments must be a JSON object.');
    const chat = await env.DB.prepare(
      'SELECT user_email, model, active_oauth_token FROM chats WHERE id = ? AND active_run_id = ?',
    ).bind(chatId, runId).first();
    if (!chat) throw new JobInputError('This chat is no longer running.');
    const email = chat.user_email;

    if (name === 'schedule_job_list') {
      const { results } = await env.DB.prepare(
        'SELECT * FROM scheduled_jobs WHERE user_email = ? AND deleted_at IS NULL ORDER BY created_at DESC',
      ).bind(email).all();
      return JSON.stringify({ jobs: results.map((row) => describeJob(row, { instructions: true })) });
    }

    if (name === 'schedule_job_update') {
      const { job_id: jobId, ...changes } = args;
      const row = await liveJobRow(env, email, jobId);
      const fields = validateJobInput(changes, row);
      await saveChatCredential(env, chat);
      const scheduleChanged = fields.cron !== row.cron || fields.timezone !== row.timezone;
      await env.DB.prepare(`
        UPDATE scheduled_jobs SET title = ?, instructions = ?, cron = ?, timezone = ?, model = ?, next_run_at = ?, updated_at = ?
        WHERE id = ? AND user_email = ? AND deleted_at IS NULL
      `).bind(fields.title, fields.instructions, fields.cron, fields.timezone, fields.model,
        scheduleChanged ? nextRunAfter(fields, Date.now()) : row.next_run_at, new Date().toISOString(), row.id, email).run();
      return JSON.stringify({ updated: true, job: describeJob({ ...row, ...fields }, { instructions: true }) });
    }

    if (name === 'schedule_job_delete') {
      const row = await liveJobRow(env, email, args.job_id);
      const now = new Date().toISOString();
      await env.DB.prepare(`
        UPDATE scheduled_jobs SET deleted_at = COALESCE(deleted_at, ?), updated_at = ? WHERE id = ? AND user_email = ?
      `).bind(now, now, row.id, email).run();
      return JSON.stringify({
        deleted: true,
        job: { id: row.id, title: row.title },
        note: 'The user can restore this automation from the Archived section of the Automations tab in the sidebar.',
      });
    }

    const fields = validateJobInput({
      ...args, timezone: args.timezone || timeZone || 'UTC', model: args.model || modelFor(chat.model).id,
    });
    await saveChatCredential(env, chat);
    // A deterministic ID keeps a retried Workflow step from creating the job twice.
    const id = await deterministicId(runId, toolCallId);
    const now = new Date().toISOString();
    await env.DB.prepare(`
      INSERT OR IGNORE INTO scheduled_jobs
        (id, user_email, title, instructions, cron, timezone, model, next_run_at, source_chat_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(id, email, fields.title, fields.instructions, fields.cron, fields.timezone, fields.model,
      nextRunAfter(fields, Date.now()), chatId, now, now).run();
    return JSON.stringify({
      created: true,
      job: describeJob({ id, ...fields }),
      note: 'Runs start within about 10 minutes of each scheduled time. The user can edit or archive this automation under the Automations tab in the sidebar.',
    });
  } catch (error) {
    if (error instanceof JobInputError) return JSON.stringify({ error: error.message });
    console.error('Schedule tool failed:', error);
    return JSON.stringify({ error: 'The automation tool failed. Please try again.' });
  }
}
