/* ==========================================================================
   QuantalFlow Intelligent Lazy Loader & Request Deduplication Client
   (`assets/js/lazy-loader.js`)
   - Deduplicated dynamic script/stylesheet loading with timeout & retry
   - Network- & device-aware idle preloading
   - Authenticated GET deduplication, AbortController cancellation & cache
   - Consistent loading skeleton & recoverable error/retry UI helpers
   ========================================================================== */
(function () {
  'use strict';

  var scriptPromises = new Map();
  var stylePromises = new Map();
  var inflightGets = new Map();
  var responseCache = new Map();
  var abortSlots = new Map();
  var MAX_CACHE = 40;

  function stripQuery(url) {
    return String(url || '').split('?')[0];
  }

  function canPreload() {
    try {
      var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      if (conn) {
        if (conn.saveData) return false;
        var eff = String(conn.effectiveType || '').toLowerCase();
        if (eff === 'slow-2g' || eff === '2g') return false;
      }
      if (typeof navigator.deviceMemory === 'number' && navigator.deviceMemory > 0 && navigator.deviceMemory < 2) {
        return false;
      }
    } catch {}
    return true;
  }

  function onIdle(fn, timeout) {
    if (typeof fn !== 'function') return;
    if (!canPreload()) return;
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(fn, { timeout: timeout || 2500 });
    } else {
      window.setTimeout(fn, Math.min(timeout || 1200, 1200));
    }
  }

  function findExistingScript(baseUrl) {
    var scripts = document.querySelectorAll('script[src]');
    for (var i = 0; i < scripts.length; i += 1) {
      if (stripQuery(scripts[i].getAttribute('src')) === baseUrl) return scripts[i];
    }
    return null;
  }

  function loadScriptOnce(src, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      var settled = false;
      var timer = window.setTimeout(function () {
        if (settled) return;
        settled = true;
        s.remove();
        reject(new Error('Timed out loading ' + src));
      }, timeoutMs || 15000);

      s.src = src;
      s.async = false;
      s.setAttribute('data-qf-lazy-script', stripQuery(src));
      s.onload = function () {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve();
      };
      s.onerror = function () {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        s.remove();
        reject(new Error('Failed to load script: ' + src));
      };
      document.head.appendChild(s);
    });
  }

  async function loadScript(src, opts) {
    opts = opts || {};
    if (typeof opts.check === 'function' && opts.check()) return true;

    var key = stripQuery(src);
    if (findExistingScript(key) && (!opts.check || opts.check())) {
      return true;
    }
    if (scriptPromises.has(key)) {
      return scriptPromises.get(key);
    }

    var retries = typeof opts.retries === 'number' ? opts.retries : 1;
    var timeoutMs = opts.timeoutMs || 15000;

    var promise = (async function () {
      var attempt = 0;
      var lastErr;
      while (attempt <= retries) {
        try {
          await loadScriptOnce(src, timeoutMs);
          if (typeof opts.check === 'function' && !opts.check()) {
            throw new Error('Script loaded but expected symbol unavailable: ' + key);
          }
          return true;
        } catch (err) {
          lastErr = err;
          attempt += 1;
          if (attempt <= retries) {
            await new Promise(function (r) { window.setTimeout(r, 350 * attempt); });
          }
        }
      }
      scriptPromises.delete(key);
      throw lastErr || new Error('Could not load ' + src);
    })();

    scriptPromises.set(key, promise);
    return promise;
  }

  async function loadScriptsSequential(items) {
    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      if (typeof item === 'string') {
        await loadScript(item);
      } else if (item && item.src) {
        await loadScript(item.src, item);
      }
    }
    return true;
  }

  function loadStyle(href) {
    var key = stripQuery(href);
    var existing = document.querySelectorAll('link[rel="stylesheet"]');
    for (var i = 0; i < existing.length; i += 1) {
      if (stripQuery(existing[i].getAttribute('href')) === key) {
        return Promise.resolve(true);
      }
    }
    if (stylePromises.has(key)) return stylePromises.get(key);

    var p = new Promise(function (resolve, reject) {
      var el = document.createElement('link');
      el.rel = 'stylesheet';
      el.href = href;
      el.onload = function () { resolve(true); };
      el.onerror = function () {
        stylePromises.delete(key);
        reject(new Error('Failed to load stylesheet: ' + href));
      };
      document.head.appendChild(el);
    });
    stylePromises.set(key, p);
    return p;
  }

  /* ---------- Deduplicated, Abortable Authenticated Fetch ---------- */
  async function fetchJSON(url, opts) {
    opts = opts || {};
    var method = String(opts.method || 'GET').toUpperCase();
    var ttlMs = typeof opts.ttlMs === 'number' ? opts.ttlMs : 0;
    var cacheKey = method === 'GET' ? String(url) : '';

    if (cacheKey && ttlMs > 0 && !opts.force) {
      var cached = responseCache.get(cacheKey);
      if (cached && Date.now() - cached.at < ttlMs) {
        return cached.data;
      }
    }

    if (cacheKey && inflightGets.has(cacheKey) && !opts.abortKey) {
      return inflightGets.get(cacheKey);
    }

    var controller;
    if (opts.abortKey && typeof AbortController !== 'undefined') {
      var prev = abortSlots.get(opts.abortKey);
      if (prev) {
        try { prev.abort(); } catch {}
      }
      controller = new AbortController();
      abortSlots.set(opts.abortKey, controller);
    }

    var fetchOpts = Object.assign({ credentials: 'same-origin' }, opts.fetchOptions || {}, {
      method: method,
      headers: Object.assign({ Accept: 'application/json' }, opts.headers || {})
    });
    if (opts.body !== undefined) fetchOpts.body = opts.body;
    if (controller) fetchOpts.signal = controller.signal;
    else if (opts.signal) fetchOpts.signal = opts.signal;

    var reqPromise = fetch(url, fetchOpts).then(async function (res) {
      if (res.status === 401) {
        clearCache();
      }
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok) {
        var err = new Error(data.error || ('Request failed (' + res.status + ')'));
        err.status = res.status;
        err.data = data;
        throw err;
      }
      if (cacheKey && ttlMs > 0) {
        if (responseCache.size >= MAX_CACHE) {
          var oldest = responseCache.keys().next().value;
          if (oldest) responseCache.delete(oldest);
        }
        responseCache.set(cacheKey, { at: Date.now(), data: data });
      }
      return data;
    }).finally(function () {
      if (cacheKey) inflightGets.delete(cacheKey);
      if (opts.abortKey && abortSlots.get(opts.abortKey) === controller) {
        abortSlots.delete(opts.abortKey);
      }
    });

    if (cacheKey && !opts.abortKey) {
      inflightGets.set(cacheKey, reqPromise);
    }
    return reqPromise;
  }

  function clearCache(prefix) {
    if (!prefix) {
      responseCache.clear();
      return;
    }
    responseCache.forEach(function (_, k) {
      if (k.indexOf(prefix) === 0) responseCache.delete(k);
    });
  }

  /* ---------- Feature-Specific On-Demand Loaders ---------- */
  function readAssetAttr(attr, fallback) {
    var el = document.querySelector('[' + attr + ']');
    return (el && el.getAttribute(attr)) || fallback;
  }

  function ensureHtml2Pdf() {
    var src = readAssetAttr('data-html2pdf-src', '/assets/js/html2pdf.bundle.min.js');
    return loadScript(src, {
      check: function () { return typeof window.html2pdf !== 'undefined'; },
      timeoutMs: 25000,
      retries: 1
    });
  }

  function ensureTemplateCatalogs() {
    var catSrc = readAssetAttr('data-catalog-src', '/assets/js/mindmap-templates-catalog.js');
    var bpSrc = readAssetAttr('data-blueprints-src', '/assets/js/template-blueprints.js');
    var fwSrc = readAssetAttr('data-frameworks-src', '/assets/js/workspace-frameworks.js');
    return loadScriptsSequential([
      { src: catSrc, check: function () { return Array.isArray(window.QFEdrawMindMapTemplates); } },
      { src: bpSrc, check: function () { return Boolean(window.QFTemplateBlueprints); } },
      { src: fwSrc, check: function () { return Boolean(window.WorkspaceFrameworks); } }
    ]);
  }

  /* ---------- Consistent Loading Skeleton & Retry Banner ---------- */
  function createRouteSkeleton() {
    return (
      '<div class="qf-lazy-skeleton" role="status" aria-live="polite" aria-label="Loading view">' +
        '<div class="qf-skel-bar qf-skel-bar--title"></div>' +
        '<div class="qf-skel-bar qf-skel-bar--sub"></div>' +
        '<div class="qf-skel-grid">' +
          '<div class="qf-skel-card"></div>' +
          '<div class="qf-skel-card"></div>' +
          '<div class="qf-skel-card"></div>' +
        '</div>' +
      '</div>'
    );
  }

  function showRetryBanner(container, message, onRetry) {
    if (!container) return;
    var existing = container.querySelector('.qf-lazy-error');
    if (existing) existing.remove();
    var box = document.createElement('div');
    box.className = 'qf-lazy-error';
    box.setAttribute('role', 'alert');
    box.innerHTML =
      '<div class="qf-lazy-error__body">' +
        '<strong>Unable to load module</strong>' +
        '<p></p>' +
      '</div>' +
      '<button type="button" class="qf-lazy-error__btn">Retry</button>';
    box.querySelector('p').textContent = message || 'Check your connection and try again.';
    var btn = box.querySelector('button');
    btn.addEventListener('click', function () {
      box.remove();
      if (typeof onRetry === 'function') onRetry();
    });
    container.prepend(box);
  }

  window.QFLazy = {
    canPreload: canPreload,
    onIdle: onIdle,
    loadScript: loadScript,
    loadScriptsSequential: loadScriptsSequential,
    loadStyle: loadStyle,
    fetchJSON: fetchJSON,
    clearCache: clearCache,
    ensureHtml2Pdf: ensureHtml2Pdf,
    ensureTemplateCatalogs: ensureTemplateCatalogs,
    createRouteSkeleton: createRouteSkeleton,
    showRetryBanner: showRetryBanner
  };
})();
