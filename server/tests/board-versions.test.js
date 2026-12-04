import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantalflow-versions-test-'));
process.env.DB_FILE = path.join(tmpDir, 'test.db');
process.env.PORT = '0';

const { server } = await import('../index.js');

await new Promise((resolve) => {
  if (server.listening) return resolve();
  server.once('listening', resolve);
});

const base = `http://127.0.0.1:${server.address().port}`;

async function registerUser(name, email) {
  const res = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password: 'Password123!' })
  });
  assert.equal(res.status, 201);
  return res.headers.get('set-cookie').split(';')[0];
}

test.after(() => {
  server.close();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});

test('board versions: manual checkpoint save, chronological listing, and safe restore with automatic "Before restore" backup', async () => {
  const cookie = await registerUser('Milestone Tester', 'milestone@example.com');

  // 1. Create a board with initial state v1
  const createRes = await fetch(`${base}/api/boards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({
      title: 'Checkpoint Board',
      category: 'Strategy',
      state: {
        version: 2,
        items: [{ id: 'n1', type: 'shape', x: 100, y: 100, text: 'Initial Node' }],
        connectors: [],
        paths: []
      }
    })
  });
  assert.equal(createRes.status, 201);
  const { board } = await createRes.json();
  assert.ok(board && board.id);

  // 2. Save a named checkpoint
  const cp1Res = await fetch(`${base}/api/boards/${encodeURIComponent(board.id)}/versions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({
      label: 'Milestone 1',
      snapshotData: {
        boardState: board.state,
        viewport: { panX: 10, panY: 20, zoom: 1 },
        theme: 'light'
      }
    })
  });
  assert.equal(cp1Res.status, 201);
  const cp1 = (await cp1Res.json()).version;
  assert.equal(cp1.label, 'Milestone 1');
  assert.equal(cp1.boardId, board.id);

  // 3. Save a default-timestamp checkpoint (no label passed)
  const cp2Res = await fetch(`${base}/api/boards/${encodeURIComponent(board.id)}/versions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({
      snapshotData: {
        boardState: {
          version: 2,
          items: [
            { id: 'n1', type: 'shape', x: 100, y: 100, text: 'Initial Node' },
            { id: 'n2', type: 'sticky', x: 320, y: 100, text: 'Second Node' }
          ],
          connectors: [{ id: 'c1', fromId: 'n1', toId: 'n2' }],
          paths: []
        },
        viewport: { panX: 0, panY: 0, zoom: 1.2 }
      }
    })
  });
  assert.equal(cp2Res.status, 201);
  const cp2 = (await cp2Res.json()).version;
  assert.ok(cp2.label.length > 0, 'default timestamp label should be populated');

  // 4. List checkpoints chronologically (newest first)
  const listRes = await fetch(`${base}/api/boards/${encodeURIComponent(board.id)}/versions`, {
    headers: { cookie }
  });
  assert.equal(listRes.status, 200);
  const listed = (await listRes.json()).versions;
  assert.equal(listed.length, 2);
  assert.ok(listed[0].createdAt >= listed[1].createdAt);

  // 5. Safe Restore Flow: restore Milestone 1 while passing a live unsaved state
  const liveBeforeRestore = {
    boardState: {
      version: 2,
      items: [{ id: 'n-live', type: 'sticky', x: 500, y: 200, text: 'Unsaved live work' }],
      connectors: [],
      paths: []
    },
    viewport: { panX: 50, panY: 50, zoom: 0.9 }
  };
  const restoreRes = await fetch(
    `${base}/api/boards/${encodeURIComponent(board.id)}/versions/${encodeURIComponent(cp1.id)}/restore`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ currentSnapshot: liveBeforeRestore })
    }
  );
  assert.equal(restoreRes.status, 200);
  const restoreData = await restoreRes.json();
  assert.equal(restoreData.ok, true);
  assert.equal(restoreData.backupVersion.label, 'Before restore');
  assert.equal(restoreData.versions.length, 3);
  assert.equal(restoreData.versions[0].label, 'Before restore');

  // Verify backup snapshot preserved the live work
  const parsedBackup = JSON.parse(restoreData.backupVersion.snapshotData);
  assert.equal(parsedBackup.boardState.items[0].id, 'n-live');

  // Verify active board state was overwritten with Milestone 1
  const getBoardRes = await fetch(`${base}/api/boards/${encodeURIComponent(board.id)}`, {
    headers: { cookie }
  });
  assert.equal(getBoardRes.status, 200);
  const finalBoard = (await getBoardRes.json()).board;
  assert.equal(finalBoard.state.items.length, 1);
  assert.equal(finalBoard.state.items[0].text, 'Initial Node');
});
