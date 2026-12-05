// Shared test setup: an in-memory SQLite stand-in for D1 with every migration applied.
// The .test.js suffix keeps it out of the deployed Worker bundle.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleFetchApi } from './fetch-api.js';
import { applyRunEvent } from './fetch-store.js';

export const EMAIL = 'alex@example.com';

export function setup(t, { signedIn = true, failStart = false, failTerminate = false } = {}) {
  const database = new DatabaseSync(':memory:');
  for (const migration of readdirSync(new URL('../migrations/', import.meta.url)).sort()) {
    database.exec(readFileSync(new URL(`../migrations/${migration}`, import.meta.url), 'utf8'));
  }
  t.after(() => database.close());
  const calls = [];
  const terminated = [];
  const env = {
    DB: {
      prepare(sql) {
        let args = [];
        return {
          bind(...values) { args = values; return this; },
          async first() { return database.prepare(sql).get(...args) ?? null; },
          async all() { return { results: database.prepare(sql).all(...args) }; },
          async run() {
            const result = database.prepare(sql).run(...args);
            return { meta: { changes: result.changes } };
          },
        };
      },
    },
    FETCH_AGENT: {
      async create(event) {
        if (failStart) throw new Error('Workflow unavailable');
        calls.push(event);
        return { id: event.id };
      },
      async get(id) {
        return {
          async terminate() {
            if (failTerminate) throw new Error('Instance already complete');
            terminated.push(id);
          },
        };
      },
    },
  };
  const session = { email: EMAIL, exp: Date.now() / 1000 + 3600, refreshToken: 'refresh-token' };
  env.SESSION_SECRET = 'test-session-secret';
  const auth = {
    readSession: async () => signedIn ? session : null,
    googleAccessToken: async () => 'short-lived-google-token',
    sealSession: async () => 'encrypted-oauth-token',
  };

  const call = (path, init = {}) => handleFetchApi(
    new Request(`https://alextools.io${path}`, init), env, new URL(path, 'https://alextools.io').pathname, auth,
  );
  const create = async () => {
    const response = await call('/fetch/api/chats', { method: 'POST' });
    assert.equal(response.status, 201);
    return (await response.json()).chat;
  };
  const start = async (chat, content = 'Check my inbox') => {
    const response = await call(`/fetch/api/chats/${chat.id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    });
    assert.equal(response.status, 202);
    return (await response.json()).chat;
  };
  const callback = async (chat, event) => {
    const applied = await applyRunEvent(env, chat.id, event.runId, event);
    return { status: applied ? 200 : 409 };
  };
  const get = async (chat) => (await (await call(`/fetch/api/chats/${chat.id}`)).json()).chat;
  const stop = async (chat) => call(`/fetch/api/chats/${chat.id}/stop`, { method: 'POST' });
  return { call, calls, terminated, stop, create, start, callback, get, env };
}
