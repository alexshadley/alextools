import test from 'node:test';
import assert from 'node:assert/strict';
import { executeGmailTool, GMAIL_TOOLS, toolStatus } from './gmail.js';

const TOKEN = 'test-google-access-token';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64(value) {
  const bytes = typeof value === 'string' ? encoder.encode(value) : value;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function gmailBase64(value) {
  return bytesToBase64(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(value) {
  const standard = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(standard + '='.repeat((-standard.length % 4 + 4) % 4));
  return decoder.decode(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockFetch(t, handler) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const call = { url: String(url), init };
    calls.push(call);
    return handler(call, calls.length);
  });
  t.after(() => t.mock.restoreAll());
  return calls;
}

function messagePayload(headers) {
  return {
    headers: Object.entries(headers).map(([name, value]) => ({ name, value })),
  };
}

test('exports only search, read, and draft tools with useful statuses', () => {
  assert.deepEqual(GMAIL_TOOLS.map((tool) => tool.function.name), [
    'gmail_search', 'gmail_read', 'gmail_create_draft',
  ]);
  assert.ok(GMAIL_TOOLS.every((tool) => tool.type === 'function'));
  assert.equal(toolStatus('gmail_search'), 'Searching Gmail…');
  assert.equal(toolStatus('gmail_read'), 'Reading email…');
  assert.equal(toolStatus('gmail_create_draft'), 'Creating Gmail draft…');
  assert.equal(toolStatus('gmail_send'), 'Using Gmail…');
});

test('gmail_search fetches concise metadata for each result', async (t) => {
  const messages = {
    'message/one': {
      id: 'message/one',
      threadId: 'thread-1',
      snippet: 'First snippet',
      payload: messagePayload({
        From: 'Alice Example <alice@example.com>',
        Subject: 'First subject',
        Date: 'Tue, 01 Dec 2026 10:00:00 +0000',
      }),
    },
    'message two': {
      id: 'message two',
      threadId: 'thread-2',
      snippet: 'Second snippet',
      payload: messagePayload({
        from: 'Bob <bob@example.com>',
        subject: 'Second subject',
        date: 'Wed, 02 Dec 2026 11:00:00 +0000',
      }),
    },
  };
  const calls = mockFetch(t, ({ url }) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith('/messages')) {
      return jsonResponse({ messages: Object.keys(messages).map((id) => ({ id })) });
    }
    const id = decodeURIComponent(parsed.pathname.split('/messages/')[1]);
    return jsonResponse(messages[id]);
  });

  const output = JSON.parse(await executeGmailTool('gmail_search', JSON.stringify({
    query: 'from:alice OR from:bob', max_results: 2,
  }), TOKEN));

  assert.deepEqual(output, {
    messages: [
      {
        id: 'message/one', threadId: 'thread-1', from: 'Alice Example <alice@example.com>',
        subject: 'First subject', date: 'Tue, 01 Dec 2026 10:00:00 +0000', snippet: 'First snippet',
      },
      {
        id: 'message two', threadId: 'thread-2', from: 'Bob <bob@example.com>',
        subject: 'Second subject', date: 'Wed, 02 Dec 2026 11:00:00 +0000', snippet: 'Second snippet',
      },
    ],
  });
  assert.equal(calls.length, 3);
  const listUrl = new URL(calls[0].url);
  assert.equal(listUrl.searchParams.get('q'), 'from:alice OR from:bob');
  assert.equal(listUrl.searchParams.get('maxResults'), '2');
  for (const call of calls.slice(1)) {
    const url = new URL(call.url);
    assert.equal(url.searchParams.get('format'), 'metadata');
    assert.deepEqual(url.searchParams.getAll('metadataHeaders'), ['From', 'Subject', 'Date']);
  }
  for (const call of calls) {
    assert.equal(call.init.method, 'GET');
    assert.deepEqual(call.init.headers, { Authorization: `Bearer ${TOKEN}` });
    assert.ok(!call.url.includes(TOKEN));
  }
});

test('gmail_read decodes nested plain MIME parts and skips attachments', async (t) => {
  const calls = mockFetch(t, () => jsonResponse({
    id: 'nested-message',
    threadId: 'nested-thread',
    payload: {
      mimeType: 'multipart/mixed',
      ...messagePayload({
        From: 'sender@example.com', To: 'owner@example.com', Subject: 'Nested', Date: 'Yesterday',
      }),
      parts: [
        {
          mimeType: 'multipart/alternative',
          parts: [
            { mimeType: 'text/plain', body: { data: gmailBase64('Hello, café 🌍') } },
            { mimeType: 'text/html', body: { data: gmailBase64('<p>HTML is only a fallback</p>') } },
          ],
        },
        {
          mimeType: 'text/plain', filename: 'attachment.txt',
          body: { data: gmailBase64('This attachment must not appear') },
        },
        {
          mimeType: 'multipart/related',
          parts: [{ mimeType: 'text/plain', body: { data: gmailBase64('Second part') } }],
        },
      ],
    },
  }));

  const output = JSON.parse(await executeGmailTool('gmail_read', JSON.stringify({
    message_id: 'nested/message',
  }), TOKEN));

  assert.equal(output.id, 'nested-message');
  assert.equal(output.threadId, 'nested-thread');
  assert.equal(output.from, 'sender@example.com');
  assert.equal(output.to, 'owner@example.com');
  assert.equal(output.subject, 'Nested');
  assert.equal(output.date, 'Yesterday');
  assert.equal(output.format, 'plain');
  assert.equal(output.content, 'Hello, café 🌍\n\nSecond part');
  assert.equal(output.truncated, false);
  assert.ok(!output.content.includes('attachment'));
  assert.ok(calls[0].url.includes('/messages/nested%2Fmessage?'));
  assert.equal(new URL(calls[0].url).searchParams.get('format'), 'full');
});

test('gmail_read strips HTML and bounds long content', async (t) => {
  mockFetch(t, () => jsonResponse({
    id: 'html-message',
    payload: {
      mimeType: 'text/html',
      body: {
        data: gmailBase64(`<style>hidden</style><p>Hello &amp; goodbye</p><div>${'x'.repeat(24_100)}</div>`),
      },
    },
  }));
  const output = JSON.parse(await executeGmailTool('gmail_read', '{"message_id":"html-message"}', TOKEN));
  assert.equal(output.format, 'html');
  assert.match(output.content, /^Hello & goodbye\n+xxx/);
  assert.ok(!output.content.includes('hidden'));
  assert.equal(output.truncated, true);
  assert.ok(output.content.length <= 24_000);
});

test('gmail_create_draft sends UTF-8-safe raw MIME and never sends email', async (t) => {
  const calls = mockFetch(t, () => jsonResponse({ id: 'draft-1', message: { id: 'message-1' } }));
  const subject = 'Réunion 🍱';
  const body = 'First line café ☕\nSecond line';
  const output = JSON.parse(await executeGmailTool('gmail_create_draft', JSON.stringify({
    to: 'person@example.com', cc: 'copy@example.com', subject, body,
  }), TOKEN));

  assert.deepEqual(output, {
    created: true,
    draftId: 'draft-1',
    messageId: 'message-1',
    note: 'Draft created successfully; no email was sent.',
  });
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).pathname, '/gmail/v1/users/me/drafts');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');

  const requestBody = JSON.parse(calls[0].init.body);
  const raw = decodeBase64Url(requestBody.message.raw);
  assert.ok(raw.startsWith('To: person@example.com\r\n'));
  assert.ok(raw.includes(`Subject: =?UTF-8?B?${bytesToBase64(subject)}?=\r\n`));
  assert.ok(raw.includes('Cc: copy@example.com\r\n'));
  assert.ok(raw.includes('Content-Type: text/plain; charset="utf-8"\r\n'));
  const encodedBody = raw.split('\r\n\r\n')[1].replace(/\r\n/g, '');
  assert.equal(decoder.decode(Uint8Array.from(atob(encodedBody), (character) => character.charCodeAt(0))), body);
});

test('draft header injection and malformed tool calls fail without a request', async (t) => {
  const calls = mockFetch(t, () => { throw new Error('fetch should not be called'); });
  const invalidDrafts = [
    { to: 'person@example.com\nBcc: victim@example.com', subject: 'Subject', body: 'Body' },
    { to: 'person@example.com', subject: 'Subject\r\nBcc: victim@example.com', body: 'Body' },
    { to: 'person@example.com', cc: 'copy@example.com\nBcc: victim@example.com', subject: 'Subject', body: 'Body' },
  ];
  for (const args of invalidDrafts) {
    const output = JSON.parse(await executeGmailTool('gmail_create_draft', JSON.stringify(args), TOKEN));
    assert.match(output.error, /cannot contain line breaks/);
    assert.ok(!JSON.stringify(output).includes('victim@example.com'));
  }

  assert.match(JSON.parse(await executeGmailTool('gmail_read', '{bad json', TOKEN)).error, /valid JSON/);
  assert.match(JSON.parse(await executeGmailTool('gmail_read', '[]', TOKEN)).error, /JSON object/);
  assert.match(JSON.parse(await executeGmailTool('gmail_search', '{"query":"x","max_results":true}', TOKEN)).error, /integer/);
  const unknown = JSON.parse(await executeGmailTool(`unknown-${TOKEN}`, '{}', TOKEN));
  assert.match(unknown.error, /Unknown tool/);
  assert.ok(!JSON.stringify(unknown).includes(TOKEN));
  assert.equal(calls.length, 0);
});

test('Gmail HTTP and network errors return safe JSON error results', async (t) => {
  let behavior;
  mockFetch(t, () => {
    if (behavior === 'network') throw new Error(`Sensitive failure: ${TOKEN}`);
    return jsonResponse({ error: { message: `Sensitive provider detail: ${TOKEN}` } }, behavior);
  });
  const cases = [
    [401, /invalid or expired/],
    [403, /denied|scope/],
    [404, /not found/],
    [429, /rate limit/],
    [500, /HTTP 500/],
  ];
  for (const [status, expected] of cases) {
    behavior = status;
    const serialized = await executeGmailTool('gmail_read', '{"message_id":"message-id"}', TOKEN);
    const output = JSON.parse(serialized);
    assert.match(output.error, expected);
    assert.ok(!serialized.includes(TOKEN));
    assert.ok(!serialized.includes('Sensitive provider detail'));
  }

  behavior = 'network';
  const serialized = await executeGmailTool('gmail_read', '{"message_id":"message-id"}', TOKEN);
  assert.match(JSON.parse(serialized).error, /could not be reached/);
  assert.ok(!serialized.includes(TOKEN));
});
