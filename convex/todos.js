import { mutation, query } from './_generated/server.js';
import { v, ConvexError } from 'convex/values';
import { requireUser, assertOwner } from './authHelpers';

const DEFAULT_LISTS = ['General', 'Work', 'Teaching', 'Business'];

function toClientTask(doc) {
  let fired = {};
  try {
    const parsed = JSON.parse(doc.firedJson || '{}');
    if (parsed && typeof parsed === 'object') fired = parsed;
  } catch {
    fired = {};
  }
  return {
    id: doc.todoId,
    title: doc.title,
    notes: doc.notes || '',
    due: doc.due || '',
    time: doc.time || '',
    prio: doc.prio || 'med',
    list: doc.list || DEFAULT_LISTS[0],
    repeat: doc.repeat || '',
    remind: Array.isArray(doc.remind) ? doc.remind : [],
    custom: doc.custom || '',
    alert: doc.alert || 'ring',
    sound: doc.sound || 'bell',
    done: Boolean(doc.done),
    doneAt: Number(doc.doneAt || 0),
    doneCount: Number(doc.doneCount || 0),
    snooze: Number(doc.snooze || 0),
    fired,
    est: doc.est != null ? Number(doc.est) : 0,
    pomos: doc.pomos != null ? Number(doc.pomos) : 0,
    position: Number(doc.position || 0),
    createdAt: Number(doc.createdAt || 0),
    updatedAt: Number(doc.updatedAt || 0)
  };
}

/**
 * List all todos and workspace settings for the authenticated user.
 */
export const listTodos = query({
  args: { secret: v.string(), userId: v.string() },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const rows = await ctx.db
      .query('todos')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .collect();

    rows.sort((a, b) => (a.position - b.position) || (a.createdAt - b.createdAt));

    const settings = await ctx.db
      .query('userTodoSettings')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .first();

    let pomo = null;
    if (settings && settings.pomoJson) {
      try {
        pomo = JSON.parse(settings.pomoJson);
      } catch {
        pomo = null;
      }
    }

    const latestTaskTs = rows.reduce((max, r) => Math.max(max, Number(r.updatedAt || 0)), 0);
    const updatedAt = Math.max(latestTaskTs, Number(settings?.updatedAt || 0));

    return {
      tasks: rows.map(toClientTask),
      lists: settings && Array.isArray(settings.lists) && settings.lists.length ? settings.lists : DEFAULT_LISTS,
      sound: settings ? Boolean(settings.sound) : true,
      pomo,
      updatedAt
    };
  }
});

/**
 * Create a new todo owned by the authenticated user.
 */
export const createTodo = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    todoId: v.string(),
    title: v.string(),
    notes: v.optional(v.string()),
    due: v.optional(v.string()),
    time: v.optional(v.string()),
    prio: v.optional(v.string()),
    list: v.optional(v.string()),
    repeat: v.optional(v.string()),
    remind: v.optional(v.array(v.number())),
    custom: v.optional(v.string()),
    alert: v.optional(v.string()),
    sound: v.optional(v.string()),
    done: v.optional(v.boolean()),
    doneAt: v.optional(v.number()),
    doneCount: v.optional(v.number()),
    snooze: v.optional(v.number()),
    firedJson: v.optional(v.string()),
    est: v.optional(v.number()),
    pomos: v.optional(v.number()),
    position: v.optional(v.number()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number())
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const now = Number(args.updatedAt || Date.now());
    const createdAt = Number(args.createdAt || now);

    const existing = await ctx.db
      .query('todos')
      .withIndex('by_user_todo', (q) => q.eq('userId', userId).eq('todoId', args.todoId))
      .first();

    const doc = {
      userId,
      todoId: args.todoId,
      title: String(args.title || '').trim(),
      notes: String(args.notes || ''),
      due: String(args.due || ''),
      time: String(args.time || ''),
      prio: String(args.prio || 'med'),
      list: String(args.list || DEFAULT_LISTS[0]),
      repeat: String(args.repeat || ''),
      remind: Array.isArray(args.remind) ? args.remind : [],
      custom: String(args.custom || ''),
      alert: String(args.alert || 'ring'),
      sound: String(args.sound || 'bell'),
      done: Boolean(args.done),
      doneAt: Number(args.doneAt || 0),
      doneCount: Number(args.doneCount || 0),
      snooze: Number(args.snooze || 0),
      firedJson: String(args.firedJson || '{}'),
      est: Number(args.est || 0),
      pomos: Number(args.pomos || 0),
      position: Number(args.position ?? now),
      createdAt,
      updatedAt: now
    };

    if (!doc.title) throw new ConvexError('Task title is required');

    if (existing) {
      assertOwner(existing, userId);
      await ctx.db.patch(existing._id, doc);
      return toClientTask({ ...existing, ...doc });
    }

    await ctx.db.insert('todos', doc);
    return toClientTask(doc);
  }
});

/**
 * Update an existing todo owned by the authenticated user.
 */
export const updateTodo = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    todoId: v.string(),
    title: v.optional(v.string()),
    notes: v.optional(v.string()),
    due: v.optional(v.string()),
    time: v.optional(v.string()),
    prio: v.optional(v.string()),
    list: v.optional(v.string()),
    repeat: v.optional(v.string()),
    remind: v.optional(v.array(v.number())),
    custom: v.optional(v.string()),
    alert: v.optional(v.string()),
    sound: v.optional(v.string()),
    done: v.optional(v.boolean()),
    doneAt: v.optional(v.number()),
    doneCount: v.optional(v.number()),
    snooze: v.optional(v.number()),
    firedJson: v.optional(v.string()),
    est: v.optional(v.number()),
    pomos: v.optional(v.number()),
    position: v.optional(v.number()),
    updatedAt: v.optional(v.number())
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const existing = await ctx.db
      .query('todos')
      .withIndex('by_user_todo', (q) => q.eq('userId', userId).eq('todoId', args.todoId))
      .first();

    if (!existing) throw new ConvexError('Todo not found');
    assertOwner(existing, userId);

    const patch = { updatedAt: Number(args.updatedAt || Date.now()) };
    if (args.title !== undefined) {
      const trimmed = String(args.title).trim();
      if (!trimmed) throw new ConvexError('Task title is required');
      patch.title = trimmed;
    }
    if (args.notes !== undefined) patch.notes = String(args.notes);
    if (args.due !== undefined) patch.due = String(args.due);
    if (args.time !== undefined) patch.time = String(args.time);
    if (args.prio !== undefined) patch.prio = String(args.prio);
    if (args.list !== undefined) patch.list = String(args.list);
    if (args.repeat !== undefined) patch.repeat = String(args.repeat);
    if (args.remind !== undefined) patch.remind = args.remind;
    if (args.custom !== undefined) patch.custom = String(args.custom);
    if (args.alert !== undefined) patch.alert = String(args.alert);
    if (args.sound !== undefined) patch.sound = String(args.sound);
    if (args.done !== undefined) patch.done = Boolean(args.done);
    if (args.doneAt !== undefined) patch.doneAt = Number(args.doneAt);
    if (args.doneCount !== undefined) patch.doneCount = Number(args.doneCount);
    if (args.snooze !== undefined) patch.snooze = Number(args.snooze);
    if (args.firedJson !== undefined) patch.firedJson = String(args.firedJson);
    if (args.est !== undefined) patch.est = Number(args.est);
    if (args.pomos !== undefined) patch.pomos = Number(args.pomos);
    if (args.position !== undefined) patch.position = Number(args.position);

    await ctx.db.patch(existing._id, patch);
    return toClientTask({ ...existing, ...patch });
  }
});

/**
 * Toggle completion state of a todo owned by the authenticated user.
 */
export const toggleTodo = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    todoId: v.string(),
    done: v.boolean(),
    doneAt: v.optional(v.number()),
    nextDue: v.optional(v.string()),
    firedJson: v.optional(v.string()),
    updatedAt: v.optional(v.number())
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const existing = await ctx.db
      .query('todos')
      .withIndex('by_user_todo', (q) => q.eq('userId', userId).eq('todoId', args.todoId))
      .first();

    if (!existing) throw new ConvexError('Todo not found');
    assertOwner(existing, userId);

    const now = Number(args.updatedAt || Date.now());
    let patch;
    if (args.done && args.nextDue) {
      patch = {
        due: String(args.nextDue),
        firedJson: '{}',
        snooze: 0,
        doneCount: Number(existing.doneCount || 0) + 1,
        updatedAt: now
      };
    } else {
      patch = {
        done: Boolean(args.done),
        doneAt: args.done ? Number(args.doneAt || now) : 0,
        firedJson: args.firedJson !== undefined ? String(args.firedJson) : existing.firedJson,
        updatedAt: now
      };
    }

    await ctx.db.patch(existing._id, patch);
    return toClientTask({ ...existing, ...patch });
  }
});

/**
 * Delete a todo owned by the authenticated user.
 */
export const deleteTodo = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    todoId: v.string()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const existing = await ctx.db
      .query('todos')
      .withIndex('by_user_todo', (q) => q.eq('userId', userId).eq('todoId', args.todoId))
      .first();

    if (!existing) return { deleted: false, todoId: args.todoId };
    assertOwner(existing, userId);
    await ctx.db.delete(existing._id);
    return { deleted: true, todoId: args.todoId };
  }
});

/**
 * Delete all completed todos owned by the authenticated user.
 */
export const clearCompletedTodos = mutation({
  args: {
    secret: v.string(),
    userId: v.string()
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const rows = await ctx.db
      .query('todos')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .collect();

    let count = 0;
    for (const row of rows) {
      if (row.done) {
        assertOwner(row, userId);
        await ctx.db.delete(row._id);
        count++;
      }
    }
    return { cleared: count };
  }
});

/**
 * Reorder todos owned by the authenticated user.
 */
export const reorderTodos = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    orderedIds: v.array(v.string())
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const now = Date.now();
    for (let i = 0; i < args.orderedIds.length; i++) {
      const todoId = args.orderedIds[i];
      const existing = await ctx.db
        .query('todos')
        .withIndex('by_user_todo', (q) => q.eq('userId', userId).eq('todoId', todoId))
        .first();
      if (existing) {
        assertOwner(existing, userId);
        await ctx.db.patch(existing._id, { position: i, updatedAt: now });
      }
    }
    return { reordered: args.orderedIds.length };
  }
});

/**
 * Save per-user todo lists, sound preference, and Pomodoro state/config.
 */
export const saveSettings = mutation({
  args: {
    secret: v.string(),
    userId: v.string(),
    lists: v.array(v.string()),
    sound: v.boolean(),
    pomoJson: v.string(),
    updatedAt: v.optional(v.number())
  },
  handler: async (ctx, args) => {
    const userId = requireUser(args);
    const now = Number(args.updatedAt || Date.now());
    const existing = await ctx.db
      .query('userTodoSettings')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .first();

    const doc = {
      userId,
      lists: args.lists.length ? args.lists : DEFAULT_LISTS,
      sound: Boolean(args.sound),
      pomoJson: String(args.pomoJson || '{}'),
      updatedAt: now
    };

    if (existing) {
      assertOwner(existing, userId);
      await ctx.db.patch(existing._id, doc);
      return { id: existing._id, updatedAt: now };
    }
    const id = await ctx.db.insert('userTodoSettings', doc);
    return { id, updatedAt: now };
  }
});
