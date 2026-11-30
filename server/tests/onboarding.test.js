import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantalflow-onboarding-test-'));
const dbFile = path.join(tmpDir, 'test.db');

let proc;
let base;

async function startServer() {
  return new Promise((resolve, reject) => {
    proc = spawn(process.execPath, [path.join(root, 'server', 'index.js')], {
      env: { ...process.env, PORT: '0', HOST: '127.0.0.1', DB_FILE: dbFile },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stderr = '';
    proc.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    proc.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      const m = text.match(/http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/);
      if (m) resolve(`http://127.0.0.1:${m[1]}`);
    });
    proc.on('exit', (code) => reject(new Error(`Server exited early (${code}): ${stderr}`)));
  });
}

function sidFrom(res) {
  const raw = res.headers.get('set-cookie') || '';
  const m = raw.match(/quantalflow_sid=[^;]+/);
  return m ? m[0] : '';
}

async function postJson(urlPath, body, cookie = '') {
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  return fetch(`${base}${urlPath}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
}

test.before(async () => {
  base = await startServer();
});

test.after(() => {
  if (proc) proc.kill();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});

test('first-time onboarding is shown once and permanently dismissed when skipped', async () => {
  const email = 'skip-first-time@example.com';
  const password = 'Password123!';

  // 1. Brand-new user registers -> needsOnboarding is true
  const regRes = await postJson('/api/auth/register', { name: 'Skip User', email, password });
  assert.equal(regRes.status, 201);
  const regData = await regRes.json();
  assert.equal(regData.needsOnboarding, true);
  assert.equal(regData.user.needsOnboarding, true);
  const regCookie = sidFrom(regRes);
  assert.ok(regCookie);

  // 2. /api/auth/me also reports needsOnboarding: true before dismissing
  const meBefore = await (await fetch(`${base}/api/auth/me`, { headers: { cookie: regCookie } })).json();
  assert.equal(meBefore.user.needsOnboarding, true);

  // 3. User clicks "Skip to Dashboard" -> POST /api/auth/onboarding-complete
  const skipRes = await postJson('/api/auth/onboarding-complete', { skipped: true }, regCookie);
  assert.equal(skipRes.status, 200);
  const skipData = await skipRes.json();
  assert.equal(skipData.ok, true);
  assert.equal(skipData.needsOnboarding, false);
  assert.ok(skipData.onboardingCompletedAt > 0);

  // 4. Logout and log back in -> needsOnboarding stays false
  await postJson('/api/auth/logout', {}, regCookie);
  const loginRes = await postJson('/api/auth/login', { email, password });
  assert.equal(loginRes.status, 200);
  const loginData = await loginRes.json();
  assert.equal(loginData.needsOnboarding, false);
  assert.equal(loginData.user.needsOnboarding, false);

  const loginCookie = sidFrom(loginRes);
  const meAfter = await (await fetch(`${base}/api/auth/me`, { headers: { cookie: loginCookie } })).json();
  assert.equal(meAfter.user.needsOnboarding, false);
});

test('completing onboarding via POST /api/orgs marks onboarding complete on subsequent logins', async () => {
  const email = 'complete-first-time@example.com';
  const password = 'Password123!';

  const regRes = await postJson('/api/auth/register', { name: 'Org Creator', email, password });
  assert.equal(regRes.status, 201);
  const regData = await regRes.json();
  assert.equal(regData.needsOnboarding, true);
  const regCookie = sidFrom(regRes);

  // Complete 5-step onboarding by creating an organisation
  const orgRes = await postJson('/api/orgs', {
    name: 'First Time Org',
    orgType: 'Business',
    modules: ['Projects', 'Knowledge Hub']
  }, regCookie);
  assert.equal(orgRes.status, 201);

  // Logout and log back in -> needsOnboarding is false and onboarding_completed_at is set
  await postJson('/api/auth/logout', {}, regCookie);
  const loginRes = await postJson('/api/auth/login', { email, password });
  assert.equal(loginRes.status, 200);
  const loginData = await loginRes.json();
  assert.equal(loginData.needsOnboarding, false);
  assert.ok(loginData.user.onboarding_completed_at > 0);
});
