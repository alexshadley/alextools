import assert from 'node:assert/strict';
import test from 'node:test';
import { executeWebTool } from './fetch-web.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
});

function webEnv({ search, markdown } = {}) {
  const calls = { search: [], browser: [] };
  return {
    calls,
    AI: {
      async websearch(request) {
        calls.search.push(request);
        return search ? search(request) : json({ items: [], metadata: {} });
      },
    },
    BROWSER: {
      async quickAction(action, options) {
        calls.browser.push({ action, options });
        return markdown ? markdown(options) : json({ success: true, result: '', meta: { status: 200, title: '' } });
      },
    },
  };
}

const run = async (env, name, args) => JSON.parse(await executeWebTool(env, name, JSON.stringify(args)));

test('web_search sends the query through the default gateway and trims results', async () => {
  const env = webEnv({
    search: () => json({
      items: [
        { title: 'Cloudflare &amp; friends', url: 'https://cloudflare.com/', description: `  Edge\n  network ${'x'.repeat(800)}` },
        { title: 'No URL' },
      ],
      metadata: { query: 'cloudflare' },
    }),
  });
  const result = await run(env, 'web_search', { query: '  cloudflare  ', count: 50 });
  assert.deepEqual(env.calls.search, [{ gatewayId: 'default', provider: 'linkup', query: 'cloudflare', limit: 10 }]);
  assert.equal(result.results[0].title, 'Cloudflare & friends');
  assert.equal(result.query, 'cloudflare');
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].url, 'https://cloudflare.com/');
  assert.ok(result.results[0].description.startsWith('Edge network x'));
  assert.equal(result.results[0].description.length, 601);
});

test('web_search defaults to five results and reports failures', async () => {
  const env = webEnv({ search: () => json({ errors: [{ message: 'Bad gateway id.' }] }, 400) });
  const result = await run(env, 'web_search', { query: 'weather' });
  assert.equal(env.calls.search[0].limit, 5);
  assert.equal(result.error, 'Web search failed (HTTP 400): Bad gateway id.');
  const unfunded = webEnv({ search: () => json({ errors: [{ message: 'Credit balance is zero.' }] }, 402) });
  assert.match((await run(unfunded, 'web_search', { query: 'a' })).error, /no credits or search provider key/);

  assert.equal((await run(env, 'web_search', { query: ' ' })).error, 'Provide a search query.');
  const limited = webEnv({ search: () => json({}, 429) });
  assert.match((await run(limited, 'web_search', { query: 'a' })).error, /rate limited/);
});

test('web_fetch returns page Markdown in windows', async () => {
  const page = 'a'.repeat(20000) + 'b'.repeat(5000);
  const env = webEnv({
    markdown: () => json({ success: true, result: page, meta: { status: 200, title: 'Example', finalUrl: 'https://example.com/final' } }),
  });
  const first = await run(env, 'web_fetch', { url: 'https://example.com/#top' });
  assert.equal(env.calls.browser[0].action, 'markdown');
  assert.equal(env.calls.browser[0].options.url, 'https://example.com/');
  assert.equal(first.url, 'https://example.com/final');
  assert.equal(first.title, 'Example');
  assert.equal(first.length, 25000);
  assert.equal(first.next_start, 20000);
  assert.equal(first.content, 'a'.repeat(20000));

  const second = await run(env, 'web_fetch', { url: 'https://example.com/', start: 20000 });
  assert.equal(second.start, 20000);
  assert.equal(second.next_start, undefined);
  assert.equal(second.content, 'b'.repeat(5000));

  assert.equal((await run(env, 'web_fetch', { url: 'https://example.com/', start: 30000 })).error, 'The page is only 25000 characters long.');
});

test('web_fetch rejects bad URLs and reports browser errors', async () => {
  const env = webEnv({ markdown: () => json({ success: false, errors: [{ message: 'Navigation timeout' }] }, 422) });
  assert.match((await run(env, 'web_fetch', { url: 'example.com' })).error, /full URL/);
  assert.match((await run(env, 'web_fetch', { url: 'file:///etc/passwd' })).error, /http and https/);
  assert.match((await run(env, 'web_fetch', { url: 'https://user:pass@example.com/' })).error, /credentials/);
  assert.equal(env.calls.browser.length, 0);
  assert.equal((await run(env, 'web_fetch', { url: 'https://example.com/' })).error, 'The page could not be opened: Navigation timeout.');
});

test('web tools fail cleanly without their bindings or with bad arguments', async () => {
  assert.equal((await run({}, 'web_search', { query: 'a' })).error, 'Web search is not configured.');
  assert.equal((await run({}, 'web_fetch', { url: 'https://example.com/' })).error, 'Web browsing is not configured.');
  assert.equal(JSON.parse(await executeWebTool({}, 'web_search', '{')).error, 'Tool arguments were not valid JSON.');
});
