import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantalflow-sync-test-'));
process.env.NODE_ENV = 'test';
process.env.PORT = '0';
process.env.DATA_DIR = tmpDir;
process.env.DB_FILE = path.join(tmpDir, 'test.db');

const {
  upsertBoard,
  getBoardById,
  saveProjectPlan,
  getProjectPlanMeta
} = await import('../db.js');
const { buildProjectPlanPayload } = await import('../convex.js');

const OWNER_ID = 1;

test.after(() => {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});

test('upsertBoard increments version monotonically and rejects stale expectedVersion with 409', () => {
  const boardId = `test-sync-board-${Date.now()}`;

  // Initial save -> version 1
  const created = upsertBoard({
    id: boardId,
    userId: OWNER_ID,
    title: 'Sync Test Board',
    state: {
      version: 2,
      activeModule: 'mindmap',
      items: [{ id: 'item-1', type: 'sticky', text: 'First item', x: 10, y: 10 }],
      connectors: [],
      paths: []
    }
  });
  assert.equal(created.version, 1);
  assert.equal(created.state.items.length, 1);

  // Second save with matching expectedVersion=1 -> version 2
  const updated = upsertBoard({
    id: boardId,
    userId: OWNER_ID,
    expectedVersion: 1,
    state: {
      version: 2,
      activeModule: 'mindmap',
      items: [
        { id: 'item-1', type: 'sticky', text: 'First item', x: 10, y: 10 },
        { id: 'item-2', type: 'sticky', text: 'Second item', x: 120, y: 10 }
      ],
      connectors: [],
      paths: []
    }
  });
  assert.equal(updated.version, 2);
  assert.equal(updated.state.items.length, 2);

  // Out-of-order / stale save with expectedVersion=1 must be rejected with 409
  assert.throws(
    () =>
      upsertBoard({
        id: boardId,
        userId: OWNER_ID,
        expectedVersion: 1,
        state: {
          version: 2,
          activeModule: 'mindmap',
          items: [{ id: 'item-1', type: 'sticky', text: 'Stale overwrite', x: 10, y: 10 }],
          connectors: [],
          paths: []
        }
      }),
    (err) => {
      assert.equal(err.status, 409);
      assert.equal(err.serverBoard.version, 2);
      assert.equal(err.serverBoard.state.items.length, 2);
      return true;
    }
  );

  // Board in DB must still have both items intact
  const current = getBoardById(boardId, OWNER_ID);
  assert.equal(current.version, 2);
  assert.equal(current.state.items.length, 2);
});

test('saveProjectPlan increments version monotonically, rejects stale writes, and passes monotonic version to Convex payload', async () => {
  const boardId = `test-sync-plan-${Date.now()}`;
  upsertBoard({
    id: boardId,
    userId: OWNER_ID,
    title: 'Sync Plan Board',
    state: { workspaceMode: 'project-planning', activeModule: 'project-planning' }
  });

  const planV1 = {
    projectName: 'Sync Plan',
    projectCode: 'SYNC-1',
    stateVersion: 2,
    wbsPhases: [{ id: 'ph-1', wbs: '1.0', title: 'Phase 1' }],
    tasks: [{ id: 'TSK-1', title: 'Initial task', status: 'todo' }]
  };
  const r1 = await saveProjectPlan(boardId, planV1, OWNER_ID);
  assert.equal(r1.version, 1);

  const planV2 = {
    ...planV1,
    tasks: [
      { id: 'TSK-1', title: 'Initial task', status: 'todo' },
      { id: 'TSK-2', title: 'Newly added task', status: 'todo' }
    ]
  };
  const r2 = await saveProjectPlan(boardId, planV2, OWNER_ID, { expectedVersion: 1 });
  assert.equal(r2.version, 2);

  // Stale save with expectedVersion=1 must reject with 409 and preserve TSK-2
  await assert.rejects(
    () => saveProjectPlan(boardId, planV1, OWNER_ID, { expectedVersion: 1 }),
    (err) => {
      assert.equal(err.status, 409);
      assert.equal(err.serverVersion, 2);
      assert.equal(err.serverPlan.tasks.length, 2);
      return true;
    }
  );

  const meta = getProjectPlanMeta(boardId, OWNER_ID);
  assert.equal(meta.version, 2);
  assert.equal(meta.plan.tasks.length, 2);

  // buildProjectPlanPayload must pass the monotonic version to Convex stateVersion
  const convexPayload = buildProjectPlanPayload(boardId, planV2, OWNER_ID, r2.version);
  assert.equal(convexPayload.stateVersion, 2);
});
