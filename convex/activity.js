import { mutation, query } from './_generated/server.js';
import { v } from 'convex/values';
import { assertServer, requireUser } from './authHelpers';

/** Append an immutable activity log entry (insert-only; never updated or deleted). */
export const record = mutation({
  args: {
    secret: v.string(),
    logId: v.string(),
    userId: v.string(),
    orgId: v.optional(v.string()),
    actorName: v.string(),
    actorEmail: v.optional(v.string()),
    actorAvatar: v.optional(v.string()),
    actionType: v.string(),
    description: v.string(),
    targetName: v.optional(v.string()),
    targetLink: v.optional(v.string()),
    targetId: v.optional(v.string()),
    metadataJson: v.string(),
    createdAt: v.number()
  },
  handler: async (ctx, args) => {
    assertServer(args.secret);
    const id = await ctx.db.insert('activityLogs', {
      logId: args.logId,
      userId: args.userId,
      orgId: args.orgId,
      actorName: args.actorName,
      actorEmail: args.actorEmail,
      actorAvatar: args.actorAvatar,
      actionType: args.actionType,
      description: args.description,
      targetName: args.targetName,
      targetLink: args.targetLink,
      targetId: args.targetId,
      metadataJson: args.metadataJson,
      createdAt: args.createdAt
    });
    return { id, logId: args.logId };
  }
});

/** List recent activity logs scoped to the acting user (or global if admin). */
export const list = query({
  args: {
    secret: v.string(),
    userId: v.string(),
    isAdmin: v.optional(v.boolean()),
    limit: v.optional(v.number())
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const max = Math.max(1, Math.min(200, Number(args.limit) || 100));
    let allowGlobal = false;
    if (args.isAdmin) {
      const userRow = await ctx.db
        .query('users')
        .filter((q) =>
          q.or(q.eq(q.field('_id'), userId), q.eq(q.field('externalId'), userId))
        )
        .first();
      allowGlobal = String(userRow?.role || '').toLowerCase() === 'admin';
    }
    if (allowGlobal) {
      return await ctx.db
        .query('activityLogs')
        .withIndex('by_created')
        .order('desc')
        .take(max);
    }
    return await ctx.db
      .query('activityLogs')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(max);
  }
});
