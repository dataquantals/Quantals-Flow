import { query, mutation } from './_generated/server.js';
import { v, ConvexError } from 'convex/values';
import { requireUser } from './authHelpers';

const MEMORY_TYPE = v.union(
  v.literal('decision'),
  v.literal('lesson'),
  v.literal('pattern'),
  v.literal('risk'),
  v.literal('playbook'),
  v.literal('milestone'),
  v.literal('fact'),
  v.literal('process'),
  v.literal('context')
);

const MEMORY_STATUS = v.union(
  v.literal('draft'),
  v.literal('candidate'),
  v.literal('validated'),
  v.literal('archived')
);

async function assertOrgMember(ctx, orgId, userId, requireEditor = false) {
  const org = await ctx.db
    .query('organizations')
    .withIndex('by_org_id', (q) => q.eq('orgId', orgId))
    .first();
  if (!org) throw new ConvexError('Organisation not found');
  if (org.ownerUserId === userId) return { org, role: 'OWNER' };

  const membership = await ctx.db
    .query('orgMemberships')
    .withIndex('by_org_user', (q) => q.eq('orgId', orgId).eq('userId', userId))
    .first();
  if (!membership) throw new ConvexError('Forbidden: not a member of this organisation');
  const role = String(membership.role || 'MEMBER').toUpperCase();
  if (requireEditor && ['VIEWER', 'GUEST'].includes(role)) {
    throw new ConvexError('Forbidden: edit permission required');
  }
  return { org, role };
}

export const listByOrg = query({
  args: {
    secret: v.string(),
    userId: v.string(),
    orgId: v.string(),
    status: v.optional(MEMORY_STATUS),
    limit: v.optional(v.number())
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    await assertOrgMember(ctx, args.orgId, userId, false);
    const max = Math.max(1, Math.min(500, Number(args.limit) || 200));
    const q = args.status
      ? ctx.db
          .query('orgMemoryRecords')
          .withIndex('by_org_status', (idx) => idx.eq('orgId', args.orgId).eq('status', args.status))
      : ctx.db.query('orgMemoryRecords').withIndex('by_org', (idx) => idx.eq('orgId', args.orgId));
    const rows = await q.order('desc').take(max);
    return rows;
  }
});

export const getRecord = query({
  args: {
    secret: v.string(),
    userId: v.string(),
    orgId: v.string(),
    recordId: v.string()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    await assertOrgMember(ctx, args.orgId, userId, false);
    return await ctx.db
      .query('orgMemoryRecords')
      .withIndex('by_org_record', (q) => q.eq('orgId', args.orgId).eq('recordId', args.recordId))
      .first();
  }
});

export const upsertRecord = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    orgId: v.string(),
    recordId: v.string(),
    type: MEMORY_TYPE,
    status: MEMORY_STATUS,
    title: v.string(),
    summary: v.string(),
    evidenceJson: v.string(),
    tags: v.array(v.string()),
    confidence: v.number(),
    source: v.string(),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number())
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    await assertOrgMember(ctx, args.orgId, userId, true);
    const now = args.updatedAt || Date.now();
    const existing = await ctx.db
      .query('orgMemoryRecords')
      .withIndex('by_org_record', (q) => q.eq('orgId', args.orgId).eq('recordId', args.recordId))
      .first();
    const doc = {
      recordId: args.recordId,
      orgId: args.orgId,
      userId,
      type: args.type,
      status: args.status,
      title: args.title,
      summary: args.summary,
      evidenceJson: args.evidenceJson,
      tags: args.tags,
      confidence: args.confidence,
      source: args.source,
      updatedAt: now
    };
    if (existing) {
      await ctx.db.patch(existing._id, doc);
      return await ctx.db.get(existing._id);
    }
    const id = await ctx.db.insert('orgMemoryRecords', {
      ...doc,
      createdAt: args.createdAt || now
    });
    return await ctx.db.get(id);
  }
});

export const deleteRecord = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    orgId: v.string(),
    recordId: v.string()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    await assertOrgMember(ctx, args.orgId, userId, true);
    const existing = await ctx.db
      .query('orgMemoryRecords')
      .withIndex('by_org_record', (q) => q.eq('orgId', args.orgId).eq('recordId', args.recordId))
      .first();
    if (!existing) return { deleted: false };
    await ctx.db.delete(existing._id);
    return { deleted: true, recordId: args.recordId };
  }
});

export const getSettings = query({
  args: {
    secret: v.string(),
    userId: v.string(),
    orgId: v.string()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    await assertOrgMember(ctx, args.orgId, userId, false);
    return await ctx.db
      .query('orgMemorySettings')
      .withIndex('by_org', (q) => q.eq('orgId', args.orgId))
      .first();
  }
});

export const saveSettings = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    orgId: v.string(),
    evidenceThreshold: v.number(),
    autoSynthesize: v.boolean()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    await assertOrgMember(ctx, args.orgId, userId, true);
    const now = Date.now();
    const existing = await ctx.db
      .query('orgMemorySettings')
      .withIndex('by_org', (q) => q.eq('orgId', args.orgId))
      .first();
    const doc = {
      orgId: args.orgId,
      evidenceThreshold: Math.max(1, Math.min(20, Math.round(args.evidenceThreshold))),
      autoSynthesize: Boolean(args.autoSynthesize),
      updatedBy: userId,
      updatedAt: now
    };
    if (existing) {
      await ctx.db.patch(existing._id, doc);
      return await ctx.db.get(existing._id);
    }
    const id = await ctx.db.insert('orgMemorySettings', doc);
    return await ctx.db.get(id);
  }
});
