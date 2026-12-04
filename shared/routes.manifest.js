/**
 * QuantalFlow Single-Source-of-Truth Route Manifest (`shared/routes.manifest.js`)
 *
 * Consumed by:
 *   - server/index.js (auth guards, nested/dynamic shell resolution, 404/403)
 *   - scripts/assemble-public.mjs (static /dashboard/<child>/ materialisation)
 *   - server/tests/routing.test.js (contract tests against vercel.json & client router)
 */

export const PARAM_VALIDATORS = {
  id: /^[a-zA-Z0-9_-]{1,64}$/,
  slug: /^[a-zA-Z0-9_-]{1,64}$/,
  view: /^(canvas|planning|kanban|wbs|gantt|whiteboard|mindmap|project-planning)$/,
  code: /^[a-zA-Z0-9_-]{1,64}$/
};

/**
 * Canonical workspace & application routes (static, nested, and dynamic).
 */
export const WORKSPACE_ROUTES = [
  // Core Dashboard shell views (rendered by dashboard/index.html)
  { id: 'dashboard.home',      pattern: '/dashboard/',                  shell: 'dashboard', auth: true, filter: 'all' },
  { id: 'dashboard.starred',   pattern: '/dashboard/starred/',          shell: 'dashboard', auth: true, filter: 'starred' },
  { id: 'dashboard.recent',    pattern: '/dashboard/recent/',           shell: 'dashboard', auth: true, filter: 'recent' },
  { id: 'dashboard.files',     pattern: '/dashboard/files/',            shell: 'dashboard', auth: true, filter: 'files' },
  { id: 'dashboard.team',      pattern: '/dashboard/team/',             shell: 'dashboard', auth: true, filter: 'team' },
  {
    id: 'dashboard.space',
    pattern: '/dashboard/space/:spaceSlug/',
    shell: 'dashboard',
    auth: true,
    filter: 'space',
    params: { spaceSlug: 'slug' }
  },
  {
    id: 'dashboard.projects',
    pattern: '/dashboard/projects/',
    shell: 'dashboard',
    auth: true,
    filter: 'all'
  },
  {
    id: 'dashboard.projectDetail',
    pattern: '/dashboard/projects/:projectId/',
    shell: 'dashboard',
    auth: true,
    filter: 'project',
    params: { projectId: 'id' }
  },

  // Dedicated child workspace modules mounted under /dashboard/<child>/
  { id: 'dashboard.notepad',   pattern: '/dashboard/notepad/',          shell: 'notepad',   childKey: 'notepad',   sourceFile: 'notepad/index.html',             markerId: 'admin-view-notes', auth: true },
  { id: 'dashboard.todo',      pattern: '/dashboard/todo/',             shell: 'todo',      childKey: 'todo',      sourceFile: 'todo/index.html',                markerId: 'todo-app',         auth: true },
  { id: 'dashboard.knowledge', pattern: '/dashboard/knowledge/',        shell: 'knowledge', childKey: 'knowledge', sourceFile: 'knowledge/index.html',           markerId: 'km-app',           auth: true },
  { id: 'dashboard.documents', pattern: '/dashboard/documents/',        shell: 'documents', childKey: 'documents', sourceFile: 'documents/index.html',           markerId: 'docgen-app',       auth: true },
  { id: 'dashboard.os',        pattern: '/dashboard/os/',               shell: 'documents', childKey: 'os',        sourceFile: 'documents/index.html',           markerId: 'docgen-app',       auth: true, aliasOf: '/dashboard/documents/' },
  { id: 'dashboard.leaf',      pattern: '/dashboard/leaf/',             shell: 'leaf',      childKey: 'leaf',      sourceFile: 'leaf/index.html',                markerId: 'leaf-app',         auth: true },
  { id: 'dashboard.crm',       pattern: '/dashboard/crm/',              shell: 'crm',       childKey: 'crm',       sourceFile: 'crm/index.html',                 markerId: 'crm-app',          auth: true },
  { id: 'dashboard.quotation', pattern: '/dashboard/quotation/',        shell: 'quotation', childKey: 'quotation', sourceFile: 'quotation/index.html',           markerId: 'sheet',            auth: true },
  { id: 'dashboard.invoice',   pattern: '/dashboard/invoice/',          shell: 'invoice',   childKey: 'invoice',   sourceFile: 'invoice/index.html',             markerId: 'sheet',            auth: true },
  { id: 'dashboard.receipt',   pattern: '/dashboard/receipt/',          shell: 'receipt',   childKey: 'receipt',   sourceFile: 'receipt/index.html',             markerId: 'sheet',            auth: true },
  { id: 'dashboard.activity',  pattern: '/dashboard/activity/',         shell: 'activity',  childKey: 'activity',  sourceFile: 'activity/index.html',            markerId: '',                 auth: true },
  { id: 'dashboard.backups',   pattern: '/dashboard/backups/',          shell: 'backups',   childKey: 'backups',   sourceFile: 'backups/index.html',             markerId: 'bkp-app',          auth: true },
  { id: 'dashboard.people',    pattern: '/dashboard/people/',           shell: 'people',    childKey: 'people',    sourceFile: 'people/index.html',              markerId: 'ppl-content',      auth: true },
  { id: 'dashboard.memory',    pattern: '/dashboard/memory/',           shell: 'memory',    childKey: 'memory',    sourceFile: 'memory/index.html',              markerId: 'mem-content',      auth: true },
  { id: 'dashboard.templates', pattern: '/dashboard/templates/',        shell: 'templates', childKey: 'templates', sourceFile: 'resources/templates/index.html', markerId: 'tpl-gallery-app',  auth: true },

  // Public templates gallery (also accessible via client router)
  { id: 'resources.templates', pattern: '/resources/templates/',        shell: 'templates', sourceFile: 'resources/templates/index.html', markerId: 'tpl-gallery-app', auth: false },

  // Dynamic Canvas / Project OS routes (rendered by app/index.html)
  {
    id: 'board.detail',
    pattern: '/board/:boardId/',
    shell: 'app',
    auth: false,
    params: { boardId: 'id' }
  },
  {
    id: 'app.board',
    pattern: '/app/:boardId/',
    shell: 'app',
    auth: false,
    params: { boardId: 'id' }
  },
  {
    id: 'app.boardSub',
    pattern: '/app/:boardId/:sub/',
    shell: 'app',
    auth: false,
    params: { boardId: 'id', sub: 'code' }
  },
  {
    id: 'app.boardTemplate',
    pattern: '/app/:boardSlug/:boardCode/:template/',
    shell: 'app',
    auth: false,
    params: { boardSlug: 'slug', boardCode: 'code', template: 'slug' }
  }
];

/**
 * Legacy top-level paths mapped to their canonical hierarchical /dashboard/ routes.
 */
export const LEGACY_ALIASES = {
  '/notepad/': '/dashboard/notepad/',
  '/todo/': '/dashboard/todo/',
  '/knowledge/': '/dashboard/knowledge/',
  '/documents/': '/dashboard/documents/',
  '/leaf/': '/dashboard/leaf/',
  '/crm/': '/dashboard/crm/',
  '/dashboard/os/': '/dashboard/documents/',
  '/os/': '/dashboard/documents/',
  '/quotation/': '/dashboard/quotation/',
  '/invoice/': '/dashboard/invoice/',
  '/receipt/': '/dashboard/receipt/',
  '/activity/': '/dashboard/activity/',
  '/backups/': '/dashboard/backups/',
  '/people/': '/dashboard/people/',
  '/memory/': '/dashboard/memory/',
  '/dashboard/templates/': '/resources/templates/',
  '/templates/': '/resources/templates/'
};

/**
 * Signed-in-only route prefixes enforced server-side.
 */
export const PROTECTED_ROUTES = [
  '/dashboard',
  '/profile',
  '/files',
  '/quotation',
  '/invoice',
  '/receipt',
  '/notepad',
  '/todo',
  '/knowledge',
  '/documents',
  '/os',
  '/leaf',
  '/crm',
  '/activity',
  '/backups',
  '/people',
  '/memory',
  '/onboarding'
];

/**
 * Dedicated child modules mounted under /dashboard/<childKey>/ (derived from manifest).
 */
export const DASHBOARD_CHILD_MODULES = WORKSPACE_ROUTES.filter((r) => Boolean(r.childKey));
