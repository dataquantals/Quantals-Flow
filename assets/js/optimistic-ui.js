/* ==========================================================================
   QuantalFlow Fault-Tolerant Optimistic UI Engine (`assets/js/optimistic-ui.js`)

   Provides a unified, race-condition-safe Optimistic UI primitive for every
   interactive workspace and form mutation across QuantalFlow:

   1. Deep-clones and caches a pre-request snapshot of master UI state + user input.
   2. Applies the local UI update synchronously (0ms perceived latency, no input locks).
   3. Dispatches the API request silently in the background with timeout + AbortController.
   4. Suppresses all raw backend errors, HTTP status codes, and stack traces.
   5. On failure, silently rolls back master state to the snapshot, restores all
      unsaved user text/configuration into active editable fields, and shows a
      friendly, actionable toast with a "Try again" button.
   ========================================================================== */
(function (global) {
  'use strict';

  var DEFAULT_TIMEOUT_MS = 12000;
  var DEFAULT_ERROR_MESSAGE =
    "We couldn't save your changes right now. Please check your connection and click Try again.";

  /** Per-key monotonic sequence numbers to prevent rapid-action race conditions. */
  var seqByKey = Object.create(null);
  /** Per-key active AbortControllers so newer actions cleanly cancel stale ones. */
  var controllersByKey = Object.create(null);
  /** Track active toasts by key so repeated alerts update cleanly instead of stacking. */
  var toastByKey = Object.create(null);

  function deepClone(value) {
    if (value === null || typeof value !== 'object') return value;
    if (typeof global.structuredClone === 'function') {
      try {
        return global.structuredClone(value);
      } catch (_err) {
        /* fall through to JSON clone */
      }
    }
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (_err) {
      if (Array.isArray(value)) return value.slice();
      return Object.assign({}, value);
    }
  }

  /* ---------- Accessible, Self-Styled Non-Blocking Toast Host ---------- */
  function ensureStyles() {
    if (document.getElementById('qf-optimistic-styles')) return;
    var style = document.createElement('style');
    style.id = 'qf-optimistic-styles';
    style.textContent =
      '#qf-opt-toast-host{position:fixed;right:20px;bottom:20px;z-index:99999;display:flex;flex-direction:column;gap:10px;max-width:min(420px,calc(100vw - 32px));pointer-events:none;font-family:Inter,system-ui,-apple-system,sans-serif;}' +
      '.qf-opt-toast{pointer-events:auto;display:flex;align-items:flex-start;gap:12px;padding:13px 15px;border-radius:12px;background:#161b33;color:#f8fafc;border:1px solid rgba(255,255,255,0.14);box-shadow:0 18px 44px -12px rgba(15,23,42,0.45);font-size:13.5px;line-height:1.45;animation:qfOptIn 180ms cubic-bezier(0.2,0,0,1) both;}' +
      '.qf-opt-toast.is-error{background:#2b1519;border-color:rgba(248,113,113,0.4);}' +
      '.qf-opt-toast.is-success{background:#0f2a1d;border-color:rgba(52,211,153,0.35);}' +
      '.qf-opt-toast__body{flex:1;min-width:0;}' +
      '.qf-opt-toast__actions{display:flex;align-items:center;gap:8px;margin-top:8px;}' +
      '.qf-opt-toast__retry{appearance:none;border:0;border-radius:8px;padding:6px 12px;font-size:12.5px;font-weight:600;cursor:pointer;background:#e85a3c;color:#fff;transition:opacity 120ms ease;}' +
      '.qf-opt-toast__retry:hover{opacity:0.92;}' +
      '.qf-opt-toast__close{appearance:none;border:0;background:transparent;color:rgba(248,250,252,0.72);cursor:pointer;padding:2px 6px;border-radius:6px;font-size:16px;line-height:1;}' +
      '.qf-opt-toast__close:hover{color:#fff;background:rgba(255,255,255,0.1);}' +
      '@keyframes qfOptIn{from{opacity:0;transform:translateY(8px) scale(0.98);}to{opacity:1;transform:translateY(0) scale(1);}}';
    document.head.appendChild(style);
  }

  function ensureHost() {
    ensureStyles();
    var host = document.getElementById('qf-opt-toast-host');
    if (!host) {
      host = document.createElement('div');
      host.id = 'qf-opt-toast-host';
      host.setAttribute('aria-live', 'polite');
      document.body.appendChild(host);
    }
    return host;
  }

  function dismissToast(key) {
    var existing = key ? toastByKey[key] : null;
    if (!existing) return;
    if (existing._timer) clearTimeout(existing._timer);
    if (existing.parentNode) existing.parentNode.removeChild(existing);
    delete toastByKey[key];
  }

  function notify(options) {
    var opts = options || {};
    var key = opts.key || ('toast:' + Date.now());
    var tone = opts.tone || 'error';
    var message = String(opts.message || DEFAULT_ERROR_MESSAGE);
    var host = ensureHost();

    dismissToast(key);

    var el = document.createElement('div');
    el.className = 'qf-opt-toast is-' + tone;
    el.setAttribute('role', tone === 'error' ? 'alert' : 'status');

    var body = document.createElement('div');
    body.className = 'qf-opt-toast__body';
    var msgP = document.createElement('div');
    msgP.textContent = message;
    body.appendChild(msgP);

    if (typeof opts.onRetry === 'function') {
      var actions = document.createElement('div');
      actions.className = 'qf-opt-toast__actions';
      var retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'qf-opt-toast__retry';
      retryBtn.textContent = opts.retryLabel || 'Try again';
      retryBtn.addEventListener('click', function () {
        dismissToast(key);
        opts.onRetry();
      });
      actions.appendChild(retryBtn);
      body.appendChild(actions);
    }

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'qf-opt-toast__close';
    closeBtn.setAttribute('aria-label', 'Dismiss notification');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', function () {
      dismissToast(key);
    });

    el.appendChild(body);
    el.appendChild(closeBtn);
    host.appendChild(el);
    toastByKey[key] = el;

    var autoHideMs = typeof opts.durationMs === 'number'
      ? opts.durationMs
      : (tone === 'error' ? 9000 : 3500);
    if (autoHideMs > 0) {
      el._timer = setTimeout(function () {
        dismissToast(key);
      }, autoHideMs);
    }

    return function () { dismissToast(key); };
  }

  /* ---------- Safe Background Fetch Helper ---------- */
  function fetchJson(url, options) {
    var opts = Object.assign({ credentials: 'same-origin' }, options || {});
    return global.fetch(url, opts).then(function (res) {
      return res.text().then(function (raw) {
        var parsed = null;
        if (raw) {
          try { parsed = JSON.parse(raw); } catch (_err) { parsed = null; }
        }
        if (!res.ok || (parsed && parsed.ok === false)) {
          var err = new Error('REQUEST_FAILED');
          err.status = res.status;
          err.payload = parsed;
          throw err;
        }
        return parsed || { ok: true };
      });
    });
  }

  /* ---------- Core Optimistic Transaction Runner ---------- */
  /**
   * Executes a fault-tolerant optimistic UI mutation.
   *
   * @param {object} config
   * @param {string} config.key - Unique mutation channel key (dedupes/cancels stale calls).
   * @param {() => any} [config.snapshot] - Returns current pre-mutation master state (deep-cloned).
   * @param {() => void} config.applyOptimistic - Synchronously updates UI assuming success.
   * @param {(signal: AbortSignal) => Promise<any>} config.execute - Silent background request.
   * @param {(result: any) => void} [config.onCommit] - Optional reconciliation on server success.
   * @param {(backup: any) => void} [config.rollback] - Silently restores cached master UI state.
   * @param {() => void} [config.restoreInput] - Restores unsaved user text/config into active inputs.
   * @param {string} [config.errorMessage] - Friendly, jargon-free alert shown on failure.
   * @param {string} [config.retryLabel] - Label for the retry action (default: "Try again").
   * @param {boolean} [config.enableRetry] - Whether to offer a one-click retry (default: true).
   * @param {number} [config.timeoutMs] - Abort request if server stalls (default: 12000ms).
   */
  function run(config) {
    var cfg = config || {};
    var key = cfg.key || ('mutation:' + Date.now() + ':' + Math.random());

    // Cancel any older in-flight request for this exact key to prevent race conditions.
    if (controllersByKey[key]) {
      try { controllersByKey[key].abort(); } catch (_err) { /* ignore */ }
    }

    var seq = (seqByKey[key] || 0) + 1;
    seqByKey[key] = seq;

    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    controllersByKey[key] = controller;

    // 1. State Backup: deep-clone exact pre-request state before modifying UI.
    var backup = typeof cfg.snapshot === 'function' ? deepClone(cfg.snapshot()) : null;

    // Dismiss any prior error toast for this channel since the user is retrying/acting again.
    dismissToast('err:' + key);

    // 2. Immediate Local State Update (microsecond response, zero UI locking).
    try {
      if (typeof cfg.applyOptimistic === 'function') {
        cfg.applyOptimistic();
      }
    } catch (optErr) {
      console.warn('[optimistic-ui] applyOptimistic error for', key, optErr);
    }

    // 3. Asynchronous Background Execution with timeout protection.
    var timeoutMs = typeof cfg.timeoutMs === 'number' ? cfg.timeoutMs : DEFAULT_TIMEOUT_MS;
    var timedOut = false;
    var timeoutId = null;

    if (controller && timeoutMs > 0) {
      timeoutId = setTimeout(function () {
        timedOut = true;
        try { controller.abort(); } catch (_err) { /* ignore */ }
      }, timeoutMs);
    }

    var execPromise;
    try {
      execPromise = Promise.resolve(cfg.execute(controller ? controller.signal : undefined));
    } catch (syncErr) {
      execPromise = Promise.reject(syncErr);
    }

    return execPromise
      .then(function (result) {
        if (timeoutId) clearTimeout(timeoutId);
        // Ignore stale response if a newer mutation was triggered on the same key.
        if (seqByKey[key] !== seq) return { ok: true, stale: true, result: result };
        if (controllersByKey[key] === controller) delete controllersByKey[key];

        if (typeof cfg.onCommit === 'function') {
          cfg.onCommit(result);
        }
        return { ok: true, stale: false, result: result };
      })
      .catch(function (err) {
        if (timeoutId) clearTimeout(timeoutId);

        // If a newer action superseded this one, abort silently without rolling back newer UI!
        if (seqByKey[key] !== seq) {
          return { ok: false, stale: true };
        }
        if (controllersByKey[key] === controller) delete controllersByKey[key];

        // Log raw technical detail ONLY to console — never expose to the UI.
        console.warn(
          '[optimistic-ui] background sync failed for',
          key,
          timedOut ? '(timeout)' : (err && (err.status || err.message || err))
        );

        // 4. Graceful Rollback + Editable Data Restoration (Zero Data Erasure).
        try {
          if (typeof cfg.rollback === 'function') {
            cfg.rollback(deepClone(backup));
          }
        } catch (rbErr) {
          console.warn('[optimistic-ui] rollback error for', key, rbErr);
        }

        try {
          if (typeof cfg.restoreInput === 'function') {
            cfg.restoreInput();
          }
        } catch (riErr) {
          console.warn('[optimistic-ui] restoreInput error for', key, riErr);
        }

        // 5. Actionable, Jargon-Free Human Alert.
        if (cfg.silent !== true) {
          notify({
            key: 'err:' + key,
            tone: 'error',
            message: cfg.errorMessage || DEFAULT_ERROR_MESSAGE,
            retryLabel: cfg.retryLabel || 'Try again',
            onRetry: cfg.enableRetry === false ? null : function () {
              run(cfg);
            }
          });
        }

        return { ok: false, stale: false, rolledBack: true };
      });
  }

  function cancel(key) {
    if (controllersByKey[key]) {
      try { controllersByKey[key].abort(); } catch (_err) { /* ignore */ }
      delete controllersByKey[key];
    }
    seqByKey[key] = (seqByKey[key] || 0) + 1;
  }

  global.QFOptimistic = {
    run: run,
    cancel: cancel,
    deepClone: deepClone,
    fetchJson: fetchJson,
    notify: notify,
    dismissToast: dismissToast
  };
})(window);
