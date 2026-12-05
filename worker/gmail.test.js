import test from 'node:test';
import assert from 'node:assert/strict';
import { executeGmailTool, GMAIL_TOOLS, GmailToolError, sendEmail, toolStatus } from './gmail.js';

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

test('exports search, read, and send-to-self tools with useful statuses', () => {
  assert.deepEqual(GMAIL_TOOLS.map((tool) => tool.function.name), ['gmail_search', 'gmail_read', 'send_email_to_self']);
  assert.ok(GMAIL_TOOLS.every((tool) => tool.type === 'function'));
  assert.equal(toolStatus('gmail_search'), 'Searching Gmail…');
  assert.equal(toolStatus('gmail_read'), 'Reading email…');
  assert.equal(toolStatus('send_email_to_self'), 'Emailing you…');
  assert.equal(toolStatus('gmail_send'), 'Using Gmail…');
});

test('send_email_to_self takes no recipient argument', () => {
  const tool = GMAIL_TOOLS.find((candidate) => candidate.function.name === 'send_email_to_self');
  assert.deepEqual(Object.keys(tool.function.parameters.properties), ['subject', 'body']);
  assert.equal(tool.function.parameters.additionalProperties, false);
});

test("send_email_to_self sends only to the account's own address", async (t) => {
  const calls = mockFetch(t, (call) => (call.init.method === 'GET'
    ? jsonResponse({ emailAddress: 'Alex@Example.com' })
    : jsonResponse({ id: 'sent-1', threadId: 'thread-1' })));
  const output = JSON.parse(await executeGmailTool(
    'send_email_to_self',
    JSON.stringify({ subject: 'Daily digest', body: 'Hello me', to: 'someone@else.com' }),
    TOKEN,
    { ownerEmail: 'alex@example.com' },
  ));

  assert.deepEqual(output, { sent: true, to: 'Alex@Example.com', subject: 'Daily digest', id: 'sent-1', threadId: 'thread-1' });
  assert.equal(new URL(calls[0].url).pathname, '/gmail/v1/users/me/profile');
  assert.equal(new URL(calls[1].url).pathname, '/gmail/v1/users/me/messages/send');
  const mime = decodeBase64Url(JSON.parse(calls[1].init.body).raw);
  assert.match(mime, /^To: Alex@Example\.com\r\n/);
  assert.doesNotMatch(mime, /someone@else\.com/);
  assert.doesNotMatch(mime, /^Cc:/m);
});

test('send_email_to_self refuses when the Gmail account is not the chat owner', async (t) => {
  for (const ownerEmail of ['other@example.com', '', undefined]) {
    const calls = mockFetch(t, () => jsonResponse({ emailAddress: 'alex@example.com' }));
    const output = JSON.parse(await executeGmailTool(
      'send_email_to_self', JSON.stringify({ subject: 'Hi', body: 'Body' }), TOKEN, { ownerEmail },
    ));
    assert.match(output.error, /nothing was sent/);
    assert.ok(calls.every((call) => !call.url.includes('/messages/send')));
    t.mock.restoreAll();
  }
});

test('send_email_to_self validates subject and body before calling Gmail', async (t) => {
  const calls = mockFetch(t, () => jsonResponse({ emailAddress: 'alex@example.com' }));
  for (const args of [{ subject: 'Hi', body: '  ' }, { subject: 'Line\nbreak', body: 'Body' }, { body: 'Body' }]) {
    const output = JSON.parse(await executeGmailTool(
      'send_email_to_self', JSON.stringify(args), TOKEN, { ownerEmail: 'alex@example.com' },
    ));
    assert.ok(output.error);
  }
  assert.equal(calls.length, 0);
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

test('gmail_search defaults to 20 results, caps at 50, and keeps result order', async (t) => {
  const calls = mockFetch(t, ({ url }) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith('/messages')) {
      const count = Number(parsed.searchParams.get('maxResults'));
      return jsonResponse({ messages: Array.from({ length: count }, (_, index) => ({ id: `m${index}` })) });
    }
    const id = parsed.pathname.split('/messages/')[1];
    return jsonResponse({ id, threadId: 't', payload: messagePayload({ Subject: id }) });
  });

  const byDefault = JSON.parse(await executeGmailTool('gmail_search', '{"query":"x"}', TOKEN));
  assert.equal(new URL(calls[0].url).searchParams.get('maxResults'), '20');
  assert.equal(byDefault.messages.length, 20);

  calls.length = 0;
  const capped = JSON.parse(await executeGmailTool('gmail_search', '{"query":"x","max_results":500}', TOKEN));
  assert.equal(new URL(calls[0].url).searchParams.get('maxResults'), '50');
  assert.deepEqual(capped.messages.map((message) => message.subject), Array.from({ length: 50 }, (_, index) => `m${index}`));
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

test('sendEmail sends UTF-8-safe raw MIME', async (t) => {
  const calls = mockFetch(t, () => jsonResponse({ id: 'sent-1', threadId: 'thread-1' }));
  const subject = 'Réunion 🍱';
  const body = 'First line café ☕\nSecond line';
  const output = await sendEmail(TOKEN, { to: 'person@example.com', cc: 'copy@example.com', subject, body });

  assert.deepEqual(output, { id: 'sent-1', threadId: 'thread-1' });
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).pathname, '/gmail/v1/users/me/messages/send');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${TOKEN}`);

  const requestBody = JSON.parse(calls[0].init.body);
  assert.equal(requestBody.threadId, undefined);
  const raw = decodeBase64Url(requestBody.raw);
  assert.ok(raw.startsWith('To: person@example.com\r\n'));
  assert.ok(raw.includes(`Subject: =?UTF-8?B?${bytesToBase64(subject)}?=\r\n`));
  assert.ok(raw.includes('Cc: copy@example.com\r\n'));
  assert.ok(raw.includes('Content-Type: text/plain; charset="utf-8"\r\n'));
  const encodedBody = raw.split('\r\n\r\n')[1].replace(/\r\n/g, '');
  assert.equal(decoder.decode(Uint8Array.from(atob(encodedBody), (character) => character.charCodeAt(0))), body);
});

test('sendEmail threads replies onto the original message', async (t) => {
  const calls = mockFetch(t, (call) => {
    if (call.init.method === 'GET') {
      return jsonResponse({
        id: 'original',
        threadId: 'thread-9',
        payload: messagePayload({ 'Message-ID': '<b@example.com>', References: '<a@example.com>' }),
      });
    }
    return jsonResponse({ id: 'sent-2', threadId: 'thread-9' });
  });
  await sendEmail(TOKEN, { to: 'person@example.com', subject: 'Re: Lunch', body: 'Sounds good', replyToMessageId: 'original' });

  assert.equal(new URL(calls[0].url).pathname, '/gmail/v1/users/me/messages/original');
  const requestBody = JSON.parse(calls[1].init.body);
  assert.equal(requestBody.threadId, 'thread-9');
  const raw = decodeBase64Url(requestBody.raw);
  assert.ok(raw.includes('In-Reply-To: <b@example.com>\r\n'));
  assert.ok(raw.includes('References: <a@example.com> <b@example.com>\r\n'));
});

test('header injection and malformed tool calls fail without a request', async (t) => {
  const calls = mockFetch(t, () => { throw new Error('fetch should not be called'); });
  const invalidEmails = [
    { to: 'person@example.com\nBcc: victim@example.com', subject: 'Subject', body: 'Body' },
    { to: 'person@example.com', subject: 'Subject\r\nBcc: victim@example.com', body: 'Body' },
    { to: 'person@example.com', cc: 'copy@example.com\nBcc: victim@example.com', subject: 'Subject', body: 'Body' },
  ];
  for (const email of invalidEmails) {
    await assert.rejects(sendEmail(TOKEN, email), (error) => (
      error instanceof GmailToolError && /cannot contain line breaks/.test(error.message)
    ));
  }
  assert.match(JSON.parse(await executeGmailTool('gmail_create_draft', '{}', TOKEN)).error, /Unknown tool/);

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
