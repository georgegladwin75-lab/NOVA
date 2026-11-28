import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-google-test-'));
process.env.STORAGE_DIR = storage;
process.env.GOOGLE_CLIENT_ID = 'test-client-id';
process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
process.env.GOOGLE_REDIRECT_URI = 'https://nova.example.test/oauth/google/callback';

const google = await import('../server/google.js');

try {
  assert.equal(google.googleConfigured(), true);
  const firstUrl = new URL(google.connectUrl());
  assert.equal(firstUrl.origin, 'https://accounts.google.com');
  assert.equal(firstUrl.searchParams.get('response_type'), 'code');
  assert.equal(firstUrl.searchParams.get('access_type'), 'offline');
  assert.deepEqual(
    firstUrl.searchParams.get('scope').split(' ').sort(),
    [
      'https://www.googleapis.com/auth/calendar.readonly',
      'https://www.googleapis.com/auth/gmail.readonly'
    ].sort(),
    'Google access must remain read-only and least-privilege'
  );

  const state = firstUrl.searchParams.get('state');
  assert.match(state, /^[a-f0-9]{32}$/);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 3600 })
  });
  try {
    await google.handleCallback('test-code', state);
    assert.equal(await google.googleConnected(), true, 'successful OAuth callback stores connection');
    await assert.rejects(
      google.handleCallback('replay-code', state),
      /expired/,
      'OAuth state must be single-use'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  const expiredState = new URL(google.connectUrl()).searchParams.get('state');
  const originalNow = Date.now;
  try {
    Date.now = () => originalNow() + 11 * 60 * 1000;
    await assert.rejects(google.handleCallback('late-code', expiredState), /expired/);
  } finally {
    Date.now = originalNow;
  }

  await google.disconnectGoogle();
  assert.equal(await google.googleConnected(), false, 'disconnect removes stored Google authorization');
  console.log('All Google integration security tests passed.');
} finally {
  await fs.rm(storage, { recursive: true, force: true });
}
