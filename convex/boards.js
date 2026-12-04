import { query, mutation } from './_generated/server.js';
import { v, ConvexError } from 'convex/values';
import { requireUser, owns } from './authHelpers';

function normalizeStateObject(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return state;
  if (Object.keys(state).length === 0) return null;
  const normalized = { ...state };
  const enabled = Array.isArray(normalized.enabledModules)
    ? Array.from(new Set(normalized.enabledModules.map((m) => String(m || '').trim().toLowerCase()).filter(Boolean)))
    : [];
  const active = normalized.activeModule ? String(normalized.activeModule).trim().toLowerCase() : '';
  if (active && !enabled.includes(active)) enabled.push(active);
  if (enabled.length) normalized.enabledModules = enabled;
  if (enabled.length || (normalized.modules && typeof normalized.modules === 'object')) {
    const mods = (normalized.modules && typeof normalized.modules === 'object' && !Array.isArray(normalized.modules))
      ? { ...normalized.modules }
      : {};
    for (const m of enabled) {
      if (!mods[m] || typeof mods[m] !== 'object') {
        mods[m] = { version: 2, items: [], connectors: [], paths: [] };
      } else {
        mods[m] = {
          ...mods[m],
          version: mods[m].version || 2,
          items: Array.isArray(mods[m].items) ? mods[m].items : [],
          connectors: Array.isArray(mods[m].connectors) ? mods[m].connectors : [],
          paths: Array.isArray(mods[m].paths) ? mods[m].paths : []
        };
      }
    }
    normalized.modules = mods;
  }
  return normalized;
}

function normalizeStateJson(stateJson) {
  if (!stateJson || stateJson === '{}') return '{}';
  try {
    const parsed = JSON.parse(stateJson);
    const normalized = normalizeStateObject(parsed);
    return normalized ? JSON.stringify(normalized) : '{}';
  } catch {
    return stateJson;
  }
}

function present(row, lastOpenedAt = null, lastActiveModule = null) {
  let state = null;
  try {
    state = row.stateJson ? normalizeStateObject(JSON.parse(row.stateJson)) : null;
  } catch {
    state = null;
  }
  const resolvedModule = lastActiveModule || (state && state.activeModule) || null;
  if (state && resolvedModule) {
    state = { ...state, activeModule: resolvedModule };
  }
  return {
    _id: row._id,
    id: row.boardId,
    title: row.title,
    category: row.category,
    starred: Boolean(row.starred),
    version: row.stateVersion || 1,
    stateVersion: row.stateVersion || 1,
    state,
    activeModule: resolvedModule,
    lastActiveModule: resolvedModule,
    hasSavedState: Boolean(row.stateJson && row.stateJson !== '{}'),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastOpenedAt: lastOpenedAt ?? null
  };
}

async function sortBoardsByMru(ctx, userId, workspaceId, boards) {
  const activities = await ctx.db
    .query('userBoardActivity')
    .withIndex('by_user_workspace_lastOpened', (q) =>
      q.eq('userId', userId).eq('workspaceId', workspaceId)
    )
    .order('desc')
    .collect();

  const activityByBoard = new Map();
  for (const act of activities) {
    if (!activityByBoard.has(act.boardId)) {
      activityByBoard.set(act.boardId, {
        lastOpenedAt: act.lastOpenedAt,
        lastActiveModule: act.lastActiveModule ?? null
      });
    }
  }

  return boards
    .map((row) => {
      const info = activityByBoard.get(row.boardId);
      return {
        row,
        lastOpenedAt: info ? info.lastOpenedAt : null,
        lastActiveModule: info ? info.lastActiveModule : null
      };
    })
    .sort((a, b) => {
      const aOpened = a.lastOpenedAt !== null;
      const bOpened = b.lastOpenedAt !== null;
      if (aOpened && bOpened) {
        if (b.lastOpenedAt !== a.lastOpenedAt) return b.lastOpenedAt - a.lastOpenedAt;
      } else if (aOpened !== bOpened) {
        return aOpened ? -1 : 1;
      }
      return (b.row.updatedAt || 0) - (a.row.updatedAt || 0);
    });
}

export const getWorkspaceBoards = query({
  args: {
    secret: v.string(),
    userId: v.string(),
    workspaceId: v.optional(v.string()),
    query: v.optional(v.string()),
    starredOnly: v.optional(v.boolean())
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const workspaceId = (args.workspaceId || 'default').trim() || 'default';
    const mine = await ctx.db
      .query('boards')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect();

    const q = (args.query || '').trim().toLowerCase();
    const filtered = mine.filter((b) => {
      if (args.starredOnly && !b.starred) return false;
      if (q) return b.title.toLowerCase().includes(q) || b.category.toLowerCase().includes(q);
      return true;
    });

    const ordered = await sortBoardsByMru(ctx, userId, workspaceId, filtered);
    return ordered.map(({ row, lastOpenedAt, lastActiveModule }) =>
      present(row, lastOpenedAt, lastActiveModule)
    );
  }
});

export const list = query({
  args: {
    secret: v.string(),
    userId: v.string(),
    workspaceId: v.optional(v.string()),
    query: v.optional(v.string()),
    starredOnly: v.optional(v.boolean())
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const workspaceId = (args.workspaceId || 'default').trim() || 'default';
    const mine = await ctx.db
      .query('boards')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect();

    const q = (args.query || '').trim().toLowerCase();
    const filtered = mine.filter((b) => {
      if (args.starredOnly && !b.starred) return false;
      if (q) return b.title.toLowerCase().includes(q) || b.category.toLowerCase().includes(q);
      return true;
    });

    const ordered = await sortBoardsByMru(ctx, userId, workspaceId, filtered);
    return ordered.map(({ row, lastOpenedAt, lastActiveModule }) =>
      present(row, lastOpenedAt, lastActiveModule)
    );
  }
});

export const recordBoardAccess = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    workspaceId: v.optional(v.string()),
    boardId: v.string(),
    activeModule: v.optional(v.string()),
    lastOpenedAt: v.optional(v.number())
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const workspaceId = (args.workspaceId || 'default').trim() || 'default';
    const lastOpenedAt = args.lastOpenedAt !== undefined ? Number(args.lastOpenedAt) : Date.now();
    const cleanModule = args.activeModule ? String(args.activeModule).trim().toLowerCase() : undefined;
    const existing = await ctx.db
      .query('userBoardActivity')
      .withIndex('by_user_board', (q) => q.eq('userId', userId).eq('boardId', args.boardId))
      .first();

    if (existing) {
      const nextModule = cleanModule || existing.lastActiveModule;
      const patchFields = {
        workspaceId,
        lastOpenedAt
      };
      if (nextModule) patchFields.lastActiveModule = nextModule;
      await ctx.db.patch(existing._id, patchFields);
      return {
        _id: existing._id,
        userId,
        workspaceId,
        boardId: args.boardId,
        lastOpenedAt,
        lastActiveModule: nextModule ?? null
      };
    }

    const doc = {
      userId,
      workspaceId,
      boardId: args.boardId,
      lastOpenedAt
    };
    if (cleanModule) doc.lastActiveModule = cleanModule;
    const _id = await ctx.db.insert('userBoardActivity', doc);
    return {
      _id,
      userId,
      workspaceId,
      boardId: args.boardId,
      lastOpenedAt,
      lastActiveModule: cleanModule ?? null
    };
  }
});

export const getByBoardId = query({
  args: { secret: v.string(), userId: v.string(), boardId: v.string() },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const row = await ctx.db
      .query('boards')
      .withIndex('by_board_id', (q) => q.eq('boardId', args.boardId))
      .first();
    // Someone else's board is indistinguishable from a missing one.
    if (!row || !owns(row, userId)) return null;
    const act = await ctx.db
      .query('userBoardActivity')
      .withIndex('by_user_board', (q) => q.eq('userId', userId).eq('boardId', args.boardId))
      .first();
    return present(row, act ? act.lastOpenedAt : null, act ? act.lastActiveModule : null);
  }
});

export const upsert = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    boardId: v.string(),
    title: v.optional(v.string()),
    category: v.optional(v.string()),
    starred: v.optional(v.boolean()),
    stateJson: v.optional(v.string()),
    stateVersion: v.optional(v.number()),
    clientUpdatedAt: v.optional(v.number())
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const now = Date.now();
    const existing = await ctx.db
      .query('boards')
      .withIndex('by_board_id', (q) => q.eq('boardId', args.boardId))
      .first();

    if (existing && !owns(existing, userId)) throw new ConvexError('Forbidden');

    if (!existing) {
      // Ownership always comes from the authenticated caller, never from args.
      await ctx.db.insert('boards', {
        boardId: args.boardId,
        userId,
        title: args.title || 'New Collaborative Board',
        category: args.category || 'Strategy & Planning',
        starred: Boolean(args.starred),
        stateVersion: args.stateVersion !== undefined ? Number(args.stateVersion) : 1,
        stateJson: normalizeStateJson(args.stateJson || '{}'),
        createdAt: now,
        updatedAt: now
      });
    } else {
      const existingVersion = existing.stateVersion || 1;
      const incomingVersion = args.stateVersion !== undefined ? Number(args.stateVersion) : undefined;

      // Reject out-of-order / stale full-state overwrites so an older, slower save
      // can never wipe out newer canvas items or edits.
      const isStaleVersion =
        args.stateJson !== undefined &&
        incomingVersion !== undefined &&
        incomingVersion < existingVersion;
      const isStaleTimestamp =
        args.stateJson !== undefined &&
        incomingVersion === undefined &&
        args.clientUpdatedAt !== undefined &&
        Number(args.clientUpdatedAt) < (existing.updatedAt || 0);

      if (isStaleVersion || isStaleTimestamp) {
        return { ...present(existing), staleRejected: true };
      }

      const nextVersion =
        incomingVersion !== undefined
          ? Math.max(incomingVersion, existingVersion)
          : (args.stateJson !== undefined ? existingVersion + 1 : existingVersion);

      await ctx.db.patch(existing._id, {
        title: args.title !== undefined ? args.title : existing.title,
        category: args.category !== undefined ? args.category : existing.category,
        starred: args.starred !== undefined ? Boolean(args.starred) : existing.starred,
        stateVersion: nextVersion,
        stateJson: args.stateJson !== undefined ? normalizeStateJson(args.stateJson) : existing.stateJson,
        updatedAt: now
      });
    }

    const updated = await ctx.db
      .query('boards')
      .withIndex('by_board_id', (q) => q.eq('boardId', args.boardId))
      .first();
    return present(updated);
  }
});

/**
 * Granular item-level upsert so a single canvas node/sticky/shape/object can be
 * added or updated without overwriting the entire board array.
 */
export const upsertItem = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    boardId: v.string(),
    moduleKey: v.optional(v.string()),
    collection: v.optional(v.string()), // 'items' | 'whiteboardObjects'
    itemId: v.string(),
    itemJson: v.string()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const now = Date.now();
    const existing = await ctx.db
      .query('boards')
      .withIndex('by_board_id', (q) => q.eq('boardId', args.boardId))
      .first();
    if (!existing) throw new ConvexError('Board not found');
    if (!owns(existing, userId)) throw new ConvexError('Forbidden');

    let state = {};
    try {
      state = existing.stateJson ? JSON.parse(existing.stateJson) : {};
    } catch {
      state = {};
    }
    let item;
    try {
      item = JSON.parse(args.itemJson);
    } catch {
      throw new ConvexError('Invalid itemJson');
    }

    const upsertInto = (arr) => {
      const list = Array.isArray(arr) ? arr.slice() : [];
      const idx = list.findIndex((x) => x && String(x.id) === String(args.itemId));
      if (idx >= 0) list[idx] = item;
      else list.push(item);
      return list;
    };

    if (args.collection === 'whiteboardObjects') {
      if (!state.modules || typeof state.modules !== 'object') state.modules = {};
      if (!state.modules.whiteboard || typeof state.modules.whiteboard !== 'object') {
        state.modules.whiteboard = { version: 2, items: [], connectors: [], paths: [] };
      }
      if (!state.modules.whiteboard.whiteboardState || typeof state.modules.whiteboard.whiteboardState !== 'object') {
        state.modules.whiteboard.whiteboardState = { version: 2, objects: [], links: [], paths: [] };
      }
      state.modules.whiteboard.whiteboardState.objects = upsertInto(
        state.modules.whiteboard.whiteboardState.objects
      );
      state.modules.whiteboard.whiteboardState.updatedAt = now;
    } else if (args.moduleKey) {
      if (args.moduleKey === '__proto__' || args.moduleKey === 'constructor' || args.moduleKey === 'prototype') {
        throw new ConvexError('Invalid moduleKey');
      }
      if (!state.modules || typeof state.modules !== 'object') state.modules = {};
      if (!state.modules[args.moduleKey] || typeof state.modules[args.moduleKey] !== 'object') {
        state.modules[args.moduleKey] = { version: 2, items: [], connectors: [], paths: [] };
      }
      state.modules[args.moduleKey].items = upsertInto(state.modules[args.moduleKey].items);
      if (!state.activeModule || state.activeModule === args.moduleKey) {
        state.items = upsertInto(state.items);
      }
    } else {
      state.items = upsertInto(state.items);
    }

    const nextVersion = (existing.stateVersion || 1) + 1;
    await ctx.db.patch(existing._id, {
      stateJson: JSON.stringify(state),
      stateVersion: nextVersion,
      updatedAt: now
    });

    const updated = await ctx.db
      .query('boards')
      .withIndex('by_board_id', (q) => q.eq('boardId', args.boardId))
      .first();
    return present(updated);
  }
});

/**
 * Granular item-level delete so removing one item never clobbers concurrent additions.
 */
export const deleteItem = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    boardId: v.string(),
    moduleKey: v.optional(v.string()),
    collection: v.optional(v.string()),
    itemId: v.string()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const now = Date.now();
    const existing = await ctx.db
      .query('boards')
      .withIndex('by_board_id', (q) => q.eq('boardId', args.boardId))
      .first();
    if (!existing) return null;
    if (!owns(existing, userId)) throw new ConvexError('Forbidden');

    let state = {};
    try {
      state = existing.stateJson ? JSON.parse(existing.stateJson) : {};
    } catch {
      state = {};
    }

    const removeFrom = (arr) =>
      Array.isArray(arr) ? arr.filter((x) => x && String(x.id) !== String(args.itemId)) : [];

    if (args.collection === 'whiteboardObjects') {
      if (state.modules?.whiteboard?.whiteboardState) {
        state.modules.whiteboard.whiteboardState.objects = removeFrom(
          state.modules.whiteboard.whiteboardState.objects
        );
        state.modules.whiteboard.whiteboardState.updatedAt = now;
      }
    } else if (args.moduleKey && state.modules?.[args.moduleKey]) {
      state.modules[args.moduleKey].items = removeFrom(state.modules[args.moduleKey].items);
      if (!state.activeModule || state.activeModule === args.moduleKey) {
        state.items = removeFrom(state.items);
      }
    } else {
      state.items = removeFrom(state.items);
    }

    const nextVersion = (existing.stateVersion || 1) + 1;
    await ctx.db.patch(existing._id, {
      stateJson: JSON.stringify(state),
      stateVersion: nextVersion,
      updatedAt: now
    });

    const updated = await ctx.db
      .query('boards')
      .withIndex('by_board_id', (q) => q.eq('boardId', args.boardId))
      .first();
    return present(updated);
  }
});

/**
 * Persist a project/board's enabled workspace modules and activeModule atomically
 * in Convex so "+ Add" / "Added" / "Active" badges stay in sync across reloads & devices.
 */
export const setWorkspaceModules = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    boardId: v.string(),
    enabledModules: v.array(v.string()),
    activeModule: v.optional(v.string())
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const now = Date.now();
    const existing = await ctx.db
      .query('boards')
      .withIndex('by_board_id', (q) => q.eq('boardId', args.boardId))
      .first();
    if (!existing) throw new ConvexError('Board not found');
    if (!owns(existing, userId)) throw new ConvexError('Forbidden');

    let state = {};
    try {
      state = existing.stateJson ? JSON.parse(existing.stateJson) : {};
    } catch {
      state = {};
    }
    const cleanModules = Array.from(
      new Set(
        (args.enabledModules || [])
          .map((m) => String(m || '').trim().toLowerCase())
          .filter(Boolean)
      )
    );
    const nextActive = args.activeModule
      ? String(args.activeModule).trim().toLowerCase()
      : (state.activeModule || cleanModules[0] || 'mindmap');
    if (nextActive && !cleanModules.includes(nextActive)) {
      cleanModules.push(nextActive);
    }

    state.version = state.version || 2;
    state.enabledModules = cleanModules;
    state.activeModule = nextActive;
    state.workspaceMode = nextActive === 'project-planning' ? 'project-planning' : 'canvas';
    if (!state.modules || typeof state.modules !== 'object') state.modules = {};
    for (const mod of cleanModules) {
      if (!state.modules[mod] || typeof state.modules[mod] !== 'object') {
        state.modules[mod] = { version: 2, items: [], connectors: [], paths: [] };
      }
    }

    const nextVersion = (existing.stateVersion || 1) + 1;
    await ctx.db.patch(existing._id, {
      stateJson: JSON.stringify(state),
      stateVersion: nextVersion,
      updatedAt: now
    });

    const updated = await ctx.db
      .query('boards')
      .withIndex('by_board_id', (q) => q.eq('boardId', args.boardId))
      .first();
    return present(updated);
  }
});

export const remove = mutation({
  args: { secret: v.string(), userId: v.string(), boardId: v.string() },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const existing = await ctx.db
      .query('boards')
      .withIndex('by_board_id', (q) => q.eq('boardId', args.boardId))
      .first();
    if (!existing) return false;
    if (!owns(existing, userId)) throw new ConvexError('Forbidden');
    await ctx.db.delete(existing._id);
    // Cascade-delete board versions, project plans, and planning section rows
    const versions = await ctx.db
      .query('boardVersions')
      .withIndex('by_board_id', (q) => q.eq('boardId', args.boardId))
      .collect();
    for (const row of versions) await ctx.db.delete(row._id);

    const plan = await ctx.db
      .query('projectPlans')
      .withIndex('by_board_id', (q) => q.eq('boardId', args.boardId))
      .first();
    if (plan && owns(plan, userId)) await ctx.db.delete(plan._id);

    const planningTables = [
      'projectPhases',
      'projectTasks',
      'projectMilestones',
      'projectResources',
      'projectTimesheets',
      'projectWikiPages',
      'projectFiles',
      'projectRaidItems',
      'projectChangeRequests'
    ];
    for (const table of planningTables) {
      const rows = await ctx.db
        .query(table)
        .withIndex('by_board', (q) => q.eq('boardId', args.boardId))
        .collect();
      for (const row of rows) {
        if (!row.userId || row.userId === userId) await ctx.db.delete(row._id);
      }
    }

    return true;
  }
});
