/* ==========================================================================
   QuantalFlow Workspace Client Router (History API + Lazy Asset Loader)
   ==========================================================================
   Provides zero-reload client-side navigation across /dashboard/ and its
   hierarchical child modules (/dashboard/starred/, /dashboard/files/,
   /dashboard/notepad/, /dashboard/quotation/, /dashboard/invoice/), while
   preserving the persistent header + sidebar shell, server-side auth guards,
   deep links, browser Back/Forward, and 404 fallback.
   ========================================================================== */
(function () {
  'use strict';

  var PARAM_VALIDATORS = {
    id: /^[a-zA-Z0-9_-]{1,64}$/,
    slug: /^[a-zA-Z0-9_-]{1,64}$/,
    code: /^[a-zA-Z0-9_-]{1,64}$/
  };

  // Kept in sync with shared/routes.manifest.js (verified by server/tests/routing.test.js)
  var ROUTE_TABLE = [
    { id: 'dashboard.home',          path: '/dashboard/',                  shell: 'dashboard', filter: 'all' },
    { id: 'dashboard.starred',       path: '/dashboard/starred/',          shell: 'dashboard', filter: 'starred' },
    { id: 'dashboard.recent',        path: '/dashboard/recent/',           shell: 'dashboard', filter: 'recent' },
    { id: 'dashboard.files',         path: '/dashboard/files/',            shell: 'dashboard', filter: 'files' },
    { id: 'dashboard.team',          path: '/dashboard/team/',             shell: 'dashboard', filter: 'team' },
    { id: 'dashboard.space',         path: '/dashboard/space/:spaceSlug/', shell: 'dashboard', filter: 'space',   params: { spaceSlug: 'slug' } },
    { id: 'dashboard.projects',      path: '/dashboard/projects/',         shell: 'dashboard', filter: 'all' },
    { id: 'dashboard.projectDetail', path: '/dashboard/projects/:projectId/', shell: 'dashboard', filter: 'project', params: { projectId: 'id' } },
    { id: 'dashboard.notepad',       path: '/dashboard/notepad/',          shell: 'notepad',   markerId: 'admin-view-notes' },
    { id: 'dashboard.todo',          path: '/dashboard/todo/',             shell: 'todo',      markerId: 'todo-app' },
    { id: 'dashboard.knowledge',     path: '/dashboard/knowledge/',        shell: 'knowledge', markerId: 'km-app' },
    { id: 'dashboard.documents',     path: '/dashboard/documents/',        shell: 'documents', markerId: 'docgen-app' },
    { id: 'dashboard.leaf',          path: '/dashboard/leaf/',             shell: 'leaf',      markerId: 'leaf-app' },
    { id: 'dashboard.crm',           path: '/dashboard/crm/',              shell: 'crm',       markerId: 'crm-app' },
    { id: 'dashboard.quotation',     path: '/dashboard/quotation/',        shell: 'quotation', markerId: 'sheet' },
    { id: 'dashboard.invoice',       path: '/dashboard/invoice/',          shell: 'invoice',   markerId: 'sheet' },
    { id: 'dashboard.receipt',       path: '/dashboard/receipt/',          shell: 'receipt',   markerId: 'sheet' },
    { id: 'dashboard.activity',      path: '/dashboard/activity/',         shell: 'activity',  markerId: '' },
    { id: 'dashboard.people',        path: '/dashboard/people/',           shell: 'people',    markerId: 'ppl-content' },
    { id: 'dashboard.memory',        path: '/dashboard/memory/',           shell: 'memory',    markerId: 'mem-content' },
    { id: 'resources.templates',     path: '/resources/templates/',        shell: 'templates', markerId: 'tpl-gallery-app' }
  ];

  var LEGACY_ALIASES = {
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
    '/people/': '/dashboard/people/',
    '/memory/': '/dashboard/memory/',
    '/dashboard/templates/': '/resources/templates/',
    '/templates/': '/resources/templates/'
  };

  // Shared shell scripts that are already loaded and should never be re-executed on swap.
  var SHARED_SCRIPT_PATTERNS = [
    /workspace-nav\.js/i,
    /workspace-router\.js/i,
    /lazy-loader\.js/i,
    /qf-dialog\.js/i,
    /save-state\.js/i,
    /optimistic-ui\.js/i,
    /org-switcher\.js/i,
    /mobile-ux\.js/i
  ];

  // Heavy libraries loaded lazily once and reused across route visits.
  var ONCE_LIBS = [
    { match: /html2pdf\.bundle\.min\.js/i, globalCheck: function () { return typeof window.html2pdf !== 'undefined'; } },
    { match: /notepad-page\.js/i,          globalCheck: function () { return Boolean(window.ConvexNotes); } },
    { match: /\/assets\/js\/notepad\.js/i, globalCheck: function () { return typeof window.initNotepad === 'function'; }, reinit: function () { window.initNotepad(); } },
    { match: /\/assets\/js\/todo\.js/i,    globalCheck: function () { return typeof window.initTodoWorkspace === 'function'; }, reinit: function () { window.initTodoWorkspace(); } },
    { match: /\/assets\/js\/knowledge-data\.js/i, globalCheck: function () { return typeof window.QFKnowledgeSeed !== 'undefined'; } },
    { match: /\/assets\/js\/knowledge\.js/i, globalCheck: function () { return typeof window.initKnowledgeHub === 'function'; }, reinit: function () { window.initKnowledgeHub(); } },
    { match: /\/assets\/js\/documents\.js/i, globalCheck: function () { return typeof window.initDocumentGeneration === 'function'; }, reinit: function () { window.initDocumentGeneration(); } },
    { match: /lucide/i,                      globalCheck: function () { return typeof window.lucide !== 'undefined'; } },
    { match: /\/assets\/js\/leaf\.js/i,      globalCheck: function () { return typeof window.initLeafWorkspace === 'function'; }, reinit: function () { window.initLeafWorkspace(); } },
    { match: /\/assets\/js\/crm\.js/i,       globalCheck: function () { return typeof window.initCrmWorkspace === 'function'; }, reinit: function () { window.initCrmWorkspace(); } },
    { match: /\/assets\/js\/mindmap-templates-catalog\.js/i, globalCheck: function () { return Array.isArray(window.QFEdrawMindMapTemplates); } },
    { match: /\/assets\/js\/template-blueprints\.js/i, globalCheck: function () { return Boolean(window.QFTemplateBlueprints); } },
    { match: /\/assets\/js\/workspace-frameworks\.js/i, globalCheck: function () { return Boolean(window.WorkspaceFrameworks); } },
    { match: /\/assets\/js\/templates\.js/i, globalCheck: function () { return typeof window.initTemplatesGallery === 'function'; }, reinit: function () { window.initTemplatesGallery(); } }
  ];

  var MAX_CACHE_ENTRIES = 12;
  var htmlCache = new Map();
  var inflightHtml = new Map();
  var activeNavController = null;
  var prefetchTimer = null;
  var loadedStyles = new Set();
  var changeListeners = new Set();
  var navInFlight = 0;

  function compileRoute(entry) {
    var keys = [];
    var escaped = entry.path
      .replace(/[.+*?^${}()|[\]\\]/g, '\\$&')
      .replace(/:([a-zA-Z0-9_]+)/g, function (_, key) {
        keys.push(key);
        return '([^/]+)';
      });
    return { entry: entry, regex: new RegExp('^' + escaped + '$'), keys: keys };
  }

  var COMPILED_ROUTES = ROUTE_TABLE.map(compileRoute);

  function normalizePath(rawPath) {
    var p = String(rawPath || '/').split('?')[0].split('#')[0];
    try { p = decodeURIComponent(p); } catch (e) { return null; }
    if (p.indexOf('..') !== -1 || p.indexOf('\\') !== -1) return null;
    if (!p.startsWith('/')) p = '/' + p;
    if (!p.endsWith('/')) p += '/';
    return p.replace(/\/{2,}/g, '/');
  }

  function matchRoute(pathname) {
    var norm = normalizePath(pathname);
    if (!norm) return null;
    var canonical = LEGACY_ALIASES[norm] || norm;
    for (var i = 0; i < COMPILED_ROUTES.length; i += 1) {
      var item = COMPILED_ROUTES[i];
      var m = canonical.match(item.regex);
      if (!m) continue;
      var params = {};
      var valid = true;
      for (var k = 0; k < item.keys.length; k += 1) {
        var key = item.keys[k];
        var val = m[k + 1];
        var ruleName = item.entry.params && item.entry.params[key];
        var validator = ruleName ? PARAM_VALIDATORS[ruleName] : null;
        if (validator && !validator.test(val)) {
          valid = false;
          break;
        }
        params[key] = val;
      }
      if (!valid) return null;
      return {
        route: item.entry,
        params: params,
        path: canonical
      };
    }
    return null;
  }

  function resolveRoute(pathname) {
    var m = matchRoute(pathname);
    if (!m) return null;
    return Object.assign({}, m.route, { resolvedPath: m.path, params: m.params });
  }

  function notifyRouteChange(match) {
    var payload = {
      route: match ? match.route : null,
      params: match ? match.params : {},
      pathname: window.location.pathname,
      query: new URLSearchParams(window.location.search || '')
    };
    changeListeners.forEach(function (fn) {
      try { fn(payload); } catch (e) {}
    });
  }

  function recordExistingStyles() {
    document.querySelectorAll('link[rel="stylesheet"]').forEach(function (link) {
      var href = link.getAttribute('href');
      if (href) loadedStyles.add(href.split('?')[0]);
    });
  }

  function ensureStyles(doc) {
    var links = doc.querySelectorAll('link[rel="stylesheet"]');
    var promises = [];
    links.forEach(function (link) {
      var href = link.getAttribute('href');
      if (!href) return;
      var key = href.split('?')[0];
      if (loadedStyles.has(key)) return;
      loadedStyles.add(key);
      promises.push(new Promise(function (resolve) {
        var el = document.createElement('link');
        el.rel = 'stylesheet';
        el.href = href;
        el.onload = resolve;
        el.onerror = resolve;
        document.head.appendChild(el);
      }));
    });
    return Promise.all(promises);
  }

  function loadScriptTag(src) {
    if (window.QFLazy && typeof window.QFLazy.loadScript === 'function') {
      return window.QFLazy.loadScript(src, { retries: 1, timeoutMs: 15000 });
    }
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.async = false;
      s.setAttribute('data-ws-dynamic-script', 'true');
      s.onload = resolve;
      s.onerror = function () {
        s.remove();
        reject(new Error('Failed to load script: ' + src));
      };
      document.body.appendChild(s);
    });
  }

  async function runRouteScripts(doc) {
    // Clean up previous dynamic script tags from DOM (keeps head/body tidy)
    document.querySelectorAll('script[data-ws-dynamic-script="true"]').forEach(function (s) {
      s.remove();
    });

    var scripts = Array.from(doc.querySelectorAll('script[src]'));
    for (var i = 0; i < scripts.length; i += 1) {
      var src = scripts[i].getAttribute('src');
      if (!src) continue;
      if (SHARED_SCRIPT_PATTERNS.some(function (re) { return re.test(src); })) continue;

      var once = ONCE_LIBS.find(function (lib) { return lib.match.test(src); });
      if (once && once.globalCheck()) {
        if (typeof once.reinit === 'function') once.reinit();
        continue;
      }

      await loadScriptTag(src);
    }
  }

  function syncSidebarActive(route) {
    var sidebar = document.querySelector('.dash-sidebar');
    if (!sidebar || !route) return;
    sidebar.querySelectorAll('.dash-nav__item').forEach(function (item) {
      if (item.classList.contains('dash-nav-group__trigger')) return;
      var href = item.getAttribute('href');
      var filter = item.getAttribute('data-filter');
      var isMatch = false;
      if (href) {
        var itemRoute = resolveRoute(href);
        if (itemRoute && itemRoute.path === route.path) isMatch = true;
      } else if (filter && route.shell === 'dashboard' && route.filter === filter) {
        isMatch = true;
      }
      item.classList.toggle('is-active', isMatch);
      if (isMatch) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
    // Keep Workspaces & Pages dropdown trigger highlight in sync
    var group = sidebar.querySelector('.dash-nav-group[data-ws-group="workspaces-pages"]');
    if (group) {
      var trigger = group.querySelector('.dash-nav-group__trigger');
      var hasActiveChild = Boolean(group.querySelector('.dash-nav-group__child.is-active'));
      if (trigger) trigger.classList.toggle('has-active-child', hasActiveChild);
    }
  }

  function syncMetadata(doc) {
    if (doc.title) document.title = doc.title;
    var nextDesc = doc.querySelector('meta[name="description"]');
    var curDesc = document.querySelector('meta[name="description"]');
    if (nextDesc && curDesc) {
      curDesc.setAttribute('content', nextDesc.getAttribute('content') || '');
    }
    if (doc.body && doc.body.className) {
      var locked = document.body.classList.contains('dash-drawer-locked');
      var hasMobNav = document.body.classList.contains('qf-has-mob-nav');
      document.body.className = doc.body.className;
      if (locked) document.body.classList.add('dash-drawer-locked');
      if (hasMobNav) document.body.classList.add('qf-has-mob-nav');
    }
  }

  async function fetchRouteHtml(path, signal) {
    if (htmlCache.has(path)) return htmlCache.get(path);
    if (!signal && inflightHtml.has(path)) return inflightHtml.get(path);

    var fetchOpts = {
      credentials: 'same-origin',
      cache: 'no-cache',
      headers: {
        'Accept': 'text/html',
        'X-QuantalFlow-Router': '1'
      }
    };
    if (signal) fetchOpts.signal = signal;

    var p = fetch(path, fetchOpts).then(async function (res) {
      if (res.status === 401 || (res.redirected && res.url && res.url.indexOf('/login/') !== -1)) {
        if (window.QFLazy) window.QFLazy.clearCache();
        window.location.replace('/login/?next=' + encodeURIComponent(path));
        return null;
      }
      if (res.status === 404) {
        window.location.assign(path);
        return null;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var text = await res.text();
      if (htmlCache.size >= MAX_CACHE_ENTRIES) {
        var oldest = htmlCache.keys().next().value;
        if (oldest) htmlCache.delete(oldest);
      }
      htmlCache.set(path, text);
      return text;
    }).finally(function () {
      inflightHtml.delete(path);
    });

    if (!signal) inflightHtml.set(path, p);
    return p;
  }

  function prefetch(url) {
    if (window.QFLazy && !window.QFLazy.canPreload()) return;
    try {
      if (navigator.connection && navigator.connection.saveData) return;
    } catch (e) {}
    var route = resolveRoute(url);
    var targetPath = route && (route.resolvedPath || route.path);
    if (!targetPath || htmlCache.has(targetPath) || inflightHtml.has(targetPath)) return;
    fetchRouteHtml(targetPath).catch(function () {});
  }

  async function navigate(targetUrl, opts) {
    opts = opts || {};
    var parsed;
    try {
      parsed = new URL(targetUrl, window.location.origin);
    } catch (e) {
      return false;
    }
    if (parsed.origin !== window.location.origin) return false;

    var match = matchRoute(parsed.pathname);
    if (!match) return false;
    var route = Object.assign({}, match.route, { resolvedPath: match.path, params: match.params });

    var targetFull = match.path + (parsed.search || '') + (parsed.hash || '');
    var currentRoute = resolveRoute(window.location.pathname);

    // If staying inside the dashboard boards/starred/files shell, delegate to
    // the already-mounted in-page filter handler for zero-latency switching.
    if (
      route.shell === 'dashboard' &&
      currentRoute &&
      currentRoute.shell === 'dashboard' &&
      document.getElementById('dash-boards-view')
    ) {
      var filterBtn = document.querySelector('.dash-sidebar [data-filter="' + route.filter + '"]');
      if (filterBtn) {
        if (opts.push !== false && window.history && window.history.pushState) {
          window.history.pushState({ wsRoute: match.path, params: match.params }, '', targetFull);
        }
        filterBtn.click();
        syncSidebarActive(route);
        notifyRouteChange(match);
        return true;
      }
    }

    // Navigating from a child page (quotation/invoice/notepad) back to /dashboard/*:
    // dashboard.html owns several workspace modals + multi-script state, so
    // fall back to full navigation into dashboard to guarantee clean state.
    if (route.shell === 'dashboard' && (!currentRoute || currentRoute.shell !== 'dashboard')) {
      window.location.assign(targetFull);
      return true;
    }

    var token = ++navInFlight;
    var currentMain = document.querySelector('main.dash');
    if (!currentMain) {
      window.location.assign(targetFull);
      return true;
    }

    if (activeNavController) {
      try { activeNavController.abort(); } catch (e) {}
      activeNavController = null;
    }
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    activeNavController = controller;

    currentMain.setAttribute('aria-busy', 'true');
    currentMain.style.opacity = '0.6';
    var skelTimer = null;
    var skelShown = false;
    var prevHtml = currentMain.innerHTML;
    if (!htmlCache.has(match.path) && window.QFLazy) {
      skelTimer = window.setTimeout(function () {
        if (token !== navInFlight) return;
        skelShown = true;
        currentMain.style.opacity = '1';
        currentMain.innerHTML = window.QFLazy.createRouteSkeleton();
      }, 140);
    }

    try {
      var html = await fetchRouteHtml(match.path, controller ? controller.signal : undefined);
      if (skelTimer) window.clearTimeout(skelTimer);
      if (!html || token !== navInFlight) return true;

      var doc = new DOMParser().parseFromString(html, 'text/html');
      var nextMain = doc.querySelector('main.dash');
      var markerOk = !route.markerId || Boolean(doc.getElementById(route.markerId));
      if (!nextMain || !markerOk) {
        htmlCache.delete(match.path);
        window.location.assign(targetFull);
        return true;
      }

      await ensureStyles(doc);
      if (token !== navInFlight) return true;

      if (opts.push !== false && window.history && window.history.pushState) {
        window.history.pushState({ wsRoute: match.path, params: match.params }, '', targetFull);
      }

      // Cleanly tear down active module listeners/timers (e.g. Leaf editor) before swapping DOM
      if (typeof window.__qfTeardownLeaf === 'function') {
        try { window.__qfTeardownLeaf(); } catch (e) {}
      }

      syncMetadata(doc);
      currentMain.replaceWith(document.importNode(nextMain, true));
      syncSidebarActive(route);
      window.scrollTo({ top: 0, behavior: 'instant' });

      await runRouteScripts(doc);
      notifyRouteChange(match);
      return true;
    } catch (err) {
      if (skelTimer) window.clearTimeout(skelTimer);
      if (err && err.name === 'AbortError') return true;
      console.warn('[WorkspaceRouter] Navigation error:', err && err.message);
      var mountedMain = document.querySelector('main.dash');
      if (mountedMain && window.QFLazy && /Failed to load|Timed out|HTTP/i.test(String(err && err.message || ''))) {
        if (skelShown) mountedMain.innerHTML = prevHtml;
        mountedMain.style.opacity = '1';
        mountedMain.removeAttribute('aria-busy');
        window.QFLazy.showRetryBanner(mountedMain, 'This page failed to load. Check your connection and retry.', function () {
          navigate(targetUrl, opts);
        });
        return true;
      }
      window.location.assign(targetFull);
      return true;
    } finally {
      if (activeNavController === controller) activeNavController = null;
    }
  }

  function initRouter() {
    recordExistingStyles();

    // Canonicalize legacy top-level URLs (/notepad/, /quotation/, /invoice/)
    // or ensure initial history state carries the active route.
    var initialRoute = resolveRoute(window.location.pathname);
    if (initialRoute) {
      syncSidebarActive(initialRoute);
      try {
        if (window.history && window.history.replaceState) {
          window.history.replaceState(
            { wsRoute: initialRoute.path },
            '',
            window.location.pathname + window.location.search + window.location.hash
          );
        }
      } catch (e) {}
    }

    // Intercept clicks on workspace navigation links AND dashboard filter buttons
    // when the user is currently on a swapped child page (CRM, Leaf, Documents, etc.)
    var FILTER_ROUTES = {
      all: '/dashboard/',
      starred: '/dashboard/starred/',
      files: '/dashboard/files/',
      team: '/dashboard/team/'
    };
    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        return;
      }
      var filterBtn = e.target.closest('.dash-sidebar button[data-filter]');
      if (filterBtn && !document.getElementById('dash-boards-view')) {
        var fKey = filterBtn.getAttribute('data-filter') || 'all';
        var fTarget = FILTER_ROUTES[fKey] || '/dashboard/';
        e.preventDefault();
        window.location.assign(fTarget);
        return;
      }
      var link = e.target.closest('.dash-sidebar a[href], a[data-ws-route]');
      if (!link) return;
      if (link.target && link.target !== '_self') return;
      if (link.hasAttribute('download')) return;

      var href = link.getAttribute('href');
      if (!href || !href.startsWith('/')) return;

      var route = resolveRoute(href);
      if (!route) return;

      e.preventDefault();
      navigate(href, { push: true });
    });

    // Warm the cache on debounced hover intent so route transitions feel instantaneous
    document.addEventListener('pointerenter', function (e) {
      var link = e.target && e.target.closest ? e.target.closest('.dash-sidebar a[href], a[data-ws-route]') : null;
      if (!link) return;
      var href = link.getAttribute('href');
      if (!href || !href.startsWith('/')) return;
      if (prefetchTimer) window.clearTimeout(prefetchTimer);
      prefetchTimer = window.setTimeout(function () {
        prefetch(href);
      }, 90);
    }, true);

    // Support browser Back / Forward buttons
    window.addEventListener('popstate', function () {
      var route = resolveRoute(window.location.pathname);
      if (route) {
        navigate(window.location.pathname + window.location.search + window.location.hash, { push: false });
      }
    });
  }

  var routerApi = {
    routes: ROUTE_TABLE.slice(),
    navigate: navigate,
    prefetch: prefetch,
    match: matchRoute,
    getCurrentRoute: function () { return resolveRoute(window.location.pathname); },
    current: function () {
      var m = matchRoute(window.location.pathname);
      return {
        route: m ? m.route : null,
        params: m ? m.params : {},
        pathname: window.location.pathname,
        query: new URLSearchParams(window.location.search || '')
      };
    },
    onChange: function (fn) {
      if (typeof fn !== 'function') return function () {};
      changeListeners.add(fn);
      return function () { changeListeners.delete(fn); };
    }
  };

  window.QuantalFlowRouter = routerApi;
  window.QFRouter = routerApi;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initRouter);
  } else {
    initRouter();
  }
})();
