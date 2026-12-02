import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { db } from './db.js';
import { config } from './config.js';
import {
  BACKUP_TABLES,
  ENTITY_SCOPE_TABLES,
  loadVerifiedSnapshotArchive,
  runBackupNow,
  recordBackupAuditLog,
  sanitizeErrorText,
  getBackupConfig
} from './backup-engine.js';
import { verifyCloudinaryAssets } from './backup-storage.js';
import {
  syncUserToConvex,
  syncBoardToConvex,
  syncProjectPlanToConvex,
  syncFolderToConvex,
  syncFileToConvex,
  syncOrgToConvex,
  syncOrgMembershipToConvex,
  syncLeafToConvex,
  syncCrmToConvex
} from './convex.js';

export const RESTORE_MODES = new Set(['test_restore', 'selective_restore', 'full_restore']);

/**
 * Single-use, short-lived confirmation challenge tokens to prevent duplicate,
 * replayed, or accidental restore requests.
 */
const pendingChallenges = new Map();
const CHALLENGE_TTL_MS = 10 * 60 * 1000;

function pruneExpiredChallenges() {
  const now = Date.now();
  for (const [token, entry] of pendingChallenges.entries()) {
    if (entry.expiresAt <= now || entry.used) {
      pendingChallenges.delete(token);
    }
  }
}

function getTableColumns(targetDb, tableName) {
  return targetDb.prepare(`PRAGMA table_info(${tableName})`).all();
}

function getExistingTables(targetDb) {
  return new Set(
    targetDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name)
  );
}

/**
 * Resolve selective restore scope into validated allowlisted table names.
 */
export function resolveRestoreTables(mode, scope = null, availableTables = []) {
  const allowed = new Set(BACKUP_TABLES);
  const avail = availableTables.filter((t) => allowed.has(t));

  if (mode === 'full_restore' || mode === 'test_restore') {
    return avail;
  }

  const requested = new Set();
  if (scope && Array.isArray(scope.tables)) {
    for (const t of scope.tables) {
      if (allowed.has(t) && avail.includes(t)) requested.add(t);
    }
  }
  if (scope && Array.isArray(scope.domains)) {
    for (const domain of scope.domains) {
      const domainTables = ENTITY_SCOPE_TABLES[domain] || [];
      for (const t of domainTables) {
        if (allowed.has(t) && avail.includes(t)) requested.add(t);
      }
    }
  }
  // Preserve parent-before-child ordering from BACKUP_TABLES
  return BACKUP_TABLES.filter((t) => requested.has(t));
}

/**
 * Validate every document row against the target SQLite table schema before insert.
 */
function sanitizeRowForTable(row, colDefs) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    throw new Error('Restore document must be a plain object.');
  }
  const clean = {};
  for (const col of colDefs) {
    const val = row[col.name];
    if (val === undefined) {
      if (col.notnull && col.dflt_value === null && !col.pk) {
        throw new Error(`Missing required column "${col.name}"`);
      }
      continue;
    }
    if (val === null) {
      if (col.notnull && col.dflt_value === null && !col.pk) {
        throw new Error(`Null value for NOT NULL column "${col.name}"`);
      }
      clean[col.name] = null;
      continue;
    }
    if (typeof val === 'object') {
      clean[col.name] = JSON.stringify(val);
    } else if (typeof val === 'boolean') {
      clean[col.name] = val ? 1 : 0;
    } else {
      clean[col.name] = val;
    }
  }
  return clean;
}

function upsertRowsIntoTable(targetDb, tableName, rows, { filterUserId = null, filterOrgId = null, filterRecordIds = null } = {}) {
  const colDefs = getTableColumns(targetDb, tableName);
  if (!colDefs.length) return { inserted: 0, skipped: 0 };
  const colNamesSet = new Set(colDefs.map((c) => c.name));
  const pkCol = (colDefs.find((c) => c.pk === 1) || colDefs[0]).name;

  let filtered = Array.isArray(rows) ? rows : [];
  if (filterOrgId !== null && filterOrgId !== undefined && String(filterOrgId).trim() !== '') {
    const oid = String(filterOrgId).trim();
    if (tableName === 'organizations') {
      filtered = filtered.filter((r) => String(r.id) === oid);
    } else if (colNamesSet.has('org_id')) {
      filtered = filtered.filter((r) => String(r.org_id) === oid);
    }
  }
  if (filterUserId !== null && filterUserId !== undefined && String(filterUserId).trim() !== '') {
    const uid = String(filterUserId).trim();
    if (colNamesSet.has('user_id')) {
      filtered = filtered.filter((r) => String(r.user_id) === uid);
    } else if (tableName === 'users') {
      filtered = filtered.filter((r) => String(r.id) === uid);
    }
  }
  if (Array.isArray(filterRecordIds) && filterRecordIds.length > 0) {
    const idSet = new Set(filterRecordIds.map(String));
    filtered = filtered.filter((r) => {
      const candidate = r[pkCol] ?? r.id ?? r.board_id;
      return candidate !== undefined && idSet.has(String(candidate));
    });
  }

  let inserted = 0;
  for (const rawRow of filtered) {
    const clean = sanitizeRowForTable(rawRow, colDefs);
    const cols = Object.keys(clean);
    if (!cols.length) continue;
    const placeholders = cols.map(() => '?').join(', ');
    const values = cols.map((c) => clean[c]);
    targetDb
      .prepare(`INSERT OR REPLACE INTO ${tableName} (${cols.join(', ')}) VALUES (${placeholders})`)
      .run(...values);
    inserted += 1;
  }

  return { inserted, skipped: (Array.isArray(rows) ? rows.length : 0) - inserted };
}

/* ================================================================== *
 * Post-Restore Integrity, Relationship & Media Verification
 * ================================================================== */

export async function verifyRestoredDatabase(targetDb, payload, targetTables, { verifyMedia = true } = {}) {
  const existing = getExistingTables(targetDb);
  const tableChecks = {};
  const relationshipIssues = [];
  let countMismatches = 0;

  for (const table of targetTables) {
    if (!existing.has(table)) continue;
    const actualCount = Number(targetDb.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get().cnt || 0);
    const expectedCount = Array.isArray(payload.tables[table]) ? payload.tables[table].length : 0;
    tableChecks[table] = { expected: expectedCount, actual: actualCount, ok: actualCount >= expectedCount };
    if (actualCount < expectedCount) countMismatches += 1;
  }

  // Referential & logical relationship checks
  if (existing.has('project_plans') && existing.has('boards')) {
    const orphanPlans = targetDb
      .prepare(
        `SELECT COUNT(*) AS cnt FROM project_plans p
          WHERE p.board_id != 'project-planning-workspace'
            AND NOT EXISTS (SELECT 1 FROM boards b WHERE b.id = p.board_id)`
      )
      .get();
    if (Number(orphanPlans?.cnt || 0) > 0) {
      relationshipIssues.push(`${orphanPlans.cnt} project_plans reference missing boards`);
    }
  }

  if (existing.has('user_files') && existing.has('user_folders')) {
    const orphanFiles = targetDb
      .prepare(
        `SELECT COUNT(*) AS cnt FROM user_files f
          WHERE f.folder_id IS NOT NULL AND f.folder_id != ''
            AND NOT EXISTS (SELECT 1 FROM user_folders d WHERE d.id = f.folder_id)`
      )
      .get();
    if (Number(orphanFiles?.cnt || 0) > 0) {
      relationshipIssues.push(`${orphanFiles.cnt} user_files reference missing folders`);
    }
  }

  if (existing.has('org_memberships') && existing.has('organizations')) {
    const orphanMembers = targetDb
      .prepare(
        `SELECT COUNT(*) AS cnt FROM org_memberships m
          WHERE NOT EXISTS (SELECT 1 FROM organizations o WHERE o.id = m.org_id)`
      )
      .get();
    if (Number(orphanMembers?.cnt || 0) > 0) {
      relationshipIssues.push(`${orphanMembers.cnt} org_memberships reference missing organizations`);
    }
  }

  // SQLite PRAGMA foreign_key_check
  let fkViolations = 0;
  try {
    const fkRows = targetDb.prepare('PRAGMA foreign_key_check').all();
    fkViolations = fkRows.length;
    if (fkViolations > 0) {
      relationshipIssues.push(`${fkViolations} SQLite foreign key violation(s) detected`);
    }
  } catch {}

  // Media reference verification
  let mediaReport = { ok: true, total: 0, verified: 0, missing: 0, errors: [] };
  const mediaManifest = Array.isArray(payload.mediaManifest) ? payload.mediaManifest : [];
  if (verifyMedia && mediaManifest.length > 0) {
    mediaReport = await verifyCloudinaryAssets(mediaManifest);
  }

  const integrityOk = countMismatches === 0 && relationshipIssues.length === 0 && mediaReport.ok;

  return {
    ok: integrityOk,
    countMismatches,
    tableChecks,
    relationshipIssues,
    fkViolations,
    media: {
      ok: mediaReport.ok,
      total: mediaReport.total,
      verified: mediaReport.verified,
      missing: mediaReport.missing,
      errors: (mediaReport.errors || []).slice(0, 10)
    },
    checkedAt: Date.now()
  };
}

/* ================================================================== *
 * Step 1: Prepare Restore Plan, Impact Analysis & Challenge Token
 * ================================================================== */

export async function prepareRestorePlan({ backupId, mode = 'test_restore', scope = null, actor }) {
  if (!actor || !actor.id) throw new Error('Administrator identity is required.');
  if (!RESTORE_MODES.has(mode)) {
    throw new Error(`Invalid restore mode: ${mode}. Must be test_restore, selective_restore, or full_restore.`);
  }

  const loaded = await loadVerifiedSnapshotArchive(backupId);
  const { snapshot, payload } = loaded;
  const availableTables = Object.keys(payload.tables || {});
  const targetTables = resolveRestoreTables(mode, scope, availableTables);

  if (mode === 'selective_restore' && targetTables.length === 0) {
    throw new Error('Selective restore requires at least one valid table or domain in scope.');
  }

  const existing = getExistingTables(db);
  const coverage = [];
  let totalBackupRows = 0;
  let totalCurrentRows = 0;

  for (const table of targetTables) {
    const backupCount = Array.isArray(payload.tables[table]) ? payload.tables[table].length : 0;
    const currentCount = existing.has(table)
      ? Number(db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get().cnt || 0)
      : 0;
    totalBackupRows += backupCount;
    totalCurrentRows += currentCount;
    coverage.push({
      table,
      backupRows: backupCount,
      currentRows: currentCount,
      delta: backupCount - currentCount
    });
  }

  pruneExpiredChallenges();
  const challengeToken = `rst_${crypto.randomBytes(18).toString('base64url')}`;
  const requiredPhrase = mode === 'full_restore' ? `RESTORE ${backupId}` : '';
  const scopeHash = crypto.createHash('sha256').update(JSON.stringify(scope || {})).digest('hex');

  pendingChallenges.set(challengeToken, {
    token: challengeToken,
    backupId,
    mode,
    scopeHash,
    actorId: String(actor.id),
    requiredPhrase,
    used: false,
    expiresAt: Date.now() + CHALLENGE_TTL_MS
  });

  const impact =
    mode === 'test_restore'
      ? 'Safe dry-run into an isolated in-memory staging database. Zero production records will be modified.'
      : mode === 'selective_restore'
        ? `Will safely upsert ${totalBackupRows} record(s) across ${targetTables.length} selected table(s) after creating a pre-restore safety backup. Unrelated tables and records are preserved.`
        : `DESTRUCTIVE FULL RESTORE: Will replace ${targetTables.length} production tables (${totalCurrentRows} current rows -> ${totalBackupRows} backup rows). Any data created after ${new Date(snapshot.createdAt).toISOString()} will be overwritten. A pre-restore safety backup will be created automatically, and immutable audit logs will be preserved.`;

  recordBackupAuditLog({
    backupId,
    actor,
    operationType: 'restore_plan',
    triggerType: 'manual',
    source: loaded.loadedFrom,
    destination: mode === 'test_restore' ? 'staging_sandbox' : 'production',
    status: 'completed',
    recordsProcessed: totalBackupRows,
    filesProcessed: snapshot.filesCount,
    verificationStatus: 'verified',
    restoreScope: JSON.stringify({ mode, tables: targetTables, userId: scope?.userId || null }),
    confirmationEvent: 'challenge_issued'
  });

  return {
    backupId,
    mode,
    snapshot: {
      backupId: snapshot.backupId,
      backupType: snapshot.backupType,
      triggerType: snapshot.triggerType,
      source: snapshot.source,
      destination: snapshot.destination,
      createdAt: snapshot.createdAt,
      sizeBytes: snapshot.sizeBytes,
      recordsCount: snapshot.recordsCount,
      filesCount: snapshot.filesCount,
      verificationStatus: snapshot.verificationStatus,
      checksum: snapshot.checksum
    },
    loadedFrom: loaded.loadedFrom,
    targetTables,
    coverage,
    totalBackupRows,
    totalCurrentRows,
    impact,
    willCreatePreRestoreBackup: mode !== 'test_restore',
    requiresConfirmation: mode !== 'test_restore',
    requiresSecondConfirmation: mode === 'full_restore',
    requiredPhrase,
    challengeToken,
    expiresInMs: CHALLENGE_TTL_MS
  };
}

/* ================================================================== *
 * Step 2: Execute Restore (Test, Selective, or Full)
 * ================================================================== */

function cloneSchemaToStagingDb(stagingDb, targetTables) {
  const schemas = db
    .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL")
    .all();
  for (const row of schemas) {
    if (!targetTables.includes(row.name)) continue;
    stagingDb.exec(row.sql);
  }
}

async function syncRestoredEntitiesToConvex(payload, targetTables) {
  if (config.isTest) return { synced: 0, skipped: true };
  let synced = 0;
  try {
    if (targetTables.includes('users') && Array.isArray(payload.tables.users)) {
      for (const u of payload.tables.users) {
        await syncUserToConvex(u, u.password_hash);
        synced += 1;
      }
    }
    if (targetTables.includes('boards') && Array.isArray(payload.tables.boards)) {
      for (const b of payload.tables.boards) {
        if (!b.user_id) continue;
        let state = {};
        try { state = JSON.parse(b.state_json || '{}'); } catch {}
        await syncBoardToConvex({ ...b, state }, b.user_id, b.id);
        synced += 1;
      }
    }
    if (targetTables.includes('project_plans') && Array.isArray(payload.tables.project_plans)) {
      for (const p of payload.tables.project_plans) {
        if (!p.user_id) continue;
        let plan = {};
        try { plan = JSON.parse(p.plan_json || '{}'); } catch {}
        await syncProjectPlanToConvex(p.board_id, plan, p.user_id);
        synced += 1;
      }
    }
    if (targetTables.includes('user_folders') && Array.isArray(payload.tables.user_folders)) {
      for (const f of payload.tables.user_folders) {
        if (!f.user_id) continue;
        await syncFolderToConvex(f.user_id, f);
        synced += 1;
      }
    }
    if (targetTables.includes('user_files') && Array.isArray(payload.tables.user_files)) {
      for (const f of payload.tables.user_files) {
        if (!f.user_id) continue;
        await syncFileToConvex(f.user_id, f);
        synced += 1;
      }
    }
    if (targetTables.includes('organizations') && Array.isArray(payload.tables.organizations)) {
      for (const o of payload.tables.organizations) {
        await syncOrgToConvex(o);
        synced += 1;
      }
    }
    if (targetTables.includes('org_memberships') && Array.isArray(payload.tables.org_memberships)) {
      for (const m of payload.tables.org_memberships) {
        await syncOrgMembershipToConvex(m);
        synced += 1;
      }
    }
    if (targetTables.includes('user_leaf_workspaces') && Array.isArray(payload.tables.user_leaf_workspaces)) {
      for (const l of payload.tables.user_leaf_workspaces) {
        let ws = {};
        try { ws = JSON.parse(l.workspace_json || '{}'); } catch {}
        await syncLeafToConvex(l.user_id, ws, l.updated_at);
        synced += 1;
      }
    }
    if (targetTables.includes('user_crm_workspaces') && Array.isArray(payload.tables.user_crm_workspaces)) {
      for (const c of payload.tables.user_crm_workspaces) {
        let data = {};
        try { data = JSON.parse(c.data_json || '{}'); } catch {}
        await syncCrmToConvex(c.user_id, data, c.updated_at);
        synced += 1;
      }
    }
  } catch (err) {
    return { synced, error: sanitizeErrorText(err) };
  }
  return { synced, skipped: false };
}

export async function executeRestore({
  backupId,
  mode = 'test_restore',
  scope = null,
  challengeToken = '',
  confirmed = false,
  secondConfirmation = '',
  actor,
  _simulateInterruptAfterTable = null
}) {
  if (!actor || !actor.id) throw new Error('Administrator authorization required.');
  if (!RESTORE_MODES.has(mode)) throw new Error(`Unsupported restore mode: ${mode}`);

  const startedAt = Date.now();
  const jobId = `rjob_${startedAt.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const scopeSummary = JSON.stringify({ mode, scope: scope || null });

  // Validate one-time challenge token & confirmation safeguards for production restores
  let confirmationEvent = 'test_restore_auto';
  if (mode !== 'test_restore') {
    pruneExpiredChallenges();
    const challenge = pendingChallenges.get(String(challengeToken || ''));
    if (!challenge) {
      throw new Error('Invalid or expired restore confirmation token. Please re-preview the restore plan.');
    }
    if (challenge.used) {
      throw new Error('Restore confirmation token has already been used (replay blocked).');
    }
    if (challenge.actorId !== String(actor.id) || challenge.backupId !== backupId || challenge.mode !== mode) {
      throw new Error('Restore confirmation token does not match this administrator, backup, or restore mode.');
    }
    const scopeHash = crypto.createHash('sha256').update(JSON.stringify(scope || {})).digest('hex');
    if (challenge.scopeHash !== scopeHash) {
      throw new Error('Restore scope changed after confirmation preview. Please re-confirm.');
    }
    if (!confirmed) {
      throw new Error('Explicit administrator confirmation is required before production restoration.');
    }
    if (mode === 'full_restore') {
      const expected = `RESTORE ${backupId}`;
      if (String(secondConfirmation || '').trim() !== expected) {
        throw new Error(`Destructive full restore requires second confirmation phrase: "${expected}".`);
      }
      confirmationEvent = 'double_confirmed';
    } else {
      confirmationEvent = 'confirmed';
    }
    // Consume token immediately so duplicate/replayed requests cannot execute twice.
    challenge.used = true;
    pendingChallenges.delete(challenge.token);
  }

  // Record restore job start
  db.prepare(`
    INSERT INTO backup_jobs (
      job_id, backup_id, operation_type, backup_type, trigger_type, source, destination,
      status, idempotency_key, scope_json, records_processed, files_processed, size_bytes,
      checksum, verification_status, verification_json, retry_count, max_retries,
      next_retry_at, started_at, completed_at, duration_ms, error_details, actor_id,
      created_at, updated_at
    ) VALUES (?, ?, 'restore', ?, 'manual', ?, ?, 'running', '', ?, 0, 0, 0, '', 'pending', '{}', 0, 0, 0, ?, 0, 0, '', ?, ?, ?)
  `).run(
    jobId,
    backupId,
    mode,
    backupId,
    mode === 'test_restore' ? 'staging_sandbox' : 'sqlite+convex',
    scopeSummary,
    startedAt,
    String(actor.id),
    startedAt,
    startedAt
  );

  let preRestoreBackupId = '';
  let recordsProcessed = 0;
  let filesProcessed = 0;

  try {
    const loaded = await loadVerifiedSnapshotArchive(backupId);
    const { snapshot, payload } = loaded;
    const availableTables = Object.keys(payload.tables || {});
    const targetTables = resolveRestoreTables(mode, scope, availableTables);

    if (!targetTables.length) {
      throw new Error('No valid target tables selected for restore.');
    }

    filesProcessed = Array.isArray(payload.mediaManifest) ? payload.mediaManifest.length : 0;

    // ------------------------------------------------------------------
    // MODE 1: TEST RESTORE (Isolated Ephemeral Staging Sandbox)
    // ------------------------------------------------------------------
    if (mode === 'test_restore') {
      const stagingDb = new DatabaseSync(':memory:');
      try {
        cloneSchemaToStagingDb(stagingDb, targetTables);
        stagingDb.exec('PRAGMA foreign_keys = OFF');
        for (const table of targetTables) {
          const res = upsertRowsIntoTable(stagingDb, table, payload.tables[table] || []);
          recordsProcessed += res.inserted;
        }
        stagingDb.exec('PRAGMA foreign_keys = ON');

        const cfg = getBackupConfig();
        const healthSummary = await verifyRestoredDatabase(stagingDb, payload, targetTables, {
          verifyMedia: cfg.cloudinaryVerifyEnabled
        });

        const completedAt = Date.now();
        const durationMs = Math.max(1, completedAt - startedAt);
        const status = healthSummary.ok ? 'completed' : 'partial';
        const verificationStatus = healthSummary.ok ? 'verified' : 'failed';

        db.prepare(`
          UPDATE backup_jobs
             SET status = ?, records_processed = ?, files_processed = ?, size_bytes = ?,
                 checksum = ?, verification_status = ?, verification_json = ?,
                 completed_at = ?, duration_ms = ?, updated_at = ?
           WHERE job_id = ?
        `).run(
          status,
          recordsProcessed,
          filesProcessed,
          snapshot.sizeBytes,
          snapshot.checksum,
          verificationStatus,
          JSON.stringify(healthSummary),
          completedAt,
          durationMs,
          completedAt,
          jobId
        );

        recordBackupAuditLog({
          jobId,
          backupId,
          actor,
          operationType: 'restore',
          triggerType: 'manual',
          source: loaded.loadedFrom,
          destination: 'staging_sandbox',
          status,
          durationMs,
          recordsProcessed,
          filesProcessed,
          verificationStatus,
          restoreScope: scopeSummary,
          confirmationEvent,
          metadata: { mode, staging: true, healthSummary }
        });

        return {
          ok: healthSummary.ok,
          jobId,
          backupId,
          mode,
          status,
          recordsProcessed,
          filesProcessed,
          durationMs,
          preRestoreBackupId: '',
          healthSummary
        };
      } finally {
        try { stagingDb.close(); } catch {}
      }
    }

    // ------------------------------------------------------------------
    // PRE-RESTORE SAFETY BACKUP (Mandatory for Selective & Full Restore)
    // ------------------------------------------------------------------
    const preRes = await runBackupNow({
      backupType: 'pre_restore',
      triggerType: 'pre_restore',
      actor,
      pinned: true
    });
    if (!preRes.ok || !preRes.snapshot) {
      throw new Error(`Pre-restore safety backup failed; aborting production restore (${preRes.error || 'unknown error'}).`);
    }
    preRestoreBackupId = preRes.snapshot.backupId;

    // ------------------------------------------------------------------
    // MODE 2 & 3: SELECTIVE RESTORE or FULL RESTORE (Transactional)
    // ------------------------------------------------------------------
    const existingTables = getExistingTables(db);
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const table of targetTables) {
        if (!existingTables.has(table)) continue;
        if (mode === 'full_restore') {
          db.prepare(`DELETE FROM ${table}`).run();
        }
        const res = upsertRowsIntoTable(db, table, payload.tables[table] || [], {
          filterUserId: mode === 'selective_restore' ? scope?.userId : null,
          filterOrgId: mode === 'selective_restore' ? scope?.orgId : null,
          filterRecordIds: mode === 'selective_restore' ? scope?.recordIds : null
        });
        recordsProcessed += res.inserted;

        if (_simulateInterruptAfterTable && table === _simulateInterruptAfterTable) {
          throw new Error(`Simulated restore interruption after table "${table}"`);
        }
      }
      db.exec('COMMIT');
    } catch (txErr) {
      try { db.exec('ROLLBACK'); } catch {}
      throw txErr;
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }

    // Sync restored entities to Convex Cloud
    const convexSync = await syncRestoredEntitiesToConvex(payload, targetTables);

    // Post-restore integrity, relationship, and media verification
    const cfg = getBackupConfig();
    const healthSummary = await verifyRestoredDatabase(db, payload, targetTables, {
      verifyMedia: cfg.cloudinaryVerifyEnabled
    });
    healthSummary.convexSync = convexSync;
    healthSummary.preRestoreBackupId = preRestoreBackupId;

    const completedAt = Date.now();
    const durationMs = Math.max(1, completedAt - startedAt);
    const incomplete = !healthSummary.ok || Boolean(convexSync.error);
    const finalStatus = incomplete ? 'partial' : 'completed';
    const verificationStatus = incomplete ? 'failed' : 'verified';
    const warnMsg = incomplete
      ? sanitizeErrorText(
          [
            ...(healthSummary.relationshipIssues || []),
            ...(healthSummary.media?.errors || []),
            convexSync.error || ''
          ]
            .filter(Boolean)
            .join(' | ') || 'Post-restore verification reported warnings'
        )
      : '';

    db.prepare(`
      UPDATE backup_jobs
         SET status = ?, records_processed = ?, files_processed = ?, size_bytes = ?,
             checksum = ?, verification_status = ?, verification_json = ?,
             completed_at = ?, duration_ms = ?, error_details = ?, updated_at = ?
       WHERE job_id = ?
    `).run(
      finalStatus,
      recordsProcessed,
      filesProcessed,
      snapshot.sizeBytes,
      snapshot.checksum,
      verificationStatus,
      JSON.stringify(healthSummary),
      completedAt,
      durationMs,
      warnMsg,
      completedAt,
      jobId
    );

    recordBackupAuditLog({
      jobId,
      backupId,
      actor,
      operationType: 'restore',
      triggerType: 'manual',
      source: loaded.loadedFrom,
      destination: 'sqlite+convex',
      status: finalStatus,
      durationMs,
      recordsProcessed,
      filesProcessed,
      verificationStatus,
      restoreScope: scopeSummary,
      confirmationEvent,
      errorDetails: warnMsg,
      metadata: {
        mode,
        preRestoreBackupId,
        targetTables,
        healthSummary
      }
    });

    return {
      ok: !incomplete,
      jobId,
      backupId,
      mode,
      status: finalStatus,
      recordsProcessed,
      filesProcessed,
      durationMs,
      preRestoreBackupId,
      healthSummary,
      warning: warnMsg
    };
  } catch (err) {
    const completedAt = Date.now();
    const durationMs = Math.max(1, completedAt - startedAt);
    const safeErr = sanitizeErrorText(err);
    const isInterrupted = /interrupt/i.test(safeErr);
    const failStatus = isInterrupted ? 'interrupted' : 'failed';

    db.prepare(`
      UPDATE backup_jobs
         SET status = ?, verification_status = 'failed', completed_at = ?,
             duration_ms = ?, error_details = ?, updated_at = ?
       WHERE job_id = ?
    `).run(failStatus, completedAt, durationMs, safeErr, completedAt, jobId);

    recordBackupAuditLog({
      jobId,
      backupId,
      actor,
      operationType: 'restore',
      triggerType: 'manual',
      source: backupId,
      destination: mode === 'test_restore' ? 'staging_sandbox' : 'sqlite+convex',
      status: failStatus,
      durationMs,
      recordsProcessed,
      filesProcessed,
      verificationStatus: 'failed',
      restoreScope: scopeSummary,
      confirmationEvent,
      errorDetails: safeErr,
      metadata: { mode, preRestoreBackupId, rolledBack: true }
    });

    return {
      ok: false,
      jobId,
      backupId,
      mode,
      status: failStatus,
      recordsProcessed,
      filesProcessed,
      durationMs,
      preRestoreBackupId,
      error: safeErr
    };
  }
}
