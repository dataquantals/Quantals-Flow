import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantalflow-todos-test-'));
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
      const m = chunk.toString().match(/http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/);
      if (m) resolve(`http://127.0.0.1:${m[1]}`);
    });
    proc.on('exit', (code) => reject(new Error(`Server exited early (${code}): ${stderr}`)));
  });
}

function sidFrom(res) {
  const m = (res.headers.get('set-cookie') || '').match(/quantalflow_sid=[^;]+/);
  return m ? m[0] : '';
}

async function registerUser(name, email) {
  const res = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password: 'Password123!' })
  });
  assert.equal(res.status, 201);
  return sidFrom(res);
}

test.before(async () => {
  base = await startServer();
});

test.after(() => {
  if (proc) proc.kill();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});

test('todos API requires auth, supports full CRUD + settings, and enforces strict per-user RLS', async () => {
  // 1. Unauthenticated access is blocked
  const anon = await fetch(`${base}/api/todos`);
  assert.equal(anon.status, 401);

  // 2. Register two independent users
  const cookieA = await registerUser('Alice Todo', 'alice-todo@example.com');
  const cookieB = await registerUser('Bob Todo', 'bob-todo@example.com');

  // 3. Alice creates two tasks
  const c1 = await fetch(`${base}/api/todos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: cookieA },
    body: JSON.stringify({ title: 'Prepare Q4 roadmap', prio: 'high', list: 'Work', due: '2026-12-10', time: '09:30' })
  });
  assert.equal(c1.status, 201);
  const { task: t1 } = await c1.json();
  assert.equal(t1.title, 'Prepare Q4 roadmap');
  assert.equal(t1.prio, 'high');

  const c2 = await fetch(`${base}/api/todos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: cookieA },
    body: JSON.stringify({ title: 'Buy coffee beans', prio: 'low', list: 'General' })
  });
  assert.equal(c2.status, 201);
  const { task: t2 } = await c2.json();

  // 4. Alice updates and toggles tasks
  const upd = await fetch(`${base}/api/todos/${encodeURIComponent(t1.id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', cookie: cookieA },
    body: JSON.stringify({ notes: 'Include engineering milestones', prio: 'med' })
  });
  assert.equal(upd.status, 200);
  const updJson = await upd.json();
  assert.equal(updJson.task.notes, 'Include engineering milestones');
  assert.equal(updJson.task.prio, 'med');

  const tog = await fetch(`${base}/api/todos/${encodeURIComponent(t2.id)}/toggle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: cookieA },
    body: JSON.stringify({ done: true })
  });
  assert.equal(tog.status, 200);
  const togJson = await tog.json();
  assert.equal(togJson.task.done, true);

  // 5. Alice saves custom lists & Pomodoro settings
  const setRes = await fetch(`${base}/api/todos/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', cookie: cookieA },
    body: JSON.stringify({ lists: ['General', 'Work', 'Personal'], sound: false, pomo: { mode: 'short', n: 2 } })
  });
  assert.equal(setRes.status, 200);

  // 6. Reloading GET /api/todos returns persisted tasks & settings
  const listA = await fetch(`${base}/api/todos`, { headers: { cookie: cookieA } });
  assert.equal(listA.status, 200);
  const dataA = await listA.json();
  assert.equal(dataA.tasks.length, 2);
  assert.deepEqual(dataA.lists, ['General', 'Work', 'Personal']);
  assert.equal(dataA.sound, false);
  assert.equal(dataA.pomo.n, 2);

  // 7. RLS: Bob cannot see, update, toggle, or delete Alice's tasks
  const listB = await fetch(`${base}/api/todos`, { headers: { cookie: cookieB } });
  assert.equal(listB.status, 200);
  const dataB = await listB.json();
  assert.equal(dataB.tasks.length, 0);

  const bobPatch = await fetch(`${base}/api/todos/${encodeURIComponent(t1.id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', cookie: cookieB },
    body: JSON.stringify({ title: 'Hacked' })
  });
  assert.equal(bobPatch.status, 404);

  const bobToggle = await fetch(`${base}/api/todos/${encodeURIComponent(t1.id)}/toggle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: cookieB },
    body: JSON.stringify({ done: true })
  });
  assert.equal(bobToggle.status, 404);

  const bobDel = await fetch(`${base}/api/todos/${encodeURIComponent(t1.id)}`, {
    method: 'DELETE',
    headers: { cookie: cookieB }
  });
  assert.equal(bobDel.status, 200);
  const bobDelJson = await bobDel.json();
  assert.equal(bobDelJson.deleted, false);

  // 8. Alice clears completed & deletes remaining task
  const clearA = await fetch(`${base}/api/todos/clear-completed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: cookieA },
    body: '{}'
  });
  assert.equal(clearA.status, 200);
  assert.equal((await clearA.json()).cleared, 1);

  const delA = await fetch(`${base}/api/todos/${encodeURIComponent(t1.id)}`, {
    method: 'DELETE',
    headers: { cookie: cookieA }
  });
  assert.equal(delA.status, 200);
  assert.equal((await delA.json()).deleted, true);

  const finalA = await (await fetch(`${base}/api/todos`, { headers: { cookie: cookieA } })).json();
  assert.equal(finalA.tasks.length, 0);
});
