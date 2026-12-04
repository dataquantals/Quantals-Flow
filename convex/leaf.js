import { mutation, query } from './_generated/server.js';
import { v, ConvexError } from 'convex/values';
import { requireUser } from './authHelpers';

/** Retrieve the authenticated user's Leaf workspace (spaces + pages). */
export const getWorkspace = query({
  args: { secret: v.string(), userId: v.string() },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const existing = await ctx.db
      .query('leafWorkspaces')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    if (!existing) return null;
    return {
      spacesJson: existing.spacesJson,
      pagesJson: existing.pagesJson,
      curPageId: existing.curPageId,
      curSpaceId: existing.curSpaceId,
      uid: existing.uid,
      cid: existing.cid,
      spaceCount: existing.spaceCount,
      pageCount: existing.pageCount,
      updatedAt: existing.updatedAt
    };
  }
});

/** List normalized Leaf pages for the authenticated user (optionally filtered by spaceId). */
export const listPages = query({
  args: {
    secret: v.string(),
    userId: v.string(),
    spaceId: v.optional(v.string())
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    if (args.spaceId) {
      return await ctx.db
        .query('leafPages')
        .withIndex('by_user_space', (q) => q.eq('userId', userId).eq('spaceId', args.spaceId))
        .collect();
    }
    return await ctx.db
      .query('leafPages')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect();
  }
});

/** Upsert the authenticated user's Leaf workspace and sync normalized `leafPages` rows. */
export const saveWorkspace = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    spacesJson: v.string(),
    pagesJson: v.string(),
    curPageId: v.optional(v.string()),
    curSpaceId: v.optional(v.string()),
    uid: v.optional(v.number()),
    cid: v.optional(v.number()),
    updatedAt: v.number()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const now = args.updatedAt || Date.now();

    let parsedSpaces;
    let parsedPages;
    try {
      parsedSpaces = JSON.parse(args.spacesJson || '{}');
      parsedPages = JSON.parse(args.pagesJson || '{}');
      if (!parsedSpaces || typeof parsedSpaces !== 'object' || !parsedPages || typeof parsedPages !== 'object') {
        throw new Error('Expected JSON objects');
      }
    } catch {
      throw new ConvexError('Invalid Leaf workspace JSON; refusing to overwrite existing pages');
    }

    const spaceCount = Object.keys(parsedSpaces).length;
    const pageEntries = Object.entries(parsedPages);
    const pageCount = pageEntries.length;

    const existing = await ctx.db
      .query('leafWorkspaces')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();

    const doc = {
      userId,
      spacesJson: args.spacesJson,
      pagesJson: args.pagesJson,
      curPageId: args.curPageId,
      curSpaceId: args.curSpaceId,
      uid: args.uid,
      cid: args.cid,
      spaceCount,
      pageCount,
      updatedAt: now
    };

    const id = existing
      ? (await ctx.db.patch(existing._id, doc), existing._id)
      : await ctx.db.insert('leafWorkspaces', doc);

    // Sync normalized `leafPages` table for indexed per-page queries
    const existingRows = await ctx.db
      .query('leafPages')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect();
    const byPageId = new Map(existingRows.map((row) => [row.pageId, row]));
    const activeIds = new Set();

    for (const [pageId, page] of pageEntries) {
      if (!page || typeof page !== 'object') continue;
      const canonicalPageId = String(page.id || pageId);
      activeIds.add(canonicalPageId);
      const updatedMs = page.updated ? new Date(page.updated).getTime() : now;
      const rowDoc = {
        userId,
        pageId: canonicalPageId,
        spaceId: String(page.space || 'ws'),
        parentId: page.parent ? String(page.parent) : undefined,
        title: String(page.title || 'Untitled').slice(0, 200),
        icon: page.icon ? String(page.icon).slice(0, 16) : undefined,
        status: String(page.status || 'Draft'),
        html: String(page.html || ''),
        author: String(page.author || 'You'),
        starred: Boolean(page.star),
        updatedAt: Number.isFinite(updatedMs) ? updatedMs : now
      };
      const prev = byPageId.get(canonicalPageId);
      if (prev) {
        // Skip redundant Convex DB writes for untouched pages
        const unchanged =
          prev.spaceId === rowDoc.spaceId &&
          prev.parentId === rowDoc.parentId &&
          prev.title === rowDoc.title &&
          prev.icon === rowDoc.icon &&
          prev.status === rowDoc.status &&
          prev.html === rowDoc.html &&
          prev.author === rowDoc.author &&
          prev.starred === rowDoc.starred;
        if (!unchanged) await ctx.db.patch(prev._id, rowDoc);
      } else {
        await ctx.db.insert('leafPages', rowDoc);
      }
    }

    for (const row of existingRows) {
      if (!activeIds.has(row.pageId)) {
        await ctx.db.delete(row._id);
      }
    }

    return { id, spaceCount, pageCount, updatedAt: now };
  }
});

/** Patch a single Leaf page without rewriting untouched `leafPages` rows. */
export const patchPage = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    pageId: v.string(),
    pageJson: v.string(),
    curPageId: v.optional(v.string()),
    curSpaceId: v.optional(v.string()),
    updatedAt: v.number()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    if (args.pageId === '__proto__' || args.pageId === 'constructor' || args.pageId === 'prototype') {
      throw new ConvexError('Invalid pageId');
    }
    const now = args.updatedAt || Date.now();
    let page = null;
    try { page = JSON.parse(args.pageJson || 'null'); } catch {}
    if (!page || typeof page !== 'object') {
      throw new ConvexError('Invalid pageJson');
    }

    const existing = await ctx.db
      .query('leafWorkspaces')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();

    if (existing) {
      let parsedPages = {};
      try { parsedPages = JSON.parse(existing.pagesJson || '{}') || {}; } catch {}
      parsedPages[args.pageId] = page;
      await ctx.db.patch(existing._id, {
        pagesJson: JSON.stringify(parsedPages),
        curPageId: args.curPageId || existing.curPageId,
        curSpaceId: args.curSpaceId || existing.curSpaceId,
        pageCount: Object.keys(parsedPages).length,
        updatedAt: now
      });
    }

    const updatedMs = page.updated ? new Date(page.updated).getTime() : now;
    const rowDoc = {
      userId,
      pageId: String(page.id || args.pageId),
      spaceId: String(page.space || 'ws'),
      parentId: page.parent ? String(page.parent) : undefined,
      title: String(page.title || 'Untitled').slice(0, 200),
      icon: page.icon ? String(page.icon).slice(0, 16) : undefined,
      status: String(page.status || 'Draft'),
      html: String(page.html || ''),
      author: String(page.author || 'You'),
      starred: Boolean(page.star),
      updatedAt: Number.isFinite(updatedMs) ? updatedMs : now
    };

    const prev = await ctx.db
      .query('leafPages')
      .withIndex('by_user_page', (q) => q.eq('userId', userId).eq('pageId', rowDoc.pageId))
      .first();
    if (prev) await ctx.db.patch(prev._id, rowDoc);
    else await ctx.db.insert('leafPages', rowDoc);

    return { ok: true, pageId: args.pageId, updatedAt: now };
  }
});
