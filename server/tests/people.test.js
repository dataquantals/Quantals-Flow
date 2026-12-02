import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantalflow-people-test-'));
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

test('People & Teams supports direct individual member creation, team roster assembly, dept/team updates, and invitation revocation', async () => {
  // 1. Register Owner & create an Organisation
  const reg = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Ada Founder', email: 'ada@quantals.test', password: 'Password123!' })
  });
  assert.equal(reg.status, 201);
  const cookie = sidFrom(reg);

  const createOrgRes = await fetch(`${base}/api/orgs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ name: 'Quantal Studio', orgType: 'Business' })
  });
  assert.equal(createOrgRes.status, 201);

  // 2. Create a Department and a Team
  const deptRes = await fetch(`${base}/api/orgs/current/departments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ name: 'Product Engineering', description: 'Core product & canvas' })
  });
  assert.equal(deptRes.status, 201);
  const { department } = await deptRes.json();

  const teamRes = await fetch(`${base}/api/orgs/current/teams`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ name: 'Canvas Squad', departmentId: department.id, description: 'Real-time canvas team' })
  });
  assert.equal(teamRes.status, 201);
  const { team } = await teamRes.json();

  // 3. Directly add two individual members to make up the team
  const m1Res = await fetch(`${base}/api/orgs/current/members`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({
      name: 'Maya Lin',
      email: 'maya@quantals.test',
      jobTitle: 'Design Engineer',
      role: 'MEMBER',
      teamId: team.id,
      availability: 'Available',
      workload: 55,
      skills: { technical: ['Figma', 'CSS Animations', 'SVG'] }
    })
  });
  assert.equal(m1Res.status, 201);
  const { member: maya } = await m1Res.json();
  assert.equal(maya.teamId, team.id);
  assert.equal(maya.departmentId, department.id); // auto-inherited from team!

  const m2Res = await fetch(`${base}/api/orgs/current/members`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({
      name: 'Devon Brooks',
      email: 'devon@quantals.test',
      jobTitle: 'Systems Architect',
      role: 'MANAGER',
      availability: 'Focused',
      workload: 70,
      skills: { technical: ['Convex', 'SQLite', 'Node.js'] }
    })
  });
  assert.equal(m2Res.status, 201);
  const { member: devon } = await m2Res.json();

  // 4. Assemble team roster + required skill needs via PATCH /api/orgs/current/teams/:id
  const patchTeam = await fetch(`${base}/api/orgs/current/teams/${encodeURIComponent(team.id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({
      name: 'Canvas & Motion Squad',
      leadUserId: maya.userId,
      addUserIds: [devon.userId],
      needs: [{ n: 'Convex', l: 2 }, { n: 'Figma', l: 3 }]
    })
  });
  assert.equal(patchTeam.status, 200);
  const patchedTeamBody = await patchTeam.json();
  assert.deepEqual(patchedTeamBody.team.needs, [{ n: 'Convex', l: 2 }, { n: 'Figma', l: 3 }]);

  // 4b. Update member rich metadata (manager, timezone, weekly capacity, onboarding, notes)
  const patchMaya = await fetch(`${base}/api/orgs/current/members/${encodeURIComponent(maya.userId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({
      meta: {
        managerId: devon.userId,
        tz: 'America/New_York',
        hours: '09:00–17:30',
        weeks: [60, 75, 80, 90, 65, 55, 50, 50],
        onboard: [true, true, true, false, false],
        notes: [{ id: 'n1', kind: 'Recognition', text: 'Shipped clean People UI', date: '2026-12-01' }]
      }
    })
  });
  assert.equal(patchMaya.status, 200);

  // 4c. Persist workspace people-state (leaves, custom roles, saved views)
  const stateRes = await fetch(`${base}/api/orgs/current/people-state`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({
      leaves: [{ id: 'lv_1', userId: maya.userId, type: 'Annual', start: '2026-12-10', end: '2026-12-12', status: 'Approved' }],
      savedViews: [{ id: 'vw_1', name: 'Canvas Team', team: team.id }]
    })
  });
  assert.equal(stateRes.status, 200);
  const stateBody = await stateRes.json();
  assert.equal(stateBody.peopleWorkspace.leaves.length, 1);
  assert.equal(stateBody.peopleWorkspace.savedViews.length, 1);

  // 5. Verify Directory returns all 3 members, rich meta, team needs, peopleState, and live workSummary
  const dirRes = await fetch(`${base}/api/orgs/current/directory`, { headers: { cookie } });
  assert.equal(dirRes.status, 200);
  const dir = await dirRes.json();
  assert.equal(dir.ok, true);
  assert.ok(dir.callerUserId);
  assert.equal(dir.members.length, 3);
  const squadMembers = dir.members.filter((m) => m.teamId === team.id);
  assert.equal(squadMembers.length, 2);
  assert.ok(squadMembers.every((m) => m.workSummary && typeof m.workSummary.activeTasks === 'number'));
  const dirMaya = dir.members.find((m) => m.userId === maya.userId);
  assert.equal(dirMaya.meta.managerId, devon.userId);
  assert.equal(dir.organization.settings.peopleWorkspace.leaves.length, 1);

  // 6. Verify invitation creation, renewal, & revocation
  const invRes = await fetch(`${base}/api/orgs/current/invitations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ inviteType: 'link', role: 'MEMBER', teamId: team.id })
  });
  assert.equal(invRes.status, 201);
  const { invitations } = await invRes.json();
  assert.equal(invitations.length, 1);

  const renewRes = await fetch(`${base}/api/orgs/current/invitations/${encodeURIComponent(invitations[0].id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ action: 'renew' })
  });
  assert.equal(renewRes.status, 200);

  const revRes = await fetch(`${base}/api/orgs/current/invitations/${encodeURIComponent(invitations[0].id)}`, {
    method: 'DELETE',
    headers: { cookie }
  });
  assert.equal(revRes.status, 200);

  // 7. Verify redesigned /dashboard/people/ HTML serves cleanly with marker & no duplicate Team Members link
  const pageRes = await fetch(`${base}/dashboard/people/`, { headers: { cookie } });
  assert.equal(pageRes.status, 200);
  const html = await pageRes.text();
  assert.ok(html.includes('id="ppl-content"'));
  assert.ok(html.includes('id="ppl-btn-add-member"'));
  assert.ok(!html.includes('href="/dashboard/team/"'));
});
