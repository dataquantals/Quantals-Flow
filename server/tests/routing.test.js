import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DASHBOARD_CHILD_MODULES } from '../../shared/routes.manifest.js';
import { matchWorkspaceRoute, isProtectedRoute } from '../../shared/route-matcher.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantalflow-routing-test-'));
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

test.before(async () => {
  base = await startServer();
});

test.after(() => {
  if (proc) proc.kill();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});

test('route matcher extracts and validates static, nested, and dynamic parameters', () => {
  const space = matchWorkspaceRoute('/dashboard/space/product-design/');
  assert.equal(space.matched, true);
  assert.equal(space.route.id, 'dashboard.space');
  assert.deepEqual(space.params, { spaceSlug: 'product-design' });

  const project = matchWorkspaceRoute('/dashboard/projects/proj_42');
  assert.equal(project.matched, true);
  assert.equal(project.route.id, 'dashboard.projectDetail');
  assert.deepEqual(project.params, { projectId: 'proj_42' });

  const board = matchWorkspaceRoute('/app/brd_101/planning/');
  assert.equal(board.matched, true);
  assert.equal(board.route.id, 'app.boardSub');
  assert.deepEqual(board.params, { boardId: 'brd_101', sub: 'planning' });

  const alias = matchWorkspaceRoute('/people/');
  assert.equal(alias.matched, true);
  assert.equal(alias.canonicalPath, '/dashboard/people/');
  assert.equal(alias.wasAlias, true);

  // Invalid params & traversal are rejected safely
  const badParam = matchWorkspaceRoute('/app/bad$$id/');
  assert.equal(badParam.matched, false);
  assert.equal(badParam.invalidParam, 'boardId');

  const traversal = matchWorkspaceRoute('/dashboard/../server/index.js');
  assert.equal(traversal.matched, false);
  assert.equal(traversal.invalidParam, 'malformed_path');

  assert.equal(isProtectedRoute('/dashboard/people/'), true);
  assert.equal(isProtectedRoute('/pricing/'), false);
});

test('manifest child modules stay in sync with vercel.json and built public/', () => {
  const vercelCfg = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  const rewriteSources = new Set((vercelCfg.rewrites || []).map((r) => r.source));

  for (const mod of DASHBOARD_CHILD_MODULES) {
    assert.ok(
      rewriteSources.has(`/dashboard/${mod.childKey}/`),
      `vercel.json is missing rewrite for /dashboard/${mod.childKey}/`
    );
    assert.ok(
      fs.existsSync(path.join(root, 'public', 'dashboard', mod.childKey, 'index.html')),
      `public/dashboard/${mod.childKey}/index.html was not materialized`
    );
  }
});

test('server enforces deep-link auth redirects, canonical slashes, dynamic shells, and 404/security', async () => {
  // 1. Deep link with query string is preserved across 302 login redirect
  const unauth = await fetch(`${base}/dashboard/people/?tab=members`, { redirect: 'manual' });
  assert.equal(unauth.status, 302);
  assert.equal(
    unauth.headers.get('location'),
    '/login/?next=%2Fdashboard%2Fpeople%2F%3Ftab%3Dmembers'
  );

  // 2. Register a session and test protected hierarchical & dynamic routes
  const reg = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Route Tester', email: 'routes@example.com', password: 'Password123!' })
  });
  assert.equal(reg.status, 201);
  const cookie = sidFrom(reg);

  // Canonical trailing slash redirect for child module
  const noSlash = await fetch(`${base}/dashboard/people`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(noSlash.status, 301);
  assert.equal(noSlash.headers.get('location'), '/dashboard/people/');

  // Valid static, nested, and dynamic routes resolve to 200 HTML
  for (const routePath of [
    '/dashboard/people/',
    '/dashboard/activity/',
    '/dashboard/memory/',
    '/dashboard/space/engineering/',
    '/dashboard/projects/proj_99/',
    '/app/brd_abc123/planning/'
  ]) {
    const r = await fetch(`${base}${routePath}`, { headers: { cookie } });
    assert.equal(r.status, 200, `Expected 200 for ${routePath}`);
    const html = await r.text();
    assert.ok(html.includes('<!DOCTYPE html>'), `Expected HTML for ${routePath}`);
  }

  // Invalid dynamic param & unknown routes return branded 404
  const badDynamic = await fetch(`${base}/app/bad$$id/`, { headers: { cookie } });
  assert.equal(badDynamic.status, 404);

  const missingRoute = await fetch(`${base}/dashboard/nonexistent-module/`, { headers: { cookie } });
  assert.equal(missingRoute.status, 404);

  // shared/ source directory is never served statically
  const blocked = await fetch(`${base}/shared/routes.manifest.js`);
  assert.equal(blocked.status, 404);
});
