import { internalMutation, mutation, query } from './_generated/server.js';
import { v, ConvexError } from 'convex/values';
import { assertServer } from './authHelpers';

/**
 * Allowed application tables for server-authenticated backup export.
 * Explicitly excludes ephemeral sessions and immutable audit logs from destructive restore wipes.
 */
const EXPORTABLE_TABLES = new Set([
  'users',
  'boards',
  'projectPlans',
  'projectPhases',
  'projectTasks',
  'projectMilestones',
  'projectResources',
  'projectTimesheets',
  'projectWikiPages',
  'projectFiles',
  'projectRaidItems',
  'projectChangeRequests',
  'userFolders',
  'userFiles',
  'userFileOrders',
  'userPreferences',
  'quotations',
  'quotationItems',
  'invoices',
  'invoiceItems',
  'receipts',
  'receiptItems',
  'userNotepads',
  'leafWorkspaces',
  'leafPages',
  'knowledgeHubs',
  'osWorkspaces',
  'crmWorkspaces',
  'crmContacts',
  'crmDeals',
  'crmMessages',
  'crmAppointments',
  'crmTasks',
  'crmWorkflows',
  'crmCampaigns',
  'crmActivity',
  'contactLeads',
  'organizations',
  'orgMemberships',
  'orgDepartments',
  'orgTeams',
  'orgInvitations',
  'boardVersions',
  'boardMembers',
  'todos',
  'userTodoSettings',
  'orgMemoryRecords',
  'orgMemorySettings'
]);

/** Paginated server-authenticated export of a single Convex table for backup archives. */
export const exportTablePage = query({
  args: {
    secret: v.string(),
    table: v.string(),
    cursor: v.optional(v.union(v.string(), v.null())),
    limit: v.optional(v.number())
  },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    if (!EXPORTABLE_TABLES.has(args.table)) {
      throw new ConvexError(`Table not exportable: ${args.table}`);
    }
    const numItems = Math.max(1, Math.min(250, Number(args.limit) || 200));
    const page = await ctx.db
      .query(args.table)
      .paginate({ numItems, cursor: args.cursor ?? null });
    return {
      rows: page.page,
      isDone: page.isDone,
      continueCursor: page.continueCursor
    };
  }
});

/** Generate an upload URL in Convex _storage for compressed backup archives (.json.gz). */
export const generateBackupUploadUrl = mutation({
  args: { secret: v.string() },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    return await ctx.storage.generateUploadUrl();
  }
});

/** Resolve a signed/temporary download URL for a Convex _storage backup archive. */
export const getBackupDownloadUrl = query({
  args: { secret: v.string(), storageId: v.id('_storage') },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    return await ctx.storage.getUrl(args.storageId);
  }
});

/** Delete an expired backup archive blob from Convex _storage (retention policy only). */
export const deleteBackupStorageBlob = mutation({
  args: { secret: v.string(), storageId: v.id('_storage') },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    await ctx.storage.delete(args.storageId);
    return { deleted: true };
  }
});

/** Upsert a backup or restore job status record. */
export const upsertJob = mutation({
  args: {
    secret: v.string(),
    jobId: v.string(),
    backupId: v.optional(v.string()),
    operationType: v.string(),
    backupType: v.string(),
    triggerType: v.string(),
    source: v.string(),
    destination: v.string(),
    status: v.string(),
    idempotencyKey: v.optional(v.string()),
    scopeJson: v.optional(v.string()),
    recordsProcessed: v.number(),
    filesProcessed: v.number(),
    sizeBytes: v.number(),
    checksum: v.optional(v.string()),
    verificationStatus: v.string(),
    verificationJson: v.optional(v.string()),
    retryCount: v.number(),
    maxRetries: v.number(),
    nextRetryAt: v.optional(v.number()),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    durationMs: v.number(),
    errorDetails: v.optional(v.string()),
    actorId: v.string(),
    createdAt: v.number(),
    updatedAt: v.number()
  },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    const { secret: _s, ...doc } = args;
    const existing = await ctx.db
      .query('backupJobs')
      .withIndex('by_job_id', (q) => q.eq('jobId', args.jobId))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, doc);
      return { id: existing._id, jobId: args.jobId };
    }
    const id = await ctx.db.insert('backupJobs', doc);
    return { id, jobId: args.jobId };
  }
});

/** List recent backup/restore jobs. */
export const listJobs = query({
  args: {
    secret: v.string(),
    limit: v.optional(v.number())
  },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    const max = Math.max(1, Math.min(200, Number(args.limit) || 100));
    return await ctx.db
      .query('backupJobs')
      .withIndex('by_created')
      .order('desc')
      .take(max);
  }
});

/** Upsert a backup snapshot metadata record. */
export const upsertSnapshot = mutation({
  args: {
    secret: v.string(),
    backupId: v.string(),
    jobId: v.string(),
    backupType: v.string(),
    triggerType: v.string(),
    source: v.string(),
    destination: v.string(),
    status: v.string(),
    schemaVersion: v.number(),
    storageProvider: v.string(),
    convexStorageId: v.optional(v.string()),
    localPath: v.optional(v.string()),
    s3Key: v.optional(v.string()),
    checksum: v.string(),
    sizeBytes: v.number(),
    recordsCount: v.number(),
    filesCount: v.number(),
    tablesJson: v.string(),
    mediaManifestJson: v.string(),
    verificationStatus: v.string(),
    verifiedAt: v.optional(v.number()),
    expiresAt: v.optional(v.number()),
    pinned: v.boolean(),
    actorId: v.string(),
    createdAt: v.number()
  },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    const { secret: _s, ...doc } = args;
    const existing = await ctx.db
      .query('backupSnapshots')
      .withIndex('by_backup_id', (q) => q.eq('backupId', args.backupId))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, doc);
      return { id: existing._id, backupId: args.backupId };
    }
    const id = await ctx.db.insert('backupSnapshots', doc);
    return { id, backupId: args.backupId };
  }
});

/** List backup snapshots. */
export const listSnapshots = query({
  args: {
    secret: v.string(),
    limit: v.optional(v.number())
  },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    const max = Math.max(1, Math.min(200, Number(args.limit) || 100));
    return await ctx.db
      .query('backupSnapshots')
      .withIndex('by_created')
      .order('desc')
      .take(max);
  }
});

/** Remove expired snapshot metadata (retention policy only; never touches audit logs). */
export const deleteSnapshotMetadata = mutation({
  args: { secret: v.string(), backupId: v.string() },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    const existing = await ctx.db
      .query('backupSnapshots')
      .withIndex('by_backup_id', (q) => q.eq('backupId', args.backupId))
      .first();
    if (!existing) return { deleted: false };
    await ctx.db.delete(existing._id);
    return { deleted: true };
  }
});

/** Read backup schedule & retention config. */
export const getConfig = query({
  args: { secret: v.string() },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    return await ctx.db
      .query('backupConfig')
      .withIndex('by_key', (q) => q.eq('key', 'default'))
      .first();
  }
});

/** Update backup schedule & retention config. */
export const saveConfig = mutation({
  args: {
    secret: v.string(),
    autoProtectEnabled: v.boolean(),
    frequency: v.string(),
    retentionDays: v.number(),
    maxSnapshots: v.number(),
    keepLatestFull: v.number(),
    debounceMs: v.number(),
    cloudinaryVerifyEnabled: v.boolean(),
    lastScheduledAt: v.optional(v.number()),
    nextScheduledAt: v.optional(v.number()),
    updatedBy: v.string(),
    updatedAt: v.number()
  },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    const { secret: _s, ...doc } = args;
    const existing = await ctx.db
      .query('backupConfig')
      .withIndex('by_key', (q) => q.eq('key', 'default'))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, doc);
      return { id: existing._id };
    }
    const id = await ctx.db.insert('backupConfig', { key: 'default', ...doc });
    return { id };
  }
});

/**
 * Append an immutable backup/restore audit log entry.
 * Deliberately insert-only: no update or delete mutations exist for backupAuditLogs.
 */
export const recordAuditLog = mutation({
  args: {
    secret: v.string(),
    logId: v.string(),
    jobId: v.optional(v.string()),
    backupId: v.optional(v.string()),
    actorId: v.string(),
    actorName: v.string(),
    operationType: v.string(),
    triggerType: v.string(),
    source: v.string(),
    destination: v.string(),
    status: v.string(),
    durationMs: v.number(),
    recordsProcessed: v.number(),
    filesProcessed: v.number(),
    verificationStatus: v.string(),
    retryCount: v.number(),
    restoreScope: v.optional(v.string()),
    confirmationEvent: v.optional(v.string()),
    errorDetails: v.optional(v.string()),
    metadataJson: v.string(),
    createdAt: v.number()
  },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    const { secret: _s, ...doc } = args;
    const id = await ctx.db.insert('backupAuditLogs', doc);
    return { id, logId: args.logId };
  }
});

/** List immutable backup/restore audit logs. */
export const listAuditLogs = query({
  args: {
    secret: v.string(),
    limit: v.optional(v.number())
  },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    const max = Math.max(1, Math.min(300, Number(args.limit) || 100));
    return await ctx.db
      .query('backupAuditLogs')
      .withIndex('by_created')
      .order('desc')
      .take(max);
  }
});

/**
 * Internal cron tick called by `convex/crons.js`.
 * Records a scheduled heartbeat and marks nextScheduledAt when due so the
 * server worker / Vercel cron can execute full off-platform archival.
 */
export const recordScheduledTick = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const cfg = await ctx.db
      .query('backupConfig')
      .withIndex('by_key', (q) => q.eq('key', 'default'))
      .first();
    const frequency = cfg?.frequency || 'daily';
    const intervalMs =
      frequency === 'hourly' ? 3600000 :
      frequency === '6h' ? 6 * 3600000 :
      frequency === 'weekly' ? 7 * 86400000 :
      86400000;

    if (!cfg) {
      await ctx.db.insert('backupConfig', {
        key: 'default',
        autoProtectEnabled: true,
        frequency: 'daily',
        retentionDays: 30,
        maxSnapshots: 50,
        keepLatestFull: 3,
        debounceMs: 30000,
        cloudinaryVerifyEnabled: true,
        lastScheduledAt: undefined,
        nextScheduledAt: now + intervalMs,
        updatedBy: 'system:cron',
        updatedAt: now
      });
      return { initialized: true, now };
    }

    const due = !cfg.nextScheduledAt || now >= cfg.nextScheduledAt;
    if (due) {
      const logId = `bal_cron_${now.toString(36)}`;
      await ctx.db.insert('backupAuditLogs', {
        logId,
        actorId: 'system:cron',
        actorName: 'Convex Scheduled Cron',
        operationType: 'scheduled_tick',
        triggerType: 'scheduled',
        source: 'convex',
        destination: 'convex_storage',
        status: 'due',
        durationMs: 0,
        recordsProcessed: 0,
        filesProcessed: 0,
        verificationStatus: 'pending',
        retryCount: 0,
        metadataJson: JSON.stringify({ frequency, dueAt: cfg.nextScheduledAt || now }),
        createdAt: now
      });
      await ctx.db.patch(cfg._id, {
        lastScheduledAt: now,
        nextScheduledAt: now + intervalMs,
        updatedAt: now
      });
    }
    return { due, frequency, now };
  }
});
