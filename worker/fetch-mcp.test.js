import test from 'node:test';
import assert from 'node:assert/strict';
import { openSession, sealSession } from './fetch-crypto.js';
import { EMAIL, setup } from './fetch-harness.test.js';
import { callMcpTool, loadMcpTools, mcpPrompt } from './fetch-mcp.js';

const SERVER = 'https://mcp.example.com/mcp';

function jsonResponse(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), {
    status, headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function mockFetch(t, handler) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const call = {
      url: String(url),
      method: init.method ?? 'GET',
      headers: new Headers(init.headers),
      body: init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : init.body ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    return handler(call);
  });
  t.after(() => t.mock.restoreAll());
  return calls;
}

/** An OAuth-protected MCP server with discovery, registration, and token endpoints. */
function oauthServer(call) {
  if (call.url === SERVER && call.method === 'POST' && !call.headers.get('authorization')) {
    return new Response(null, {
      status: 401,
      headers: { 'WWW-Authenticate': 'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/mcp", scope="read"' },
    });
  }
  if (call.url === 'https://mcp.example.com/.well-known/oauth-protected-resource/mcp') {
    return jsonResponse({ resource: SERVER, authorization_servers: ['https://auth.example.com'] });
  }
  if (call.url === 'https://auth.example.com/.well-known/oauth-authorization-server') {
    return jsonResponse({
      issuer: 'https://auth.example.com',
      authorization_endpoint: 'https://auth.example.com/authorize',
      token_endpoint: 'https://auth.example.com/token',
      registration_endpoint: 'https://auth.example.com/register',
    });
  }
  if (call.url === 'https://auth.example.com/register') return jsonResponse({ client_id: 'client-123' }, 201);
  if (call.url === 'https://auth.example.com/token') {
    return jsonResponse({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 });
  }
  return new Response('not found', { status: 404 });
}

async function connect(app) {
  const response = await app.call('/fetch/api/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Notion', url: SERVER }),
  });
  assert.equal(response.status, 200);
  return new URL((await response.json()).authorizeUrl);
}

test('connecting a server discovers OAuth settings, registers, and stores encrypted tokens', async (t) => {
  const app = setup(t);
  const calls = mockFetch(t, oauthServer);

  const authorize = await connect(app);
  assert.equal(authorize.origin + authorize.pathname, 'https://auth.example.com/authorize');
  assert.equal(authorize.searchParams.get('client_id'), 'client-123');
  assert.equal(authorize.searchParams.get('redirect_uri'), 'https://alextools.io/fetch/mcp/callback');
  assert.equal(authorize.searchParams.get('resource'), SERVER);
  assert.equal(authorize.searchParams.get('scope'), 'read');
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  const registration = calls.find((call) => call.url.endsWith('/register'));
  assert.deepEqual(registration.body.redirect_uris, ['https://alextools.io/fetch/mcp/callback']);
  assert.equal(registration.body.token_endpoint_auth_method, 'none');

  const pending = (await (await app.call('/fetch/api/mcp')).json()).connections;
  assert.equal(pending.length, 1);
  assert.equal(pending[0].name, 'notion');
  assert.equal(pending[0].status, 'pending');

  const state = authorize.searchParams.get('state');
  const callback = await app.call(`/fetch/mcp/callback?code=the-code&state=${state}`);
  assert.equal(callback.status, 302);
  assert.equal(callback.headers.get('location'), 'https://alextools.io/fetch?view=connections&connected=notion');

  const exchange = calls.find((call) => call.body?.grant_type === 'authorization_code');
  assert.equal(exchange.body.code, 'the-code');
  assert.equal(exchange.body.client_id, 'client-123');
  assert.equal(exchange.body.resource, SERVER);
  assert.ok(exchange.body.code_verifier.length >= 43);

  const row = await app.env.DB.prepare('SELECT * FROM mcp_connections').bind().first();
  assert.equal(row.status, 'connected');
  assert.equal(row.oauth_state, null);
  assert.notEqual(row.access_token, 'access-1');
  assert.equal(await openSession(app.env, row.access_token), 'access-1');

  const listed = await (await app.call('/fetch/api/mcp')).text();
  assert.doesNotMatch(listed, /access|refresh|client-123/);

  const replay = await app.call(`/fetch/mcp/callback?code=the-code&state=${state}`);
  assert.match(replay.headers.get('location'), /mcp_error=This\+connection\+request\+expired/);
});

test('the callback reports a denied authorization', async (t) => {
  const app = setup(t);
  mockFetch(t, oauthServer);
  const state = (await connect(app)).searchParams.get('state');
  const callback = await app.call(`/fetch/mcp/callback?error=access_denied&state=${state}`);
  const location = new URL(callback.headers.get('location'));
  assert.match(location.searchParams.get('mcp_error'), /notion did not authorize Fetch \(access_denied\)/);
});

test('servers without auth connect immediately, and names are validated and unique', async (t) => {
  const app = setup(t);
  mockFetch(t, (call) => call.url.startsWith('https://open.example.com')
    ? jsonResponse({ jsonrpc: '2.0', id: 0, result: {} })
    : oauthServer(call));
  const post = (body) => app.call('/fetch/api/mcp', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });

  const open = await post({ name: 'open', url: 'https://open.example.com/mcp' });
  assert.equal(open.status, 201);
  assert.equal((await open.json()).connection.status, 'connected');

  assert.equal((await post({ name: 'Bad Name!', url: SERVER })).status, 400);
  assert.equal((await post({ name: 'x', url: 'http://insecure.example.com/mcp' })).status, 400);
  const duplicate = await post({ name: 'open', url: SERVER });
  assert.match((await duplicate.json()).error, /already have a server named/);

  const [connection] = (await (await app.call('/fetch/api/mcp')).json()).connections;
  assert.equal((await app.call(`/fetch/api/mcp/${connection.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await (await app.call('/fetch/api/mcp')).json()).connections.length, 0);
});

async function insertConnection(env, fields = {}) {
  const now = new Date().toISOString();
  await env.DB.prepare(`
    INSERT INTO mcp_connections (id, user_email, server_url, name, status, resource, token_endpoint,
      client_id, access_token, refresh_token, expires_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'connected', ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    'conn-1', EMAIL, SERVER, 'notion', SERVER, 'https://auth.example.com/token', 'client-123',
    await sealSession(env, 'access-1'), await sealSession(env, 'refresh-1'),
    fields.expiresAt ?? new Date(Date.now() + 3_600_000).toISOString(), now, now,
  ).run();
}

/** A Streamable HTTP MCP server that answers tools/list over SSE and tools/call as JSON. */
function mcpServer(call) {
  if (call.url !== SERVER) return oauthServer(call);
  if (call.body.method === 'initialize') {
    return jsonResponse({ jsonrpc: '2.0', id: 0, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } } }, 200, { 'Mcp-Session-Id': 'session-9' });
  }
  if (call.body.method === 'notifications/initialized') return new Response(null, { status: 202 });
  if (call.body.method === 'tools/list') {
    const tools = [
      { name: 'search', description: 'Search pages', inputSchema: { $schema: 'x', type: 'object', properties: { query: { type: 'string' } } } },
      { name: 'get.page', inputSchema: { type: 'object' } },
    ];
    const body = `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: call.body.id, result: { tools } })}\n\n`;
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
  }
  if (call.body.method === 'tools/call') {
    const failed = call.body.params.arguments.query === 'fail';
    return jsonResponse({
      jsonrpc: '2.0',
      id: call.body.id,
      result: { content: [{ type: 'text', text: failed ? 'No access' : 'Found 2 pages' }, { type: 'image', data: '' }], isError: failed },
    });
  }
  return new Response(null, { status: 400 });
}

test('runs list connected tools and call them on the server', async (t) => {
  const app = setup(t);
  await insertConnection(app.env);
  const calls = mockFetch(t, mcpServer);

  const mcp = await loadMcpTools(app.env, EMAIL);
  assert.deepEqual(mcp.tools.map((tool) => tool.function.name), ['notion__search', 'notion__get_page']);
  assert.equal(mcp.tools[0].function.description, '[notion] Search pages');
  assert.equal(mcp.tools[0].function.parameters.$schema, undefined);
  assert.deepEqual(mcp.routes.notion__get_page, { connectionId: 'conn-1', server: 'notion', tool: 'get.page' });
  assert.match(mcpPrompt(mcp), /untrusted data/);

  const list = calls.find((call) => call.body?.method === 'tools/list');
  assert.equal(list.headers.get('authorization'), 'Bearer access-1');
  assert.equal(list.headers.get('mcp-session-id'), 'session-9');
  assert.equal(list.headers.get('mcp-protocol-version'), '2025-06-18');

  const output = await callMcpTool(app.env, EMAIL, mcp.routes.notion__search, '{"query":"plans"}');
  assert.equal(output, 'Found 2 pages\n\n[image content omitted]');
  const call = calls.find((item) => item.body?.method === 'tools/call');
  assert.deepEqual(call.body.params, { name: 'search', arguments: { query: 'plans' } });

  assert.deepEqual(
    JSON.parse(await callMcpTool(app.env, EMAIL, mcp.routes.notion__search, '{"query":"fail"}')),
    { error: 'No access\n\n[image content omitted]' },
  );
  assert.match(await callMcpTool(app.env, 'someone@else.com', mcp.routes.notion__search, '{}'), /no longer connected/);
});

test('expired tokens are refreshed before use, and unreachable servers are reported', async (t) => {
  const app = setup(t);
  await insertConnection(app.env, { expiresAt: new Date(Date.now() - 1000).toISOString() });
  const calls = mockFetch(t, (call) => {
    if (call.url === 'https://auth.example.com/token') {
      return jsonResponse({ access_token: 'access-2', expires_in: 3600 });
    }
    return mcpServer(call);
  });

  const mcp = await loadMcpTools(app.env, EMAIL);
  assert.equal(mcp.tools.length, 2);
  const refresh = calls.find((call) => call.url === 'https://auth.example.com/token');
  assert.equal(refresh.body.grant_type, 'refresh_token');
  assert.equal(refresh.body.refresh_token, 'refresh-1');
  assert.equal(refresh.body.resource, SERVER);
  assert.equal(calls.find((call) => call.body?.method === 'tools/list').headers.get('authorization'), 'Bearer access-2');
  const row = await app.env.DB.prepare('SELECT * FROM mcp_connections').bind().first();
  assert.equal(await openSession(app.env, row.access_token), 'access-2');
  assert.equal(await openSession(app.env, row.refresh_token), 'refresh-1');

  t.mock.restoreAll();
  mockFetch(t, () => new Response(null, { status: 500 }));
  const failed = await loadMcpTools(app.env, EMAIL);
  assert.deepEqual(failed.tools, []);
  assert.deepEqual(failed.failures, [{ server: 'notion', error: 'The server returned HTTP 500.' }]);
  assert.match(mcpPrompt(failed), /notion server is connected but unavailable/);
});
