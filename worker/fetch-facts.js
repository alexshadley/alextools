// Facts Fetch knows about its user. Every run's system prompt lists the active facts, the agent
// records new ones it infers (usually from Gmail), and the user can edit, delete, and restore
// them. Deletes are soft: deleted_at hides a fact until it is restored.

const MAX_FACT_LENGTH = 500;
const MAX_PROMPT_FACTS = 300;

export const FACT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'facts_record',
      description: 'Save a new durable fact about the user to the facts list shown in every future conversation.',
      parameters: {
        type: 'object',
        properties: {
          fact: {
            type: 'string',
            description: 'One short, self-contained fact, e.g. "Lives at 12 Main St, Brooklyn, NY 11201".',
          },
        },
        required: ['fact'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'facts_update',
      description: 'Replace the text of an existing fact that is wrong, outdated, or incomplete.',
      parameters: {
        type: 'object',
        properties: {
          fact_id: { type: 'string', description: 'The id of the fact, as shown in the facts list.' },
          fact: { type: 'string', description: 'The corrected fact.' },
        },
        required: ['fact_id', 'fact'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'facts_delete',
      description: 'Delete a fact that is wrong or no longer true. The user can restore deleted facts.',
      parameters: {
        type: 'object',
        properties: {
          fact_id: { type: 'string', description: 'The id of the fact, as shown in the facts list.' },
        },
        required: ['fact_id'],
        additionalProperties: false,
      },
    },
  },
];

export const FACT_TOOL_STATUSES = {
  facts_record: 'Saving a fact…',
  facts_update: 'Updating a fact…',
  facts_delete: 'Deleting a fact…',
};

export class FactError extends Error {}

export function factFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    content: row.content,
    source: row.source,
    chatId: row.chat_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

export function cleanFact(value) {
  if (typeof value !== 'string') throw new FactError('fact must be a string.');
  const content = value.replace(/\s+/g, ' ').trim();
  if (!content) throw new FactError('fact must not be empty.');
  if (content.length > MAX_FACT_LENGTH) {
    throw new FactError(`fact must be at most ${MAX_FACT_LENGTH} characters.`);
  }
  return content;
}

/** Lists a user's facts, oldest first. Deleted facts are included only when asked for. */
export async function listFacts(env, email, { includeDeleted = false } = {}) {
  const { results } = await env.DB.prepare(`
    SELECT * FROM user_facts
    WHERE user_email = ? ${includeDeleted ? '' : 'AND deleted_at IS NULL'}
    ORDER BY created_at, id
  `).bind(email).all();
  return results.map(factFromRow);
}

export async function findFact(env, email, id) {
  const row = await env.DB.prepare('SELECT * FROM user_facts WHERE id = ? AND user_email = ?')
    .bind(id, email).first();
  return factFromRow(row);
}

/** Inserts a fact. A caller-chosen id makes retries (e.g. Workflow step replays) idempotent. */
export async function createFact(env, email, content, { id = crypto.randomUUID(), source = 'fetch', chatId = null } = {}) {
  const now = new Date().toISOString();
  await env.DB.prepare(`
    INSERT OR IGNORE INTO user_facts (id, user_email, content, source, chat_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(id, email, cleanFact(content), source, chatId, now, now).run();
  return findFact(env, email, id);
}

export async function updateFact(env, email, id, content) {
  const result = await env.DB.prepare(`
    UPDATE user_facts SET content = ?, updated_at = ?
    WHERE id = ? AND user_email = ? AND deleted_at IS NULL
  `).bind(cleanFact(content), new Date().toISOString(), id, email).run();
  return result.meta.changes ? findFact(env, email, id) : null;
}

/** Soft-deletes a fact. Deleting an already deleted fact keeps its original deleted_at. */
export async function deleteFact(env, email, id) {
  const now = new Date().toISOString();
  await env.DB.prepare(`
    UPDATE user_facts SET deleted_at = ?, updated_at = ?
    WHERE id = ? AND user_email = ? AND deleted_at IS NULL
  `).bind(now, now, id, email).run();
  return findFact(env, email, id);
}

export async function restoreFact(env, email, id) {
  await env.DB.prepare(`
    UPDATE user_facts SET deleted_at = NULL, updated_at = ?
    WHERE id = ? AND user_email = ? AND deleted_at IS NOT NULL
  `).bind(new Date().toISOString(), id, email).run();
  return findFact(env, email, id);
}

/** The system prompt section listing what Fetch knows about the user. */
export function factsPrompt(facts) {
  if (!facts.length) return 'Known facts about the user: none recorded yet.';
  const shown = facts.slice(-MAX_PROMPT_FACTS);
  return `Known facts about the user (id: fact):\n${shown.map((fact) => `- ${fact.id}: ${fact.content}`).join('\n')}`;
}

function parseArgs(argumentsJson) {
  let args;
  try {
    args = JSON.parse(argumentsJson || '{}');
  } catch {
    throw new FactError('Tool arguments were not valid JSON.');
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new FactError('Tool arguments must be a JSON object.');
  }
  return args;
}

function factId(args) {
  if (typeof args.fact_id !== 'string' || !args.fact_id.trim()) {
    throw new FactError('fact_id must be the id of a fact from the facts list.');
  }
  return args.fact_id.trim();
}

/**
 * Runs a facts tool for the user and returns its JSON result. `newFactId` names a recorded
 * fact so a retried call updates nothing instead of saving a duplicate.
 */
export async function executeFactTool(env, email, name, argumentsJson, { newFactId, chatId } = {}) {
  let result;
  try {
    const args = parseArgs(argumentsJson);
    if (name === 'facts_record') {
      const fact = await createFact(env, email, args.fact, { id: newFactId, source: 'fetch', chatId });
      result = { recorded: true, fact: { id: fact.id, content: fact.content } };
    } else if (name === 'facts_update') {
      const fact = await updateFact(env, email, factId(args), args.fact);
      if (!fact) throw new FactError('No active fact has that id.');
      result = { updated: true, fact: { id: fact.id, content: fact.content } };
    } else if (name === 'facts_delete') {
      const fact = await deleteFact(env, email, factId(args));
      if (!fact) throw new FactError('No fact has that id.');
      result = { deleted: true, id: fact.id, note: 'The user can restore this fact from the facts page.' };
    } else {
      result = { error: `Unknown tool: ${String(name)}` };
    }
  } catch (error) {
    result = error instanceof FactError
      ? { error: error.message }
      : { error: 'The facts tool failed unexpectedly. Please try again.' };
  }
  return JSON.stringify(result);
}
