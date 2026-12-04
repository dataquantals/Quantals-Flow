import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantalflow-mru-test-'));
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

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

test.before(async () => {
  base = await startServer();
});

test.after(() => {
  if (proc) proc.kill();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});

test('per-user MRU board activity orders dashboard boards and serves /board/:id', async () => {
  // 1. Register User A
  const regA = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Alice MRU', email: 'alice-mru@example.com', password: 'Password123!' })
  });
  assert.equal(regA.status, 201);
  const cookieA = sidFrom(regA);

  // Create three boards with small delays so updatedAt is strictly increasing
  const createBoard = async (cookie, title) => {
    const res = await fetch(`${base}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ title, category: 'Strategy & Planning' })
    });
    assert.equal(res.status, 201);
    const data = await res.json();
    return data.board;
  };

  const b1 = await createBoard(cookieA, 'Alpha Canvas');
  await sleep(15);
  const b2 = await createBoard(cookieA, 'Beta Canvas');
  await sleep(15);
  const b3 = await createBoard(cookieA, 'Gamma Canvas');

  // Before any board is opened, fallback ordering is updatedAt DESC (b3, b2, b1)
  const list0 = await (await fetch(`${base}/api/boards`, { headers: { cookie: cookieA } })).json();
  const ids0 = list0.boards.filter((b) => [b1.id, b2.id, b3.id].includes(b.id)).map((b) => b.id);
  assert.deepEqual(ids0, [b3.id, b2.id, b1.id]);

  // Open b1 -> b1 becomes boards[0] (MRU)
  const acc1 = await fetch(`${base}/api/boards/${encodeURIComponent(b1.id)}/access`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: cookieA },
    body: JSON.stringify({})
  });
  assert.equal(acc1.status, 200);
  const acc1Body = await acc1.json();
  assert.equal(acc1Body.ok, true);
  assert.equal(acc1Body.boardId, b1.id);
  assert.equal(typeof acc1Body.lastOpenedAt, 'number');

  const list1 = await (await fetch(`${base}/api/boards`, { headers: { cookie: cookieA } })).json();
  assert.equal(list1.boards[0].id, b1.id);
  assert.equal(list1.boards[0]._id, b1.id);
  assert.equal(typeof list1.boards[0].lastOpenedAt, 'number');

  // Open b2 later -> [b2, b1, b3]
  await sleep(15);
  const acc2 = await fetch(`${base}/api/boards/${encodeURIComponent(b2.id)}/access`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: cookieA },
    body: JSON.stringify({})
  });
  assert.equal(acc2.status, 200);

  const list2 = await (await fetch(`${base}/api/boards`, { headers: { cookie: cookieA } })).json();
  const ids2 = list2.boards.filter((b) => [b1.id, b2.id, b3.id].includes(b.id)).map((b) => b.id);
  assert.deepEqual(ids2, [b2.id, b1.id, b3.id]);

  // Re-open b1 -> patches existing record and moves b1 back to top: [b1, b2, b3]
  await sleep(15);
  const acc1Again = await fetch(`${base}/api/boards/${encodeURIComponent(b1.id)}/access`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: cookieA },
    body: JSON.stringify({})
  });
  assert.equal(acc1Again.status, 200);
  const acc1AgainBody = await acc1Again.json();
  assert.ok(acc1AgainBody.lastOpenedAt > acc1Body.lastOpenedAt);

  const list3 = await (await fetch(`${base}/api/boards`, { headers: { cookie: cookieA } })).json();
  const ids3 = list3.boards.filter((b) => [b1.id, b2.id, b3.id].includes(b.id)).map((b) => b.id);
  assert.deepEqual(ids3, [b1.id, b2.id, b3.id]);

  // Workspace scoping: querying a different workspaceId falls back to updatedAt DESC
  const listOtherWs = await (
    await fetch(`${base}/api/boards?workspaceId=ws-other`, { headers: { cookie: cookieA } })
  ).json();
  const idsOtherWs = listOtherWs.boards.filter((b) => [b1.id, b2.id, b3.id].includes(b.id)).map((b) => b.id);
  assert.deepEqual(idsOtherWs, [b3.id, b2.id, b1.id]);

  // Last used page (Leaf) is remembered per user and surfaced on the dashboard list
  const leafAcc = await fetch(`${base}/api/boards/${encodeURIComponent(b2.id)}/access`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: cookieA },
    body: JSON.stringify({ activeModule: 'leaf' })
  });
  assert.equal(leafAcc.status, 200);
  assert.equal((await leafAcc.json()).lastActiveModule, 'leaf');

  // A later open without a module keeps Leaf
  await fetch(`${base}/api/boards/${encodeURIComponent(b2.id)}/access`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: cookieA },
    body: JSON.stringify({})
  });
  const listLeaf = await (await fetch(`${base}/api/boards`, { headers: { cookie: cookieA } })).json();
  assert.equal(listLeaf.boards[0].id, b2.id);
  assert.equal(listLeaf.boards[0].lastActiveModule, 'leaf');
  const one = await (await fetch(`${base}/api/boards/${encodeURIComponent(b2.id)}`, { headers: { cookie: cookieA } })).json();
  assert.equal(one.board.lastActiveModule, 'leaf');

  // /board/:id serves the canvas app shell
  const boardPageRes = await fetch(`${base}/board/${encodeURIComponent(b1.id)}`, {
    headers: { cookie: cookieA }
  });
  assert.equal(boardPageRes.status, 200);
  const html = await boardPageRes.text();
  assert.ok(html.includes('quantalflow-viewport'), '/board/:id should serve app shell HTML');
});
