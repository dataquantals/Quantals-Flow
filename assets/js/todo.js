/* ==========================================================================
   To-do List & Pomodoro Controller (`assets/js/todo.js`)
   - Live Convex persistence via authenticated `/api/todos` endpoints
   - Zero localStorage task/settings caching (single source of truth in Convex)
   - Optimistic UI updates with rollback + real-time cross-device/tab sync
   - List view, Calendar view (with public holidays), Pomodoro timer & Reminders
   ========================================================================== */
(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  };
  var uid = function () { return 'td_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); };

  function goToLogin() {
    window.location.replace('/login/?next=' + encodeURIComponent(window.location.pathname || '/dashboard/todo/'));
  }

  function toast(m) {
    var t = $('#todo-toast');
    if (!t) return;
    t.textContent = m;
    t.classList.add('show');
    clearTimeout(t._t);
    t._t = setTimeout(function () { t.classList.remove('show'); }, 2800);
  }

  var ymd = function (d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  var pd = function (s) { return new Date(s + 'T00:00:00'); };
  var addD = function (d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; };
  var todayS = function () { return ymd(new Date()); };

  function easter(y) {
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    var f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    var i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
    var m = Math.floor((a + 11 * h + 22 * l) / 451), mo = Math.floor((h + l - 7 * m + 114) / 31);
    var da = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(y, mo - 1, da);
  }
  var nthMon = function (y, m) {
    var d = new Date(y, m, 1);
    d.setDate(1 + ((8 - d.getDay()) % 7));
    return d;
  };
  var HC = {};
  function holidays(y) {
    if (HC[y]) return HC[y];
    var h = {}, add = function (d, n) { h[ymd(d)] = n; }, E = easter(y);
    add(new Date(y, 0, 1), "New Year's Day");
    add(new Date(y, 2, 8), "Women's Day");
    add(new Date(y, 2, 12), 'Youth Day');
    add(addD(E, -2), 'Good Friday');
    add(addD(E, -1), 'Holy Saturday');
    add(addD(E, 1), 'Easter Monday');
    add(new Date(y, 3, 28), 'Kenneth Kaunda Day');
    add(new Date(y, 4, 1), 'Labour Day');
    add(new Date(y, 4, 25), 'Africa Freedom Day');
    var j = nthMon(y, 6);
    add(j, "Heroes' Day");
    add(addD(j, 1), 'Unity Day');
    add(nthMon(y, 7), "Farmers' Day");
    add(new Date(y, 9, 18), 'Day of Prayer');
    add(new Date(y, 9, 24), 'Independence Day');
    add(new Date(y, 11, 25), 'Christmas Day');
    return (HC[y] = h);
  }
  var holName = function (s) { return holidays(+s.slice(0, 4))[s]; };

  /* ---------- state (hydrated live from Convex via /api/todos) ---------- */
  var DEFAULT_LISTS = ['General', 'Work', 'Teaching', 'Business'];
  var REM = [[0, 'At the time it is due'], [5, '5 minutes before'], [15, '15 minutes before'], [60, '1 hour before'], [1440, '1 day before']];
  var REPEAT = [['', 'Does not repeat'], ['daily', 'Every day'], ['weekdays', 'Every weekday'], ['weekly', 'Every week'], ['monthly', 'Every month']];
  var ALERTS = [['ring', 'Ring until dismissed'], ['quiet', 'Notification, one short sound'], ['app', 'Notification only, no sound']];
  var PRIO = [['high', 'High'], ['med', 'Medium'], ['low', 'Low']];
  var PM_MODES = {
    focus: ['Pomodoro', 'Time to focus!', '--td-blue'],
    short: ['Short break', 'Time for a break!', '--td-green'],
    long: ['Long break', 'Time for a long break!', '--td-navy']
  };
  var PM_DEF = { focus: 25, short: 5, long: 15, interval: 4, autoBreak: false, autoFocus: false, sound: 'bell', vol: 0.7, repeat: 1 };

  var S = {
    tasks: [],
    lists: DEFAULT_LISTS.slice(),
    sound: true,
    blocks: [],
    dump: [],
    pomo: { mode: 'focus', running: false, endAt: 0, left: 25 * 60000, n: 0, task: '', cfg: Object.assign({}, PM_DEF) }
  };
  var P = S.pomo;
  var TB_S = 6, TB_E = 22;
  var ui = { tab: 'list', q: '', prio: '', list: '', showDone: false, month: ymd(new Date()).slice(0, 7), sel: todayS(), tb: todayS(), tbSide: 'dump', _tbTop: null, loading: true };

  var inFlightMutations = 0;
  var lastServerUpdatedAt = 0;
  var bc = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      bc = new BroadcastChannel('qf_todos_sync');
      bc.onmessage = function () {
        if (isMounted() && inFlightMutations === 0) fetchTodos(true);
      };
    }
  } catch (e) {}

  function notifyOtherTabs() {
    if (bc) { try { bc.postMessage({ ts: Date.now() }); } catch (e) {} }
  }

  /* Clean up any legacy localStorage todo cache so it never conflicts with Convex */
  try { localStorage.removeItem('qf_todo_v1'); } catch (e) {}

  var task = function (id) { return S.tasks.find(function (t) { return t.id === id; }); };
  var DEFTIME = '08:00';
  var dueTs = function (t) { return t.due ? new Date(t.due + 'T' + (t.time || DEFTIME) + ':00').getTime() : null; };
  var fmtDue = function (t) {
    if (!t.due) return '';
    var d = pd(t.due), td = todayS(), tm = ymd(addD(new Date(), 1));
    var day = t.due === td ? 'Today' : t.due === tm ? 'Tomorrow' : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    return day + (t.time ? ', ' + t.time : '');
  };
  var isOver = function (t) { return !t.done && t.due && (t.time ? dueTs(t) < Date.now() : t.due < todayS()); };
  var remLabel = function (t) {
    var a = (t.remind || []).map(function (o) { return (REM.find(function (r) { return r[0] === o; }) || [0, ''])[1]; });
    if (t.custom) a.push('custom');
    return a;
  };
  var isMounted = function () { return Boolean($('#todo-app')); };
  var isDrawerOpen = function () { var dr = $('#todo-drawer'); return Boolean(dr && dr.classList.contains('show')); };

  /* ---------- Convex API helpers ---------- */
  async function apiReq(url, opts) {
    var res = await fetch(url, Object.assign({
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }
    }, opts || {}));
    if (res.status === 401) {
      goToLogin();
      throw new Error('Not authenticated');
    }
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) {
      var msg = data.error || (res.status === 503 && data.offline ? 'Server unreachable or offline. Please retry.' : ('HTTP ' + res.status));
      throw new Error(msg);
    }
    return data;
  }

  function applyRemoteState(data) {
    if (!data) return;
    S.tasks = Array.isArray(data.tasks) ? data.tasks : [];
    S.lists = (Array.isArray(data.lists) && data.lists.length) ? data.lists : DEFAULT_LISTS.slice();
    S.sound = data.sound !== false;
    var remotePomo = (data.pomo && typeof data.pomo === 'object') ? data.pomo : {};
    S.pomo = Object.assign({ mode: 'focus', running: false, endAt: 0, left: 0, n: 0, task: '' }, remotePomo);
    S.pomo.cfg = Object.assign({}, PM_DEF, remotePomo.cfg || {});
    S.blocks = Array.isArray(remotePomo.blocks) ? remotePomo.blocks : [];
    S.dump = Array.isArray(remotePomo.dump) ? remotePomo.dump : [];
    P = S.pomo;
    if (!P.left) P.left = pmLen(P.mode);
    if (P.running && P.endAt < Date.now() - 90000) pmFinish({ quiet: true });
    lastServerUpdatedAt = Number(data.updatedAt || Date.now());
  }

  async function fetchTodos(silent) {
    if (!silent) { ui.loading = true; render(); }
    try {
      var data = await apiReq('/api/todos', { method: 'GET' });
      if (inFlightMutations > 0) return;
      var remoteTs = Number(data.updatedAt || 0);
      if (silent && remoteTs === lastServerUpdatedAt && S.tasks.length === (data.tasks || []).length) {
        return;
      }
      var activeEl = document.activeElement;
      var activeId = activeEl && activeEl.id;
      var isTyping = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT');
      if (silent && (isDrawerOpen() || isTyping)) return;

      applyRemoteState(data);
      ui.loading = false;
      render();
      tick();
      if (activeId && !silent) {
        var restored = document.getElementById(activeId);
        if (restored) restored.focus();
      }
    } catch (err) {
      ui.loading = false;
      render();
      if (!silent && err.message !== 'Not authenticated') {
        toast('Could not load tasks: ' + err.message);
        var viewEl = $('#todo-view');
        if (viewEl && window.QFLazy && typeof window.QFLazy.showRetryBanner === 'function') {
          window.QFLazy.showRetryBanner(viewEl, err.message, function () { fetchTodos(false); });
        }
      }
    }
  }

  async function runMutation(fn, rollback) {
    inFlightMutations++;
    try {
      var res = await fn();
      lastServerUpdatedAt = Date.now();
      notifyOtherTabs();
      return res;
    } catch (err) {
      if (typeof rollback === 'function') rollback();
      render();
      if (err.message !== 'Not authenticated') toast('Sync failed: ' + err.message);
      return null;
    } finally {
      inFlightMutations = Math.max(0, inFlightMutations - 1);
    }
  }

  function persistSettings() {
    P.blocks = S.blocks;
    P.dump = S.dump;
    var payload = { lists: S.lists, sound: S.sound, pomo: P };
    return runMutation(function () {
      return apiReq('/api/todos/settings', { method: 'PUT', body: JSON.stringify(payload) });
    });
  }

  function persistCreate(t) {
    var prev = S.tasks.slice();
    S.tasks.push(t);
    render();
    return runMutation(function () {
      return apiReq('/api/todos', { method: 'POST', body: JSON.stringify(t) }).then(function (res) {
        if (res && res.task) {
          var idx = S.tasks.findIndex(function (x) { return x.id === t.id; });
          if (idx !== -1) S.tasks[idx] = res.task;
        }
      });
    }, function () {
      S.tasks = prev;
    });
  }

  function persistUpdate(t, patch) {
    var snapshot = Object.assign({}, t);
    Object.assign(t, patch);
    render();
    return runMutation(function () {
      return apiReq('/api/todos/' + encodeURIComponent(t.id), { method: 'PATCH', body: JSON.stringify(patch) });
    }, function () {
      Object.assign(t, snapshot);
    });
  }

  function persistToggle(t, opts) {
    var snapshot = Object.assign({}, t);
    if (opts.done && opts.nextDue) {
      t.due = opts.nextDue; t.fired = {}; t.snooze = 0; t.doneCount = (t.doneCount || 0) + 1;
    } else {
      t.done = opts.done; t.doneAt = opts.done ? (opts.doneAt || Date.now()) : 0;
      if (opts.fired !== undefined) t.fired = opts.fired;
    }
    render();
    return runMutation(function () {
      return apiReq('/api/todos/' + encodeURIComponent(t.id) + '/toggle', { method: 'POST', body: JSON.stringify(opts) });
    }, function () {
      Object.assign(t, snapshot);
    });
  }

  function persistDelete(id) {
    var prev = S.tasks.slice();
    S.tasks = S.tasks.filter(function (x) { return x.id !== id; });
    render();
    return runMutation(function () {
      return apiReq('/api/todos/' + encodeURIComponent(id), { method: 'DELETE' });
    }, function () {
      S.tasks = prev;
    });
  }

  function persistClearCompleted() {
    var prev = S.tasks.slice();
    S.tasks = S.tasks.filter(function (t) { return !t.done; });
    render();
    return runMutation(function () {
      return apiReq('/api/todos/clear-completed', { method: 'POST', body: '{}' });
    }, function () {
      S.tasks = prev;
    });
  }

  /* ---------- sound and alerts ---------- */
  var ac = null, ringTimer = null, bus = null, lastBus = null;
  function audio() {
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state === 'suspended') ac.resume();
    } catch (e) {}
    return ac;
  }
  function tone(f, at, dur, vol, type) {
    var c = audio();
    if (!c) return;
    var o = c.createOscillator(), g = c.createGain();
    o.type = type || 'sine';
    o.frequency.value = f;
    o.connect(g);
    g.connect(bus || c.destination);
    var t = c.currentTime + at;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.25, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
  var PIANO = [[1, 1], [2, 0.5], [3, 0.25], [4, 0.12]];
  var BELLP = [[0.5, 0.4], [1, 1], [1.19, 0.6], [1.5, 0.4], [2, 0.5], [2.5, 0.2], [3, 0.2]];
  var GLOCK = [[1, 1], [2.76, 0.35], [5.4, 0.2]];
  var BOX = [[1, 1], [3, 0.3], [5, 0.15]];
  var GLASS = [[1, 1], [2.32, 0.4], [4.25, 0.2], [6.63, 0.1]];
  var SOFT = [[1, 1], [2, 0.3]];
  function note(f, at, dur, vol, o) {
    o = o || {};
    var c = audio();
    if (!c) return;
    var t = c.currentTime + at, out = c.createGain();
    out.connect(bus || c.destination);
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(vol, t + (o.atk || 0.008));
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    (o.parts || SOFT).forEach(function (p) {
      var os = c.createOscillator(), g = c.createGain();
      os.type = o.type || 'sine';
      os.frequency.value = f * p[0];
      g.gain.value = p[1];
      os.connect(g);
      g.connect(out);
      os.start(t);
      os.stop(t + dur + 0.05);
    });
  }
  var seq = function (fr, step, dur, vol, o) { fr.forEach(function (f, i) { note(f, i * step, dur, vol, o); }); };
  var SOUNDS = {
    westminster: ['Westminster chimes', function () { seq([415.3, 370, 329.6, 246.9], 0.5, 0.95, 0.16, { parts: BELLP }); }, 'Classical'],
    piano: ['Grand piano', function () { seq([523.3, 659.3, 784, 1046.5], 0.14, 1, 0.2, { parts: PIANO }); note(130.8, 0, 1.3, 0.2, { parts: PIANO }); }, 'Classical'],
    ode: ['Ode to Joy (piano)', function () { seq([329.6, 329.6, 349.2, 392, 392, 349.2, 329.6, 293.7], 0.21, 0.4, 0.2, { parts: PIANO }); }, 'Classical'],
    elise: ['Für Elise (music box)', function () { seq([659.3, 622.3, 659.3, 622.3, 659.3, 493.9, 587.3, 523.3, 440], 0.17, 0.4, 0.16, { parts: BOX }); }, 'Classical'],
    churchbell: ['Church bell', function () { note(196, 0, 2, 0.2, { parts: BELLP }); note(196, 1.1, 1.2, 0.2, { parts: BELLP }); }, 'Classical'],
    cello: ['Cello', function () { note(196, 0, 1, 0.16, { type: 'triangle', atk: 0.1, parts: [[1, 1], [2, 0.6], [3, 0.4]] }); note(293.7, 0.7, 1.2, 0.16, { type: 'triangle', atk: 0.1, parts: [[1, 1], [2, 0.6], [3, 0.4]] }); }, 'Classical'],
    pizz: ['Strings, pizzicato', function () { seq([392, 493.9, 587.3, 784], 0.11, 0.3, 0.22, { type: 'triangle', parts: [[1, 1], [2, 0.4]] }); }, 'Classical'],
    harp: ['Harp', function () { [392, 494, 587, 784, 988].forEach(function (f, i) { tone(f, i * 0.12, 0.9, 0.18); }); }, 'Classical'],
    glock: ['Glockenspiel', function () { seq([1046.5, 1318.5, 1568, 2093], 0.1, 0.7, 0.14, { parts: GLOCK }); }, 'Classical'],
    ding: ['Corporate ding', function () { note(1318.5, 0, 1.1, 0.2, { parts: GLOCK }); note(1760, 0.14, 0.9, 0.16, { parts: GLOCK }); }, 'Professional'],
    boardroom: ['Boardroom', function () { seq([523.3, 659.3, 784], 0.2, 0.7, 0.18, { type: 'triangle', parts: SOFT }); }, 'Professional'],
    ping: ['Clean ping', function () { note(1568, 0, 0.6, 0.22, { parts: [[1, 1], [2, 0.2]] }); }, 'Professional'],
    glass: ['Glass', function () { note(1175, 0, 1.1, 0.16, { parts: GLASS }); note(1175, 0.55, 1.1, 0.12, { parts: GLASS }); }, 'Professional'],
    chime: ['Soft chime', function () { tone(784, 0, 0.5, 0.22); tone(1046, 0.2, 0.7, 0.22); tone(1318, 0.4, 0.9, 0.18); }, 'Professional'],
    marimba: ['Marimba', function () { [523, 659, 784, 1046].forEach(function (f, i) { tone(f, i * 0.16, 0.35, 0.28, 'triangle'); tone(f * 2, i * 0.16, 0.12, 0.08); }); }, 'Professional'],
    gentle: ['Gentle rise', function () { [440, 554, 659].forEach(function (f, i) { tone(f, i * 0.25, 0.6, 0.18, 'triangle'); }); }, 'Professional'],
    pop: ['Soft pop', function () { tone(660, 0, 0.08, 0.3); tone(990, 0.09, 0.14, 0.22); }, 'Professional'],
    bell: ['Bell', function () { [0, 0.32, 0.64, 0.96].forEach(function (d) { tone(880, d, 0.28); tone(1318, d, 0.28, 0.12); }); }, 'Alerts'],
    doorbell: ['Doorbell', function () { tone(659, 0, 0.7, 0.25); tone(523, 0.55, 1, 0.25); tone(1318, 0, 0.3, 0.06); tone(1046, 0.55, 0.4, 0.06); }, 'Alerts'],
    digital: ['Digital beep', function () { [0, 0.2, 0.4].forEach(function (d) { tone(1200, d, 0.1, 0.18, 'square'); }); }, 'Alerts'],
    alarm: ['Alarm clock', function () { for (var i = 0; i < 8; i++) tone(i % 2 ? 1500 : 1100, i * 0.14, 0.1, 0.16, 'square'); }, 'Alerts'],
    siren: ['Siren', function () {
      var c = audio(); if (!c) return;
      var o = c.createOscillator(), g = c.createGain();
      o.type = 'sawtooth'; o.connect(g); g.connect(bus || c.destination);
      var t = c.currentTime;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.05);
      o.frequency.setValueAtTime(600, t);
      o.frequency.linearRampToValueAtTime(1000, t + 0.6);
      o.frequency.linearRampToValueAtTime(600, t + 1.2);
      g.gain.setValueAtTime(0.12, t + 1.15);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
      o.start(t); o.stop(t + 1.35);
    }, 'Alerts'],
    phone: ['Phone ring', function () { for (var k = 0; k < 2; k++) for (var i = 0; i < 10; i++) tone(i % 2 ? 480 : 440, k * 0.9 + i * 0.04, 0.05, 0.1, 'sine'); }, 'Alerts'],
    coin: ['Coin', function () { tone(988, 0, 0.08, 0.2, 'square'); tone(1319, 0.08, 0.5, 0.2, 'square'); }, 'Alerts']
  };
  var GROUPS = ['Classical', 'Professional', 'Alerts'];

  var playSeq = 0;
  function playSound(k, vol) {
    var c = audio();
    if (!c) return;
    var seqId = ++playSeq;
    var trigger = function () {
      if (seqId !== playSeq) return;
      if (lastBus) {
        try {
          lastBus.gain.cancelScheduledValues(c.currentTime);
          lastBus.gain.setTargetAtTime(0, c.currentTime, 0.02);
        } catch (e) {}
      }
      bus = c.createGain();
      bus.gain.value = vol == null ? 1 : vol;
      bus.connect(c.destination);
      lastBus = bus;
      try { (SOUNDS[k] || SOUNDS.bell)[1](); } finally { bus = null; }
    };
    if (c.state === 'suspended' && typeof c.resume === 'function') {
      c.resume().then(trigger).catch(function () {});
    } else {
      trigger();
    }
  }
  var soundName = function (k) { return (SOUNDS[k] || SOUNDS.bell)[0]; };
  var soundPicker = function (cur) {
    cur = SOUNDS[cur] ? cur : 'bell';
    return '<div class="todo-sp" id="todo-sp"><input type="hidden" name="sound" id="todo-e-s" value="' + cur + '">' +
      '<button type="button" class="todo-sp-btn" id="todo-sp-btn" data-act="sp-toggle" aria-haspopup="listbox" aria-expanded="false" aria-label="Notification sound">' +
      '<span id="todo-sp-label">' + esc(soundName(cur)) + '</span><span aria-hidden="true">&#9662;</span></button>' +
      '<div class="todo-sp-list" id="todo-sp-list" role="listbox" hidden>' +
      GROUPS.map(function (g) {
        return '<div class="todo-sp-g">' + g + '</div>' +
          Object.keys(SOUNDS).filter(function (k) { return SOUNDS[k][2] === g; }).map(function (k) {
            return '<div class="todo-sp-o ' + (k === cur ? 'sel' : '') + '" role="option" aria-selected="' + (k === cur) + '" tabindex="-1" data-act="sp-pick" data-v="' + k + '">' + esc(SOUNDS[k][0]) + '</div>';
          }).join('');
      }).join('') + '</div></div>';
  };

  var ringNow = function () {
    var el = document.querySelector('#todo-alerts .todo-alert.ring');
    playSound(el ? el.dataset.sound : 'bell');
  };
  function syncRing() {
    var need = S.sound && document.querySelector('#todo-alerts .todo-alert.ring');
    if (need && !ringTimer) { ringNow(); ringTimer = setInterval(ringNow, 2600); }
    if (!need && ringTimer) { clearInterval(ringTimer); ringTimer = null; }
    if (isMounted()) {
      var n = document.querySelectorAll('#todo-alerts .todo-alert').length;
      document.title = (n ? '(' + n + ') ' : '') + 'To-do list | QuantalFlow';
    }
  }
  function showAlert(t, why) {
    var host = $('#todo-alerts');
    if (!host) return;
    var el = document.createElement('div');
    el.className = 'todo-alert' + (t.alert === 'ring' ? ' ring' : '');
    el.dataset.tid = t.id;
    el.dataset.sound = t.sound || 'bell';
    el.innerHTML = '<b>' + esc(t.title) + '</b><small>' + esc(why) + (t.due ? ' &middot; due ' + esc(fmtDue(t)) : '') + '</small>' +
      '<div class="row">' +
      '<button type="button" class="todo-btn sm primary" data-act="a-done" data-id="' + t.id + '">Mark done</button>' +
      '<button type="button" class="todo-btn sm" data-act="a-snooze" data-id="' + t.id + '" data-m="10">Snooze 10 min</button>' +
      '<button type="button" class="todo-btn sm" data-act="a-snooze" data-id="' + t.id + '" data-m="60">1 hour</button>' +
      '<button type="button" class="todo-btn sm" data-act="a-off" data-id="' + t.id + '">Dismiss</button></div>';
    host.querySelectorAll('[data-tid="' + t.id + '"]').forEach(function (x) { x.remove(); });
    host.appendChild(el);
    if (S.sound && t.alert === 'quiet') playSound(t.sound || 'chime');
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        var n = new Notification(t.title, { body: why + (t.due ? ' - due ' + fmtDue(t) : ''), tag: t.id, requireInteraction: t.alert === 'ring' });
        n.onclick = function () { window.focus(); n.close(); };
      } catch (e) {}
    }
    syncRing();
  }
  function clearAlert(id) {
    document.querySelectorAll('#todo-alerts [data-tid="' + id + '"]').forEach(function (x) { x.remove(); });
    syncRing();
  }

  /* ---------- reminder engine ---------- */
  function triggers(t) {
    var base = dueTs(t), out = [];
    if (base !== null) {
      (t.remind || []).forEach(function (o) {
        out.push({
          key: 'o' + o,
          at: base - o * 60000,
          why: o === 0 ? 'It is time' : (REM.find(function (r) { return r[0] === o; }) || [0, ''])[1].replace('before', 'to go')
        });
      });
    }
    if (t.custom) out.push({ key: 'c' + t.custom, at: new Date(t.custom).getTime(), why: 'Reminder' });
    return out;
  }
  function tick() {
    if (!isMounted() || ui.loading) return;
    var now = Date.now();
    S.tasks.forEach(function (t) {
      if (t.done) return;
      var taskChanged = false;
      var nextFired = Object.assign({}, t.fired || {});
      var nextSnooze = t.snooze || 0;
      if (nextSnooze && now >= nextSnooze) {
        nextSnooze = 0; taskChanged = true; showAlert(t, 'Snoozed reminder');
      }
      triggers(t).forEach(function (r) {
        if (nextFired[r.key]) return;
        if (now >= r.at) {
          nextFired[r.key] = 1;
          taskChanged = true;
          if (now - r.at < 12 * 3600e3) showAlert(t, now - r.at > 120e3 ? 'Missed reminder' : r.why);
        }
      });
      if (taskChanged) {
        persistUpdate(t, { fired: nextFired, snooze: nextSnooze });
      }
    });
  }
  function markPast(t) {
    t.fired = t.fired || {};
    triggers(t).forEach(function (r) { if (r.at < Date.now()) t.fired[r.key] = 1; });
  }
  function nextDue(t) {
    var d = pd(t.due);
    if (t.repeat === 'daily') d.setDate(d.getDate() + 1);
    else if (t.repeat === 'weekly') d.setDate(d.getDate() + 7);
    else if (t.repeat === 'monthly') d.setMonth(d.getMonth() + 1);
    else if (t.repeat === 'weekdays') { do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6); }
    return ymd(d);
  }
  function complete(t, on) {
    if (on && t.repeat && t.due) {
      var nd = nextDue(t);
      clearAlert(t.id);
      persistToggle(t, { done: true, nextDue: nd });
      toast('Done. Next one is ' + fmtDue(Object.assign({}, t, { due: nd })));
      return;
    }
    var nextFired = t.fired || {};
    if (on) {
      clearAlert(t.id);
    } else {
      var temp = Object.assign({}, t, { fired: {} });
      markPast(temp);
      nextFired = temp.fired;
    }
    persistToggle(t, { done: on, doneAt: on ? Date.now() : 0, fired: nextFired });
  }

  /* ---------- views ---------- */
  var filt = function () {
    var q = ui.q.toLowerCase();
    return S.tasks.filter(function (t) {
      return (!ui.prio || t.prio === ui.prio) && (!ui.list || t.list === ui.list) && (!q || (t.title + ' ' + (t.notes || '')).toLowerCase().includes(q));
    });
  };
  var cmp = function (a, b) {
    return ((a.due || '9') + (a.time || DEFTIME)).localeCompare((b.due || '9') + (b.time || DEFTIME)) || a.title.localeCompare(b.title);
  };
  function vSkeleton() {
    var rows = [62, 48, 74, 54, 42].map(function (w) {
      return '<div class="todo-skel-row"><div class="todo-skel todo-skel-box"></div><div class="todo-skel-lines"><div class="todo-skel todo-skel-line" style="width:' + w + '%"></div><div class="todo-skel todo-skel-line sm"></div></div></div>';
    }).join('');
    return '<div class="todo-skel-wrap" aria-busy="true" aria-label="Loading tasks">' +
      '<div class="todo-skel-bar"><div class="todo-skel" style="flex:1;height:32px"></div><div class="todo-skel" style="width:130px;height:32px"></div><div class="todo-skel" style="width:70px;height:32px"></div></div>' +
      rows + '</div>';
  }
  function row(t) {
    var bell = remLabel(t).length;
    return '<div class="todo-task ' + (t.done ? 'done' : '') + '"><div class="tmain">' +
      '<div class="qf-todo-check"><input id="c-' + t.id + '" type="checkbox" data-done="' + t.id + '" ' + (t.done ? 'checked' : '') + '><label for="c-' + t.id + '">' + esc(t.title) + '</label></div>' +
      '<div class="meta" data-act="edit" data-id="' + t.id + '" style="cursor:pointer">' +
      (t.due ? '<span class="todo-due ' + (isOver(t) ? 'over' : '') + '">' + esc(fmtDue(t)) + '</span>' : '') +
      '<span><span class="todo-pd ' + t.prio + '"></span>' + (PRIO.find(function (p) { return p[0] === t.prio; }) || [0, ''])[1] + '</span>' +
      '<span>' + esc(t.list) + '</span>' +
      (t.repeat ? '<span>' + esc((REPEAT.find(function (r) { return r[0] === t.repeat; }) || [0, ''])[1]) + '</span>' : '') +
      (bell ? '<span title="' + esc(remLabel(t).join(', ')) + '">Reminder' + (bell > 1 ? 's' : '') + ': ' + bell + '</span>' : '') +
      (t.snooze ? '<span>Snoozed</span>' : '') +
      '</div></div>' +
      '<div class="acts"><button type="button" class="todo-btn sm" data-act="edit" data-id="' + t.id + '">Edit</button>' +
      '<button type="button" class="todo-btn sm danger" data-act="del" data-id="' + t.id + '" aria-label="Delete ' + esc(t.title) + '">Delete</button></div></div>';
  }
  function vList() {
    var all = filt(), open = all.filter(function (t) { return !t.done; }).sort(cmp), done = all.filter(function (t) { return t.done; }).sort(function (a, b) { return b.doneAt - a.doneAt; });
    var td = todayS(), w = ymd(addD(new Date(), 7));
    var G = [
      ['Overdue', open.filter(isOver)],
      ['Today', open.filter(function (t) { return !isOver(t) && t.due === td; })],
      ['Next 7 days', open.filter(function (t) { return t.due > td && t.due <= w; })],
      ['Later', open.filter(function (t) { return t.due > w; })],
      ['No date', open.filter(function (t) { return !t.due; })]
    ].filter(function (g) { return g[1].length; });
    return '<div class="todo-quick" id="todo-qa"><input type="text" id="todo-qt" placeholder="Add a task and press Enter" aria-label="New task title"><input type="date" id="todo-qd" aria-label="Due date"><input type="time" id="todo-qh" aria-label="Due time"><button class="todo-btn primary" type="button" data-act="quick-add">Add</button></div>' +
      '<div class="todo-bar"><input type="search" id="todo-q" placeholder="Search tasks" value="' + esc(ui.q) + '" aria-label="Search tasks">' +
      '<select data-f="prio" aria-label="Priority"><option value="">Any priority</option>' + PRIO.map(function (p) { return '<option value="' + p[0] + '" ' + (ui.prio === p[0] ? 'selected' : '') + '>' + p[1] + '</option>'; }).join('') + '</select>' +
      '<select data-f="list" aria-label="List"><option value="">All lists</option>' + S.lists.map(function (l) { return '<option ' + (ui.list === l ? 'selected' : '') + '>' + esc(l) + '</option>'; }).join('') + '</select>' +
      '<button type="button" class="todo-btn sm" data-act="add-list">Add list</button></div>' +
      (G.length ? G.map(function (g) { return '<div class="todo-grp"><h3>' + g[0] + ' <i>' + g[1].length + '</i></h3>' + g[1].map(row).join('') + '</div>'; }).join('') : '<div class="todo-empty">' + (S.tasks.length ? 'No open tasks match these filters.' : 'No tasks yet. Add your first one above.') + '</div>') +
      (done.length ? '<div class="todo-grp"><h3><a href="#" data-act="toggle-done" style="color:inherit">' + (ui.showDone ? 'Hide' : 'Show') + ' completed</a> <i>' + done.length + '</i></h3>' + (ui.showDone ? done.map(row).join('') + '<button type="button" class="todo-btn sm" style="margin-top:8px" data-act="clear-done">Clear completed</button>' : '') + '</div>' : '');
  }
  function vCal() {
    var parts = ui.month.split('-').map(Number), Y = parts[0], M = parts[1];
    var first = new Date(Y, M - 1, 1), start = addD(first, -((first.getDay() + 6) % 7)), td = todayS();
    var tasks = filt(), by = {};
    tasks.forEach(function (t) { if (t.due) (by[t.due] = by[t.due] || []).push(t); });
    var cells = [];
    for (var i = 0; i < 42; i++) { var d = addD(start, i), s = ymd(d); cells.push({ d: d, s: s, out: d.getMonth() !== M - 1 }); }
    var last = cells.slice(35).every(function (c) { return c.out; }) ? 35 : 42;
    var sel = (by[ui.sel] || []).sort(cmp), hn = holName(ui.sel);
    return '<div class="todo-bar"><button type="button" class="todo-btn sm" data-act="mprev" aria-label="Previous month">&lsaquo;</button>' +
      '<b style="min-width:150px;text-align:center">' + first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) + '</b>' +
      '<button type="button" class="todo-btn sm" data-act="mnext" aria-label="Next month">&rsaquo;</button>' +
      '<button type="button" class="todo-btn sm" data-act="mtoday">Today</button></div>' +
      '<div class="todo-split"><div><div class="todo-month">' +
      ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(function (x) { return '<div class="dh">' + x + '</div>'; }).join('') +
      cells.slice(0, last).map(function (c) {
        var ts = (by[c.s] || []).sort(cmp), h = holName(c.s), we = c.d.getDay() === 0 || c.d.getDay() === 6;
        return '<div class="d ' + (c.out ? 'out' : '') + ' ' + (we ? 'we' : '') + ' ' + (c.s === td ? 'today' : '') + ' ' + (c.s === ui.sel ? 'sel' : '') + '" data-act="pick" data-s="' + c.s + '" tabindex="0">' +
          '<div class="n"><span>' + (c.s === td ? '<b>' + c.d.getDate() + '</b>' : c.d.getDate()) + '</span>' + (h ? '<span class="ho" title="' + esc(h) + '">' + esc(h) + '</span>' : '') + '</div>' +
          ts.slice(0, 3).map(function (t) { return '<div class="todo-cp ' + t.prio + ' ' + (t.done ? 'dn' : '') + '" title="' + esc(t.title) + '">' + (t.time ? esc(t.time) + ' ' : '') + esc(t.title) + '</div>'; }).join('') +
          (ts.length > 3 ? '<div class="todo-hint">+' + (ts.length - 3) + ' more</div>' : '') + '</div>';
      }).join('') + '</div></div>' +
      '<div><h3 style="font-size:14px;margin:0 0 2px">' + pd(ui.sel).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) + '</h3>' +
      (hn ? '<p class="todo-hint" style="margin:0 0 8px">' + esc(hn) + ', public holiday</p>' : '') +
      '<div class="todo-quick" id="todo-qa2" style="margin:8px 0"><input type="text" id="todo-qt2" placeholder="Add a task for this day" aria-label="New task for this day" style="min-width:0"><button class="todo-btn primary" type="button" data-act="quick-add2">Add</button></div>' +
      (sel.length ? sel.map(row).join('') : '<p class="todo-hint">Nothing planned for this day.</p>') + '</div></div>';
  }

  function render() {
    if (!isMounted()) return;
    var sub = $('#todo-sub');
    if (ui.loading) {
      if (sub) sub.textContent = 'Syncing tasks…';
    } else {
      var open = S.tasks.filter(function (t) { return !t.done; });
      var over = open.filter(isOver).length;
      var tdn = open.filter(function (t) { return t.due === todayS(); }).length;
      if (sub) sub.textContent = open.length + ' open' + (over ? ', ' + over + ' overdue' : '') + (tdn ? ', ' + tdn + ' due today' : '');
    }
    var tabs = $('#todo-tabs');
    if (tabs) {
      tabs.innerHTML = [['list', 'List'], ['cal', 'Calendar'], ['tb', 'Timebox'], ['pomo', 'Pomodoro']].map(function (t) {
        return '<button type="button" role="tab" aria-selected="' + (ui.tab === t[0]) + '" class="' + (ui.tab === t[0] ? 'on' : '') + '" data-act="tab" data-t="' + t[0] + '">' + t[1] + '</button>';
      }).join('');
    }
    var view = $('#todo-view');
    if (view) {
      view.innerHTML = ui.loading ? vSkeleton() : (ui.tab === 'list' ? vList() : ui.tab === 'pomo' ? vPomo() : ui.tab === 'tb' ? vTb() : vCal());
    }
    updatePomo();
    tbAfter();
    var btnSound = $('#todo-btn-sound');
    if (btnSound) btnSound.textContent = S.sound ? 'Sound on' : 'Sound off';
    var np = ('Notification' in window) ? Notification.permission : 'unsupported';
    var btnNotify = $('#todo-btn-notify');
    if (btnNotify) btnNotify.textContent = np === 'granted' ? 'Notifications on' : np === 'denied' ? 'Notifications blocked' : np === 'unsupported' ? 'Notifications unavailable' : 'Enable notifications';
    if (ui._focus) {
      var i = $(ui._focus);
      if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
      ui._focus = 0;
    }
  }

  /* ---------- pomodoro ---------- */
  var pmLen = function (m) { return Math.min(180, Math.max(1, +P.cfg[m] || 1)) * 60000; };
  var pmLeft = function () { return P.running ? Math.max(0, P.endAt - Date.now()) : P.left; };
  var pmFmt = function (ms) {
    var s = Math.ceil(ms / 1000);
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  };
  var pmTitled = false;
  function updatePomo() {
    var l = pmLeft(), tot = pmLen(P.mode);
    var t = $('#pm-time'); if (t) t.textContent = pmFmt(l);
    var b = $('#pm-prog'); if (b) b.style.strokeDashoffset = 754 * Math.min(1, Math.max(0, 1 - l / tot));
    if (P.running && isMounted()) {
      document.title = pmFmt(l) + ' \u00b7 ' + PM_MODES[P.mode][0] + ' | QuantalFlow';
      pmTitled = true;
    } else if (pmTitled) {
      pmTitled = false;
      syncRing();
    }
  }
  function pmAlarm() {
    if (!S.sound) return;
    var c = P.cfg;
    for (var i = 0; i < c.repeat; i++) {
      (function (idx) { setTimeout(function () { playSound(c.sound, c.vol); }, idx * 2300); })(i);
    }
  }
  function pmNotify(was) {
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(was === 'focus' ? 'Focus round complete' : 'Break is over', {
          body: was === 'focus' ? 'Time for a break.' : 'Ready to focus again?',
          tag: 'pomodoro'
        });
      } catch (e) {}
    }
  }
  function pmFinish(o) {
    o = o || {};
    var was = P.mode; P.running = false; var next;
    if (was === 'focus') {
      if (!o.skip) {
        P.n++;
        var t = task(P.task);
        if (t) persistUpdate(t, { pomos: (t.pomos || 0) + 1 });
      }
      next = (!o.skip && P.n % Math.max(1, +P.cfg.interval || 4) === 0) ? 'long' : 'short';
    } else {
      next = 'focus';
    }
    P.mode = next; P.left = pmLen(next);
    if (!o.quiet) {
      pmAlarm(); pmNotify(was);
      if ((next === 'focus' ? P.cfg.autoFocus : P.cfg.autoBreak)) { P.endAt = Date.now() + P.left; P.running = true; }
      toast(was === 'focus' ? 'Focus round complete' : 'Break is over');
    }
    persistSettings();
    render();
  }
  function vPomo() {
    var cur = task(P.task);
    if (!cur || cur.done) { P.task = ''; cur = null; }
    var m = P.mode, info = PM_MODES[m], iv = Math.max(1, +P.cfg.interval || 4), open = S.tasks.filter(function (t) { return !t.done; }).sort(cmp);
    var doneN = (P.n > 0 && P.n % iv === 0 && m === 'long') ? iv : P.n % iv;
    var ic = function (d) { return '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; };
    var lab = { focus: 'Focus', short: 'Short break', long: 'Long break' }[m];
    var left = iv - (P.n % iv);
    return '<div class="pm" style="--pmc:var(' + info[2] + ')">' +
      '<section class="pm-dial" aria-label="Timer">' +
      '<div class="pm-dh"><h2>Timer</h2><button type="button" class="todo-btn sm" data-act="pm-settings">Settings</button></div>' +
      '<div class="pm-seg" role="tablist" aria-label="Timer mode">' + Object.keys(PM_MODES).map(function (k) {
        return '<button type="button" role="tab" aria-selected="' + (k === m) + '" class="' + (k === m ? 'on' : '') + '" data-act="pm-mode" data-m="' + k + '" style="--c:var(' + PM_MODES[k][2] + ')"><i></i>' + PM_MODES[k][0] + '</button>';
      }).join('') + '</div>' +
      '<div class="pm-ring"><svg viewBox="0 0 260 260" aria-hidden="true"><circle class="tr" cx="130" cy="130" r="120"/><circle class="pg" id="pm-prog" cx="130" cy="130" r="120"/></svg>' +
      '<div class="pm-center"><div class="pm-time" id="pm-time" role="timer">' + pmFmt(pmLeft()) + '</div><div class="pm-lab">' + lab + '</div></div></div>' +
      '<div class="pm-round" aria-hidden="true">' + Array.from({ length: iv }, function (_, i) { return '<i class="' + (i < doneN ? 'on' : (i === doneN && m === 'focus' ? 'cur' : '')) + '"></i>'; }).join('') + '</div>' +
      '<div class="pm-rt">' + (m === 'focus' ? 'Round ' + (doneN + 1) + ' of ' + iv : m === 'short' ? 'Short break after round ' + (doneN || iv) : 'Long break, cycle complete') + '</div>' +
      '<div class="pm-btns">' +
      '<button type="button" class="pm-ic" data-act="pm-restart" aria-label="Restart this round" title="Restart this round">' + ic('<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>') + '</button>' +
      '<button type="button" class="pm-go" data-act="pm-toggle">' + (P.running ? ic('<rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/>') + 'Pause' : ic('<path d="M7 4.5v15l12-7.5z" fill="currentColor"/>') + (P.left < pmLen(m) ? 'Resume' : 'Start')) + '</button>' +
      '<button type="button" class="pm-ic" data-act="pm-skip" aria-label="Skip to the next round" title="Skip to the next round">' + ic('<path d="M5 5l10 7-10 7z"/><path d="M19 5v14"/>') + '</button>' +
      '</div>' +
      '<div class="pm-now">' + (cur ? 'Focusing on <b>' + esc(cur.title) + '</b>' : 'No task selected. Pick one from the queue.') + '</div>' +
      '</section>' +
      '<section aria-label="Task queue">' +
      '<div class="pm-stats"><div class="pm-stat"><small>Completed</small><b>' + P.n + '</b></div><div class="pm-stat"><small>Long break in</small><b>' + left + ' round' + (left > 1 ? 's' : '') + '</b></div><div class="pm-stat"><small>Open tasks</small><b>' + open.length + '</b></div></div>' +
      '<div class="pm-th"><h3>Task queue</h3><button type="button" class="todo-btn sm" data-act="pm-reset">Reset counter</button></div>' +
      '<div class="pm-add"><input type="text" id="todo-pq" placeholder="Add a task to focus on" aria-label="New task title"><input type="number" id="todo-pe" min="1" max="20" value="1" aria-label="Estimated pomodoros" title="Estimated pomodoros"><button type="button" class="todo-btn primary" data-act="pomo-add">Add</button></div>' +
      (open.length ? open.map(function (t) {
        var est = t.est || 0, dn = t.pomos || 0;
        return '<div class="pm-t ' + (t.id === P.task ? 'sel' : '') + '"><div class="qf-todo-check"><input type="checkbox" data-done="' + t.id + '" aria-label="Mark ' + esc(t.title) + ' as done"></div>' +
          '<div class="pm-tm"><button type="button" class="pm-tt" data-act="edit" data-id="' + t.id + '" title="Edit task">' + esc(t.title) + '</button>' +
          '<div class="pm-pips">' + (est ? Array.from({ length: Math.min(est, 12) }, function (_, i) { return '<i class="' + (i < dn ? 'on' : '') + '"></i>'; }).join('') + '<span>' + dn + ' of ' + est + '</span>' : '<span>' + dn + ' done</span>') + '</div></div>' +
          '<button type="button" class="pm-foc" data-act="pm-sel" data-id="' + t.id + '" aria-pressed="' + (t.id === P.task) + '">' + (t.id === P.task ? 'Focusing' : 'Focus') + '</button></div>';
      }).join('') : '<div class="todo-empty">No open tasks. Add one above, or just start the timer.</div>') +
      '</section></div>';
  }
  function pmSettings() {
    var c = P.cfg;
    var num = function (id, n, l, v, mx) {
      return '<div class="todo-fld"><label for="' + id + '">' + l + '</label><input id="' + id + '" type="number" name="' + n + '" min="1" max="' + (mx || 180) + '" value="' + v + '"></div>';
    };
    openDrawer('<header><h2>Pomodoro settings</h2><button type="button" class="todo-x" data-act="close" aria-label="Close">&times;</button></header>' +
      '<div class="body"><form id="todo-pmf" onsubmit="return false">' +
      '<h4 class="todo-sec2" style="margin-top:0;border-top:0;padding-top:0">Time (minutes)</h4>' +
      '<div class="todo-pm-3">' + num('pm-f', 'focus', 'Pomodoro', c.focus) + num('pm-s', 'short', 'Short break', c.short) + num('pm-l', 'long', 'Long break', c.long) + '</div>' +
      '<h4 class="todo-sec2">Rounds</h4>' +
      '<div class="todo-chkrow"><div class="qf-todo-check"><input id="pm-ab" type="checkbox" name="autoBreak" ' + (c.autoBreak ? 'checked' : '') + '><label for="pm-ab">Auto start breaks</label></div></div>' +
      '<div class="todo-chkrow"><div class="qf-todo-check"><input id="pm-af" type="checkbox" name="autoFocus" ' + (c.autoFocus ? 'checked' : '') + '><label for="pm-af">Auto start pomodoros</label></div></div>' +
      '<div class="todo-fld" style="margin-top:12px"><label for="pm-i">Long break interval</label><input id="pm-i" type="number" name="interval" min="1" max="12" value="' + c.interval + '"><small>A long break comes after this many pomodoros.</small></div>' +
      '<h4 class="todo-sec2">Alarm</h4>' +
      '<div class="todo-fld"><label id="sp-lbl">Alarm sound</label><div style="display:flex;gap:8px;align-items:flex-start">' + soundPicker(c.sound) + '<button type="button" class="todo-btn" data-act="pm-play" aria-label="Play the selected sound">Play</button></div></div>' +
      '<div class="todo-fld"><label for="pm-vol">Volume</label><input id="pm-vol" type="range" name="vol" min="0" max="100" value="' + Math.round(c.vol * 100) + '"></div>' +
      '<div class="todo-fld"><label for="pm-r">Repeat the alarm</label><select id="pm-r" name="repeat">' + [1, 2, 3, 5].map(function (n) { return '<option value="' + n + '" ' + (+c.repeat === n ? 'selected' : '') + '>' + n + ' time' + (n > 1 ? 's' : '') + '</option>'; }).join('') + '</select><small>The alarm is silent when Sound is off in the page header.</small></div>' +
      '</form></div>' +
      '<footer><button type="button" class="todo-btn primary" data-act="pm-save">Save settings</button><button type="button" class="todo-btn" data-act="close">Cancel</button></footer>');
  }

  /* ---------- timebox ---------- */
  var tbT = function (m) { return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
  var tbM = function (v) { var p = String(v || '0:0').split(':'); return (+p[0] || 0) * 60 + (+p[1] || 0); };
  var tbD = function (m) { return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : ''); };
  var tbSnap = function (m) { return Math.min(TB_E * 60 - 15, Math.max(TB_S * 60, Math.round(m / 15) * 15)); };
  var tbNext = function () {
    if (ui.tb !== todayS()) return 9 * 60;
    var n = new Date();
    return tbSnap(Math.ceil((n.getHours() * 60 + n.getMinutes()) / 15) * 15);
  };
  var tbEst = function (k) { return k && k.est ? Math.min(480, k.est * 25) : 30; };
  var tbColVar = function (c) {
    if (c === '--blue' || c === '--td-blue') return '--td-blue';
    if (c === '--green' || c === '--td-green') return '--td-green';
    if (c === '--navy' || c === '--td-navy') return '--td-navy';
    return '--td-blue';
  };
  function dumpToTask(id) {
    var d = S.dump.find(function (x) { return x.id === id; });
    if (!d) return null;
    var t = {
      id: uid(), title: d.text, notes: '', due: '', time: '', prio: 'med',
      list: ui.list || S.lists[0], repeat: '', remind: [], custom: '',
      alert: 'ring', sound: 'bell', done: false, doneAt: 0, doneCount: 0,
      snooze: 0, fired: {}, est: 0, pomos: 0
    };
    S.dump = S.dump.filter(function (x) { return x !== d; });
    persistCreate(t);
    return t;
  }
  function tbLanes(bs) {
    bs = bs.slice().sort(function (a, b) { return a.start - b.start || b.dur - a.dur; });
    var out = [], laneEnd = [], grp = [], end = 0;
    var flush = function () {
      var n = Math.max.apply(null, [1].concat(grp.map(function (x) { return x.lane + 1; })));
      grp.forEach(function (x) { x.n = n; });
      Array.prototype.push.apply(out, grp);
      grp = [];
      laneEnd.length = 0;
    };
    bs.forEach(function (b) {
      var s = b.start, e = b.start + b.dur;
      if (grp.length && s >= end) flush();
      var l = laneEnd.findIndex(function (x) { return x <= s; });
      if (l < 0) l = laneEnd.length;
      laneEnd[l] = e;
      end = grp.length ? Math.max(end, e) : e;
      grp.push({ b: b, lane: l, n: 1 });
    });
    flush();
    return out;
  }
  function vTb() {
    if (!ui.tb) ui.tb = todayS();
    var day = ui.tb;
    var bs = S.blocks.filter(function (b) { return b.date === day; });
    var d = pd(day), isT = day === todayS();
    var label = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    var tot = bs.reduce(function (a, b) { return a + b.dur; }, 0);
    var dn = bs.filter(function (b) { return b.done; }).length;
    var open = S.tasks.filter(function (t) { return !t.done; }).sort(function (a, b) {
      return ((b.due === day ? 1 : 0) - (a.due === day ? 1 : 0)) || cmp(a, b);
    });
    var nm = new Date(), nowM = nm.getHours() * 60 + nm.getMinutes();
    var hours = Array.from({ length: TB_E - TB_S }, function (_, i) {
      return '<div class="tb-hl" style="top:' + (i * 60) + 'px"><span>' + tbT((TB_S + i) * 60) + '</span></div>';
    }).join('');
    var slots = Array.from({ length: (TB_E - TB_S) * 2 }, function (_, i) {
      var m = TB_S * 60 + i * 30;
      return '<button type="button" class="tb-slot ' + (i % 2 ? 'h' : '') + '" tabindex="-1" data-act="tb-new" data-min="' + m + '" style="top:' + (i * 30) + 'px" aria-label="Add a block at ' + tbT(m) + '"></button>';
    }).join('');
    var blocks = tbLanes(bs).map(function (item) {
      var b = item.b, lane = item.lane, n = item.n;
      var k = b.task ? task(b.task) : null;
      return '<div class="tb-b ' + (b.done ? 'done' : '') + ' ' + (b.dur <= 30 ? 'sm' : '') + '" draggable="true" data-bid="' + b.id + '" style="top:' + (b.start - TB_S * 60) + 'px;height:' + b.dur + 'px;left:' + ((lane / n) * 100) + '%;width:calc(' + (100 / n) + '% - 4px);--c:var(' + tbColVar(b.color) + ')">' +
        '<input type="checkbox" data-bdone="' + b.id + '" ' + (b.done ? 'checked' : '') + ' aria-label="Mark ' + esc(b.title) + ' as done">' +
        '<button type="button" class="tb-bt" data-act="tb-edit" data-id="' + b.id + '"><b>' + esc(b.title) + '</b><small>' + tbT(b.start) + '\u2013' + tbT(b.start + b.dur) + '</small></button>' +
        (k && !k.done && b.dur >= 45 ? '<button type="button" class="tb-fo" data-act="tb-focus" data-id="' + b.id + '">Focus</button>' : '') +
        '</div>';
    }).join('');

    var dumpHtml = '<p>Empty your head first. One thought per line, sort it out after.</p>' +
      '<textarea id="todo-bd" class="bd-in" placeholder="Call the bank&#10;Draft the proposal&#10;Book the dentist" aria-label="Brain dump"></textarea>' +
      '<button type="button" class="todo-btn primary" data-act="bd-add">Add to dump</button>' +
      '<div class="bd-bar"><span>' + S.dump.length + ' item' + (S.dump.length === 1 ? '' : 's') + '</span>' +
      (S.dump.length ? '<button type="button" class="todo-btn sm" data-act="bd-all">Turn all into tasks</button>' : '') + '</div>' +
      '<div class="tb-list">' + (S.dump.length ? S.dump.map(function (it) {
        return '<div class="tb-task dump" draggable="true" data-did="' + it.id + '">' +
          '<div class="t"><b>' + esc(it.text) + '</b></div>' +
          '<button type="button" class="todo-btn sm" data-act="bd-task" data-id="' + it.id + '">Make task</button>' +
          '<button type="button" class="todo-btn sm" data-act="bd-sched" data-id="' + it.id + '">Schedule</button>' +
          '<button type="button" class="todo-btn sm" data-act="bd-del" data-id="' + it.id + '" aria-label="Delete this item">&times;</button></div>';
      }).join('') : '<div class="todo-empty">Nothing here yet.</div>') + '</div>';

    var tasksHtml = '<p>Drag a task onto the day, or press Schedule.</p><div class="tb-list">' +
      (open.length ? open.map(function (t) {
        var c = bs.filter(function (b) { return b.task === t.id; }).reduce(function (a, b) { return a + b.dur; }, 0);
        return '<div class="tb-task ' + (c ? 'on' : '') + '" draggable="true" data-tid="' + t.id + '">' +
          '<div class="t"><b>' + esc(t.title) + '</b><small>' + (t.due ? esc(fmtDue(t)) : 'No due date') +
          (t.est ? ' \u00b7 ' + t.est + ' pomodoro' + (t.est > 1 ? 's' : '') : '') +
          (c ? ' \u00b7 ' + tbD(c) + ' planned' : '') + '</small></div>' +
          '<button type="button" class="todo-btn sm" data-act="tb-add" data-id="' + t.id + '" aria-label="Schedule ' + esc(t.title) + '">Schedule</button></div>';
      }).join('') : '<div class="todo-empty">No open tasks.</div>') + '</div>';

    var side = '<section class="tb-side" aria-label="Brain dump and tasks">' +
      '<div class="pm-seg" role="tablist" aria-label="Sidebar">' +
      '<button type="button" role="tab" aria-selected="' + (ui.tbSide === 'dump') + '" class="' + (ui.tbSide === 'dump' ? 'on' : '') + '" data-act="tb-side" data-s="dump">Brain dump' + (S.dump.length ? ' (' + S.dump.length + ')' : '') + '</button>' +
      '<button type="button" role="tab" aria-selected="' + (ui.tbSide !== 'dump') + '" class="' + (ui.tbSide !== 'dump' ? 'on' : '') + '" data-act="tb-side" data-s="tasks">Open tasks</button>' +
      '</div>' + (ui.tbSide === 'dump' ? dumpHtml : tasksHtml) + '</section>';

    return '<div class="tb">' + side +
      '<section class="tb-main" aria-label="Day plan">' +
      '<div class="tb-head"><div class="tb-nav">' +
      '<button type="button" class="todo-btn sm" data-act="tb-prev" aria-label="Previous day">&lsaquo;</button>' +
      '<button type="button" class="todo-btn sm" data-act="tb-today">Today</button>' +
      '<button type="button" class="todo-btn sm" data-act="tb-nextd" aria-label="Next day">&rsaquo;</button>' +
      '</div><div class="tb-day"><b>' + label + '</b><small>' +
      (bs.length ? tbD(tot) + ' planned \u00b7 ' + dn + ' of ' + bs.length + ' done' : 'Nothing planned yet') +
      '</small></div><input type="date" data-f="tb" value="' + day + '" aria-label="Jump to a date">' +
      '<button type="button" class="todo-btn primary" data-act="tb-new">New block</button></div>' +
      '<div class="tb-scroll" id="tb-scroll"><div class="tb-grid">' + hours +
      '<div class="tb-slots">' + slots + '</div><div class="tb-bl">' + blocks + '</div>' +
      (isT && nowM >= TB_S * 60 && nowM < TB_E * 60 ? '<div class="tb-now" id="tb-now" style="top:' + (nowM - TB_S * 60) + 'px"></div>' : '') +
      '</div></div></section></div>';
  }
  function tbAfter() {
    if (ui.tab !== 'tb') return;
    var s = $('#tb-scroll');
    if (!s) return;
    if (ui._tbTop == null) {
      var n = new Date(), m = n.getHours() * 60 + n.getMinutes();
      ui._tbTop = Math.max(0, ui.tb === todayS() ? m - TB_S * 60 - 90 : 80);
    }
    s.scrollTop = ui._tbTop;
  }
  function tbDrawer(b) {
    var isN = !b.id;
    openDrawer('<header><h2>' + (isN ? 'New time block' : 'Edit time block') + '</h2><button type="button" class="todo-x" data-act="close" aria-label="Close">&times;</button></header>' +
      '<div class="body"><form id="todo-tbf" onsubmit="return false">' +
      '<div class="todo-fld"><label for="tb-task">Task</label><select id="tb-task" name="task"><option value="">Custom block (no task)</option>' +
      S.tasks.filter(function (t) { return !t.done || t.id === b.task; }).sort(cmp).map(function (t) {
        return '<option value="' + t.id + '" ' + (t.id === b.task ? 'selected' : '') + '>' + esc(t.title) + '</option>';
      }).join('') + '</select></div>' +
      '<div class="todo-fld"><label for="tb-title">Title</label><input id="tb-title" name="title" type="text" value="' + esc(b.title || '') + '" placeholder="Uses the task name if left empty"></div>' +
      '<div class="todo-fld"><label for="tb-date">Date</label><input id="tb-date" name="date" type="date" value="' + b.date + '"></div>' +
      '<div class="tb-2"><div class="todo-fld"><label for="tb-start">Start</label><input id="tb-start" name="start" type="time" step="900" min="' + tbT(TB_S * 60) + '" max="' + tbT(TB_E * 60 - 15) + '" value="' + tbT(b.start) + '"></div>' +
      '<div class="todo-fld"><label for="tb-dur">Length (minutes)</label><input id="tb-dur" name="dur" type="number" min="15" max="480" step="5" value="' + b.dur + '"></div></div>' +
      '<div class="todo-fld"><label for="tb-col">Color</label><select id="tb-col" name="color">' + opt([['--td-blue', 'Blue'], ['--td-green', 'Green'], ['--td-navy', 'Navy']], tbColVar(b.color)) + '</select></div>' +
      '</form></div>' +
      '<footer><button type="button" class="todo-btn primary" data-act="tb-save" data-id="' + (b.id || '') + '">Save block</button>' +
      (isN ? '' : '<button type="button" class="todo-btn danger" data-act="tb-del" data-id="' + b.id + '">Delete</button>') +
      '<button type="button" class="todo-btn" data-act="close">Cancel</button></footer>');
  }

  /* ---------- editor ---------- */
  function openDrawer(h) {
    var dr = $('#todo-drawer'), sc = $('#todo-scrim');
    if (!dr || !sc) return;
    dr.innerHTML = h;
    dr.classList.add('show');
    sc.classList.add('show');
  }
  function closeDrawer() {
    var dr = $('#todo-drawer'), sc = $('#todo-scrim');
    if (dr) dr.classList.remove('show');
    if (sc) sc.classList.remove('show');
  }
  var opt = function (arr, v) {
    return arr.map(function (a) {
      var k = Array.isArray(a) ? a[0] : a, l = Array.isArray(a) ? a[1] : a;
      return '<option value="' + esc(k) + '" ' + (k === v ? 'selected' : '') + '>' + esc(l) + '</option>';
    }).join('');
  };
  function edit(id, pre) {
    var t = id ? task(id) : Object.assign({ id: '', title: '', notes: '', due: '', time: '', prio: 'med', list: S.lists[0], repeat: '', remind: [0], custom: '', alert: 'ring', sound: 'bell' }, pre || {});
    openDrawer('<header><h2>' + (id ? 'Edit task' : 'New task') + '</h2><button type="button" class="todo-x" data-act="close" aria-label="Close">&times;</button></header>' +
      '<div class="body"><form id="todo-tf" data-id="' + t.id + '" onsubmit="return false">' +
      '<div class="todo-fld"><label for="todo-e-t">Task</label><input id="todo-e-t" name="title" value="' + esc(t.title) + '"><div class="todo-err">Enter a task title.</div></div>' +
      '<div class="todo-fld"><label for="todo-e-n">Notes</label><textarea id="todo-e-n" name="notes" rows="3">' + esc(t.notes || '') + '</textarea></div>' +
      '<div class="todo-two"><div class="todo-fld"><label for="todo-e-d">Due date</label><input id="todo-e-d" type="date" name="due" value="' + esc(t.due) + '"></div><div class="todo-fld"><label for="todo-e-h">Due time</label><input id="todo-e-h" type="time" name="time" value="' + esc(t.time || '') + '"></div></div>' +
      '<div class="todo-two"><div class="todo-fld"><label for="todo-e-p">Priority</label><select id="todo-e-p" name="prio">' + opt(PRIO, t.prio) + '</select></div><div class="todo-fld"><label for="todo-e-l">List</label><select id="todo-e-l" name="list">' + opt(S.lists, t.list) + '</select></div></div>' +
      '<div class="todo-fld"><label for="todo-e-r">Repeat</label><select id="todo-e-r" name="repeat">' + opt(REPEAT, t.repeat || '') + '</select></div>' +
      '<h4 class="todo-sec2">Reminders</h4>' +
      '<div class="todo-rm">' + REM.map(function (r) {
        return '<div class="qf-todo-check"><input id="rm-' + r[0] + '" type="checkbox" name="rm" value="' + r[0] + '" ' + ((t.remind || []).includes(r[0]) ? 'checked' : '') + '><label for="rm-' + r[0] + '">' + r[1] + '</label></div>';
      }).join('') + '</div>' +
      '<p class="todo-hint" style="margin-top:6px">Reminders based on the due date need a due date. Without a time, the due time is taken as ' + DEFTIME + '.</p>' +
      '<div class="todo-fld" style="margin-top:12px"><label for="todo-e-c">Extra reminder at a specific time</label><input id="todo-e-c" type="datetime-local" name="custom" value="' + esc(t.custom || '') + '"></div>' +
      '<div class="todo-fld"><label for="todo-e-a">How to alert me</label><select id="todo-e-a" name="alert">' + opt(ALERTS, t.alert) + '</select></div>' +
      '<div class="todo-fld"><label id="sp-lbl">Notification sound</label><div style="display:flex;gap:8px;align-items:flex-start">' + soundPicker(t.sound || 'bell') + '<button type="button" class="todo-btn" data-act="play-sound" aria-label="Play the selected sound">Play</button></div><small>Hold the pointer over a sound to hear it, then click to choose. Used by "Ring until dismissed" and "One short sound".</small></div>' +
      '<button type="button" class="todo-btn sm" data-act="test-alert">Send a test alert</button>' +
      '</form></div>' +
      '<footer><button type="button" class="todo-btn primary" data-act="save">Save task</button><button type="button" class="todo-btn" data-act="close">Cancel</button><span class="todo-spacer"></span>' + (t.id ? '<button type="button" class="todo-btn danger" data-act="del" data-id="' + t.id + '">Delete</button>' : '') + '</footer>');
    setTimeout(function () { var f = $('#todo-e-t'); if (f) f.focus(); }, 50);
  }
  function addQuick(title, due, time) {
    title = title.trim();
    if (!title) return false;
    var t = {
      id: uid(), title: title, notes: '', due: due || '', time: time || '',
      prio: 'med', list: ui.list || S.lists[0], repeat: '', remind: due ? [0] : [],
      custom: '', alert: 'ring', sound: 'bell', done: false, doneAt: 0, doneCount: 0,
      snooze: 0, fired: {}, est: 0, pomos: 0
    };
    markPast(t);
    persistCreate(t);
    return true;
  }
  function spToggle(force) {
    var l = $('#todo-sp-list'), b = $('#todo-sp-btn');
    if (!l || !b) return;
    var open = force === undefined ? l.hidden : force;
    clearTimeout(hoverT);
    hoverEl = null;
    if (open) {
      audio();
      l.hidden = false;
      b.setAttribute('aria-expanded', 'true');
      l.style.top = ''; l.style.bottom = '';
      var r = b.getBoundingClientRect(), dr = $('#todo-drawer').getBoundingClientRect();
      if (dr.bottom - r.bottom < 300) { l.style.bottom = '36px'; l.style.top = 'auto'; }
      var sel = l.querySelector('.sel');
      if (sel) sel.scrollIntoView({ block: 'nearest' });
    } else {
      l.hidden = true;
      b.setAttribute('aria-expanded', 'false');
    }
  }
  function spPick(v) {
    $('#todo-e-s').value = v;
    $('#todo-sp-label').textContent = soundName(v);
    document.querySelectorAll('.todo-sp-o').forEach(function (o) {
      var on = o.dataset.v === v;
      o.classList.toggle('sel', on);
      o.setAttribute('aria-selected', on);
    });
    spToggle(false);
    $('#todo-sp-btn').focus();
    if (S.sound) playSound(v);
  }

  var A = {
    tab: function (e) { ui.tab = e.dataset.t; render(); },
    new: function () { edit(null, ui.tab === 'cal' ? { due: ui.sel } : null); },
    edit: function (e) { edit(e.dataset.id); },
    close: function () { closeDrawer(); },
    save: function () {
      var f = $('#todo-tf'), fd = new FormData(f), d = Object.fromEntries(fd);
      var bad = !d.title.trim();
      f.querySelector('.todo-fld').classList.toggle('bad', bad);
      if (bad) return;
      var rm = fd.getAll('rm').map(Number);
      if (rm.length && !d.due) { toast('Choose a due date for the reminders, or untick them.'); return; }
      var existing = f.dataset.id ? task(f.dataset.id) : null;
      var fields = {
        title: d.title.trim(), notes: d.notes.trim(), due: d.due, time: d.time,
        prio: d.prio, list: d.list, repeat: d.repeat, remind: rm, custom: d.custom,
        alert: d.alert, sound: d.sound, fired: {}, snooze: 0
      };
      markPast(fields);
      if (existing) {
        clearAlert(existing.id);
        closeDrawer();
        persistUpdate(existing, fields);
        toast('Task saved');
      } else {
        var created = Object.assign({ id: uid(), done: false, doneAt: 0, doneCount: 0, est: 0, pomos: 0 }, fields);
        closeDrawer();
        persistCreate(created);
        toast('Task added');
      }
    },
    del: function (e) {
      var t = task(e.dataset.id);
      if (!t || !confirm('Delete "' + t.title + '"?')) return;
      clearAlert(t.id);
      closeDrawer();
      persistDelete(t.id);
      toast('Task deleted');
    },
    'toggle-done': function () { ui.showDone = !ui.showDone; render(); },
    'clear-done': function () {
      if (!confirm('Delete all completed tasks?')) return;
      persistClearCompleted();
    },
    'add-list': function () {
      var n = prompt('List name');
      if (n && n.trim() && !S.lists.includes(n.trim())) {
        S.lists.push(n.trim());
        render();
        persistSettings();
        toast('List added');
      }
    },
    sound: function () {
      S.sound = !S.sound;
      audio();
      if (S.sound) playSound('chime');
      syncRing();
      render();
      persistSettings();
    },
    notify: function () {
      if (!('Notification' in window)) { toast('This browser does not support notifications.'); return; }
      audio();
      if (Notification.permission === 'granted') { toast('Notifications are on. Use Send a test alert in a task to try one.'); return; }
      if (Notification.permission === 'denied') { toast('Notifications are blocked. Allow them in the browser site settings.'); return; }
      Notification.requestPermission().then(function (p) { render(); toast(p === 'granted' ? 'Notifications enabled' : 'Notifications were not allowed'); });
    },
    'sp-toggle': function () { spToggle(); },
    'sp-pick': function (e) { spPick(e.dataset.v); },
    'play-sound': function () {
      if (!S.sound) { toast('Sound is off. Turn it on in the page header.'); return; }
      playSound($('#todo-e-s').value);
    },
    'test-alert': function () {
      audio();
      var a = $('#todo-e-a') ? $('#todo-e-a').value : 'ring';
      showAlert({ id: 'test', title: ($('#todo-e-t') && $('#todo-e-t').value) || 'Test reminder', alert: a, sound: $('#todo-e-s') ? $('#todo-e-s').value : 'bell', due: '', time: '' }, 'Test alert');
    },
    'a-done': function (e) { var t = task(e.dataset.id); clearAlert(e.dataset.id); if (t) complete(t, true); },
    'a-snooze': function (e) {
      var t = task(e.dataset.id); clearAlert(e.dataset.id);
      if (t) {
        persistUpdate(t, { snooze: Date.now() + (+e.dataset.m) * 60000 });
        toast('Snoozed for ' + e.dataset.m + ' minutes');
      }
    },
    'a-off': function (e) { clearAlert(e.dataset.id); },
    mprev: function () { var p = ui.month.split('-').map(Number), d = new Date(p[0], p[1] - 2, 1); ui.month = ymd(d).slice(0, 7); render(); },
    mnext: function () { var p = ui.month.split('-').map(Number), d = new Date(p[0], p[1], 1); ui.month = ymd(d).slice(0, 7); render(); },
    mtoday: function () { ui.month = todayS().slice(0, 7); ui.sel = todayS(); render(); },
    pick: function (e) { ui.sel = e.dataset.s; ui.month = e.dataset.s.slice(0, 7); render(); },
    'quick-add': function () {
      var t = $('#todo-qt');
      if (!t || !t.value.trim()) { if (t) { t.focus(); toast('Type a task first.'); } return; }
      if (addQuick(t.value, $('#todo-qd').value, $('#todo-qh').value)) { toast('Task added'); var i = $('#todo-qt'); if (i) i.focus(); }
    },
    'quick-add2': function () {
      var t = $('#todo-qt2');
      if (!t || !t.value.trim()) { if (t) { t.focus(); toast('Type a task first.'); } return; }
      if (addQuick(t.value, ui.sel, '')) { toast('Task added'); var i = $('#todo-qt2'); if (i) i.focus(); }
    },
    'pm-toggle': function () {
      audio();
      if (P.running) { P.left = Math.max(0, P.endAt - Date.now()); P.running = false; }
      else { if (P.left <= 0) P.left = pmLen(P.mode); P.endAt = Date.now() + P.left; P.running = true; }
      render();
      persistSettings();
    },
    'pm-mode': function (e) {
      var m = e.dataset.m;
      if (m === P.mode) return;
      if (P.running && !confirm('The timer is still running. Switch anyway?')) return;
      P.mode = m; P.running = false; P.left = pmLen(m);
      render();
      persistSettings();
    },
    'pm-skip': function () { if (!confirm('Skip to the next round?')) return; pmFinish({ quiet: true, skip: true }); },
    'pm-restart': function () { P.running = false; P.left = pmLen(P.mode); render(); persistSettings(); },
    'pm-reset': function () { if (!confirm('Reset the pomodoro counter to #1?')) return; P.n = 0; render(); persistSettings(); },
    'pm-sel': function (e) { P.task = P.task === e.dataset.id ? '' : e.dataset.id; render(); persistSettings(); },
    'pm-settings': function () { pmSettings(); },
    'pm-play': function () {
      if (!S.sound) { toast('Sound is off. Turn it on in the page header.'); return; }
      audio(); playSound($('#todo-e-s').value, (+$('#pm-vol').value) / 100);
    },
    'pm-save': function () {
      var fd = new FormData($('#todo-pmf'));
      var n = function (k, d, mx) { return Math.min(mx || 180, Math.max(1, Math.round(+fd.get(k)) || d)); };
      var old = pmLen(P.mode);
      P.cfg = {
        focus: n('focus', 25), short: n('short', 5), long: n('long', 15), interval: n('interval', 4, 12),
        autoBreak: fd.get('autoBreak') === 'on', autoFocus: fd.get('autoFocus') === 'on',
        sound: SOUNDS[fd.get('sound')] ? fd.get('sound') : 'bell',
        vol: Math.min(1, Math.max(0, (+fd.get('vol')) / 100)),
        repeat: n('repeat', 1, 5)
      };
      if (!P.running && P.left === old) P.left = pmLen(P.mode);
      closeDrawer();
      render();
      persistSettings();
      toast('Settings saved');
    },
    'pomo-add': function () {
      var i = $('#todo-pq');
      if (!i || !i.value.trim()) { if (i) { i.focus(); toast('Type a task first.'); } return; }
      var est = Math.min(20, Math.max(1, Math.round(+$('#todo-pe').value) || 1));
      var t = {
        id: uid(), title: i.value.trim(), notes: '', due: '', time: '', prio: 'med',
        list: ui.list || S.lists[0], repeat: '', remind: [], custom: '', alert: 'ring',
        sound: 'bell', done: false, doneAt: 0, doneCount: 0, snooze: 0, fired: {}, est: est, pomos: 0
      };
      if (!P.task) { P.task = t.id; persistSettings(); }
      ui._focus = '#todo-pq';
      persistCreate(t);
      toast('Task added');
    },
    'tb-side': function (e) { ui.tbSide = e.dataset.s; render(); },
    'bd-add': function () {
      var i = $('#todo-bd');
      if (!i) return;
      var ls = i.value.split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean);
      if (!ls.length) { i.focus(); return; }
      ls.forEach(function (x) { S.dump.unshift({ id: uid(), text: x.slice(0, 300), at: Date.now() }); });
      ui._focus = '#todo-bd';
      render();
      persistSettings();
      toast(ls.length > 1 ? ls.length + ' items added' : 'Added');
    },
    'bd-del': function (e) {
      S.dump = S.dump.filter(function (x) { return x.id !== e.dataset.id; });
      render();
      persistSettings();
    },
    'bd-task': function (e) {
      var k = dumpToTask(e.dataset.id);
      if (k) { persistSettings(); render(); toast('Moved to your tasks'); }
    },
    'bd-sched': function (e) {
      var k = dumpToTask(e.dataset.id);
      if (k) {
        persistSettings();
        render();
        tbDrawer({ task: k.id, title: '', date: ui.tb, start: tbNext(), dur: 30, color: '--td-blue' });
      }
    },
    'bd-all': function () {
      var n = S.dump.length;
      S.dump.slice().forEach(function (d) { dumpToTask(d.id); });
      persistSettings();
      render();
      toast(n + ' item' + (n === 1 ? '' : 's') + ' moved to your tasks');
    },
    'tb-prev': function () { ui.tb = ymd(addD(pd(ui.tb), -1)); render(); },
    'tb-nextd': function () { ui.tb = ymd(addD(pd(ui.tb), 1)); render(); },
    'tb-today': function () { ui.tb = todayS(); ui._tbTop = null; render(); },
    'tb-new': function (e) {
      var m = e.dataset.min != null ? +e.dataset.min : tbNext();
      tbDrawer({ date: ui.tb, start: tbSnap(m), dur: 30, color: '--td-blue' });
    },
    'tb-add': function (e) {
      var k = task(e.dataset.id);
      if (k) tbDrawer({ task: k.id, title: '', date: ui.tb, start: tbNext(), dur: tbEst(k), color: '--td-blue' });
    },
    'tb-edit': function (e) {
      var b = S.blocks.find(function (x) { return x.id === e.dataset.id; });
      if (b) tbDrawer(b);
    },
    'tb-del': function (e) {
      if (!confirm('Delete this block?')) return;
      S.blocks = S.blocks.filter(function (x) { return x.id !== e.dataset.id; });
      closeDrawer();
      render();
      persistSettings();
      toast('Block deleted');
    },
    'tb-focus': function (e) {
      var b = S.blocks.find(function (x) { return x.id === e.dataset.id; });
      if (!b || !b.task) return;
      P.task = b.task;
      if (!P.running) { P.mode = 'focus'; P.left = pmLen('focus'); }
      ui.tab = 'pomo';
      render();
      persistSettings();
      toast('Task selected. Press Start when you are ready.');
    },
    'tb-save': function (e) {
      var fd = new FormData($('#todo-tbf'));
      var k = task(fd.get('task'));
      var title = String(fd.get('title') || '').trim() || (k ? k.title : '');
      if (!title) { toast('Give the block a title or pick a task.'); return; }
      var date = fd.get('date') || ui.tb;
      var start = tbSnap(tbM(fd.get('start') || '09:00'));
      var dur = Math.min(TB_E * 60 - start, Math.max(15, Math.round(+fd.get('dur') || 30)));
      var b = e.dataset.id ? S.blocks.find(function (x) { return x.id === e.dataset.id; }) : null;
      if (!b) { b = { id: uid(), done: false }; S.blocks.push(b); }
      Object.assign(b, { title: title, task: k ? k.id : '', date: date, start: start, dur: dur, color: tbColVar(fd.get('color')) });
      var clash = S.blocks.find(function (x) { return x !== b && x.date === date && x.start < b.start + b.dur && b.start < x.start + x.dur; });
      ui.tb = date;
      closeDrawer();
      render();
      persistSettings();
      toast(clash ? 'Saved. It overlaps with "' + clash.title + '".' : 'Block saved');
    }
  };

  /* ---------- global listeners (bound once) ---------- */
  var hoverT = null, hoverEl = null, listenersBound = false;
  function bindListenersOnce() {
    if (listenersBound) return;
    listenersBound = true;

    function previewSoundOption(o) {
      if (!o || !S.sound) return;
      var volInput = $('#pm-vol');
      var vol = volInput ? Math.min(1, Math.max(0, (+volInput.value) / 100)) : undefined;
      playSound(o.dataset.v, vol);
    }

    document.addEventListener('pointerover', function (e) {
      if (!isMounted() || e.pointerType === 'touch') return;
      var o = e.target && e.target.closest ? e.target.closest('.todo-sp-o') : null;
      if (!o) {
        if (hoverEl) { clearTimeout(hoverT); hoverEl = null; }
        return;
      }
      if (o === hoverEl) return;
      hoverEl = o;
      clearTimeout(hoverT);
      if (!S.sound) return;
      hoverT = setTimeout(function () {
        if (hoverEl === o) previewSoundOption(o);
      }, 90);
    });
    document.addEventListener('pointerout', function (e) {
      if (e.target && e.target.closest && e.target.closest('.todo-sp-list') && !(e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.todo-sp-o'))) {
        clearTimeout(hoverT);
        hoverEl = null;
      }
    });
    document.addEventListener('focusin', function (e) {
      if (!isMounted()) return;
      var o = e.target && e.target.closest ? e.target.closest('.todo-sp-o') : null;
      if (o && S.sound) {
        clearTimeout(hoverT);
        hoverT = setTimeout(function () { previewSoundOption(o); }, 90);
      }
    });
    document.addEventListener('keydown', function (e) {
      if (!isMounted()) return;
      var btn = e.target.closest && e.target.closest('#todo-sp-btn');
      var o = e.target.closest && e.target.closest('.todo-sp-o');
      if (btn && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault(); spToggle(true);
        var l = $('#todo-sp-list');
        if (l) (l.querySelector('.sel') || l.querySelector('.todo-sp-o')).focus();
      }
      if (o) {
        var all = Array.prototype.slice.call(document.querySelectorAll('.todo-sp-o')), idx = all.indexOf(o);
        if (e.key === 'ArrowDown') { e.preventDefault(); (all[idx + 1] || all[0]).focus(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); (all[idx - 1] || all[all.length - 1]).focus(); }
        else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); spPick(o.dataset.v); }
        else if (e.key === 'Escape') { e.stopPropagation(); spToggle(false); $('#todo-sp-btn').focus(); }
      } else if (e.key === 'Escape' && $('#todo-sp-list') && !$('#todo-sp-list').hidden) {
        e.stopPropagation(); spToggle(false);
      } else if (e.key === 'Escape') {
        closeDrawer();
      }
      if (e.key === 'Enter') {
        var d = e.target.closest && e.target.closest('.d[data-act=pick]');
        if (d) A.pick(d);
        if (['todo-qt', 'todo-qd', 'todo-qh'].indexOf(e.target.id) !== -1) { e.preventDefault(); A['quick-add'](); }
        if (e.target.id === 'todo-qt2') { e.preventDefault(); A['quick-add2'](); }
        if (e.target.id === 'todo-pq') { e.preventDefault(); A['pomo-add'](); }
        if (e.target.id === 'todo-bd' && !e.shiftKey) { e.preventDefault(); A['bd-add'](); }
        if (e.target.id === 'todo-gsearch') { ui.tab = 'list'; ui.q = e.target.value; render(); }
      }
    }, true);

    document.addEventListener('click', function (e) {
      if (!isMounted()) return;
      if ($('#todo-sp-list') && !$('#todo-sp-list').hidden && !e.target.closest('#todo-sp')) spToggle(false);
      if (e.target.id === 'todo-scrim') { closeDrawer(); return; }
      if (e.target.closest('input,select,label,textarea')) return;
      var root = e.target.closest('#todo-app, #todo-drawer, #todo-alerts');
      if (!root) return;
      var t = e.target.closest('[data-act]');
      if (!t) return;
      if (t.tagName === 'A') e.preventDefault();
      var f = A[t.dataset.act];
      if (f) f(t);
    });

    document.addEventListener('input', function (e) {
      if (!isMounted()) return;
      if (e.target.id === 'todo-q') { ui.q = e.target.value; ui._focus = '#todo-q'; render(); }
    });

    document.addEventListener('change', function (e) {
      if (!isMounted()) return;
      if (!e.target.closest('#todo-app, #todo-drawer')) return;
      var t = e.target, ds = t.dataset || {};
      if (ds.bdone) {
        var blk = S.blocks.find(function (x) { return x.id === ds.bdone; });
        if (blk) { blk.done = t.checked; render(); persistSettings(); }
        return;
      }
      if (ds.f) { ui[ds.f] = t.value; render(); return; }
      if (ds.done) { var k = task(ds.done); if (k) complete(k, t.checked); }
    });

    /* Timebox scroll position, live now-line & drag-and-drop scheduling */
    document.addEventListener('scroll', function (e) {
      if (e.target && e.target.id === 'tb-scroll') ui._tbTop = e.target.scrollTop;
    }, true);
    var tbDragOff = 0;
    document.addEventListener('dragstart', function (e) {
      if (!isMounted()) return;
      var el = e.target && e.target.closest ? e.target : null;
      if (!el) return;
      var b = el.closest('[data-bid]'), t = el.closest('[data-tid]'), dd = el.closest('[data-did]');
      if (b) {
        tbDragOff = e.clientY - b.getBoundingClientRect().top;
        e.dataTransfer.setData('text/plain', 'b:' + b.dataset.bid);
        e.dataTransfer.effectAllowed = 'move';
      } else if (t) {
        tbDragOff = 0;
        e.dataTransfer.setData('text/plain', 't:' + t.dataset.tid);
        e.dataTransfer.effectAllowed = 'copy';
      } else if (dd) {
        tbDragOff = 0;
        e.dataTransfer.setData('text/plain', 'd:' + dd.dataset.did);
        e.dataTransfer.effectAllowed = 'copy';
      }
    });
    document.addEventListener('dragover', function (e) {
      if (isMounted() && e.target && e.target.closest && e.target.closest('.tb-grid')) e.preventDefault();
    });
    document.addEventListener('drop', function (e) {
      if (!isMounted() || !(e.target && e.target.closest && e.target.closest('.tb-grid'))) return;
      e.preventDefault();
      var v = (e.dataTransfer.getData('text/plain') || '').split(':');
      var sl = $('.tb-slots');
      if (!sl || v.length < 2) return;
      var min = tbSnap(TB_S * 60 + Math.round((e.clientY - sl.getBoundingClientRect().top - tbDragOff) / 15) * 15);
      if (v[0] === 'b') {
        var b = S.blocks.find(function (x) { return x.id === v[1]; });
        if (b) {
          b.start = min; b.date = ui.tb; b.dur = Math.min(b.dur, TB_E * 60 - min);
          render();
          persistSettings();
        }
      } else if (v[0] === 'd') {
        var kd = dumpToTask(v[1]);
        if (kd) {
          S.blocks.push({ id: uid(), title: kd.title, task: kd.id, date: ui.tb, start: min, dur: Math.min(TB_E * 60 - min, 30), color: '--td-blue', done: false });
          render();
          persistSettings();
          toast('Scheduled "' + kd.title + '"');
        }
      } else {
        var kt = task(v[1]);
        if (kt) {
          S.blocks.push({ id: uid(), title: kt.title, task: kt.id, date: ui.tb, start: min, dur: Math.min(TB_E * 60 - min, tbEst(kt)), color: '--td-blue', done: false });
          render();
          persistSettings();
          toast('Scheduled "' + kt.title + '"');
        }
      }
    });
    setInterval(function () {
      var l = $('#tb-now');
      if (!l) return;
      var n = new Date();
      l.style.top = (n.getHours() * 60 + n.getMinutes() - TB_S * 60) + 'px';
    }, 30000);

    document.addEventListener('pointerdown', function () {
      if (!ac || ac.state === 'suspended') audio();
    });

    setInterval(function () {
      if (!P.running) return;
      if (P.endAt <= Date.now()) pmFinish();
      else updatePomo();
    }, 250);
    setInterval(tick, 15000);
    /* Real-time cross-device sync polling while tab is visible */
    setInterval(function () {
      if (!document.hidden && isMounted() && !ui.loading && inFlightMutations === 0) {
        fetchTodos(true);
      }
    }, 5000);
    document.addEventListener('visibilitychange', function () {
      updatePomo();
      if (!document.hidden && isMounted()) {
        tick();
        if (!ui.loading && inFlightMutations === 0) fetchTodos(true);
      }
    });
    window.addEventListener('focus', function () {
      if (isMounted() && !ui.loading && inFlightMutations === 0) fetchTodos(true);
    });
  }

  function hydrateTopbarUser() {
    var apply = function (u) {
      if (!u) return;
      var name = (u.name && u.name.trim()) ? u.name.trim() : (u.email || 'Profile');
      var initEl = $('#dash-initial');
      var nameEl = $('#dash-profile-name');
      if (initEl && (!initEl.textContent || initEl.textContent.trim() === '—')) {
        initEl.textContent = (name.charAt(0) || 'U').toUpperCase();
      }
      if (nameEl && nameEl.textContent.trim() === 'Profile') {
        nameEl.textContent = name;
      }
    };
    if (window.__qfUser) { apply(window.__qfUser); return; }
    fetch('/api/auth/me', { credentials: 'same-origin' })
      .then(function (r) {
        if (r.status === 401) { goToLogin(); return null; }
        return r.ok ? r.json() : null;
      })
      .then(function (d) { if (d && d.user) { window.__qfUser = d.user; apply(d.user); } })
      .catch(function () {});
  }

  function initTodoWorkspace() {
    if (!isMounted()) return;
    bindListenersOnce();
    hydrateTopbarUser();
    fetchTodos(false);
  }

  window.initTodoWorkspace = initTodoWorkspace;
  window.scheduleServerReminder = window.scheduleServerReminder || null;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTodoWorkspace);
  } else {
    initTodoWorkspace();
  }
})();
