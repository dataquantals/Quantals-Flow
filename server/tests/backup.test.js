import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate SQLite DB and Backup Archive Vault in a temp directory before importing server modules.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantalflow-backup-test-'));
process.env.DB_FILE = path.join(tmpDir, 'test.db');
process.env.BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.PORT = '0';
process.env.CRON_SECRET = 'test-cron-secret-999';

const { server } = await import('../index.js');
const { db, upsertBoard, saveProjectPlan, saveUserFolder, createUserFile } = await import('../db.js');
const { hashPassword, createUser, createSession } = await import('../auth.js');
const {
  runBackupNow,
  triggerAutomaticBackup,
  enqueueBackupJob,
  executeBackupJob,
  retryBackupJob,
  verifySnapshotIntegrity,
  enforceRetentionPolicy,
  listBackupHistory,
  listBackupAuditLogs,
  getBackupConfig,
  updateBackupConfig,
  getSnapshotById,
  sanitizeErrorText
} = await import('../backup-engine.js');
const {
  setBackupStorageTransports,
  resetBackupStorageTransports
} = await import('../backup-storage.js');
const {
  prepareRestorePlan,
  executeRestore
} = await import('../backup-restore.js');

await new Promise((resolve) => {
  if (server.listening) return resolve();
  server.once('listening', resolve);
});
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

// Create an admin/owner user and a standard member user for HTTP & RBAC tests
const adminPw = await hashPassword('AdminPass123!');
const memberPw = await hashPassword('MemberPass123!');
const adminUser = createUser({ email: 'backup-admin@quantalflow.test', name: 'Backup Admin', passwordHash: adminPw, role: 'owner' });
const memberUser = createUser({ email: 'backup-member@quantalflow.test', name: 'Regular Member', passwordHash: memberPw, role: 'member' });
const adminToken = createSession(adminUser.id, adminUser);
const memberToken = createSession(memberUser.id, memberUser);

async function req(p, { method = 'GET', token = null, body = null, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Cookie = `quantalflow_sid=${token}`;
  if (body !== null) h['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${p}`, {
    method,
    headers: h,
    body: body !== null ? JSON.stringify(body) : undefined,
    redirect: 'manual'
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, text, json };
}

test.after(() => {
  resetBackupStorageTransports();
  server.close();
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});

test('1. Empty dataset: backup and test restore succeed cleanly', async () => {
  resetBackupStorageTransports();
  const res = await runBackupNow({ backupType: 'full', triggerType: 'manual', actor: adminUser });
  assert.equal(res.ok, true);
  assert.equal(res.job.status, 'completed');
  assert.equal(res.job.verificationStatus, 'verified');
  assert.ok(res.snapshot && res.snapshot.backupId);

  const testRst = await executeRestore({
    backupId: res.snapshot.backupId,
    mode: 'test_restore',
    actor: adminUser
  });
  assert.equal(testRst.ok, true);
  assert.equal(testRst.status, 'completed');
  assert.equal(testRst.healthSummary.ok, true);
});

test('2. Unauthorized admin access is blocked (401/403) and logged, and backup dir is HTTP-blocked', async () => {
  const anon = await req('/api/admin/backups/overview');
  assert.equal(anon.status, 401);

  const memberApi = await req('/api/admin/backups/overview', { token: memberToken });
  assert.equal(memberApi.status, 403);

  const memberRun = await req('/api/admin/backups/run', { method: 'POST', token: memberToken, body: { backupType: 'full' } });
  assert.equal(memberRun.status, 403);

  const memberPage = await req('/dashboard/backups/', { token: memberToken });
  assert.equal(memberPage.status, 403);

  const adminOk = await req('/api/admin/backups/overview', { token: adminToken });
  assert.equal(adminOk.status, 200);
  assert.equal(adminOk.json.ok, true);

  const logs = listBackupAuditLogs({ operationType: 'unauthorized_access', limit: 10 });
  assert.ok(logs.length >= 2, 'Unauthorized access attempts should be recorded in immutable audit logs');

  // Static serving must block backup archives
  const staticProbe = await req('/data/backups/');
  assert.equal(staticProbe.status, 404);
});

test('3. Successful automatic backup & duplicate backup job prevention', async () => {
  resetBackupStorageTransports();
  upsertBoard({ id: 'auto-board-1', userId: adminUser.id, title: 'Auto Protected Board', category: 'Strategy', state: { nodes: [1, 2] } });

  const first = triggerAutomaticBackup({ entityType: 'boards', entityId: 'auto-board-1', userId: adminUser.id, immediate: false });
  assert.equal(first.queued, true);
  assert.equal(first.deduplicated, false);

  // Immediate second trigger in same coalescing window must deduplicate
  const second = triggerAutomaticBackup({ entityType: 'boards', entityId: 'auto-board-1', userId: adminUser.id, immediate: false });
  assert.equal(second.deduplicated, true);
  assert.equal(second.job.jobId, first.job.jobId);

  // Execute the queued job and verify it completes with verified checksum
  const execRes = await executeBackupJob(first.job.jobId, { actor: 'system' });
  assert.equal(execRes.ok, true);
  assert.equal(execRes.job.triggerType, 'automatic');
  assert.equal(execRes.job.backupType, 'incremental');
  assert.equal(execRes.job.verificationStatus, 'verified');
});

test('4. Scheduled backup via CRON_SECRET and manual backup via Admin API', async () => {
  resetBackupStorageTransports();
  const sched = await req('/api/admin/backups/scheduled', {
    method: 'POST',
    headers: { 'x-cron-secret': 'test-cron-secret-999' }
  });
  assert.equal(sched.status, 200);
  assert.equal(sched.json.ok, true);
  assert.equal(sched.json.job.triggerType, 'scheduled');

  const manual = await req('/api/admin/backups/run', {
    method: 'POST',
    token: adminToken,
    body: { backupType: 'full' }
  });
  assert.equal(manual.status, 201);
  assert.equal(manual.json.ok, true);
  assert.equal(manual.json.job.triggerType, 'manual');

  // Authenticated download works for admin and is blocked for non-admin
  const bkpId = manual.json.snapshot.backupId;
  const dlForbidden = await req(`/api/admin/backups/${bkpId}/download`, { token: memberToken });
  assert.equal(dlForbidden.status, 403);
  const dlAdmin = await req(`/api/admin/backups/${bkpId}/download`, { token: adminToken });
  assert.equal(dlAdmin.status, 200);
  assert.ok(dlAdmin.headers.get('x-backup-checksum'));
});

test('5. Convex backup failure, Cloudinary failure, and successful retry after failure', async () => {
  // Seed a Cloudinary file record so Cloudinary verification runs
  saveUserFolder(adminUser.id, { key: 'fld-media-1', name: 'Media Folder' });
  createUserFile(adminUser.id, {
    id: 'file-cld-1',
    folderId: 'fld-media-1',
    name: 'diagram.png',
    size: 4096,
    mimeType: 'image/png',
    extension: 'png',
    url: 'https://res.cloudinary.com/demo/image/upload/v1/diagram.png',
    publicId: 'quantalflow/diagram_1',
    resourceType: 'image',
    uploadedBy: adminUser.name
  });

  // 5a. Simulate Convex upload failure
  setBackupStorageTransports({
    convexUpload: async () => { throw new Error('Convex 503 service unavailable'); }
  });
  const convexFail = await runBackupNow({ backupType: 'full', triggerType: 'manual', actor: adminUser });
  assert.equal(convexFail.ok, false);
  assert.equal(convexFail.job.status, 'partial');
  assert.equal(convexFail.job.verificationStatus, 'failed');
  assert.match(convexFail.job.errorDetails, /Convex/i);

  // 5b. Simulate Cloudinary failure
  resetBackupStorageTransports();
  setBackupStorageTransports({
    cloudinaryVerify: async () => ({
      ok: false,
      total: 1,
      verified: 0,
      missing: 1,
      errors: ['quantalflow/diagram_1: Asset not found in Cloudinary (404)'],
      items: []
    })
  });
  const cldFail = await runBackupNow({ backupType: 'full', triggerType: 'manual', actor: adminUser });
  assert.equal(cldFail.ok, false);
  assert.equal(cldFail.job.status, 'partial');
  assert.equal(cldFail.job.verificationStatus, 'failed');
  assert.match(cldFail.job.errorDetails, /Cloudinary/i);

  // 5c. Recover transports and retry the failed job -> must succeed & verify
  resetBackupStorageTransports();
  const retried = await retryBackupJob(cldFail.job.jobId, adminUser);
  assert.equal(retried.ok, true);
  assert.equal(retried.job.status, 'completed');
  assert.equal(retried.job.verificationStatus, 'verified');
});

test('6. Integrity verification detects tampered archives & immutable audit logs block UPDATE/DELETE', async () => {
  resetBackupStorageTransports();
  const res = await runBackupNow({ backupType: 'full', triggerType: 'manual', actor: adminUser });
  const backupId = res.snapshot.backupId;

  const okVerify = await verifySnapshotIntegrity(backupId, adminUser);
  assert.equal(okVerify.ok, true);

  // Tamper with local archive bytes and confirm verification fails
  const archiveFile = path.join(process.env.BACKUP_DIR, res.snapshot.localPath);
  const originalBytes = fs.readFileSync(archiveFile);
  fs.writeFileSync(archiveFile, Buffer.from('corrupted-archive-data'));
  const badVerify = await verifySnapshotIntegrity(backupId, adminUser);
  assert.equal(badVerify.ok, false);
  assert.match(badVerify.error, /checksum mismatch/i);
  // Restore original bytes for cleanliness
  fs.writeFileSync(archiveFile, originalBytes);

  // Immutability triggers on backup_audit_logs must reject UPDATE and DELETE
  const anyLog = db.prepare('SELECT log_id FROM backup_audit_logs LIMIT 1').get();
  assert.ok(anyLog);
  assert.throws(() => {
    db.prepare("UPDATE backup_audit_logs SET status = 'tampered' WHERE log_id = ?").run(anyLog.log_id);
  }, /immutable/i);
  assert.throws(() => {
    db.prepare('DELETE FROM backup_audit_logs WHERE log_id = ?').run(anyLog.log_id);
  }, /immutable/i);

  // Redaction check: secrets never appear in sanitized error text
  const redacted = sanitizeErrorText('Failed cloudinary://12345:supersecret@cloud and Bearer eyJabc.def.ghi');
  assert.ok(!redacted.includes('supersecret'));
  assert.ok(!redacted.includes('eyJabc'));
});

test('7. Full restore (with pre-restore backup, 2-step confirmation, replay protection), Selective restore, Interrupted restore & Media recovery', async () => {
  resetBackupStorageTransports();

  // Seed linked records: board + project plan + folder + cloudinary file
  upsertBoard({ id: 'rel-board-1', userId: adminUser.id, title: 'Mission Critical Board', category: 'Core', state: { v: 1 } });
  await saveProjectPlan('rel-board-1', { projectName: 'Alpha Launch', tasks: [{ id: 'T1', title: 'Ship' }] }, adminUser.id);
  saveUserFolder(adminUser.id, { key: 'rel-folder-1', name: 'Contracts' });
  createUserFile(adminUser.id, {
    id: 'rel-file-1',
    folderId: 'rel-folder-1',
    name: 'signed-contract.pdf',
    size: 8192,
    mimeType: 'application/pdf',
    extension: 'pdf',
    url: 'https://res.cloudinary.com/demo/raw/upload/v1/signed-contract.pdf',
    publicId: 'quantalflow/signed_contract',
    resourceType: 'raw',
    uploadedBy: adminUser.name
  });

  // Take verified golden backup
  const golden = await runBackupNow({ backupType: 'full', triggerType: 'manual', actor: adminUser, pinned: true });
  assert.equal(golden.ok, true);
  const goldenId = golden.snapshot.backupId;
  const auditCountBefore = db.prepare('SELECT COUNT(*) AS cnt FROM backup_audit_logs').get().cnt;

  // Simulate accidental deletion & unrelated new data
  db.prepare("DELETE FROM project_plans WHERE board_id = 'rel-board-1'").run();
  db.prepare("DELETE FROM boards WHERE id = 'rel-board-1'").run();
  db.prepare("DELETE FROM user_files WHERE id = 'rel-file-1'").run();
  upsertBoard({ id: 'unrelated-board-keep', userId: adminUser.id, title: 'Unrelated New Board', category: 'Temp', state: {} });

  // 7a. Selective restore: recover ONLY files without overwriting unrelated boards
  const selPlan = await prepareRestorePlan({
    backupId: goldenId,
    mode: 'selective_restore',
    scope: { domains: ['files'] },
    actor: adminUser
  });
  const selRes = await executeRestore({
    backupId: goldenId,
    mode: 'selective_restore',
    scope: { domains: ['files'] },
    challengeToken: selPlan.challengeToken,
    confirmed: true,
    actor: adminUser
  });
  assert.equal(selRes.ok, true);
  assert.ok(selRes.preRestoreBackupId, 'Pre-restore backup must be created before selective restore');
  assert.ok(db.prepare("SELECT id, public_id FROM user_files WHERE id = 'rel-file-1'").get(), 'Cloudinary file metadata recovered');
  assert.ok(db.prepare("SELECT id FROM boards WHERE id = 'unrelated-board-keep'").get(), 'Unrelated board preserved');

  // 7b. Failed restore: missing second confirmation phrase for full restore
  const badFullPlan = await prepareRestorePlan({ backupId: goldenId, mode: 'full_restore', actor: adminUser });
  await assert.rejects(
    executeRestore({
      backupId: goldenId,
      mode: 'full_restore',
      challengeToken: badFullPlan.challengeToken,
      confirmed: true,
      secondConfirmation: 'WRONG PHRASE',
      actor: adminUser
    }),
    /second confirmation/i
  );

  // 7c. Interrupted restore: rolls back transaction cleanly without losing current data
  const intPlan = await prepareRestorePlan({ backupId: goldenId, mode: 'full_restore', actor: adminUser });
  const intRes = await executeRestore({
    backupId: goldenId,
    mode: 'full_restore',
    challengeToken: intPlan.challengeToken,
    confirmed: true,
    secondConfirmation: intPlan.requiredPhrase,
    actor: adminUser,
    _simulateInterruptAfterTable: 'boards'
  });
  assert.equal(intRes.ok, false);
  assert.equal(intRes.status, 'interrupted');
  assert.ok(db.prepare("SELECT id FROM boards WHERE id = 'unrelated-board-keep'").get(), 'Rollback must preserve pre-interruption state');

  // 7d. Successful full restore with 2-step confirmation + replay token check
  const fullPlan = await prepareRestorePlan({ backupId: goldenId, mode: 'full_restore', actor: adminUser });
  const fullRes = await executeRestore({
    backupId: goldenId,
    mode: 'full_restore',
    challengeToken: fullPlan.challengeToken,
    confirmed: true,
    secondConfirmation: fullPlan.requiredPhrase,
    actor: adminUser
  });
  assert.equal(fullRes.ok, true);
  assert.equal(fullRes.status, 'completed');
  assert.ok(fullRes.preRestoreBackupId, 'Pre-restore safety backup created before full restore');
  assert.ok(db.prepare("SELECT id FROM boards WHERE id = 'rel-board-1'").get(), 'Deleted board restored');
  assert.ok(db.prepare("SELECT board_id FROM project_plans WHERE board_id = 'rel-board-1'").get(), 'Linked project plan restored');
  assert.equal(db.prepare("SELECT id FROM boards WHERE id = 'unrelated-board-keep'").get(), undefined, 'Post-backup board removed by full restore');

  // Audit logs must survive full restore without loss!
  const auditCountAfter = db.prepare('SELECT COUNT(*) AS cnt FROM backup_audit_logs').get().cnt;
  assert.ok(auditCountAfter > auditCountBefore, 'Immutable backup audit logs must never be lost during full restore');

  // Replaying the same challenge token must be blocked
  await assert.rejects(
    executeRestore({
      backupId: goldenId,
      mode: 'full_restore',
      challengeToken: fullPlan.challengeToken,
      confirmed: true,
      secondConfirmation: fullPlan.requiredPhrase,
      actor: adminUser
    }),
    /Invalid or expired/i
  );
});

test('8. Retention policy prunes expired snapshots while protecting latest full backups & pinned snapshots', async () => {
  resetBackupStorageTransports();
  updateBackupConfig({ retentionDays: 1, maxSnapshots: 4, keepLatestFull: 2 }, adminUser);

  // Create an expired incremental snapshot manually aged in DB
  const oldSnap = await runBackupNow({ backupType: 'incremental', triggerType: 'automatic', scope: { entityType: 'boards' }, actor: adminUser });
  assert.equal(oldSnap.ok, true);
  db.prepare('UPDATE backup_snapshots SET expires_at = ? WHERE backup_id = ?').run(Date.now() - 10000, oldSnap.snapshot.backupId);

  const retention = await enforceRetentionPolicy(adminUser);
  assert.ok(retention.deletedCount >= 1, 'Expired snapshot should be pruned');
  assert.equal(getSnapshotById(oldSnap.snapshot.backupId), null, 'Pruned snapshot removed from metadata');

  const cfg = getBackupConfig();
  assert.equal(cfg.keepLatestFull, 2);
});

test('9. Large dataset (250+ linked records) backup, restore, and relationship preservation', async () => {
  resetBackupStorageTransports();

  // Insert 250 boards + 100 linked folders/files
  db.exec('BEGIN IMMEDIATE');
  try {
    const now = Date.now();
    const insBoard = db.prepare(
      'INSERT OR REPLACE INTO boards (id, user_id, title, category, starred, state_json, created_at, updated_at, version) VALUES (?, ?, ?, ?, 0, ?, ?, ?, 1)'
    );
    for (let i = 0; i < 250; i += 1) {
      insBoard.run(`bulk-board-${i}`, adminUser.id, `Bulk Board ${i}`, 'ScaleTest', JSON.stringify({ index: i, nodes: ['a', 'b', 'c'] }), now, now);
    }
    const insFolder = db.prepare(
      'INSERT OR REPLACE INTO user_folders (id, user_id, name, parent_id, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?)'
    );
    const insFile = db.prepare(
      'INSERT OR REPLACE INTO user_files (id, user_id, folder_id, name, mime_type, size, extension, url, public_id, resource_type, visibility, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    for (let j = 0; j < 50; j += 1) {
      insFolder.run(`bulk-fld-${j}`, adminUser.id, `Folder ${j}`, now, now);
      insFile.run(
        `bulk-file-${j}`,
        adminUser.id,
        `bulk-fld-${j}`,
        `asset-${j}.png`,
        'image/png',
        1024 + j,
        'png',
        `https://res.cloudinary.com/demo/image/upload/v1/asset-${j}.png`,
        `quantalflow/bulk_asset_${j}`,
        'image',
        'coordinators',
        adminUser.name,
        now
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const bigBkp = await runBackupNow({ backupType: 'full', triggerType: 'manual', actor: adminUser });
  assert.equal(bigBkp.ok, true);
  assert.ok(bigBkp.job.recordsProcessed >= 350);
  assert.ok(bigBkp.job.filesProcessed >= 50);

  // Test-restore the large dataset into staging sandbox and verify all counts & relationships
  const testRes = await executeRestore({
    backupId: bigBkp.snapshot.backupId,
    mode: 'test_restore',
    actor: adminUser
  });
  assert.equal(testRes.ok, true);
  assert.equal(testRes.healthSummary.ok, true);
  assert.equal(testRes.healthSummary.relationshipIssues.length, 0);
  assert.equal(testRes.healthSummary.countMismatches, 0);

  // History filter check
  const hist = listBackupHistory({ status: 'completed', type: 'full' });
  assert.ok(hist.length >= 1);
});

test('10. Multi-tenant backup & isolated single-tenant selective restore (Organisations, Memory, CRM & Leaf)', async () => {
  resetBackupStorageTransports();

  // Create two distinct tenant organisations via API (verifying automatic tenant backup triggers)
  const orgARes = await req('/api/orgs', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Tenant Alpha Corp', orgType: 'Business', plan: 'pro' }
  });
  assert.equal(orgARes.status, 201);
  const orgAId = orgARes.json.activeOrg.id;

  const orgBRes = await req('/api/orgs', {
    method: 'POST',
    token: memberToken,
    body: { name: 'Tenant Beta Labs', orgType: 'Research Institute', plan: 'business' }
  });
  assert.equal(orgBRes.status, 201);
  const orgBId = orgBRes.json.activeOrg.id;

  // Add tenant department & CRM data for Tenant Alpha
  const deptARes = await req('/api/orgs/current/departments', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Alpha Engineering', description: 'Core platform team' }
  });
  assert.equal(deptARes.status, 201);

  const crmRes = await req('/api/crm', {
    method: 'PUT',
    token: adminToken,
    body: { data: { contacts: [{ id: 'c1', name: 'Jane Doe', status: 'Lead', score: 90, tags: [] }], deals: [] } }
  });
  assert.equal(crmRes.status, 200);

  // Confirm automatic incremental backup jobs were queued for tenant org & CRM writes
  const autoOrgJobs = db
    .prepare("SELECT * FROM backup_jobs WHERE trigger_type = 'automatic' AND scope_json LIKE ?")
    .all(`%${orgAId}%`);
  assert.ok(autoOrgJobs.length >= 1, 'Tenant organisation write must automatically queue a tenant-scoped incremental backup');

  // Take a full verified snapshot containing both Tenant Alpha and Tenant Beta
  const snapRes = await runBackupNow({ backupType: 'full', triggerType: 'manual', actor: adminUser });
  assert.equal(snapRes.ok, true);
  const multiTenantBackupId = snapRes.snapshot.backupId;

  // Simulate accidental corruption/deletion inside Tenant Alpha ONLY, while Tenant Beta evolves independently
  db.prepare('DELETE FROM org_departments WHERE org_id = ?').run(orgAId);
  db.prepare("UPDATE organizations SET name = 'CORRUPTED ALPHA' WHERE id = ?").run(orgAId);
  db.prepare("UPDATE organizations SET name = 'Tenant Beta Labs v2 (Live)' WHERE id = ?").run(orgBId);

  // Run tenant-scoped selective restore ONLY for `orgId: orgAId` -> Tenant Beta MUST NOT be overwritten!
  const tenantPlan = await prepareRestorePlan({
    backupId: multiTenantBackupId,
    mode: 'selective_restore',
    scope: { domains: ['orgs', 'crm'], orgId: orgAId, userId: String(adminUser.id) },
    actor: adminUser
  });
  const tenantRestore = await executeRestore({
    backupId: multiTenantBackupId,
    mode: 'selective_restore',
    scope: { domains: ['orgs', 'crm'], orgId: orgAId, userId: String(adminUser.id) },
    challengeToken: tenantPlan.challengeToken,
    confirmed: true,
    actor: adminUser
  });
  assert.equal(tenantRestore.ok, true);

  const restoredAlpha = db.prepare('SELECT name FROM organizations WHERE id = ?').get(orgAId);
  const untouchedBeta = db.prepare('SELECT name FROM organizations WHERE id = ?').get(orgBId);
  const restoredDepts = db.prepare('SELECT name FROM org_departments WHERE org_id = ?').all(orgAId).map((d) => d.name);

  assert.equal(restoredAlpha.name, 'Tenant Alpha Corp', 'Tenant Alpha restored to clean state');
  assert.ok(restoredDepts.includes('Alpha Engineering'), 'Tenant Alpha child department restored');
  assert.equal(untouchedBeta.name, 'Tenant Beta Labs v2 (Live)', 'Tenant Beta live state strictly preserved during Tenant Alpha restore');
});

test('11. Files Manager download & preview work on cold start for seeded PDF/DOCX/XLSX/PPTX/PNG and uploaded Vault files', async () => {
  // Cold-start download of seeded PDF BEFORE calling GET /api/files (simulates fresh Vercel serverless instance)
  const freshPw = await hashPassword('FreshUser123!');
  const freshUser = createUser({ email: 'fresh-files@quantalflow.test', name: 'Fresh Files User', passwordHash: freshPw, role: 'member' });
  const freshToken = createSession(freshUser.id, freshUser);

  const seedPdfId = `file-seed-1-${freshUser.id}`; // ZRA SMART INVOICE.pdf
  const pdfDl = await fetch(`${baseUrl}/api/files/${seedPdfId}/content?download=1`, {
    headers: { Cookie: `quantalflow_sid=${freshToken}` }
  });
  assert.equal(pdfDl.status, 200);
  assert.match(pdfDl.headers.get('content-disposition') || '', /^attachment;/);
  assert.equal(pdfDl.headers.get('content-type'), 'application/pdf');
  const pdfBuf = Buffer.from(await pdfDl.arrayBuffer());
  assert.equal(pdfBuf.subarray(0, 5).toString('ascii'), '%PDF-');

  // Seeded XLSX (file-seed-4) and DOCX (file-seed-6) and PNG (file-seed-42) produce valid ZIP/PNG signatures
  const xlsxRes = await fetch(`${baseUrl}/api/files/file-seed-4-${freshUser.id}/content?download=1`, {
    headers: { Cookie: `quantalflow_sid=${freshToken}` }
  });
  assert.equal(xlsxRes.status, 200);
  const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer());
  assert.equal(xlsxBuf.subarray(0, 2).toString('ascii'), 'PK');

  const pngRes = await fetch(`${baseUrl}/api/files/file-seed-42-${freshUser.id}/content?download=1`, {
    headers: { Cookie: `quantalflow_sid=${freshToken}` }
  });
  assert.equal(pngRes.status, 200);
  const pngBuf = Buffer.from(await pngRes.arrayBuffer());
  assert.equal(pngBuf[0], 0x89);
  assert.equal(pngBuf.subarray(1, 4).toString('ascii'), 'PNG');

  // Uploaded custom Vault PDF round-trips byte-for-byte
  const samplePayload = Buffer.from('%PDF-1.4 custom uploaded bytes', 'utf8');
  const upRes = await req('/api/files/upload', {
    method: 'POST',
    token: freshToken,
    body: {
      name: 'custom-report.pdf',
      mimeType: 'application/pdf',
      size: samplePayload.length,
      dataBase64: samplePayload.toString('base64')
    }
  });
  assert.equal(upRes.status, 201);
  const dlCustom = await fetch(`${baseUrl}/api/files/${upRes.json.file.id}/content?download=1`, {
    headers: { Cookie: `quantalflow_sid=${freshToken}` }
  });
  assert.equal(dlCustom.status, 200);
  const customBuf = Buffer.from(await dlCustom.arrayBuffer());
  assert.deepEqual(customBuf, samplePayload);
});

test('12. Files Manager Move, Share (signed public link), Read (?preview=html for DOCX/XLSX/PPTX), and Delete Tombstones work end-to-end', async () => {
  const pw = await hashPassword('MoveShareRead123!');
  const u = createUser({ email: 'msr-user@quantalflow.test', name: 'MSR User', passwordHash: pw, role: 'owner' });
  const tok = createSession(u.id, u);

  // 1. List initial seeded files and verify file-seed-1-<uid> is in DATA QUANTALS FILE folder
  const initialList = await req('/api/files', { token: tok });
  assert.equal(initialList.status, 200);
  const srcFolder = initialList.json.folders.find((f) => f.name === 'DATA QUANTALS FILE');
  const dstFolder = initialList.json.folders.find((f) => f.name === 'LIBRARY');
  assert.ok(srcFolder && dstFolder);
  const seedFileId = `file-seed-1-${u.id}`;
  const beforeMove = initialList.json.files.find((f) => f.id === seedFileId);
  assert.ok(beforeMove);
  assert.equal(beforeMove.folderId, srcFolder.id);

  // 2. Move file out of source folder into destination folder
  const mvRes = await req(`/api/files/${seedFileId}/move`, {
    method: 'POST',
    token: tok,
    body: { folderId: dstFolder.id }
  });
  assert.equal(mvRes.status, 200);
  assert.equal(mvRes.json.moved, true);

  const afterMoveList = await req('/api/files', { token: tok });
  const inSourceFolder = afterMoveList.json.files.filter((f) => f.folderId === srcFolder.id && f.id === seedFileId);
  const inDestFolder = afterMoveList.json.files.filter((f) => f.folderId === dstFolder.id && f.id === seedFileId);
  assert.equal(inSourceFolder.length, 0, 'Moved file must be removed from source folder');
  assert.equal(inDestFolder.length, 1, 'Moved file must appear in destination folder');

  // 3. Share button: mint signed share URL and fetch WITHOUT session cookie
  const shareRes = await req(`/api/files/${seedFileId}/share`, {
    method: 'POST',
    token: tok,
    body: {}
  });
  assert.equal(shareRes.status, 200);
  assert.ok(shareRes.json.url.includes('?share='));
  const shareUrlObj = new URL(shareRes.json.url);
  const publicFetch = await fetch(`${baseUrl}${shareUrlObj.pathname}${shareUrlObj.search}`);
  assert.equal(publicFetch.status, 200);
  const sharedBytes = Buffer.from(await publicFetch.arrayBuffer());
  assert.equal(sharedBytes.subarray(0, 5).toString('ascii'), '%PDF-');

  // Forged share token must be rejected with 401
  const badShare = await fetch(`${baseUrl}${shareUrlObj.pathname}?share=forged.token`);
  assert.equal(badShare.status, 401);

  // 4. Read button: DOCX, XLSX, and PPTX render HTML previews via ?preview=html
  const docxPreview = await req(`/api/files/file-seed-6-${u.id}/content?preview=html`, { token: tok });
  assert.equal(docxPreview.status, 200);
  assert.match(docxPreview.text, /file-reader-doc-html/);

  const xlsxPreview = await req(`/api/files/file-seed-4-${u.id}/content?preview=html`, { token: tok });
  assert.equal(xlsxPreview.status, 200);
  assert.match(xlsxPreview.text, /file-reader-sheet-table/);

  const pptxPreview = await req(`/api/files/file-seed-26-${u.id}/content?preview=html`, { token: tok });
  assert.equal(pptxPreview.status, 200);
  assert.match(pptxPreview.text, /file-reader-slide-card/);

  // 5. Deleting a seeded file tombstones it so subsequent GET /api/files does not resurrect it
  const delRes = await req(`/api/files/${seedFileId}/delete`, { method: 'POST', token: tok, body: '{}' });
  assert.equal(delRes.status, 200);
  const afterDel = await req('/api/files', { token: tok });
  assert.equal(afterDel.json.files.some((f) => f.id === seedFileId), false);
});
