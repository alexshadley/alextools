// Chat titles. A chat's first message gives it a truncated placeholder title right away; the
// client then asks for a generated one in a separate request so the agent run isn't delayed.

const TITLE_MODEL = 'deepseek-ai/DeepSeek-V4.1-Flash';
// The sidebar row fits about 34 characters of the serif title on the narrowest (mobile) sidebar.
export const MAX_TITLE_LENGTH = 32;
const PROMPT = `Write a title for a chat that begins with the user's message below.
The title appears in a narrow sidebar, so it must be at most ${MAX_TITLE_LENGTH} characters,
ideally 2 to 5 words. Use sentence case, describe the topic or task, and leave out quotes,
emoji, and ending punctuation. Reply with the title only.`;

/** The placeholder title a chat gets from its first message until a generated one arrives. */
export function placeholderTitle(message) {
  const title = message.replace(/\s+/g, ' ').trim();
  return title.length > 56 ? `${title.slice(0, 55)}…` : title;
}

/** Cleans a model's reply into a title that fits the sidebar, or null if nothing usable is left. */
export function cleanTitle(text) {
  let title = String(text ?? '').split('\n').map((line) => line.trim()).find(Boolean) ?? '';
  title = title.replace(/^(title:\s*)/i, '').replace(/^["'“”‘’*_`#\s]+|["'“”‘’*_`\s]+$/g, '')
    .replace(/[.!?;:,]+$/, '').replace(/\s+/g, ' ').trim();
  if (title.length > MAX_TITLE_LENGTH) {
    const cut = title.slice(0, MAX_TITLE_LENGTH + 1);
    const space = cut.lastIndexOf(' ');
    title = (space > 8 ? cut.slice(0, space) : cut.slice(0, MAX_TITLE_LENGTH)).replace(/[\s.,;:–—-]+$/, '');
  }
  return title || null;
}

async function generateTitle(env, message) {
  const response = await fetch('https://api.deepinfra.com/v1/openai/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.DEEPINFRA_API_KEY}` },
    body: JSON.stringify({
      model: TITLE_MODEL,
      messages: [
        { role: 'system', content: PROMPT },
        { role: 'user', content: message.slice(0, 4000) },
      ],
      reasoning_effort: 'low',
      max_tokens: 1024,
      temperature: 0.6,
    }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Title model returned HTTP ${response.status}`);
  }
  const data = await response.json();
  return cleanTitle(data.choices?.[0]?.message?.content);
}

/**
 * Replaces a chat's placeholder title with a generated one. Returns the chat's title, unchanged
 * if it already has a generated or job title, or null if the chat isn't found.
 */
export async function titleChat(env, chatId, email) {
  const row = await env.DB.prepare(
    'SELECT title, turns FROM chats WHERE id = ? AND user_email = ?',
  ).bind(chatId, email).first();
  if (!row) return null;
  let turns = [];
  try {
    turns = JSON.parse(row.turns);
  } catch {
    // Treated as a chat with no messages.
  }
  const first = Array.isArray(turns) ? turns.find((turn) => turn.role === 'user') : null;
  if (!first || row.title !== placeholderTitle(first.content)) return row.title;

  const title = await generateTitle(env, first.content);
  if (!title) return row.title;
  // Only replace the placeholder, in case the title changed while the model was writing.
  const result = await env.DB.prepare(`
    UPDATE chats SET title = ?, version = version + 1
    WHERE id = ? AND user_email = ? AND title = ?
  `).bind(title, chatId, email, row.title).run();
  if (result.meta.changes) return title;
  const current = await env.DB.prepare('SELECT title FROM chats WHERE id = ?').bind(chatId).first();
  return current?.title ?? row.title;
}
