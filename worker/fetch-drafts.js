// Email drafts live in D1 next to the chat that produced them. The agent creates and
// updates them; only the user can send one, from the drafts pane.

const FIELD_LIMITS = { to: 4096, cc: 4096, subject: 4096, body: 200_000 };
const COLUMNS = { to: 'to_recipients', cc: 'cc_recipients', subject: 'subject', body: 'body' };
const encoder = new TextEncoder();

export class DraftError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function draftFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    to: row.to_recipients,
    cc: row.cc_recipients,
    subject: row.subject,
    body: row.body,
    replyToMessageId: row.reply_to_message_id,
    status: row.status,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    sentAt: row.sent_at,
  };
}

/** Validates the supplied subset of { to, cc, subject, body }. */
export function draftFields(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new DraftError('Draft fields must be an object.');
  }
  const fields = {};
  for (const [name, limit] of Object.entries(FIELD_LIMITS)) {
    let value = input[name];
    if (value === undefined) continue;
    if (value === null) value = '';
    if (typeof value !== 'string') throw new DraftError(`${name} must be a string.`);
    if (value.length > limit) throw new DraftError(`The draft ${name} is too long.`);
    if (name !== 'body' && /[\r\n]/.test(value)) {
      throw new DraftError('Draft recipients and subject cannot contain line breaks.');
    }
    fields[name] = value;
  }
  return fields;
}

export async function listDrafts(env, chatId) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM email_drafts WHERE chat_id = ? AND status != 'discarded' ORDER BY created_at, id",
  ).bind(chatId).all();
  return results.map(draftFromRow);
}

export async function getDraft(env, chatId, draftId) {
  return draftFromRow(await env.DB.prepare(
    'SELECT * FROM email_drafts WHERE id = ? AND chat_id = ?',
  ).bind(draftId, chatId).first());
}

async function unchangedReason(env, chatId, draftId) {
  const draft = await getDraft(env, chatId, draftId);
  if (!draft) return new DraftError('Draft not found in this conversation.', 404);
  if (draft.status === 'discarded') return new DraftError('This draft was discarded.', 409);
  if (draft.status === 'sent') return new DraftError('This draft was already sent and can no longer change.', 409);
  return new DraftError('This draft is being sent and can no longer change.', 409);
}

/** Updates an unsent draft. `status` optionally moves it to a new state at the same time. */
export async function updateDraft(env, chatId, draftId, fields, { status } = {}) {
  const names = Object.keys(fields);
  const sets = names.map((name) => `${COLUMNS[name]} = ?`);
  if (status) sets.push('status = ?');
  const result = await env.DB.prepare(`
    UPDATE email_drafts SET ${[...sets, 'version = version + 1', 'updated_at = ?'].join(', ')}
    WHERE id = ? AND chat_id = ? AND status = 'draft'
  `).bind(
    ...names.map((name) => fields[name]), ...(status ? [status] : []),
    new Date().toISOString(), draftId, chatId,
  ).run();
  if (!result.meta.changes) throw await unchangedReason(env, chatId, draftId);
  return getDraft(env, chatId, draftId);
}

/** Soft-deletes an unsent draft: it stays in D1 but leaves the pane and the agent's context. */
export async function discardDraft(env, chatId, draftId) {
  return updateDraft(env, chatId, draftId, {}, { status: 'discarded' });
}

/** Records the outcome of a send that `updateDraft(..., { status: 'sending' })` started. */
export async function finishSend(env, chatId, draftId, sentMessageId) {
  const now = new Date().toISOString();
  await env.DB.prepare(sentMessageId === null ? `
    UPDATE email_drafts SET status = 'draft', version = version + 1, updated_at = ?
    WHERE id = ? AND chat_id = ? AND status = 'sending'
  ` : `
    UPDATE email_drafts SET status = 'sent', sent_message_id = ?, sent_at = ?,
      version = version + 1, updated_at = ?
    WHERE id = ? AND chat_id = ? AND status = 'sending'
  `).bind(...(sentMessageId === null ? [now] : [sentMessageId, now, now]), draftId, chatId).run();
  return getDraft(env, chatId, draftId);
}

export const DRAFT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'create_email_draft',
      description: 'Create an email draft in this conversation. It appears in a panel beside the chat, where the user can edit and send it. This never sends email.',
      parameters: {
        type: 'object',
        properties: {
          to: { type: 'string', description: 'Recipient email address(es), comma-separated.' },
          subject: { type: 'string', description: 'Subject. For replies, use "Re: " plus the original subject.' },
          body: { type: 'string', description: 'Plain-text body.' },
          cc: { type: 'string', description: 'Optional CC email address(es).' },
          reply_to_message_id: {
            type: 'string',
            description: 'Optional Gmail message ID (from gmail_search) this draft replies to, so sending keeps it in that thread.',
          },
        },
        required: ['to', 'subject', 'body'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_email_draft',
      description: 'Change an unsent email draft in this conversation. Only the fields you supply change. Use this when the user asks to revise a draft instead of creating a new one.',
      parameters: {
        type: 'object',
        properties: {
          draft_id: { type: 'string', description: 'The draft ID.' },
          to: { type: 'string', description: 'New recipient email address(es).' },
          subject: { type: 'string', description: 'New subject.' },
          body: { type: 'string', description: 'New plain-text body, replacing the old one entirely.' },
          cc: { type: 'string', description: 'New CC email address(es); an empty string removes CC.' },
        },
        required: ['draft_id'],
        additionalProperties: false,
      },
    },
  },
];

export const DRAFT_TOOL_STATUSES = {
  create_email_draft: 'Writing a draft…',
  update_email_draft: 'Revising draft…',
};

/** A retried tool step must not create a second draft, so IDs derive from the tool call. */
async function draftIdFor(runId, callId) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`${runId}\n${callId}`));
  return [...new Uint8Array(digest).slice(0, 16)]
    .map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function touchChat(env, chatId) {
  await env.DB.prepare('UPDATE chats SET version = version + 1 WHERE id = ?').bind(chatId).run();
}

async function createFromTool(env, { chatId, runId, callId }, args) {
  const fields = draftFields(args);
  if (fields.to === undefined || fields.subject === undefined || fields.body === undefined) {
    throw new DraftError('to, subject, and body are required.');
  }
  const replyTo = args.reply_to_message_id;
  if (replyTo !== undefined && replyTo !== null
    && (typeof replyTo !== 'string' || replyTo.length > 512 || /[\r\n]/.test(replyTo))) {
    throw new DraftError('reply_to_message_id must be a Gmail message ID.');
  }
  const id = await draftIdFor(runId, callId);
  const now = new Date().toISOString();
  await env.DB.prepare(`
    INSERT OR IGNORE INTO email_drafts
      (id, chat_id, to_recipients, cc_recipients, subject, body, reply_to_message_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    id, chatId, fields.to, fields.cc ?? '', fields.subject, fields.body,
    replyTo?.trim() || null, now, now,
  ).run();
  await touchChat(env, chatId);
  return getDraft(env, chatId, id);
}

export async function executeDraftTool(env, context, name, argumentsJson) {
  let result;
  try {
    let args;
    try {
      args = JSON.parse(argumentsJson || '{}');
    } catch {
      throw new DraftError('Tool arguments were not valid JSON.');
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      throw new DraftError('Tool arguments must be a JSON object.');
    }
    let draft;
    if (name === 'create_email_draft') {
      draft = await createFromTool(env, context, args);
    } else if (name === 'update_email_draft') {
      if (typeof args.draft_id !== 'string' || !args.draft_id) throw new DraftError('draft_id is required.');
      draft = await updateDraft(env, context.chatId, args.draft_id, draftFields(args));
      await touchChat(env, context.chatId);
    } else {
      throw new DraftError('Unknown draft tool.');
    }
    result = { draft, note: 'Draft saved for the user to review and send. No email was sent.' };
  } catch (error) {
    if (!(error instanceof DraftError)) console.error('Draft tool failed:', error);
    result = { error: error instanceof DraftError ? error.message : 'The draft tool failed unexpectedly.' };
  }
  return JSON.stringify(result);
}

/** Describes the chat's drafts for the system prompt, keeping the prompt bounded. */
export function describeDrafts(drafts) {
  if (!drafts.length) return 'There are no email drafts in this conversation yet.';
  const lines = ['Email drafts in this conversation, as of this message (the user may have edited them):'];
  for (const draft of drafts.slice(-10)) {
    const body = draft.body.length > 8000 ? `${draft.body.slice(0, 8000)}\n[truncated]` : draft.body;
    lines.push([
      `- draft_id: ${draft.id} (${draft.status === 'sent' ? 'already sent; cannot change' : 'unsent'})`,
      `  to: ${draft.to}`,
      ...(draft.cc ? [`  cc: ${draft.cc}`] : []),
      `  subject: ${draft.subject}`,
      ...(draft.replyToMessageId ? [`  replies to Gmail message: ${draft.replyToMessageId}`] : []),
      '  body:',
      '  """',
      body,
      '  """',
    ].join('\n'));
  }
  return lines.join('\n');
}
