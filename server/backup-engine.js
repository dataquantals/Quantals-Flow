import crypto from 'node:crypto';
import { db } from './db.js';
import './orgs.js';
import './memory-engine.js';
import { config } from './config.js';
import { convexMutation } from './convex.js';
import {
  compressSnapshotJson,
  decompressAndVerifyArchive,
  writeLocalArchive,
  readLocalArchive,
  deleteLocalArchive,
  getLocalVaultStats,
  uploadArchiveToConvex,
  downloadArchiveFromConvex,
  deleteArchiveFromConvex,
  checkConvexDestinationHealth,
  isS3Configured,
  uploadArchiveToS3,
  downloadArchiveFromS3,
  deleteArchiveFromS3,
  checkS3DestinationHealth,
  verifyCloudinaryAssets,
  checkCloudinaryHealth
} from './backup-storage.js';

export const BACKUP_SCHEMA_VERSION = 1;

/**
 * Application tables included in full snapshots, ordered by parent-before-child
 * dependency so relational integrity is preserved during restore.
 */
export const BACKUP_TABLES = [
  'users',
  'organizations',
  'org_departments',
  'org_teams',
  'org_memberships',
  'org_invitations',
  'org_memory_items',
  'user_active_org',
  'org_memory_records',
  'org_memory_settings',
  'workspace_members',
  'boards',
  'board_members',
  'invitations',
  'project_plans',
  'files',
  'user_folders',
  'user_files',
  'user_file_orders',
  'user_preferences',
  'user_quotations',
  'user_invoices',
  'user_receipts',
  'user_notepads',
  'knowledge_hub',
  'os_workspace',
  'user_leaf_workspaces',
  'user_crm_workspaces'
];

/**
 * Entity scope mapping for cost-efficient incremental automatic backups.
 * Each user write backs up only its affected entity domain rather than the full DB.
 */
export const ENTITY_SCOPE_TABLES = {
  users: ['users'],
  boards: ['boards', 'board_members'],
  project_plans: ['boards', 'project_plans'],
  files: ['user_folders', 'user_files'],
  folders: ['user_folders', 'user_files'],
  quotations: ['user_quotations'],
  invoices: ['user_invoices'],
  receipts: ['user_receipts'],
  notepads: ['user_notepads'],
  knowledge: ['knowledge_hub'],
  os: ['os_workspace'],
  leaf: ['user_leaf_workspaces'],
  crm: ['user_crm_workspaces'],
  orgs: ['organizations', 'org_departments', 'org_teams', 'org_memberships', 'org_invitations', 'org_memory_items', 'user_active_org'],
  memory: ['org_memory_records', 'org_memory_settings'],
  workspace: ['workspace_members', 'invitations']
};

export const FREQUENCY_INTERVAL_MS = {
  hourly: 60 * 60 * 1000,
  '6h': 6 * 60 * 60 * 1000,
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000
};

/* ================================================================== *
 * SQLite Tables & Immutable Audit Log Triggers
 * ================================================================== */

db.exec(`
  CREATE TABLE IF NOT EXISTS user_leaf_workspaces (
    user_id        INTEGER PRIMARY KEY,
    workspace_json TEXT    NOT NULL DEFAULT '{}',
    updated_at     INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_crm_workspaces (
    user_id    INTEGER PRIMARY KEY,
    data_json  TEXT    NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL
  );
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS backup_jobs (
    job_id              TEXT    PRIMARY KEY,
    backup_id           TEXT    DEFAULT '',
    operation_type      TEXT    NOT NULL,
    backup_type         TEXT    NOT NULL,
    trigger_type        TEXT    NOT NULL,
    source              TEXT    NOT NULL DEFAULT 'sqlite+convex',
    destination         TEXT    NOT NULL DEFAULT 'local_vault+convex',
    status              TEXT    NOT NULL DEFAULT 'queued',
    idempotency_key     TEXT    DEFAULT '',
    scope_json          TEXT    DEFAULT '{}',
    records_processed   INTEGER NOT NULL DEFAULT 0,
    files_processed     INTEGER NOT NULL DEFAULT 0,
    size_bytes          INTEGER NOT NULL DEFAULT 0,
    checksum            TEXT    DEFAULT '',
    verification_status TEXT    NOT NULL DEFAULT 'pending',
    verification_json   TEXT    DEFAULT '{}',
    retry_count         INTEGER NOT NULL DEFAULT 0,
    max_retries         INTEGER NOT NULL DEFAULT 3,
    next_retry_at       INTEGER DEFAULT 0,
    started_at          INTEGER DEFAULT 0,
    completed_at        INTEGER DEFAULT 0,
    duration_ms         INTEGER NOT NULL DEFAULT 0,
    error_details       TEXT    DEFAULT '',
    actor_id            TEXT    NOT NULL DEFAULT 'system',
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL
  );
`);
db.exec('CREATE INDEX IF NOT EXISTS idx_backup_jobs_created ON backup_jobs(created_at DESC)');
db.exec('CREATE INDEX IF NOT EXISTS idx_backup_jobs_status ON backup_jobs(status)');
db.exec('CREATE INDEX IF NOT EXISTS idx_backup_jobs_idemp ON backup_jobs(idempotency_key)');

db.exec(`
  CREATE TABLE IF NOT EXISTS backup_snapshots (
    backup_id           TEXT    PRIMARY KEY,
    job_id              TEXT    NOT NULL,
    backup_type         TEXT    NOT NULL,
    trigger_type        TEXT    NOT NULL,
    source              TEXT    NOT NULL,
    destination         TEXT    NOT NULL,
    status              TEXT    NOT NULL,
    schema_version      INTEGER NOT NULL DEFAULT 1,
    storage_provider    TEXT    NOT NULL DEFAULT 'local_vault',
    convex_storage_id   TEXT    DEFAULT '',
    local_path          TEXT    DEFAULT '',
    s3_key              TEXT    DEFAULT '',
    checksum            TEXT    NOT NULL,
    size_bytes          INTEGER NOT NULL DEFAULT 0,
    records_count       INTEGER NOT NULL DEFAULT 0,
    files_count         INTEGER NOT NULL DEFAULT 0,
    tables_json         TEXT    NOT NULL DEFAULT '{}',
    media_manifest_json TEXT    NOT NULL DEFAULT '[]',
    verification_status TEXT    NOT NULL DEFAULT 'pending',
    verified_at         INTEGER DEFAULT 0,
    expires_at          INTEGER DEFAULT 0,
    pinned              INTEGER NOT NULL DEFAULT 0,
    actor_id            TEXT    NOT NULL DEFAULT 'system',
    created_at          INTEGER NOT NULL
  );
`);
db.exec('CREATE INDEX IF NOT EXISTS idx_backup_snapshots_created ON backup_snapshots(created_at DESC)');
db.exec('CREATE INDEX IF NOT EXISTS idx_backup_snapshots_status ON backup_snapshots(status)');

db.exec(`
  CREATE TABLE IF NOT EXISTS backup_config (
    key                       TEXT    PRIMARY KEY,
    auto_protect_enabled      INTEGER NOT NULL DEFAULT 1,
    frequency                 TEXT    NOT NULL DEFAULT 'daily',
    retention_days            INTEGER NOT NULL DEFAULT 30,
    max_snapshots             INTEGER NOT NULL DEFAULT 50,
    keep_latest_full          INTEGER NOT NULL DEFAULT 3,
    debounce_ms               INTEGER NOT NULL DEFAULT 30000,
    cloudinary_verify_enabled INTEGER NOT NULL DEFAULT 1,
    last_scheduled_at         INTEGER DEFAULT 0,
    next_scheduled_at         INTEGER DEFAULT 0,
    updated_by                TEXT    NOT NULL DEFAULT 'system',
    updated_at                INTEGER NOT NULL
  );
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS backup_audit_logs (
    log_id              TEXT    PRIMARY KEY,
    job_id              TEXT    DEFAULT '',
    backup_id           TEXT    DEFAULT '',
    actor_id            TEXT    NOT NULL DEFAULT 'system',
    actor_name          TEXT    NOT NULL DEFAULT 'System',
    operation_type      TEXT    NOT NULL,
    trigger_type        TEXT    NOT NULL DEFAULT 'manual',
    source              TEXT    NOT NULL DEFAULT '',
    destination         TEXT    NOT NULL DEFAULT '',
    status              TEXT    NOT NULL,
    duration_ms         INTEGER NOT NULL DEFAULT 0,
    records_processed   INTEGER NOT NULL DEFAULT 0,
    files_processed     INTEGER NOT NULL DEFAULT 0,
    verification_status TEXT    NOT NULL DEFAULT 'pending',
    retry_count         INTEGER NOT NULL DEFAULT 0,
    restore_scope       TEXT    DEFAULT '',
    confirmation_event  TEXT    DEFAULT '',
    error_details       TEXT    DEFAULT '',
    metadata_json       TEXT    NOT NULL DEFAULT '{}',
    created_at          INTEGER NOT NULL
  );
`);
db.exec('CREATE INDEX IF NOT EXISTS idx_backup_audit_created ON backup_audit_logs(created_at DESC)');
db.exec('CREATE INDEX IF NOT EXISTS idx_backup_audit_op ON backup_audit_logs(operation_type)');

// Database-level immutability guards: backup audit logs can NEVER be updated or deleted.
db.exec(`
  CREATE TRIGGER IF NOT EXISTS trg_backup_audit_no_update
  BEFORE UPDATE ON backup_audit_logs
  BEGIN
    SELECT RAISE(ABORT, 'backup_audit_logs records are immutable and cannot be updated');
  END;
`);
db.exec(`
  CREATE TRIGGER IF NOT EXISTS trg_backup_audit_no_delete
  BEFORE DELETE ON backup_audit_logs
  BEGIN
    SELECT RAISE(ABORT, 'backup_audit_logs records are immutable and cannot be deleted');
  END;
`);

// Ensure default configuration row exists.
(function ensureDefaultBackupConfig() {
  const existing = db.prepare("SELECT key FROM backup_config WHERE key = 'default'").get();
  if (!existing) {
    const now = Date.now();
    db.prepare(`
      INSERT INTO backup_config (
        key, auto_protect_enabled, frequency, retention_days, max_snapshots,
        keep_latest_full, debounce_ms, cloudinary_verify_enabled,
        last_scheduled_at, next_scheduled_at, updated_by, updated_at
      ) VALUES ('default', 1, 'daily', 30, 50, 3, 30000, 1, 0, ?, 'system', ?)
    `).run(now + FREQUENCY_INTERVAL_MS.daily, now);
  }
})();

/* ================================================================== *
 * Redaction & Safe Logging
 * ================================================================== */

export function sanitizeErrorText(errOrMsg) {
  let msg = typeof errOrMsg === 'string' ? errOrMsg : (errOrMsg && errOrMsg.message) || String(errOrMsg || '');
  msg = msg
    .replace(/cloudinary:\/\/[^\s'"]+/gi, 'cloudinary://[REDACTED]')
    .replace(/rediss?:\/\/[^\s'"]+/gi, 'redis://[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/scrypt\$[^\s'"]+/gi, '[REDACTED_HASH]')
    .replace(/(secret|password|token|api_key|apiKey|authorization)\s*[:=]\s*[^\s,;}"']+/gi, '$1=[REDACTED]');
  return msg.slice(0, 500);
}

export function recordBackupAuditLog({
  jobId = '',
  backupId = '',
  actor = null,
  operationType = 'backup',
  triggerType = 'manual',
  source = 'sqlite+convex',
  destination = '',
  status = 'completed',
  durationMs = 0,
  recordsProcessed = 0,
  filesProcessed = 0,
  verificationStatus = 'pending',
  retryCount = 0,
  restoreScope = '',
  confirmationEvent = '',
  errorDetails = '',
  metadata = {}
} = {}) {
  const logId = `bal_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const createdAt = Date.now();
  const isSystem = !actor || actor === 'system' || actor === 'System';
  const actorId = isSystem ? 'system' : String(actor.id || actor.actorId || 'system');
  const actorName = isSystem ? 'System' : String(actor.name || actor.email || `Admin #${actorId}`);
  const safeError = sanitizeErrorText(errorDetails);
  const safeMeta = JSON.stringify(metadata || {});

  db.prepare(`
    INSERT INTO backup_audit_logs (
      log_id, job_id, backup_id, actor_id, actor_name, operation_type, trigger_type,
      source, destination, status, duration_ms, records_processed, files_processed,
      verification_status, retry_count, restore_scope, confirmation_event,
      error_details, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    logId,
    String(jobId || ''),
    String(backupId || ''),
    actorId,
    actorName,
    String(operationType),
    String(triggerType),
    String(source || ''),
    String(destination || ''),
    String(status),
    Math.max(0, Number(durationMs) || 0),
    Math.max(0, Number(recordsProcessed) || 0),
    Math.max(0, Number(filesProcessed) || 0),
    String(verificationStatus || 'pending'),
    Math.max(0, Number(retryCount) || 0),
    String(restoreScope || ''),
    String(confirmationEvent || ''),
    safeError,
    safeMeta,
    createdAt
  );

  // Mirror immutable audit log to Convex (best-effort, non-blocking).
  if (!config.isTest) {
    convexMutation('backups:recordAuditLog', {
      logId,
      jobId: jobId || undefined,
      backupId: backupId || undefined,
      actorId,
      actorName,
      operationType: String(operationType),
      triggerType: String(triggerType),
      source: String(source || ''),
      destination: String(destination || ''),
      status: String(status),
      durationMs: Math.max(0, Number(durationMs) || 0),
      recordsProcessed: Math.max(0, Number(recordsProcessed) || 0),
      filesProcessed: Math.max(0, Number(filesProcessed) || 0),
      verificationStatus: String(verificationStatus || 'pending'),
      retryCount: Math.max(0, Number(retryCount) || 0),
      restoreScope: restoreScope || undefined,
      confirmationEvent: confirmationEvent || undefined,
      errorDetails: safeError || undefined,
      metadataJson: safeMeta,
      createdAt
    }).catch(() => {});
  }

  return logId;
}

/* ================================================================== *
 * Configuration Management
 * ================================================================== */

export function getBackupConfig() {
  const row = db.prepare("SELECT * FROM backup_config WHERE key = 'default'").get();
  if (!row) {
    return {
      autoProtectEnabled: true,
      frequency: 'daily',
      retentionDays: 30,
      maxSnapshots: 50,
      keepLatestFull: 3,
      debounceMs: 30000,
      cloudinaryVerifyEnabled: true,
      lastScheduledAt: 0,
      nextScheduledAt: Date.now() + FREQUENCY_INTERVAL_MS.daily,
      updatedBy: 'system',
      updatedAt: Date.now()
    };
  }
  return {
    autoProtectEnabled: Boolean(row.auto_protect_enabled),
    frequency: row.frequency || 'daily',
    retentionDays: Number(row.retention_days) || 30,
    maxSnapshots: Number(row.max_snapshots) || 50,
    keepLatestFull: Number(row.keep_latest_full) || 3,
    debounceMs: Number(row.debounce_ms) || 30000,
    cloudinaryVerifyEnabled: Boolean(row.cloudinary_verify_enabled),
    lastScheduledAt: Number(row.last_scheduled_at) || 0,
    nextScheduledAt: Number(row.next_scheduled_at) || 0,
    updatedBy: row.updated_by || 'system',
    updatedAt: Number(row.updated_at) || 0
  };
}

export function updateBackupConfig(patch = {}, actor = null) {
  const current = getBackupConfig();
  const frequency = FREQUENCY_INTERVAL_MS[patch.frequency] ? patch.frequency : current.frequency;
  const retentionDays = Math.max(1, Math.min(3650, Number(patch.retentionDays ?? current.retentionDays) || 30));
  const maxSnapshots = Math.max(3, Math.min(1000, Number(patch.maxSnapshots ?? current.maxSnapshots) || 50));
  const keepLatestFull = Math.max(1, Math.min(maxSnapshots, Number(patch.keepLatestFull ?? current.keepLatestFull) || 3));
  const debounceMs = Math.max(1000, Math.min(300000, Number(patch.debounceMs ?? current.debounceMs) || 30000));
  const autoProtectEnabled = patch.autoProtectEnabled !== undefined ? Boolean(patch.autoProtectEnabled) : current.autoProtectEnabled;
  const cloudinaryVerifyEnabled = patch.cloudinaryVerifyEnabled !== undefined ? Boolean(patch.cloudinaryVerifyEnabled) : current.cloudinaryVerifyEnabled;

  const now = Date.now();
  const lastScheduledAt = patch.lastScheduledAt !== undefined ? Number(patch.lastScheduledAt) : current.lastScheduledAt;
  const nextScheduledAt =
    patch.nextScheduledAt !== undefined
      ? Number(patch.nextScheduledAt)
      : (lastScheduledAt > 0 ? lastScheduledAt : now) + FREQUENCY_INTERVAL_MS[frequency];
  const updatedBy = actor ? String(actor.id || actor.email || 'admin') : 'system';

  db.prepare(`
    UPDATE backup_config
       SET auto_protect_enabled = ?,
           frequency = ?,
           retention_days = ?,
           max_snapshots = ?,
           keep_latest_full = ?,
           debounce_ms = ?,
           cloudinary_verify_enabled = ?,
           last_scheduled_at = ?,
           next_scheduled_at = ?,
           updated_by = ?,
           updated_at = ?
     WHERE key = 'default'
  `).run(
    autoProtectEnabled ? 1 : 0,
    frequency,
    retentionDays,
    maxSnapshots,
    keepLatestFull,
    debounceMs,
    cloudinaryVerifyEnabled ? 1 : 0,
    lastScheduledAt,
    nextScheduledAt,
    updatedBy,
    now
  );

  const updated = getBackupConfig();

  if (actor) {
    recordBackupAuditLog({
      actor,
      operationType: 'config_update',
      triggerType: 'manual',
      source: 'admin_ui',
      destination: 'backup_config',
      status: 'completed',
      verificationStatus: 'verified',
      metadata: {
        frequency: updated.frequency,
        retentionDays: updated.retentionDays,
        maxSnapshots: updated.maxSnapshots,
        keepLatestFull: updated.keepLatestFull,
        autoProtectEnabled: updated.autoProtectEnabled,
        cloudinaryVerifyEnabled: updated.cloudinaryVerifyEnabled
      }
    });
  }

  if (!config.isTest) {
    convexMutation('backups:saveConfig', {
      autoProtectEnabled: updated.autoProtectEnabled,
      frequency: updated.frequency,
      retentionDays: updated.retentionDays,
      maxSnapshots: updated.maxSnapshots,
      keepLatestFull: updated.keepLatestFull,
      debounceMs: updated.debounceMs,
      cloudinaryVerifyEnabled: updated.cloudinaryVerifyEnabled,
      lastScheduledAt: updated.lastScheduledAt || undefined,
      nextScheduledAt: updated.nextScheduledAt || undefined,
      updatedBy: updated.updatedBy,
      updatedAt: updated.updatedAt
    }).catch(() => {});
  }

  return updated;
}

/* ================================================================== *
 * Dataset Collection & Media Manifest Builder
 * ================================================================== */

function getExistingSqliteTables() {
  const rows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
  return new Set(rows.map((r) => r.name));
}

export function collectBackupDataset({ backupType = 'full', scope = null } = {}) {
  const existingTables = getExistingSqliteTables();
  let targetTables = BACKUP_TABLES.filter((t) => existingTables.has(t));

  if (backupType === 'incremental' && scope && scope.entityType && ENTITY_SCOPE_TABLES[scope.entityType]) {
    targetTables = ENTITY_SCOPE_TABLES[scope.entityType].filter((t) => existingTables.has(t));
  }

  const tables = {};
  const tableCounts = {};
  let totalRecords = 0;

  for (const tableName of targetTables) {
    let rows = [];
    const cols = db.prepare(`PRAGMA table_info(${tableName})`).all().map((c) => c.name);
    if (backupType === 'incremental' && scope && scope.orgId) {
      if (tableName === 'organizations') {
        rows = db.prepare(`SELECT * FROM ${tableName} WHERE id = ?`).all(String(scope.orgId));
      } else if (cols.includes('org_id')) {
        rows = db.prepare(`SELECT * FROM ${tableName} WHERE org_id = ?`).all(String(scope.orgId));
      } else {
        rows = db.prepare(`SELECT * FROM ${tableName}`).all();
      }
    } else if (backupType === 'incremental' && scope && scope.userId && tableName !== 'users' && tableName !== 'organizations') {
      if (cols.includes('user_id')) {
        rows = db.prepare(`SELECT * FROM ${tableName} WHERE user_id = ?`).all(Number(scope.userId));
      } else {
        rows = db.prepare(`SELECT * FROM ${tableName}`).all();
      }
    } else {
      rows = db.prepare(`SELECT * FROM ${tableName}`).all();
    }
    tables[tableName] = rows;
    tableCounts[tableName] = rows.length;
    totalRecords += rows.length;
  }

  // Build media inventory manifest (Cloudinary files + Convex _storage references).
  const mediaManifest = [];
  const fileRows = tables.user_files || [];
  for (const f of fileRows) {
    if (f.public_id || f.url) {
      mediaManifest.push({
        provider: f.public_id || /cloudinary\.com/i.test(String(f.url || '')) ? 'cloudinary' : 'external',
        fileId: String(f.id),
        userId: String(f.user_id || ''),
        name: String(f.name || ''),
        publicId: String(f.public_id || ''),
        resourceType: String(f.resource_type || 'image'),
        url: String(f.url || ''),
        size: Number(f.size || 0),
        mimeType: String(f.mime_type || '')
      });
    }
  }
  const legacyFiles = tables.files || [];
  for (const f of legacyFiles) {
    if (f.public_id || f.url) {
      mediaManifest.push({
        provider: f.public_id || /cloudinary\.com/i.test(String(f.url || '')) ? 'cloudinary' : 'external',
        fileId: String(f.id),
        userId: String(f.user_id || ''),
        name: String(f.name || ''),
        publicId: String(f.public_id || ''),
        resourceType: String(f.resource_type || 'image'),
        url: String(f.url || ''),
        size: Number(f.size || 0),
        mimeType: String(f.mime || '')
      });
    }
  }
  const userRows = tables.users || [];
  for (const u of userRows) {
    if (u.avatar_storage_id || u.avatar_url) {
      mediaManifest.push({
        provider: u.avatar_storage_id ? 'convex_storage' : 'external',
        fileId: `avatar:${u.id}`,
        userId: String(u.id),
        name: `avatar-${u.id}`,
        storageId: String(u.avatar_storage_id || ''),
        url: String(u.avatar_url || ''),
        size: 0,
        mimeType: 'image/*'
      });
    }
  }

  return {
    manifest: {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      backupType,
      scope: scope || null,
      createdAt: Date.now(),
      tableCounts,
      totalRecords,
      totalFiles: mediaManifest.length
    },
    tables,
    mediaManifest
  };
}

/* ================================================================== *
 * Job Persistence Helpers
 * ================================================================== */

function hydrateJob(row) {
  if (!row) return null;
  let scope = {};
  let verification = {};
  try { scope = JSON.parse(row.scope_json || '{}'); } catch {}
  try { verification = JSON.parse(row.verification_json || '{}'); } catch {}
  return {
    jobId: row.job_id,
    backupId: row.backup_id || '',
    operationType: row.operation_type,
    backupType: row.backup_type,
    triggerType: row.trigger_type,
    source: row.source,
    destination: row.destination,
    status: row.status,
    idempotencyKey: row.idempotency_key || '',
    scope,
    recordsProcessed: Number(row.records_processed) || 0,
    filesProcessed: Number(row.files_processed) || 0,
    sizeBytes: Number(row.size_bytes) || 0,
    checksum: row.checksum || '',
    verificationStatus: row.verification_status || 'pending',
    verification,
    retryCount: Number(row.retry_count) || 0,
    maxRetries: Number(row.max_retries) || 3,
    nextRetryAt: Number(row.next_retry_at) || 0,
    startedAt: Number(row.started_at) || 0,
    completedAt: Number(row.completed_at) || 0,
    durationMs: Number(row.duration_ms) || 0,
    errorDetails: row.error_details || '',
    actorId: row.actor_id || 'system',
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0
  };
}

function hydrateSnapshot(row) {
  if (!row) return null;
  let tables = {};
  let mediaManifest = [];
  try { tables = JSON.parse(row.tables_json || '{}'); } catch {}
  try { mediaManifest = JSON.parse(row.media_manifest_json || '[]'); } catch {}
  return {
    backupId: row.backup_id,
    jobId: row.job_id,
    backupType: row.backup_type,
    triggerType: row.trigger_type,
    source: row.source,
    destination: row.destination,
    status: row.status,
    schemaVersion: Number(row.schema_version) || 1,
    storageProvider: row.storage_provider || 'local_vault',
    convexStorageId: row.convex_storage_id || '',
    localPath: row.local_path || '',
    s3Key: row.s3_key || '',
    checksum: row.checksum,
    sizeBytes: Number(row.size_bytes) || 0,
    recordsCount: Number(row.records_count) || 0,
    filesCount: Number(row.files_count) || 0,
    tables,
    mediaManifest,
    verificationStatus: row.verification_status || 'pending',
    verifiedAt: Number(row.verified_at) || 0,
    expiresAt: Number(row.expires_at) || 0,
    pinned: Boolean(row.pinned),
    actorId: row.actor_id || 'system',
    createdAt: Number(row.created_at) || 0
  };
}

function syncJobToConvex(job) {
  if (config.isTest || !job) return;
  convexMutation('backups:upsertJob', {
    jobId: job.jobId,
    backupId: job.backupId || undefined,
    operationType: job.operationType,
    backupType: job.backupType,
    triggerType: job.triggerType,
    source: job.source,
    destination: job.destination,
    status: job.status,
    idempotencyKey: job.idempotencyKey || undefined,
    scopeJson: JSON.stringify(job.scope || {}),
    recordsProcessed: job.recordsProcessed,
    filesProcessed: job.filesProcessed,
    sizeBytes: job.sizeBytes,
    checksum: job.checksum || undefined,
    verificationStatus: job.verificationStatus,
    verificationJson: JSON.stringify(job.verification || {}),
    retryCount: job.retryCount,
    maxRetries: job.maxRetries,
    nextRetryAt: job.nextRetryAt || undefined,
    startedAt: job.startedAt || undefined,
    completedAt: job.completedAt || undefined,
    durationMs: job.durationMs,
    errorDetails: job.errorDetails || undefined,
    actorId: job.actorId,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt
  }).catch(() => {});
}

function syncSnapshotToConvex(snap) {
  if (config.isTest || !snap) return;
  convexMutation('backups:upsertSnapshot', {
    backupId: snap.backupId,
    jobId: snap.jobId,
    backupType: snap.backupType,
    triggerType: snap.triggerType,
    source: snap.source,
    destination: snap.destination,
    status: snap.status,
    schemaVersion: snap.schemaVersion,
    storageProvider: snap.storageProvider,
    convexStorageId: snap.convexStorageId || undefined,
    localPath: snap.localPath || undefined,
    s3Key: snap.s3Key || undefined,
    checksum: snap.checksum,
    sizeBytes: snap.sizeBytes,
    recordsCount: snap.recordsCount,
    filesCount: snap.filesCount,
    tablesJson: JSON.stringify(snap.tables || {}),
    mediaManifestJson: JSON.stringify(snap.mediaManifest || []),
    verificationStatus: snap.verificationStatus,
    verifiedAt: snap.verifiedAt || undefined,
    expiresAt: snap.expiresAt || undefined,
    pinned: Boolean(snap.pinned),
    actorId: snap.actorId,
    createdAt: snap.createdAt
  }).catch(() => {});
}

/* ================================================================== *
 * Core Backup Execution, Deduplication & Retry Handling
 * ================================================================== */

function computeDestinationLabel() {
  const parts = ['local_vault'];
  if (config.convex?.cloudUrl && config.convex?.syncSecret) parts.push('convex_storage');
  if (isS3Configured()) parts.push('s3_offplatform');
  return parts.join('+');
}

/**
 * Enqueue a backup job with idempotency / duplicate-job prevention.
 */
export function enqueueBackupJob({
  backupType = 'full',
  triggerType = 'manual',
  scope = null,
  idempotencyKey = '',
  actor = null,
  maxRetries = 3
} = {}) {
  const now = Date.now();
  const cleanKey = String(idempotencyKey || '').trim();

  // Duplicate job prevention: if an active or recently queued job shares this idempotency key, reuse it.
  if (cleanKey) {
    const existing = db
      .prepare(
        `SELECT * FROM backup_jobs
          WHERE idempotency_key = ?
            AND status IN ('queued', 'running', 'retrying')
          ORDER BY created_at DESC LIMIT 1`
      )
      .get(cleanKey);
    if (existing) {
      return { deduplicated: true, job: hydrateJob(existing) };
    }
  }

  const jobId = `bjob_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const backupId = `bkp_${backupType}_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const actorId = !actor || actor === 'system' ? 'system' : String(actor.id || 'system');
  const destination = computeDestinationLabel();

  db.prepare(`
    INSERT INTO backup_jobs (
      job_id, backup_id, operation_type, backup_type, trigger_type, source, destination,
      status, idempotency_key, scope_json, records_processed, files_processed, size_bytes,
      checksum, verification_status, verification_json, retry_count, max_retries,
      next_retry_at, started_at, completed_at, duration_ms, error_details, actor_id,
      created_at, updated_at
    ) VALUES (?, ?, 'backup', ?, ?, 'sqlite+convex', ?, 'queued', ?, ?, 0, 0, 0, '', 'pending', '{}', 0, ?, 0, 0, 0, 0, '', ?, ?, ?)
  `).run(
    jobId,
    backupId,
    backupType,
    triggerType,
    destination,
    cleanKey,
    JSON.stringify(scope || {}),
    Math.max(0, Number(maxRetries) || 3),
    actorId,
    now,
    now
  );

  const job = hydrateJob(db.prepare('SELECT * FROM backup_jobs WHERE job_id = ?').get(jobId));
  syncJobToConvex(job);
  return { deduplicated: false, job };
}

/**
 * Execute a queued or retrying backup job with strict destination confirmation
 * and integrity verification before reporting success.
 */
export async function executeBackupJob(jobId, { actor = null, pinned = false } = {}) {
  const row = db.prepare('SELECT * FROM backup_jobs WHERE job_id = ?').get(jobId);
  if (!row) throw new Error(`Backup job not found: ${jobId}`);

  const startedAt = Date.now();
  const cfg = getBackupConfig();
  let scope = null;
  try { scope = JSON.parse(row.scope_json || 'null'); } catch {}

  db.prepare(`
    UPDATE backup_jobs
       SET status = 'running', started_at = ?, updated_at = ?, error_details = ''
     WHERE job_id = ?
  `).run(startedAt, startedAt, jobId);

  const backupId = row.backup_id || `bkp_${row.backup_type}_${startedAt.toString(36)}`;
  const destResults = {
    localVault: { attempted: false, verified: false, error: '' },
    convexStorage: { attempted: false, verified: false, skipped: false, error: '' },
    s3OffPlatform: { attempted: false, verified: false, skipped: false, error: '' },
    cloudinaryMedia: { attempted: false, verified: false, skipped: false, missing: 0, total: 0, error: '' }
  };

  let recordsProcessed = 0;
  let filesProcessed = 0;
  let sizeBytes = 0;
  let checksum = '';
  let localPath = '';
  let convexStorageId = '';
  let s3Key = '';
  let dataset = null;

  try {
    // 1. Collect consistent dataset & compress with SHA-256 checksum
    dataset = collectBackupDataset({ backupType: row.backup_type, scope });
    dataset.manifest.backupId = backupId;
    dataset.manifest.jobId = jobId;
    dataset.manifest.triggerType = row.trigger_type;

    recordsProcessed = dataset.manifest.totalRecords;
    filesProcessed = dataset.manifest.totalFiles;

    const compressed = await compressSnapshotJson(dataset);
    checksum = compressed.checksum;
    sizeBytes = compressed.sizeBytes;

    // 2. Write & read-back verify in Local Archive Vault
    destResults.localVault.attempted = true;
    try {
      const localRes = writeLocalArchive(backupId, compressed.gzBuffer, checksum);
      localPath = localRes.localPath;
      destResults.localVault.verified = Boolean(localRes.verified);
    } catch (err) {
      destResults.localVault.error = sanitizeErrorText(err);
    }

    // 3. Upload & read-back verify in Convex _storage
    destResults.convexStorage.attempted = true;
    try {
      const convexRes = await uploadArchiveToConvex(compressed.gzBuffer, checksum);
      if (convexRes && convexRes.skipped) {
        destResults.convexStorage.skipped = true;
      } else if (convexRes && convexRes.verified && convexRes.storageId) {
        convexStorageId = convexRes.storageId;
        destResults.convexStorage.verified = true;
      } else {
        throw new Error('Convex archive upload did not confirm verification.');
      }
    } catch (err) {
      destResults.convexStorage.error = sanitizeErrorText(err);
    }

    // 4. Upload & HEAD verify in Independent Off-Platform S3/R2 (if configured)
    destResults.s3OffPlatform.attempted = true;
    try {
      const s3Res = await uploadArchiveToS3(backupId, compressed.gzBuffer, checksum);
      if (s3Res && s3Res.skipped) {
        destResults.s3OffPlatform.skipped = true;
      } else if (s3Res && s3Res.verified && s3Res.s3Key) {
        s3Key = s3Res.s3Key;
        destResults.s3OffPlatform.verified = true;
      } else {
        throw new Error('Off-platform S3/R2 upload did not confirm verification.');
      }
    } catch (err) {
      destResults.s3OffPlatform.error = sanitizeErrorText(err);
    }

    // 5. Verify Cloudinary media references without duplicating assets
    if (cfg.cloudinaryVerifyEnabled && dataset.mediaManifest.length > 0) {
      destResults.cloudinaryMedia.attempted = true;
      try {
        const cldRes = await verifyCloudinaryAssets(dataset.mediaManifest);
        destResults.cloudinaryMedia.total = cldRes.total;
        destResults.cloudinaryMedia.missing = cldRes.missing;
        destResults.cloudinaryMedia.verified = Boolean(cldRes.ok);
        if (!cldRes.ok) {
          destResults.cloudinaryMedia.error = sanitizeErrorText((cldRes.errors || []).join('; ') || 'Cloudinary media verification failed');
        }
      } catch (err) {
        destResults.cloudinaryMedia.error = sanitizeErrorText(err);
      }
    } else {
      destResults.cloudinaryMedia.skipped = true;
      destResults.cloudinaryMedia.verified = true;
    }

    // 6. Final decompression sanity verification
    const archiveCheck = await decompressAndVerifyArchive(compressed.gzBuffer, checksum);
    if (!archiveCheck || archiveCheck.checksum !== checksum) {
      throw new Error('Archive integrity self-check failed.');
    }

    // Evaluate destination confirmations
    const primaryArchiveOk = destResults.localVault.verified || destResults.convexStorage.verified || destResults.s3OffPlatform.verified;
    const errors = [];
    if (destResults.localVault.error) errors.push(`Local vault: ${destResults.localVault.error}`);
    if (!destResults.convexStorage.skipped && destResults.convexStorage.error) errors.push(`Convex: ${destResults.convexStorage.error}`);
    if (!destResults.s3OffPlatform.skipped && destResults.s3OffPlatform.error) errors.push(`S3/R2: ${destResults.s3OffPlatform.error}`);
    if (!destResults.cloudinaryMedia.skipped && !destResults.cloudinaryMedia.verified) {
      errors.push(`Cloudinary: ${destResults.cloudinaryMedia.error || `${destResults.cloudinaryMedia.missing} missing asset(s)`}`);
    }

    if (!primaryArchiveOk) {
      throw new Error(errors.join(' | ') || 'No backup destination confirmed the archive write.');
    }

    const completedAt = Date.now();
    const durationMs = Math.max(1, completedAt - startedAt);
    const hasSecondaryFailure = errors.length > 0;
    const finalStatus = hasSecondaryFailure ? 'partial' : 'completed';
    const verificationStatus = hasSecondaryFailure ? 'failed' : 'verified';
    const errorSummary = sanitizeErrorText(errors.join(' | '));

    const providers = [];
    if (destResults.localVault.verified) providers.push('local_vault');
    if (destResults.convexStorage.verified) providers.push('convex_storage');
    if (destResults.s3OffPlatform.verified) providers.push('s3_offplatform');
    const storageProvider = providers.join('+') || 'local_vault';

    const expiresAt =
      row.backup_type === 'pre_restore' || pinned
        ? 0
        : completedAt + cfg.retentionDays * 24 * 60 * 60 * 1000;

    db.prepare(`
      UPDATE backup_jobs
         SET status = ?,
             records_processed = ?,
             files_processed = ?,
             size_bytes = ?,
             checksum = ?,
             verification_status = ?,
             verification_json = ?,
             completed_at = ?,
             duration_ms = ?,
             error_details = ?,
             next_retry_at = 0,
             updated_at = ?
       WHERE job_id = ?
    `).run(
      finalStatus,
      recordsProcessed,
      filesProcessed,
      sizeBytes,
      checksum,
      verificationStatus,
      JSON.stringify(destResults),
      completedAt,
      durationMs,
      errorSummary,
      completedAt,
      jobId
    );

    db.prepare(`
      INSERT OR REPLACE INTO backup_snapshots (
        backup_id, job_id, backup_type, trigger_type, source, destination, status,
        schema_version, storage_provider, convex_storage_id, local_path, s3_key,
        checksum, size_bytes, records_count, files_count, tables_json,
        media_manifest_json, verification_status, verified_at, expires_at, pinned,
        actor_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      backupId,
      jobId,
      row.backup_type,
      row.trigger_type,
      row.source,
      storageProvider,
      finalStatus,
      BACKUP_SCHEMA_VERSION,
      storageProvider,
      convexStorageId,
      localPath,
      s3Key,
      checksum,
      sizeBytes,
      recordsProcessed,
      filesProcessed,
      JSON.stringify(dataset.manifest.tableCounts),
      JSON.stringify(dataset.mediaManifest),
      verificationStatus,
      verificationStatus === 'verified' ? completedAt : 0,
      expiresAt,
      pinned || row.backup_type === 'pre_restore' ? 1 : 0,
      row.actor_id,
      completedAt
    );

    if (row.trigger_type === 'scheduled') {
      updateBackupConfig({
        lastScheduledAt: completedAt,
        nextScheduledAt: completedAt + (FREQUENCY_INTERVAL_MS[cfg.frequency] || FREQUENCY_INTERVAL_MS.daily)
      });
    }

    const updatedJob = hydrateJob(db.prepare('SELECT * FROM backup_jobs WHERE job_id = ?').get(jobId));
    const snapshot = hydrateSnapshot(db.prepare('SELECT * FROM backup_snapshots WHERE backup_id = ?').get(backupId));
    syncJobToConvex(updatedJob);
    syncSnapshotToConvex(snapshot);

    recordBackupAuditLog({
      jobId,
      backupId,
      actor: actor || row.actor_id,
      operationType: 'backup',
      triggerType: row.trigger_type,
      source: row.source,
      destination: storageProvider,
      status: finalStatus,
      durationMs,
      recordsProcessed,
      filesProcessed,
      verificationStatus,
      retryCount: updatedJob.retryCount,
      errorDetails: errorSummary,
      metadata: {
        backupType: row.backup_type,
        sizeBytes,
        checksum: checksum.slice(0, 16),
        destinations: {
          localVault: destResults.localVault.verified,
          convexStorage: destResults.convexStorage.verified,
          s3OffPlatform: destResults.s3OffPlatform.verified,
          cloudinaryMedia: destResults.cloudinaryMedia.verified
        }
      }
    });

    return {
      ok: !hasSecondaryFailure,
      job: updatedJob,
      snapshot,
      ...(hasSecondaryFailure ? { error: errorSummary || 'Backup completed with destination verification warnings.' } : {})
    };
  } catch (err) {
    const completedAt = Date.now();
    const durationMs = Math.max(1, completedAt - startedAt);
    const nextRetryCount = Number(row.retry_count || 0) + 1;
    const maxRetries = Number(row.max_retries || 3);
    const canRetry = nextRetryCount <= maxRetries;
    const backoffMs = Math.min(30 * 60 * 1000, 15000 * Math.pow(2, nextRetryCount - 1));
    const nextRetryAt = canRetry ? completedAt + backoffMs : 0;
    const status = canRetry ? 'retrying' : 'failed';
    const safeErr = sanitizeErrorText(err);

    db.prepare(`
      UPDATE backup_jobs
         SET status = ?,
             verification_status = 'failed',
             verification_json = ?,
             retry_count = ?,
             next_retry_at = ?,
             completed_at = ?,
             duration_ms = ?,
             error_details = ?,
             updated_at = ?
       WHERE job_id = ?
    `).run(
      status,
      JSON.stringify(destResults),
      nextRetryCount,
      nextRetryAt,
      completedAt,
      durationMs,
      safeErr,
      completedAt,
      jobId
    );

    const failedJob = hydrateJob(db.prepare('SELECT * FROM backup_jobs WHERE job_id = ?').get(jobId));
    syncJobToConvex(failedJob);

    recordBackupAuditLog({
      jobId,
      backupId,
      actor: actor || row.actor_id,
      operationType: 'backup',
      triggerType: row.trigger_type,
      source: row.source,
      destination: row.destination,
      status,
      durationMs,
      recordsProcessed,
      filesProcessed,
      verificationStatus: 'failed',
      retryCount: nextRetryCount,
      errorDetails: safeErr,
      metadata: { backupType: row.backup_type, nextRetryAt }
    });

    return { ok: false, job: failedJob, snapshot: null, error: safeErr };
  }
}

/**
 * Convenience: enqueue and immediately execute a backup (manual, scheduled, or pre_restore).
 */
export async function runBackupNow({
  backupType = 'full',
  triggerType = 'manual',
  scope = null,
  idempotencyKey = '',
  actor = null,
  pinned = false,
  maxRetries = 3
} = {}) {
  const { deduplicated, job } = enqueueBackupJob({
    backupType,
    triggerType,
    scope,
    idempotencyKey,
    actor,
    maxRetries
  });
  if (deduplicated) {
    return { ok: true, deduplicated: true, job, snapshot: null };
  }
  const result = await executeBackupJob(job.jobId, { actor, pinned });
  return { ...result, deduplicated: false };
}

/**
 * Non-blocking event-driven automatic protection hook.
 * Call after a primary user write succeeds. Coalesces rapid edits within `debounceMs`
 * so repeated saves never flood the queue or generate full-DB snapshots.
 */
const pendingAutoTimers = new Map();

export function triggerAutomaticBackup({ entityType, entityId = '', userId = '', orgId = '', immediate = false } = {}) {
  const cfg = getBackupConfig();
  if (!cfg.autoProtectEnabled) return { skipped: true, reason: 'disabled' };

  const safeType = ENTITY_SCOPE_TABLES[entityType] ? entityType : 'boards';
  const windowMs = Math.max(1000, cfg.debounceMs || 30000);
  const bucket = Math.floor(Date.now() / windowMs);
  const tenantOrUserKey = orgId ? `org:${orgId}` : (userId || 'all');
  const idempotencyKey = `auto:${safeType}:${tenantOrUserKey}:${entityId || 'scope'}:${bucket}`;

  const { deduplicated, job } = enqueueBackupJob({
    backupType: 'incremental',
    triggerType: 'automatic',
    scope: {
      entityType: safeType,
      entityId: String(entityId || ''),
      userId: String(userId || ''),
      orgId: String(orgId || '')
    },
    idempotencyKey,
    actor: 'system',
    maxRetries: 3
  });

  if (deduplicated) {
    return { queued: false, deduplicated: true, job };
  }

  if (immediate) {
    return {
      queued: true,
      deduplicated: false,
      job,
      promise: executeBackupJob(job.jobId, { actor: 'system' })
    };
  }

  // Run asynchronously so the user's HTTP response is never delayed.
  if (!pendingAutoTimers.has(job.jobId)) {
    const timer = setTimeout(() => {
      pendingAutoTimers.delete(job.jobId);
      executeBackupJob(job.jobId, { actor: 'system' }).catch(() => {});
    }, 50);
    if (typeof timer.unref === 'function') timer.unref();
    pendingAutoTimers.set(job.jobId, timer);
  }

  return { queued: true, deduplicated: false, job };
}

/**
 * Retry a failed, partial, retrying, or interrupted backup job.
 */
export async function retryBackupJob(jobId, actor = null) {
  const row = db.prepare('SELECT * FROM backup_jobs WHERE job_id = ?').get(jobId);
  if (!row) throw new Error('Backup job not found.');
  if (row.operation_type !== 'backup') throw new Error('Only backup jobs can be retried automatically.');
  if (row.status === 'running') throw new Error('Backup job is already running.');

  // Ensure manual retry gets at least one more attempt.
  const nextMax = Math.max(Number(row.max_retries || 3), Number(row.retry_count || 0) + 1);
  db.prepare("UPDATE backup_jobs SET status = 'queued', max_retries = ?, next_retry_at = 0, updated_at = ? WHERE job_id = ?")
    .run(nextMax, Date.now(), jobId);

  return await executeBackupJob(jobId, { actor });
}

/**
 * Detect and mark interrupted/stalled jobs (e.g. after a crash or serverless timeout),
 * and run any due retry jobs or due scheduled full backups.
 */
export async function runBackgroundBackupMaintenance({ stallTimeoutMs = 5 * 60 * 1000 } = {}) {
  const now = Date.now();
  const stalledCutoff = now - stallTimeoutMs;

  // 1. Recover stalled running jobs
  const stalled = db
    .prepare("SELECT * FROM backup_jobs WHERE status = 'running' AND started_at > 0 AND started_at < ?")
    .all(stalledCutoff);
  for (const job of stalled) {
    db.prepare(`
      UPDATE backup_jobs
         SET status = 'interrupted',
             error_details = 'Job exceeded execution lease and was marked interrupted.',
             updated_at = ?
       WHERE job_id = ?
    `).run(now, job.job_id);
    recordBackupAuditLog({
      jobId: job.job_id,
      backupId: job.backup_id,
      actor: 'system',
      operationType: job.operation_type,
      triggerType: job.trigger_type,
      source: job.source,
      destination: job.destination,
      status: 'interrupted',
      errorDetails: 'Job exceeded execution lease and was marked interrupted.'
    });
  }

  // 2. Process due retries
  const dueRetries = db
    .prepare("SELECT job_id FROM backup_jobs WHERE status = 'retrying' AND next_retry_at > 0 AND next_retry_at <= ? ORDER BY next_retry_at ASC LIMIT 5")
    .all(now);
  const retried = [];
  for (const r of dueRetries) {
    const res = await executeBackupJob(r.job_id, { actor: 'system' });
    retried.push(res.job?.jobId || r.job_id);
  }

  // 3. Run scheduled full backup if due
  const cfg = getBackupConfig();
  let scheduledResult = null;
  if (cfg.nextScheduledAt && now >= cfg.nextScheduledAt) {
    const slot = Math.floor(now / (FREQUENCY_INTERVAL_MS[cfg.frequency] || FREQUENCY_INTERVAL_MS.daily));
    scheduledResult = await runBackupNow({
      backupType: 'full',
      triggerType: 'scheduled',
      idempotencyKey: `scheduled:${cfg.frequency}:${slot}`,
      actor: 'system'
    });
    await enforceRetentionPolicy('system');
  }

  return {
    recoveredStalled: stalled.length,
    retriedCount: retried.length,
    scheduledRan: Boolean(scheduledResult && !scheduledResult.deduplicated)
  };
}

/* ================================================================== *
 * Archive Loading, Verification & Retention Policy
 * ================================================================== */

export function getSnapshotById(backupId) {
  return hydrateSnapshot(db.prepare('SELECT * FROM backup_snapshots WHERE backup_id = ?').get(String(backupId || '')));
}

/**
 * Load and integrity-verify a backup archive from Local Vault -> Convex _storage -> S3/R2.
 */
export async function loadVerifiedSnapshotArchive(backupId) {
  const snap = getSnapshotById(backupId);
  if (!snap) throw new Error(`Backup snapshot not found: ${backupId}`);

  const errors = [];
  let gzBuffer = null;
  let loadedFrom = '';

  if (snap.localPath) {
    try {
      gzBuffer = readLocalArchive(snap.localPath);
      loadedFrom = 'local_vault';
    } catch (err) {
      errors.push(`local_vault: ${err.message}`);
    }
  }
  if (!gzBuffer && snap.convexStorageId) {
    try {
      gzBuffer = await downloadArchiveFromConvex(snap.convexStorageId);
      loadedFrom = 'convex_storage';
    } catch (err) {
      errors.push(`convex_storage: ${err.message}`);
    }
  }
  if (!gzBuffer && snap.s3Key) {
    try {
      gzBuffer = await downloadArchiveFromS3(snap.s3Key);
      loadedFrom = 's3_offplatform';
    } catch (err) {
      errors.push(`s3_offplatform: ${err.message}`);
    }
  }

  if (!gzBuffer) {
    throw new Error(`Could not load backup archive from any destination (${errors.join('; ') || 'no archive path'}).`);
  }

  const verified = await decompressAndVerifyArchive(gzBuffer, snap.checksum);
  return {
    snapshot: snap,
    gzBuffer,
    payload: verified.payload,
    checksum: verified.checksum,
    sizeBytes: verified.sizeBytes,
    loadedFrom
  };
}

/**
 * Re-verify an existing snapshot's archive checksum, schema structure, and Cloudinary media.
 */
export async function verifySnapshotIntegrity(backupId, actor = null) {
  const started = Date.now();
  const snap = getSnapshotById(backupId);
  if (!snap) throw new Error(`Backup snapshot not found: ${backupId}`);

  try {
    const loaded = await loadVerifiedSnapshotArchive(backupId);
    const cfg = getBackupConfig();
    let mediaResult = { ok: true, total: 0, verified: 0, missing: 0, errors: [] };
    if (cfg.cloudinaryVerifyEnabled && loaded.payload.mediaManifest?.length) {
      mediaResult = await verifyCloudinaryAssets(loaded.payload.mediaManifest);
    }

    const ok = Boolean(loaded.checksum === snap.checksum && mediaResult.ok);
    const verificationStatus = ok ? 'verified' : 'failed';
    const now = Date.now();

    db.prepare(`
      UPDATE backup_snapshots
         SET verification_status = ?, verified_at = ?
       WHERE backup_id = ?
    `).run(verificationStatus, ok ? now : 0, backupId);

    const durationMs = Math.max(1, now - started);
    recordBackupAuditLog({
      jobId: snap.jobId,
      backupId,
      actor: actor || 'system',
      operationType: 'verify',
      triggerType: actor ? 'manual' : 'automatic',
      source: loaded.loadedFrom,
      destination: 'integrity_check',
      status: ok ? 'completed' : 'failed',
      durationMs,
      recordsProcessed: loaded.payload.manifest.totalRecords || 0,
      filesProcessed: mediaResult.total || 0,
      verificationStatus,
      errorDetails: (mediaResult.errors || []).join('; ')
    });

    return {
      ok,
      backupId,
      loadedFrom: loaded.loadedFrom,
      checksum: loaded.checksum,
      sizeBytes: loaded.sizeBytes,
      totalRecords: loaded.payload.manifest.totalRecords || 0,
      media: mediaResult,
      verifiedAt: now
    };
  } catch (err) {
    const safeErr = sanitizeErrorText(err);
    db.prepare("UPDATE backup_snapshots SET verification_status = 'failed' WHERE backup_id = ?").run(backupId);
    recordBackupAuditLog({
      jobId: snap.jobId,
      backupId,
      actor: actor || 'system',
      operationType: 'verify',
      triggerType: actor ? 'manual' : 'automatic',
      source: snap.storageProvider,
      destination: 'integrity_check',
      status: 'failed',
      durationMs: Math.max(1, Date.now() - started),
      verificationStatus: 'failed',
      errorDetails: safeErr
    });
    return { ok: false, backupId, error: safeErr };
  }
}

/**
 * Enforce retention policy: prune expired or excess snapshots while ALWAYS
 * preserving pinned snapshots, `keepLatestFull` verified full backups, and
 * NEVER deleting immutable audit logs.
 */
export async function enforceRetentionPolicy(actor = 'system') {
  const started = Date.now();
  const cfg = getBackupConfig();
  const allSnaps = db
    .prepare('SELECT * FROM backup_snapshots ORDER BY created_at DESC')
    .all()
    .map(hydrateSnapshot);

  // Identify protected full backups (latest N verified full snapshots)
  const protectedIds = new Set();
  let fullKept = 0;
  for (const s of allSnaps) {
    if (s.pinned) {
      protectedIds.add(s.backupId);
      continue;
    }
    if (s.backupType === 'full' && s.verificationStatus === 'verified' && fullKept < cfg.keepLatestFull) {
      protectedIds.add(s.backupId);
      fullKept += 1;
    }
  }

  const now = Date.now();
  const toDelete = [];
  let keptCount = 0;

  for (const s of allSnaps) {
    if (protectedIds.has(s.backupId)) {
      keptCount += 1;
      continue;
    }
    const isExpired = s.expiresAt > 0 && now >= s.expiresAt;
    const exceedsMax = keptCount >= cfg.maxSnapshots;
    if (isExpired || exceedsMax) {
      toDelete.push(s);
    } else {
      keptCount += 1;
    }
  }

  let deletedCount = 0;
  let freedBytes = 0;
  for (const s of toDelete) {
    if (s.localPath) deleteLocalArchive(s.localPath);
    if (s.convexStorageId) await deleteArchiveFromConvex(s.convexStorageId).catch(() => {});
    if (s.s3Key) await deleteArchiveFromS3(s.s3Key).catch(() => {});
    db.prepare('DELETE FROM backup_snapshots WHERE backup_id = ?').run(s.backupId);
    if (!config.isTest) {
      convexMutation('backups:deleteSnapshotMetadata', { backupId: s.backupId }).catch(() => {});
    }
    deletedCount += 1;
    freedBytes += s.sizeBytes || 0;
  }

  recordBackupAuditLog({
    actor,
    operationType: 'retention',
    triggerType: actor === 'system' ? 'scheduled' : 'manual',
    source: 'backup_snapshots',
    destination: 'retention_policy',
    status: 'completed',
    durationMs: Math.max(1, Date.now() - started),
    recordsProcessed: deletedCount,
    verificationStatus: 'verified',
    metadata: {
      deletedCount,
      freedBytes,
      keptCount: allSnaps.length - deletedCount,
      retentionDays: cfg.retentionDays,
      maxSnapshots: cfg.maxSnapshots,
      keepLatestFull: cfg.keepLatestFull
    }
  });

  return {
    deletedCount,
    freedBytes,
    keptCount: allSnaps.length - deletedCount,
    protectedCount: protectedIds.size
  };
}

/* ================================================================== *
 * Dashboard Queries & Health Overview
 * ================================================================== */

export function listBackupHistory({
  status = 'all',
  type = 'all',
  destination = 'all',
  dateFrom = '',
  dateTo = '',
  limit = 100
} = {}) {
  const clauses = ["operation_type = 'backup'"];
  const params = [];

  if (status && status !== 'all') {
    clauses.push('status = ?');
    params.push(String(status));
  }
  if (type && type !== 'all') {
    clauses.push('backup_type = ?');
    params.push(String(type));
  }
  if (destination && destination !== 'all') {
    clauses.push('destination LIKE ?');
    params.push(`%${String(destination)}%`);
  }
  if (dateFrom) {
    const ms = /^\d+$/.test(String(dateFrom)) ? Number(dateFrom) : Date.parse(`${dateFrom}T00:00:00.000Z`);
    if (Number.isFinite(ms)) {
      clauses.push('created_at >= ?');
      params.push(ms);
    }
  }
  if (dateTo) {
    const ms = /^\d+$/.test(String(dateTo)) ? Number(dateTo) : Date.parse(`${dateTo}T23:59:59.999Z`);
    if (Number.isFinite(ms)) {
      clauses.push('created_at <= ?');
      params.push(ms);
    }
  }

  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 100));
  const rows = db
    .prepare(`SELECT * FROM backup_jobs WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ?`)
    .all(...params, safeLimit);

  return rows.map((r) => {
    const job = hydrateJob(r);
    const snap = job.backupId ? getSnapshotById(job.backupId) : null;
    return {
      ...job,
      hasDownloadableArchive: Boolean(snap && (snap.localPath || snap.convexStorageId || snap.s3Key)),
      snapshotStatus: snap ? snap.status : null,
      pinned: snap ? snap.pinned : false,
      tables: snap ? snap.tables : {}
    };
  });
}

export function listRestoreHistory({ limit = 50 } = {}) {
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
  return db
    .prepare("SELECT * FROM backup_jobs WHERE operation_type = 'restore' ORDER BY created_at DESC LIMIT ?")
    .all(safeLimit)
    .map(hydrateJob);
}

export function listAvailableSnapshots({ verifiedOnly = false, limit = 100 } = {}) {
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 100));
  const sql = verifiedOnly
    ? "SELECT * FROM backup_snapshots WHERE verification_status = 'verified' ORDER BY created_at DESC LIMIT ?"
    : 'SELECT * FROM backup_snapshots ORDER BY created_at DESC LIMIT ?';
  return db.prepare(sql).all(safeLimit).map(hydrateSnapshot);
}

export function listBackupAuditLogs({ operationType = 'all', limit = 100 } = {}) {
  const safeLimit = Math.max(1, Math.min(300, Number(limit) || 100));
  const rows =
    operationType && operationType !== 'all'
      ? db.prepare('SELECT * FROM backup_audit_logs WHERE operation_type = ? ORDER BY created_at DESC LIMIT ?').all(String(operationType), safeLimit)
      : db.prepare('SELECT * FROM backup_audit_logs ORDER BY created_at DESC LIMIT ?').all(safeLimit);

  return rows.map((r) => {
    let metadata = {};
    try { metadata = JSON.parse(r.metadata_json || '{}'); } catch {}
    return {
      logId: r.log_id,
      jobId: r.job_id || '',
      backupId: r.backup_id || '',
      actorId: r.actor_id,
      actorName: r.actor_name,
      operationType: r.operation_type,
      triggerType: r.trigger_type,
      source: r.source,
      destination: r.destination,
      status: r.status,
      durationMs: Number(r.duration_ms) || 0,
      recordsProcessed: Number(r.records_processed) || 0,
      filesProcessed: Number(r.files_processed) || 0,
      verificationStatus: r.verification_status,
      retryCount: Number(r.retry_count) || 0,
      restoreScope: r.restore_scope || '',
      confirmationEvent: r.confirmation_event || '',
      errorDetails: r.error_details || '',
      metadata,
      createdAt: Number(r.created_at) || 0
    };
  });
}

export async function getBackupOverview() {
  const cfg = getBackupConfig();
  const lastSuccess = db
    .prepare("SELECT * FROM backup_snapshots WHERE verification_status = 'verified' ORDER BY created_at DESC LIMIT 1")
    .get();
  const failureCountRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM backup_jobs WHERE operation_type = 'backup' AND status IN ('failed', 'partial', 'interrupted')")
    .get();
  const totalBackupsRow = db
    .prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(size_bytes), 0) AS total_bytes FROM backup_snapshots')
    .get();
  const verifiedBackupsRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM backup_snapshots WHERE verification_status = 'verified'")
    .get();

  const [convexHealth, cloudinaryHealth, s3Health] = await Promise.all([
    checkConvexDestinationHealth(),
    checkCloudinaryHealth(),
    checkS3DestinationHealth()
  ]);
  const localVault = getLocalVaultStats();

  const failureCount = Number(failureCountRow?.cnt || 0);
  const totalBackups = Number(totalBackupsRow?.cnt || 0);
  const verifiedBackups = Number(verifiedBackupsRow?.cnt || 0);
  const storageUsageBytes = Math.max(Number(totalBackupsRow?.total_bytes || 0), localVault.totalBytes || 0);

  let healthStatus = 'healthy';
  if (!localVault.healthy && !convexHealth.healthy) {
    healthStatus = 'critical';
  } else if (failureCount > 0 || !lastSuccess || !cloudinaryHealth.healthy) {
    healthStatus = lastSuccess ? 'degraded' : 'warning';
  }

  return {
    healthStatus,
    lastSuccessfulBackup: lastSuccess ? hydrateSnapshot(lastSuccess) : null,
    nextScheduledBackup: cfg.nextScheduledAt || 0,
    failureCount,
    totalBackups,
    verifiedBackups,
    storageUsageBytes,
    config: cfg,
    destinations: {
      convex: convexHealth,
      cloudinary: cloudinaryHealth,
      localVault: {
        configured: true,
        healthy: localVault.healthy,
        fileCount: localVault.fileCount,
        totalBytes: localVault.totalBytes,
        message: localVault.healthy ? `${localVault.fileCount} archive(s) on disk` : (localVault.error || 'Unavailable')
      },
      s3OffPlatform: s3Health
    }
  };
}
