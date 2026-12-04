import test from 'node:test';
import assert from 'node:assert/strict';
import { openSession, sealSession } from './fetch-crypto.js';

test('active-run OAuth payloads round-trip only with the session secret', async () => {
  const env = { SESSION_SECRET: 'test-session-secret' };
  const session = {
    email: 'alex@example.com',
    exp: Math.floor(Date.now() / 1000) + 3600,
    refreshToken: 'sensitive-refresh-token',
  };
  const sealed = await sealSession(env, session);
  assert.equal(sealed.includes(session.refreshToken), false);
  assert.deepEqual(await openSession(env, sealed), session);
  await assert.rejects(() => openSession({ SESSION_SECRET: 'wrong-secret' }, sealed));
});
