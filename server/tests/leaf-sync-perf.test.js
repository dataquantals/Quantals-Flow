import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantalflow-leaf-test-'));
const dbFile = path.join(tmpDir, 'test.db');

let proc;
let baseUrl = '';

function startServer() {
  return new Promise((resolve, reject) => {
    proc = spawn(process.execPath, [path.join(root, 'server', 'index.js')], {
      env: { ...process.env, NODE_ENV: 'test', PORT: '0', HOST: '127.0.0.1', DATA_DIR: tmpDir, DB_FILE: dbFile },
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

test.before(async () => {
  baseUrl = await startServer();
});

test.after(() => {
  if (proc && !proc.killed) {
    try { proc.kill(); } catch {}
  }
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});

test('Leaf API: targeted PATCH updates single page without clobbering sibling pages and guards against stale writes (409)', async () => {
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Leaf Perf Tester',
      email: `leaf-perf-${Date.now()}@example.com`,
      password: 'Password123!'
    })
  });
  assert.equal(regRes.status, 201);
  const cookieHeader = sidFrom(regRes);
  assert.ok(cookieHeader);

  async function reqJson(method, urlPath, body) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        Cookie: cookieHeader,
        'Content-Type': 'application/json'
      },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }

  const initialWorkspace = {
    spaces: {
      'board_ai-ideas': {
        id: 'board_ai-ideas',
        name: 'AI Business Ideas',
        boardId: 'ai-ideas',
        roots: ['p_root']
      }
    },
    pages: {
      p_root: {
        id: 'p_root',
        title: '14 One-Person AI Business Ideas',
        space: 'board_ai-ideas',
        parent: null,
        children: ['p_path1'],
        html: '<h1>Large Document</h1>' + '<p>Block</p>'.repeat(100)
      },
      p_path1: {
        id: 'p_path1',
        title: 'Synthesized Path 1',
        space: 'board_ai-ideas',
        parent: 'p_root',
        children: [],
        html: '<p>Initial content</p>'
      }
    },
    cur: 'p_root',
    curSpace: 'board_ai-ideas',
    uid: 105,
    cid: 10
  };

  // 1. Initial full PUT
  const putRes = await reqJson('PUT', '/api/leaf', initialWorkspace);
  assert.equal(putRes.status, 200);
  assert.equal(putRes.data.ok, true);
  const ts1 = putRes.data.updatedAt;
  assert.ok(ts1 > 0);

  await new Promise((r) => setTimeout(r, 15));

  // 2. Targeted single-page PATCH on p_path1
  const patchRes = await reqJson('PATCH', '/api/leaf/page/p_path1', {
    page: {
      ...initialWorkspace.pages.p_path1,
      html: '<p>Edited Synthesized Path 1</p>'
    },
    cur: 'p_path1',
    curSpace: 'board_ai-ideas',
    expectedUpdatedAt: ts1
  });
  assert.equal(patchRes.status, 200);
  assert.equal(patchRes.data.ok, true);
  assert.equal(patchRes.data.pageId, 'p_path1');
  const ts2 = patchRes.data.updatedAt;
  assert.ok(ts2 >= ts1);

  // 3. Stale PATCH with old expectedUpdatedAt must return 409 Conflict with remote workspace
  const stalePatch = await reqJson('PATCH', '/api/leaf/page/p_path1', {
    page: {
      ...initialWorkspace.pages.p_path1,
      html: '<p>Stale overwrite attempt</p>'
    },
    expectedUpdatedAt: ts1 - 1
  });
  assert.equal(stalePatch.status, 409);
  assert.ok(stalePatch.data.serverUpdatedAt >= ts2);
  assert.ok(stalePatch.data.workspace && stalePatch.data.workspace.pages);

  // 4. Stale full PUT with old expectedUpdatedAt must also return 409 Conflict
  const stalePut = await reqJson('PUT', '/api/leaf', {
    ...initialWorkspace,
    expectedUpdatedAt: ts1 - 1
  });
  assert.equal(stalePut.status, 409);

  // 5. Verify GET /api/leaf returns edited p_path1 AND untouched p_root
  const getRes = await reqJson('GET', '/api/leaf');
  assert.equal(getRes.status, 200);
  assert.equal(getRes.data.workspace.pages.p_path1.html, '<p>Edited Synthesized Path 1</p>');
  assert.equal(getRes.data.workspace.pages.p_root.title, '14 One-Person AI Business Ideas');
  assert.ok(getRes.data.workspace.pages.p_root.html.includes('Large Document'));
});

test('Leaf frontend & Convex performance and reliability invariants hold', () => {
  const leafJs = fs.readFileSync(path.join(root, 'assets/js/leaf.js'), 'utf8');
  const mobileJs = fs.readFileSync(path.join(root, 'assets/js/mobile-ux.js'), 'utf8');
  const routerJs = fs.readFileSync(path.join(root, 'assets/js/workspace-router.js'), 'utf8');
  const convexLeafJs = fs.readFileSync(path.join(root, 'convex/leaf.js'), 'utf8');

  // Valid JS syntax for all modified browser scripts
  assert.doesNotThrow(() => new vm.Script(leafJs, { filename: 'leaf.js' }));
  assert.doesNotThrow(() => new vm.Script(mobileJs, { filename: 'mobile-ux.js' }));
  assert.doesNotThrow(() => new vm.Script(routerJs, { filename: 'workspace-router.js' }));

  // 1. No unconditional save on read-only page switch
  assert.match(leafJs, /if\s*\(\s*!pageDirty\s*&&\s*!p\.dirty\s*\)\s*return;/);

  // 2. Single-flight save lock, timeout, backoff, and 409 conflict merge
  assert.match(leafJs, /if\s*\(\s*saveInFlight\s*&&\s*!keepalive\s*\)/);
  assert.match(leafJs, /MAX_AUTO_RETRIES/);
  assert.match(leafJs, /SAVE_TIMEOUT_MS/);
  assert.match(leafJs, /mergeConflictWorkspace/);
  assert.match(leafJs, /\/api\/leaf\/page\//);

  // 3. Cycle guards in crumbs, tree, and delete
  assert.match(leafJs, /while\s*\(\s*x\s*&&\s*!seen\.has\(x\.id\)/);
  assert.match(leafJs, /renderedSeen\.has\(id\)/);
  assert.match(leafJs, /countSeen\.has\(n\)/);

  // 4. Clean lifecycle teardown invoked on SPA route swap
  assert.match(leafJs, /window\.__qfTeardownLeaf\s*=/);
  assert.match(routerJs, /window\.__qfTeardownLeaf/);

  // 5. Base64 inline fallback cap
  assert.match(leafJs, /MAX_INLINE_IMG_BYTES/);

  // 6. Offline queue deduplicates and flushes sequentially (no Promise.all stampede)
  assert.doesNotMatch(mobileJs, /Promise\.all\(q\.map/);
  assert.match(mobileJs, /SyncStatus\._flushing/);

  // 7. Convex skips patching unchanged leafPages rows and exports patchPage
  assert.match(convexLeafJs, /if\s*\(\s*!unchanged\s*\)\s*await\s+ctx\.db\.patch/);
  assert.match(convexLeafJs, /export\s+const\s+patchPage\s*=\s*mutation/);
});
