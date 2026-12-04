import { query, mutation } from './_generated/server.js';
import { v } from 'convex/values';
import { requireUser, assertOwner } from './authHelpers';

function presentVersion(row) {
  return {
    id: row.versionId,
    boardId: row.boardId,
    label: row.label,
    snapshotData: row.snapshotData,
    createdBy: row.createdBy,
    createdAt: row.createdAt
  };
}

export const listByBoard = query({
  args: {
    secret: v.string(),
    userId: v.string(),
    boardId: v.string()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const board = await ctx.db
      .query('boards')
      .withIndex('by_board_id', (q) => q.eq('boardId', args.boardId))
      .first();
    assertOwner(board, userId);

    const rows = await ctx.db
      .query('boardVersions')
      .withIndex('by_board_created', (q) => q.eq('boardId', args.boardId))
      .order('desc')
      .take(100);
    return rows.map(presentVersion);
  }
});

export const create = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    versionId: v.string(),
    boardId: v.string(),
    label: v.string(),
    snapshotData: v.string(),
    createdBy: v.string(),
    createdAt: v.number()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const board = await ctx.db
      .query('boards')
      .withIndex('by_board_id', (q) => q.eq('boardId', args.boardId))
      .first();
    assertOwner(board, userId);

    await ctx.db.insert('boardVersions', {
      versionId: args.versionId,
      boardId: args.boardId,
      userId,
      label: args.label,
      snapshotData: args.snapshotData,
      createdBy: args.createdBy,
      createdAt: args.createdAt
    });
    return {
      id: args.versionId,
      boardId: args.boardId,
      label: args.label,
      snapshotData: args.snapshotData,
      createdBy: args.createdBy,
      createdAt: args.createdAt
    };
  }
});
