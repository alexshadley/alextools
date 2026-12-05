const GMAIL_BASE_URL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const MAX_READ_CHARACTERS = 24_000;
const SEARCH_DEFAULT_RESULTS = 20;
const SEARCH_MAX_RESULTS = 50;
// Metadata lookups run in small batches to stay fast without tripping Gmail's per-user rate limit.
const SEARCH_CONCURRENCY = 10;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

export const GMAIL_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'gmail_search',
      description: "Search the user's Gmail and return concise message metadata.",
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'A Gmail search query, using normal Gmail search syntax.',
          },
          max_results: {
            type: 'integer',
            minimum: 1,
            maximum: SEARCH_MAX_RESULTS,
            default: SEARCH_DEFAULT_RESULTS,
            description: `Maximum number of messages to return (default ${SEARCH_DEFAULT_RESULTS}, at most ${SEARCH_MAX_RESULTS}).`,
          },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'gmail_read',
      description: 'Read one Gmail message as plain text or HTML stripped to text.',
      parameters: {
        type: 'object',
        properties: {
          message_id: {
            type: 'string',
            description: 'The Gmail message ID returned by gmail_search.',
          },
        },
        required: ['message_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'send_email_to_self',
      description: "Send a plain-text email to the user's own Gmail address, for example a summary, reminder, or report they asked to receive. The recipient is always the user's own account and cannot be changed. To email anyone else, create a draft instead.",
      parameters: {
        type: 'object',
        properties: {
          subject: { type: 'string', description: 'Subject line.' },
          body: { type: 'string', description: 'Plain-text body.' },
        },
        required: ['subject', 'body'],
        additionalProperties: false,
      },
    },
  },
];

export const SEND_TO_SELF_TOOL = 'send_email_to_self';
const SEND_MAX_SUBJECT = 998;
const SEND_MAX_BODY = 200_000;

const TOOL_STATUSES = {
  gmail_search: 'Searching Gmail…',
  gmail_read: 'Reading email…',
  send_email_to_self: 'Emailing you…',
};

export function toolStatus(name) {
  return TOOL_STATUSES[name] || 'Using Gmail…';
}

export class GmailToolError extends Error {}

function headerMap(payload) {
  const headers = {};
  if (!payload || !Array.isArray(payload.headers)) return headers;
  for (const header of payload.headers) {
    if (!header || typeof header.name !== 'string') continue;
    headers[header.name.toLowerCase()] = typeof header.value === 'string' ? header.value : '';
  }
  return headers;
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 32_768) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 32_768));
  }
  return btoa(binary);
}

function base64UrlEncode(value) {
  return bytesToBase64(typeof value === 'string' ? encoder.encode(value) : value)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function decodeGmailBody(data) {
  if (typeof data !== 'string' || !data) return '';
  try {
    const standard = data.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(standard + '='.repeat((-standard.length % 4 + 4) % 4));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return decoder.decode(bytes);
  } catch {
    return '';
  }
}

function collectTextParts(payload, plainParts, htmlParts) {
  if (!payload || typeof payload !== 'object') return;
  const headers = headerMap(payload);
  const disposition = (headers['content-disposition'] || '').toLowerCase();
  if (payload.filename || disposition.startsWith('attachment')) return;

  const mimeType = typeof payload.mimeType === 'string' ? payload.mimeType.toLowerCase() : '';
  let data = payload.body && typeof payload.body === 'object' ? payload.body.data : '';
  // Some API-shaped fixtures and responses wrap body data in another data property.
  if (data && typeof data === 'object') data = data.data;
  if (mimeType === 'text/plain') {
    const text = decodeGmailBody(data);
    if (text) plainParts.push(text);
  } else if (mimeType === 'text/html') {
    const text = decodeGmailBody(data);
    if (text) htmlParts.push(text);
  }

  if (Array.isArray(payload.parts)) {
    for (const part of payload.parts) collectTextParts(part, plainParts, htmlParts);
  }
}

const NAMED_ENTITIES = {
  amp: '&',
  apos: "'",
  copy: '©',
  gt: '>',
  hellip: '…',
  laquo: '«',
  ldquo: '“',
  lsquo: '‘',
  lt: '<',
  mdash: '—',
  nbsp: ' ',
  ndash: '–',
  quot: '"',
  raquo: '»',
  rdquo: '”',
  reg: '®',
  rsquo: '’',
};

function decodeHtmlEntities(value) {
  return value.replace(/&(#(?:x[0-9a-f]+|[0-9]+)|[a-z][a-z0-9]+);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const hexadecimal = entity[1].toLowerCase() === 'x';
      const digits = entity.slice(hexadecimal ? 2 : 1);
      const codePoint = Number.parseInt(digits, hexadecimal ? 16 : 10);
      if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10ffff
        || (codePoint >= 0xd800 && codePoint <= 0xdfff)) return '\ufffd';
      return String.fromCodePoint(codePoint);
    }
    return NAMED_ENTITIES[entity] ?? NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

const BREAK_TAGS = 'address|article|blockquote|br|div|footer|h[1-6]|header|hr|li|main|p|pre|section|table|t[dh]|tr';
const BREAK_TAG_PATTERN = new RegExp(`</?(?:${BREAK_TAGS})\\b[^>]*>`, 'gi');

function htmlToText(html) {
  const withoutNonContent = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|template|head)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '');
  const text = decodeHtmlEntities(
    withoutNonContent.replace(BREAK_TAG_PATTERN, '\n').replace(/<[^>]*>/g, ''),
  ).replace(/\r\n?/g, '\n');
  const lines = text.split('\n').map((line) => line.replace(/[\t\f\v \u00a0]+/g, ' ').trim());
  const cleaned = [];
  for (const line of lines) {
    if (line) cleaned.push(line);
    else if (cleaned.length && cleaned.at(-1)) cleaned.push('');
  }
  return cleaned.join('\n').trim();
}

function messageContent(payload) {
  const plainParts = [];
  const htmlParts = [];
  collectTextParts(payload, plainParts, htmlParts);
  if (plainParts.length) {
    return {
      content: plainParts.join('\n\n').replace(/\r\n?/g, '\n').trim(),
      format: 'plain',
    };
  }
  if (htmlParts.length) return { content: htmlToText(htmlParts.join('\n')), format: 'html' };
  return { content: '', format: 'plain' };
}

function metadata(message) {
  const payload = message.payload && typeof message.payload === 'object' ? message.payload : {};
  const headers = headerMap(payload);
  return {
    id: typeof message.id === 'string' ? message.id : '',
    threadId: typeof message.threadId === 'string' ? message.threadId : '',
    from: headers.from || '',
    subject: headers.subject || '',
    date: headers.date || '',
    snippet: typeof message.snippet === 'string' ? message.snippet : '',
  };
}

async function gmailRequest(method, path, accessToken, { params, body } = {}) {
  if (typeof accessToken !== 'string' || !accessToken.trim() || /[\r\n]/.test(accessToken)) {
    throw new GmailToolError('Google authorization is unavailable. Reconnect Google and try again.');
  }

  const url = new URL(GMAIL_BASE_URL + path);
  if (params) url.search = params.toString();
  const headers = { Authorization: `Bearer ${accessToken}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(url.toString(), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new GmailToolError('Gmail could not be reached. Please try again.');
  }

  if (response.status === 401) {
    throw new GmailToolError('Google authorization is invalid or expired. Reconnect Google and try again.');
  }
  if (response.status === 403) {
    throw new GmailToolError('Gmail access was denied or a required Gmail scope is missing.');
  }
  if (response.status === 404) {
    throw new GmailToolError('The requested Gmail message was not found.');
  }
  if (response.status === 429) {
    throw new GmailToolError("Gmail's rate limit was reached. Please try again shortly.");
  }
  if (response.status < 200 || response.status >= 300) {
    throw new GmailToolError(`Gmail request failed with HTTP ${response.status}.`);
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new GmailToolError('Gmail returned an invalid response.');
  }
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new GmailToolError('Gmail returned an unexpected response.');
  }
  return result;
}

function messagePath(messageId) {
  try {
    return `/messages/${encodeURIComponent(messageId)}`;
  } catch {
    throw new GmailToolError('message_id must be a non-empty valid Gmail message ID.');
  }
}

async function search(args, accessToken) {
  const query = args.query;
  const requestedMaximum = args.max_results === undefined ? SEARCH_DEFAULT_RESULTS : args.max_results;
  if (typeof query !== 'string' || !query.trim() || query.length > 2000) {
    throw new GmailToolError('query must be a non-empty string of at most 2000 characters.');
  }
  if (!Number.isInteger(requestedMaximum)) {
    throw new GmailToolError(`max_results must be an integer from 1 to ${SEARCH_MAX_RESULTS}.`);
  }
  const maximum = Math.min(SEARCH_MAX_RESULTS, Math.max(1, requestedMaximum));
  const listParams = new URLSearchParams({ q: query, maxResults: String(maximum) });
  const result = await gmailRequest('GET', '/messages', accessToken, { params: listParams });
  if (!Array.isArray(result.messages)) return { messages: [] };

  const ids = result.messages.slice(0, maximum)
    .filter((reference) => reference && typeof reference.id === 'string' && reference.id)
    .map((reference) => reference.id);
  const metadataParams = new URLSearchParams({ format: 'metadata' });
  metadataParams.append('metadataHeaders', 'From');
  metadataParams.append('metadataHeaders', 'Subject');
  metadataParams.append('metadataHeaders', 'Date');
  const messages = [];
  for (let start = 0; start < ids.length; start += SEARCH_CONCURRENCY) {
    const batch = await Promise.all(ids.slice(start, start + SEARCH_CONCURRENCY).map((id) => (
      gmailRequest('GET', messagePath(id), accessToken, { params: metadataParams })
    )));
    messages.push(...batch.map(metadata));
  }
  return { messages };
}

async function read(args, accessToken) {
  const messageId = args.message_id;
  if (typeof messageId !== 'string' || !messageId.trim() || messageId.length > 512) {
    throw new GmailToolError('message_id must be a non-empty valid Gmail message ID.');
  }
  const params = new URLSearchParams({ format: 'full' });
  const message = await gmailRequest('GET', messagePath(messageId), accessToken, { params });
  const payload = message.payload && typeof message.payload === 'object' ? message.payload : {};
  const headers = headerMap(payload);
  const content = messageContent(payload);
  const truncated = content.content.length > MAX_READ_CHARACTERS;
  return {
    id: typeof message.id === 'string' ? message.id : messageId,
    threadId: typeof message.threadId === 'string' ? message.threadId : '',
    from: headers.from || '',
    to: headers.to || '',
    subject: headers.subject || '',
    date: headers.date || '',
    format: content.format,
    content: truncated ? content.content.slice(0, MAX_READ_CHARACTERS).trimEnd() : content.content,
    truncated,
  };
}

function encodeSubject(subject) {
  // Short printable ASCII needs no encoding. Other subjects use adjacent RFC 2047
  // encoded words, which can be folded without adding spaces to the decoded subject.
  if (/^[\x20-\x7e]*$/.test(subject) && subject.length <= 60) return subject;
  const chunks = [];
  let chunk = '';
  let chunkBytes = 0;
  for (const character of subject) {
    const size = encoder.encode(character).length;
    if (chunk && chunkBytes + size > 45) {
      chunks.push(chunk);
      chunk = '';
      chunkBytes = 0;
    }
    chunk += character;
    chunkBytes += size;
  }
  if (chunk) chunks.push(chunk);
  return chunks.map((value) => `=?UTF-8?B?${bytesToBase64(encoder.encode(value))}?=`).join('\r\n ');
}

function rawMime(to, subject, body, cc, extraHeaders = {}) {
  const headers = [
    `To: ${to}`,
    `Subject: ${encodeSubject(subject)}`,
  ];
  if (cc) headers.push(`Cc: ${cc}`);
  for (const [name, value] of Object.entries(extraHeaders)) headers.push(`${name}: ${value}`);
  headers.push(
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="utf-8"',
    'Content-Transfer-Encoding: base64',
  );
  const encodedBody = bytesToBase64(encoder.encode(body));
  const foldedBody = encodedBody.match(/.{1,76}/g)?.join('\r\n') || '';
  return `${headers.join('\r\n')}\r\n\r\n${foldedBody}`;
}

function singleLine(value) {
  return typeof value === 'string' ? value.replace(/[\r\n]+/g, ' ').trim() : '';
}

/**
 * Sends a plain-text email. With replyToMessageId, the email joins that message's thread.
 * Throws GmailToolError with a user-safe message on failure.
 */
export async function sendEmail(accessToken, { to, cc = '', subject, body, replyToMessageId }) {
  for (const [name, value] of [['to', to], ['cc', cc], ['subject', subject], ['body', body]]) {
    if (typeof value !== 'string') throw new GmailToolError(`${name} must be a string.`);
  }
  if (!to.trim()) throw new GmailToolError('Add at least one recipient.');
  if ([to, subject, cc].some((value) => /[\r\n]/.test(value))) {
    throw new GmailToolError('Recipients and subject cannot contain line breaks.');
  }

  const headers = {};
  let threadId;
  if (replyToMessageId) {
    const params = new URLSearchParams({ format: 'metadata' });
    params.append('metadataHeaders', 'Message-ID');
    params.append('metadataHeaders', 'References');
    const original = await gmailRequest('GET', messagePath(replyToMessageId), accessToken, { params });
    const originalHeaders = headerMap(original.payload);
    const messageId = singleLine(originalHeaders['message-id']);
    if (messageId) {
      headers['In-Reply-To'] = messageId;
      headers.References = [singleLine(originalHeaders.references), messageId].filter(Boolean).join(' ');
    }
    if (typeof original.threadId === 'string' && original.threadId) threadId = original.threadId;
  }

  const raw = base64UrlEncode(rawMime(to, subject, body, cc, headers));
  const result = await gmailRequest('POST', '/messages/send', accessToken, {
    body: threadId ? { raw, threadId } : { raw },
  });
  return {
    id: typeof result.id === 'string' ? result.id : '',
    threadId: typeof result.threadId === 'string' ? result.threadId : '',
  };
}

/**
 * Sends an email whose only recipient is the Google account the token belongs to. The
 * address comes from Gmail's profile, never from the model, and must match the chat owner.
 */
async function sendToSelf(args, accessToken, ownerEmail) {
  const { subject, body } = args;
  if (typeof subject !== 'string' || subject.length > SEND_MAX_SUBJECT || /[\r\n]/.test(subject)) {
    throw new GmailToolError(`subject must be a single-line string of at most ${SEND_MAX_SUBJECT} characters.`);
  }
  if (typeof body !== 'string' || !body.trim() || body.length > SEND_MAX_BODY) {
    throw new GmailToolError('body must be a non-empty string.');
  }
  const profile = await gmailRequest('GET', '/profile', accessToken);
  const address = typeof profile.emailAddress === 'string' ? profile.emailAddress.trim() : '';
  if (!address || /[\s,;<>"]/.test(address)) {
    throw new GmailToolError("Gmail did not report the user's email address, so nothing was sent.");
  }
  if (typeof ownerEmail !== 'string' || address.toLowerCase() !== ownerEmail.trim().toLowerCase()) {
    throw new GmailToolError("The connected Gmail account is not this chat's owner, so nothing was sent.");
  }
  const sent = await sendEmail(accessToken, { to: address, subject, body });
  return { sent: true, to: address, subject, id: sent.id, threadId: sent.threadId };
}

function unknownTool(name, accessToken) {
  let label = typeof name === 'string' ? name : String(name);
  if (typeof accessToken === 'string' && accessToken) {
    label = label.split(accessToken).join('[redacted]');
  }
  return { error: `Unknown tool: ${label}` };
}

/** `ownerEmail` is the chat owner's address; send_email_to_self only sends there. */
export async function executeGmailTool(name, argumentsJson, accessToken, { ownerEmail } = {}) {
  let result;
  try {
    let args;
    try {
      args = JSON.parse(argumentsJson || '{}');
    } catch {
      throw new GmailToolError('Tool arguments were not valid JSON.');
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      throw new GmailToolError('Tool arguments must be a JSON object.');
    }

    if (name === 'gmail_search') result = await search(args, accessToken);
    else if (name === 'gmail_read') result = await read(args, accessToken);
    else if (name === SEND_TO_SELF_TOOL) result = await sendToSelf(args, accessToken, ownerEmail);
    else result = unknownTool(name, accessToken);
  } catch (error) {
    result = error instanceof GmailToolError
      ? { error: error.message }
      : { error: 'The Gmail tool failed unexpectedly. Please try again.' };
  }
  return JSON.stringify(result);
}
