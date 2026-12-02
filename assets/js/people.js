/* ==========================================================================
   People & Teams Controller (`assets/js/people.js`)
   Clean editorial UI + full Convex/SQLite two-way persistence:
   - Members (table, saved views, bulk actions, CSV export, rich profile drawer)
   - Teams (list, team drawer, drag-and-drop org chart, reporting-line tree)
   - Skills & capacity (skills matrix + pips, expert finder, team coverage gaps, 8-week outlook)
   - Leave (monthly calendar + public holidays, leave requests & approvals)
   - Roles & access (interactive permission matrix + custom roles)
   - Invitations (seat meter + plan upgrade, invitations, join requests)
   - Direct individual member creation + Open Org Chart on Canvas
   ========================================================================== */
(function () {
  'use strict';

  var PERMS = [
    ['boards_view', 'View boards'],
    ['boards_edit', 'Create and edit boards'],
    ['boards_delete', 'Delete boards'],
    ['crm', 'Use CRM'],
    ['docs', 'Generate documents'],
    ['members', 'Manage people and teams'],
    ['billing', 'Billing and plan'],
    ['settings', 'Workspace settings']
  ];
  var ALLP = PERMS.map(function (p) { return p[0]; });
  var STATUSES = [['available', 'Available'], ['busy', 'Busy'], ['away', 'Away']];
  var LV = ['', 'Beginner', 'Working', 'Expert'];
  var ZONES = [
    'Africa/Lusaka', 'Africa/Johannesburg', 'Africa/Nairobi', 'Africa/Lagos',
    'Europe/London', 'Europe/Berlin', 'Asia/Dubai', 'America/New_York', 'America/Los_Angeles', 'UTC'
  ];
  var ONB = [
    'Account and access set up',
    'Introduced to the team',
    'First board created',
    'Read the handbook and policies',
    '30-day goals agreed'
  ];
  var LEAVE_TYPES = ['Annual', 'Sick', 'Study', 'Unpaid', 'Other'];
  var TABS = [
    ['members', 'Members'],
    ['teams', 'Teams'],
    ['skills', 'Skills & capacity'],
    ['leave', 'Leave'],
    ['roles', 'Roles & access'],
    ['invites', 'Invitations']
  ];

  var $ = function (s) { return document.querySelector(s); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  };
  var uid = function () { return Math.random().toString(36).slice(2, 9); };
  var ini = function (n) {
    return String(n || '').trim().split(/\s+/).map(function (w) { return w[0] || ''; }).slice(0, 2).join('').toUpperCase() || '?';
  };
  var ymd = function (d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  var pd = function (s) { return new Date(String(s).slice(0, 10) + 'T00:00:00'); };
  var fdate = function (s) {
    if (!s) return '';
    var d = typeof s === 'number' ? new Date(s) : (String(s).length > 10 ? new Date(s) : pd(s));
    if (isNaN(d.getTime())) return String(s);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  var todayYmd = function () { return ymd(new Date()); };
  var addD = function (d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; };

  function toast(m) {
    var t = $('#ppl-toast');
    if (!t) return;
    t.textContent = m;
    t.classList.add('show');
    clearTimeout(t._t);
    t._t = setTimeout(function () { t.classList.remove('show'); }, 2800);
  }

  /* ---------- Holiday Calendar Engine ---------- */
  function easter(y) {
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    var f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    var h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    var l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    var mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(y, mo - 1, da);
  }
  function nthMon(y, m) {
    var d = new Date(y, m, 1);
    d.setDate(1 + ((8 - d.getDay()) % 7));
    return d;
  }
  var HC = {};
  function holidays(y) {
    if (HC[y]) return HC[y];
    var h = {}, add = function (d, n) { h[ymd(d)] = n; }, E = easter(y);
    add(new Date(y, 0, 1), "New Year's Day");
    add(new Date(y, 2, 8), "International Women's Day");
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
    add(new Date(y, 9, 18), 'National Day of Prayer');
    add(new Date(y, 9, 24), 'Independence Day');
    add(new Date(y, 11, 25), 'Christmas Day');
    HC[y] = h;
    return h;
  }
  var holName = function (s) { return holidays(+String(s).slice(0, 4))[s]; };
  function wdays(a, b) {
    var n = 0;
    for (var d = pd(a); ymd(d) <= b; d = addD(d, 1)) {
      if (d.getDay() !== 0 && d.getDay() !== 6 && !holName(ymd(d))) n++;
    }
    return n;
  }

  /* ---------- Role & State Normalization ---------- */
  function defRoles() {
    return [
      { name: 'Owner', perms: ALLP.slice(), locked: 1 },
      { name: 'Administrator', perms: ALLP.filter(function (p) { return p !== 'billing'; }) },
      { name: 'Manager', perms: ['boards_view', 'boards_edit', 'crm', 'docs', 'members'] },
      { name: 'Member', perms: ['boards_view', 'boards_edit', 'crm', 'docs'] },
      { name: 'Viewer', perms: ['boards_view'] }
    ];
  }

  function displayRoleName(rawRole) {
    var r = String(rawRole || 'Member').trim();
    var u = r.toUpperCase();
    if (u === 'OWNER') return 'Owner';
    if (u === 'ADMINISTRATOR' || u === 'ADMIN') return 'Administrator';
    if (u === 'MANAGER') return 'Manager';
    if (u === 'MEMBER') return 'Member';
    if (u === 'VIEWER' || u === 'GUEST') return 'Viewer';
    return r;
  }

  function backendRoleName(dispRole) {
    var u = String(dispRole || 'Member').trim().toUpperCase();
    if (['OWNER', 'ADMINISTRATOR', 'MANAGER', 'MEMBER', 'VIEWER', 'GUEST'].indexOf(u) !== -1) return u;
    return String(dispRole || 'Member').trim();
  }

  function mapStatusFromBackend(av) {
    var a = String(av || 'Available').toLowerCase();
    if (a === 'away') return 'away';
    if (a === 'busy' || a === 'focused' || a === 'in a meeting') return 'busy';
    return 'available';
  }

  function mapStatusToBackend(st) {
    if (st === 'busy') return 'Busy';
    if (st === 'away') return 'Away';
    return 'Available';
  }

  function normalizeSkillList(skillsObj, metaSkills) {
    if (Array.isArray(metaSkills) && metaSkills.length) {
      return metaSkills.map(function (k) {
        return typeof k === 'string'
          ? { n: k, l: 2 }
          : { n: String(k.n || '').trim(), l: Math.max(1, Math.min(3, Number(k.l) || 2)) };
      }).filter(function (k) { return Boolean(k.n); });
    }
    if (!skillsObj || typeof skillsObj !== 'object') return [];
    var flat = [].concat(
      skillsObj.technical || [],
      skillsObj.business || [],
      skillsObj.research || [],
      skillsObj.tools || [],
      skillsObj.certifications || []
    );
    var seen = new Set();
    var out = [];
    flat.forEach(function (item) {
      var name = typeof item === 'string' ? item.trim() : String((item && item.n) || '').trim();
      var level = (item && typeof item === 'object' && item.l) ? Number(item.l) : 2;
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        out.push({ n: name, l: Math.max(1, Math.min(3, level)) });
      }
    });
    return out;
  }

  /* ---------- Live Application State ---------- */
  var S = {
    loaded: false,
    needsOnboarding: false,
    convexSynced: false,
    orgName: 'QuantalFlow Workspace',
    planName: 'Starter Free',
    planId: 'free',
    seats: 5,
    plans: {},
    departments: [], // [{ id, name }]
    roles: defRoles(),
    teams: [],       // [{ id, name, deptId, dept, lead, description, needs }]
    members: [],     // [{ id, userId, name, email, title, role, deptId, dept, team, status, load, tasks, boards, skills, weeks, tz, hs, he, projects, notes, manager, onb, me }]
    invites: [],
    requests: [],
    leaves: [],
    log: [],
    views: []
  };

  function initialTabFromUrl() {
    try {
      var p = new URLSearchParams(window.location.search || '');
      var t = String(p.get('tab') || '').toLowerCase();
      if (TABS.some(function (x) { return x[0] === t; })) return t;
    } catch (_) {}
    return 'members';
  }

  var ui = {
    tab: initialTabFromUrl(),
    q: '',
    dept: '',
    team: '',
    status: '',
    view: '',
    sub: 'matrix',
    find: '',
    ex: '',
    tv: 'list',
    org: 'structure',
    sel: new Set(),
    addMode: 'direct',
    month: new Date().getFullYear() + '-' + String(new Date().getMonth() + 1).padStart(2, '0')
  };

  function syncUrlTab() {
    if (!window.history || !window.history.replaceState) return;
    var u = new URL(window.location.href);
    if (ui.tab === 'members') u.searchParams.delete('tab');
    else u.searchParams.set('tab', ui.tab);
    window.history.replaceState({ tab: ui.tab }, '', u.pathname + u.search);
  }

  /* ---------- Server / Convex Hydration & Persistence ---------- */
  function hydrateFromDirectoryResponse(d) {
    S.loaded = true;
    S.convexSynced = Boolean(d.convexSynced);
    if (d.needsOnboarding || !d.organization) {
      S.needsOnboarding = true;
      return;
    }
    S.needsOnboarding = false;
    var org = d.organization;
    S.orgName = org.name || 'Workspace';
    S.planId = org.plan || 'free';
    S.planName = (org.planDetails && org.planDetails.name) || org.plan || 'Starter Free';
    S.seats = Number(org.seatLimit) || 5;
    S.plans = d.plans || {};

    var pw = (org.settings && org.settings.peopleWorkspace) || {};
    S.roles = Array.isArray(pw.roles) && pw.roles.length ? pw.roles : defRoles();
    S.roles.forEach(function (r) { if (r.name === 'Owner') r.locked = 1; });
    S.leaves = Array.isArray(pw.leaves) ? pw.leaves : [];
    S.requests = Array.isArray(pw.joinRequests) ? pw.joinRequests : [];
    S.views = Array.isArray(pw.savedViews) ? pw.savedViews : [];
    S.log = Array.isArray(pw.log) ? pw.log : [];

    S.departments = (d.departments || []).map(function (dep) {
      return { id: dep.id, name: dep.name, description: dep.description || '' };
    });
    var dNameById = Object.fromEntries(S.departments.map(function (x) { return [x.id, x.name]; }));

    S.teams = (d.teams || []).map(function (t) {
      return {
        id: t.id,
        name: t.name,
        deptId: t.departmentId || '',
        dept: dNameById[t.departmentId] || 'Unassigned',
        lead: t.leadUserId ? String(t.leadUserId) : '',
        description: t.description || '',
        needs: Array.isArray(t.needs) ? t.needs.map(function (n) {
          return { n: String(n.n || '').trim(), l: Math.max(1, Math.min(3, Number(n.l) || 2)) };
        }).filter(function (n) { return Boolean(n.n); }) : []
      };
    });

    S.members = (d.members || []).map(function (m) {
      var meta = m.meta && typeof m.meta === 'object' ? m.meta : {};
      var baseLoad = Number.isFinite(Number(m.manualWorkload)) ? Number(m.manualWorkload) : (Number(m.workload) || 0);
      var weeks = Array.isArray(meta.weeks) && meta.weeks.length === 8
        ? meta.weeks.map(function (w) { return Number(w); })
        : Array(8).fill(baseLoad);
      var isMe = Number(m.userId) === Number(d.callerUserId);
      var onb = Array.isArray(meta.onb) && meta.onb.length === ONB.length
        ? meta.onb
        : ONB.map(function (txt) { return { t: txt, done: Boolean(isMe) }; });

      return {
        id: String(m.userId),
        userId: Number(m.userId),
        name: m.name || 'Member',
        email: m.email || '',
        avatarUrl: m.avatarUrl || '',
        title: m.jobTitle || '',
        role: displayRoleName(m.role),
        deptId: m.departmentId || '',
        dept: dNameById[m.departmentId] || (S.departments[0] ? S.departments[0].name : 'Operations'),
        team: m.teamId || '',
        status: mapStatusFromBackend(m.availability),
        load: weeks[0] === -1 ? 0 : weeks[0],
        tasks: (m.workSummary && m.workSummary.activeTasks) || 0,
        boards: (m.workSummary && m.workSummary.boardsCount) || 0,
        skills: normalizeSkillList(m.skills, meta.skillsLevels),
        weeks: weeks,
        tz: meta.tz || m.location || 'Africa/Lusaka',
        hs: meta.hs || '08:00',
        he: meta.he || '17:00',
        projects: Array.isArray(meta.projects) ? meta.projects : [],
        notes: Array.isArray(meta.notes) ? meta.notes : [],
        manager: meta.manager ? String(meta.manager) : '',
        onb: onb,
        me: isMe
      };
    });

    S.invites = (d.invitations || [])
      .filter(function (i) { return i.status === 'pending'; })
      .map(function (i) {
        return {
          id: i.id,
          email: i.email || 'Reusable invite link',
          role: displayRoleName(i.role),
          team: i.team_id || '',
          sent: ymd(new Date(Number(i.created_at) || Date.now())),
          expires: ymd(new Date(Number(i.expires_at) || (Date.now() + 7 * 86400000))),
          token: i.token
        };
      });
  }

  function loadDirectory() {
    return fetch('/api/orgs/current/directory', { credentials: 'same-origin' })
      .then(function (r) {
        if (r.status === 401) {
          window.location.href = '/login/?next=' + encodeURIComponent(window.location.pathname + window.location.search);
          return null;
        }
        return r.json();
      })
      .then(function (d) {
        if (!d || !d.ok) return;
        hydrateFromDirectoryResponse(d);
        render();
      })
      .catch(function () {});
  }

  function apiJson(url, method, body) {
    return fetch(url, {
      method: method || 'GET',
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (b) {
        if (!r.ok || b.ok === false) throw new Error(b.error || 'Request failed');
        return b;
      });
    });
  }

  function savePeopleState(patch) {
    var payload = Object.assign({ log: S.log }, patch || {});
    return apiJson('/api/orgs/current/people-state', 'PATCH', payload).catch(function (err) {
      toast(err.message || 'Could not sync workspace state');
    });
  }

  function persistMemberToBackend(m) {
    var deptObj = S.departments.find(function (d) { return d.name === m.dept; });
    var deptId = deptObj ? deptObj.id : (m.deptId || '');
    m.deptId = deptId;
    var flatNames = m.skills.map(function (k) { return k.n; });
    return apiJson('/api/orgs/current/members/' + encodeURIComponent(m.userId || m.id), 'PATCH', {
      name: m.name,
      email: m.email,
      jobTitle: m.title,
      role: backendRoleName(m.role),
      departmentId: deptId,
      teamId: m.team || '',
      availability: mapStatusToBackend(m.status),
      workload: m.weeks[0] === -1 ? 0 : m.weeks[0],
      location: m.tz,
      skills: { technical: flatNames, business: [], research: [], tools: [], certifications: [], interests: [] },
      meta: {
        skillsLevels: m.skills,
        weeks: m.weeks,
        tz: m.tz,
        hs: m.hs,
        he: m.he,
        projects: m.projects,
        notes: m.notes,
        manager: m.manager,
        onb: m.onb
      }
    });
  }

  function logEv(text, o) {
    S.log.unshift(Object.assign({ id: uid(), t: new Date().toISOString(), text: text }, o || {}));
    S.log = S.log.slice(0, 300);
  }

  /* ---------- Domain Helpers ---------- */
  var team = function (id) { return S.teams.find(function (t) { return t.id === id; }); };
  var mem = function (id) { return S.members.find(function (m) { return String(m.id) === String(id); }); };
  var me = function () { return S.members.find(function (m) { return m.me; }) || S.members[0]; };
  var roleOf = function (n) {
    return S.roles.find(function (r) { return r.name.toLowerCase() === String(n || '').toLowerCase(); });
  };
  var can = function (m, p) {
    if (!m) return false;
    var r = roleOf(m.role);
    return Boolean(r && r.perms.indexOf(p) !== -1);
  };
  var activeInv = function () {
    var today = todayYmd();
    return S.invites.filter(function (i) { return i.expires >= today; });
  };
  var seatsUsed = function () { return S.members.length + activeInv().length; };

  var mon0 = function () {
    var d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d;
  };
  var wlabels = function () {
    return Array.from({ length: 8 }, function (_, i) {
      return addD(mon0(), i * 7).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    });
  };
  var onLeave = function (mid, s) {
    return S.leaves.some(function (l) {
      return String(l.mid) === String(mid) && l.status === 'approved' && l.from <= s && s <= l.to;
    });
  };
  function leaveDays(mid, i) {
    var n = 0;
    for (var k = 0; k < 5; k++) {
      var d = addD(mon0(), i * 7 + k), s = ymd(d);
      if (!holName(s) && onLeave(mid, s)) n++;
    }
    return n;
  }
  var wkVal = function (m, i) {
    return (m.weeks[i] === -1 || leaveDays(m.id, i) >= 3) ? -1 : m.weeks[i];
  };
  var freeNow = function (m) {
    var v = wkVal(m, 0);
    return v === -1 ? 0 : Math.max(0, 100 - v);
  };
  var lvl = function (m, n) {
    var k = m.skills.find(function (x) { return x.n.toLowerCase() === String(n).toLowerCase(); });
    return k ? k.l : 0;
  };
  var pips = function (l) {
    return '<span class="ppl-pips" title="' + LV[l] + '" aria-label="' + LV[l] + '">' +
      [1, 2, 3].map(function (i) { return '<i class="' + (i <= l ? 'on' : '') + '"></i>'; }).join('') +
    '</span>';
  };
  var stat = function (s) {
    var found = STATUSES.find(function (x) { return x[0] === s; });
    return '<span class="ppl-dot ' + esc(s) + '"></span>' + esc(found ? found[1] : s);
  };
  var loadBar = function (v) {
    return '<div class="ppl-load"><div class="t"><i class="' + (v >= 80 ? 'hi' : '') + '" style="width:' + Math.min(Math.max(0, v), 100) + '%"></i></div><span>' + v + '%</span></div>';
  };
  var avgLoad = function (ms) {
    var a = ms.filter(function (m) { return wkVal(m, 0) !== -1; });
    return a.length ? Math.round(a.reduce(function (x, m) { return x + wkVal(m, 0); }, 0) / a.length) : 0;
  };
  var score = function (m) {
    return Math.min(100, m.skills.reduce(function (a, k) { return a + k.l * 8; }, 0) + m.projects.length * 6 + m.boards * 2);
  };
  var localTime = function (tz) {
    try { return new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz }); }
    catch (_) { return ''; }
  };

  /* ---------- Header, Facts & Tabs ---------- */
  function renderFactsAndTabs() {
    var subEl = $('#ppl-org-sub');
    if (subEl) {
      subEl.innerHTML = esc(S.orgName) +
        (S.convexSynced ? ' <span><i class="ppl-sync-dot"></i>Synced</span>' : '');
    }

    var avail = S.members.filter(function (m) { return m.status === 'available'; }).length;
    var pend = S.leaves.filter(function (l) { return l.status === 'pending'; }).length;
    var openTasks = S.members.reduce(function (a, m) { return a + (m.tasks || 0); }, 0);

    $('#ppl-facts').innerHTML =
      '<span><b>' + seatsUsed() + '</b> of ' + S.seats + ' seats used</span>' +
      '<span><b>' + S.teams.length + '</b> team' + (S.teams.length === 1 ? '' : 's') + '</span>' +
      '<span><b>' + avail + '</b> available now</span>' +
      '<span>Average load <b>' + avgLoad(S.members) + '%</b></span>' +
      '<span>Open tasks <b>' + openTasks + '</b></span>' +
      (pend ? '<span><b>' + pend + '</b> leave request' + (pend === 1 ? '' : 's') + ' waiting</span>' : '') +
      (S.requests.length ? '<span><b>' + S.requests.length + '</b> join request' + (S.requests.length === 1 ? '' : 's') + ' waiting</span>' : '');

    var counts = {
      members: S.members.length,
      teams: S.teams.length,
      skills: '',
      leave: pend || '',
      roles: S.roles.length,
      invites: activeInv().length + S.requests.length
    };

    $('#ppl-tabs').innerHTML = TABS.map(function (t) {
      return '<button type="button" role="tab" aria-selected="' + (ui.tab === t[0]) + '" class="' + (ui.tab === t[0] ? 'on' : '') + '" data-act="tab" data-t="' + t[0] + '">' +
        esc(t[1]) + (counts[t[0]] !== '' ? '<i>' + counts[t[0]] + '</i>' : '') +
      '</button>';
    }).join('');
  }

  /* ---------- No-Organisation Quick Setup ---------- */
  function renderOnboardingSetup() {
    $('#ppl-head-actions').style.display = 'none';
    $('#ppl-facts').innerHTML = '';
    $('#ppl-tabs').innerHTML = '';
    $('#ppl-org-sub').textContent = 'Create your workspace organisation to manage people & teams';
    $('#ppl-content').innerHTML =
      '<div style="max-width:460px;margin:32px auto;text-align:center">' +
        '<h2 style="font-size:16px;margin-bottom:6px">Set up your organisation</h2>' +
        '<p class="ppl-sumline">Name your workspace to start adding team members, skills, capacity plans, and leave.</p>' +
        '<form id="ppl-init-org-form" style="display:flex;gap:8px;justify-content:center">' +
          '<input id="ppl-init-org-name" placeholder="e.g. Data Quantals Solutions" style="flex:1" required />' +
          '<button type="submit" class="ppl-btn primary">Create workspace</button>' +
        '</form>' +
      '</div>';

    var f = $('#ppl-init-org-form');
    if (f) {
      f.onsubmit = function (e) {
        e.preventDefault();
        var n = ($('#ppl-init-org-name').value || '').trim();
        if (!n) return;
        apiJson('/api/orgs', 'POST', { name: n, orgType: 'Business' }).then(function () {
          $('#ppl-head-actions').style.display = '';
          loadDirectory();
        }).catch(function (err) { toast(err.message); });
      };
    }
  }

  /* ---------- Tab 1: Members ---------- */
  function filtered() {
    var q = ui.q.toLowerCase();
    return S.members.filter(function (m) {
      if (ui.dept && m.dept !== ui.dept) return false;
      if (ui.team) {
        if (ui.team === '-' ? Boolean(m.team) : m.team !== ui.team) return false;
      }
      if (ui.status && m.status !== ui.status) return false;
      if (q) {
        var hay = [
          m.name, m.email, m.title, m.role,
          (team(m.team) || {}).name || '',
          m.skills.map(function (k) { return k.n; }).join(' '),
          m.projects.join(' ')
        ].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function vMembers() {
    var rows = filtered();
    var selN = Array.from(ui.sel).filter(function (id) { return Boolean(mem(id)); }).length;
    var allOn = rows.length > 0 && rows.every(function (m) { return ui.sel.has(m.id); });

    return '<div class="ppl-bar">' +
        '<input type="search" id="ppl-q" placeholder="Search by name, email, role, team, skill or project" value="' + esc(ui.q) + '" aria-label="Search members">' +
        '<select data-f="dept" aria-label="Department"><option value="">All departments</option>' +
          S.departments.map(function (d) { return '<option value="' + esc(d.name) + '" ' + (ui.dept === d.name ? 'selected' : '') + '>' + esc(d.name) + '</option>'; }).join('') +
        '</select>' +
        '<select data-f="team" aria-label="Team"><option value="">All teams</option><option value="-" ' + (ui.team === '-' ? 'selected' : '') + '>Unassigned</option>' +
          S.teams.map(function (t) { return '<option value="' + esc(t.id) + '" ' + (ui.team === t.id ? 'selected' : '') + '>' + esc(t.name) + '</option>'; }).join('') +
        '</select>' +
        '<select data-f="status" aria-label="Status"><option value="">Any status</option>' +
          STATUSES.map(function (s) { return '<option value="' + s[0] + '" ' + (ui.status === s[0] ? 'selected' : '') + '>' + s[1] + '</option>'; }).join('') +
        '</select>' +
      '</div>' +

      '<div class="ppl-bar" style="margin-top:-8px">' +
        '<select data-f="view" aria-label="Saved views"><option value="">Saved views</option>' +
          S.views.map(function (v) { return '<option value="' + esc(v.id) + '" ' + (ui.view === v.id ? 'selected' : '') + '>' + esc(v.name) + '</option>'; }).join('') +
        '</select>' +
        '<button type="button" class="ppl-btn sm" data-act="save-view">Save current view</button>' +
        (ui.view ? '<button type="button" class="ppl-btn sm danger" data-act="del-view">Delete view</button>' : '') +
        '<span class="ppl-spacer"></span>' +
        '<span class="ppl-sumline" style="margin:0">' + rows.length + ' of ' + S.members.length + ' shown</span>' +
        '<button type="button" class="ppl-btn sm" data-act="export">Export CSV</button>' +
      '</div>' +

      (selN
        ? '<div class="ppl-bulk"><b>' + selN + ' selected</b>' +
            '<select data-bulk="team" aria-label="Move to team"><option value="">Move to team</option><option value="-">Unassigned</option>' +
              S.teams.map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(t.name) + '</option>'; }).join('') +
            '</select>' +
            '<select data-bulk="role" aria-label="Set role"><option value="">Set role</option>' +
              S.roles.filter(function (r) { return !r.locked; }).map(function (r) { return '<option value="' + esc(r.name) + '">' + esc(r.name) + '</option>'; }).join('') +
            '</select>' +
            '<select data-bulk="status" aria-label="Set status"><option value="">Set status</option>' +
              STATUSES.map(function (s) { return '<option value="' + s[0] + '">' + s[1] + '</option>'; }).join('') +
            '</select>' +
            '<button type="button" class="ppl-btn sm danger" data-act="bulk-remove">Remove</button>' +
            '<span class="ppl-spacer"></span>' +
            '<button type="button" class="ppl-btn sm" data-act="clear-sel">Clear selection</button>' +
          '</div>'
        : '') +

      (rows.length
        ? '<table><thead><tr>' +
            '<th class="ppl-chkc"><input type="checkbox" data-selall ' + (allOn ? 'checked' : '') + ' aria-label="Select all shown"></th>' +
            '<th>Name</th><th>Role</th><th>Department</th><th>Team</th><th>Status</th><th>Workload</th><th>Boards</th>' +
          '</tr></thead><tbody>' +
            rows.map(function (m) {
              var wv = wkVal(m, 0);
              return '<tr data-act="open" data-id="' + esc(m.id) + '" tabindex="0">' +
                '<td class="ppl-chkc"><input type="checkbox" data-sel="' + esc(m.id) + '" ' + (ui.sel.has(m.id) ? 'checked' : '') + ' aria-label="Select ' + esc(m.name) + '"></td>' +
                '<td><div class="ppl-who"><span class="ppl-avatar">' + (m.avatarUrl ? '<img src="' + esc(m.avatarUrl) + '" alt="">' : esc(ini(m.name))) + '</span>' +
                  '<div><b>' + esc(m.name) + (m.me ? '<span class="ppl-you">You</span>' : '') + '</b><small>' + esc(m.email || m.title || 'No email on file') + '</small></div></div></td>' +
                '<td class="ppl-role">' + esc(m.role) + '</td>' +
                '<td>' + esc(m.dept || 'Unassigned') + '</td>' +
                '<td>' + esc((team(m.team) || {}).name || 'Unassigned') + '</td>' +
                '<td>' + stat(m.status) + '</td>' +
                '<td>' + (wv === -1 ? '<span class="ppl-cell leave">Leave</span>' : loadBar(wv)) + '</td>' +
                '<td class="ppl-muted">' + m.boards + '</td>' +
              '</tr>';
            }).join('') +
          '</tbody></table>'
        : '<div class="ppl-empty">No members match these filters.</div>');
  }

  /* ---------- Tab 2: Teams & Org Chart ---------- */
  function vTeams() {
    var sw = '<div class="ppl-sub">' +
      '<button type="button" class="' + (ui.tv === 'list' ? 'on' : '') + '" data-act="tv" data-v="list">List</button>' +
      '<button type="button" class="' + (ui.tv === 'org' ? 'on' : '') + '" data-act="tv" data-v="org">Org chart</button>' +
    '</div>';
    if (ui.tv === 'org') return sw + vOrg();

    var deptList = S.departments.map(function (d) { return esc(d.name); }).join(', ') || 'None yet';
    var tableHtml = S.teams.length
      ? '<table><thead><tr><th>Team</th><th>Department</th><th>Lead</th><th>Members</th><th>Average load</th><th></th></tr></thead><tbody>' +
          S.teams.map(function (t) {
            var ms = S.members.filter(function (m) { return m.team === t.id; });
            var lead = mem(t.lead);
            return '<tr data-act="open-team" data-id="' + esc(t.id) + '" tabindex="0">' +
              '<td><b>' + esc(t.name) + '</b></td>' +
              '<td>' + esc(t.dept) + '</td>' +
              '<td>' + (lead ? esc(lead.name) : '<span class="ppl-muted">None</span>') + '</td>' +
              '<td>' + ms.length + '</td>' +
              '<td>' + loadBar(avgLoad(ms)) + '</td>' +
              '<td class="ppl-muted" style="text-align:right">Details</td>' +
            '</tr>';
          }).join('') +
        '</tbody></table>'
      : '<div class="ppl-empty">No teams yet. Use New team to create one.</div>';

    return sw + tableHtml +
      '<p class="ppl-sumline" style="margin-top:12px">Departments: ' + deptList + '. <a href="#" data-act="add-dept" style="color:var(--ppl-blue)">Add department</a></p>';
  }

  var chip = function (m) {
    return '<span class="ppl-chip" draggable="true" data-drag="' + esc(m.id) + '" data-act="open" data-id="' + esc(m.id) + '">' +
      '<span class="ppl-avatar">' + esc(ini(m.name)) + '</span>' + esc(m.name) +
    '</span>';
  };

  function vOrg() {
    var tg = '<div class="ppl-sub" style="margin-top:-8px">' +
      '<button type="button" class="' + (ui.org === 'structure' ? 'on' : '') + '" data-act="orgmode" data-v="structure">By department and team</button>' +
      '<button type="button" class="' + (ui.org === 'reporting' ? 'on' : '') + '" data-act="orgmode" data-v="reporting">By reporting line</button>' +
    '</div>';

    if (ui.org === 'reporting') {
      var kids = function (id) { return S.members.filter(function (m) { return m.manager === id && m.id !== id; }); };
      var roots = S.members.filter(function (m) { return !m.manager || !mem(m.manager); });
      var renderNode = function (m, seen) {
        var nextSeen = new Set(seen);
        nextSeen.add(m.id);
        var ch = seen.has(m.id) ? [] : kids(m.id);
        return '<li><span class="ppl-nodec" data-act="open" data-id="' + esc(m.id) + '">' +
          '<span class="ppl-avatar">' + esc(ini(m.name)) + '</span>' +
          '<span><b>' + esc(m.name) + '</b><br><small>' + esc(m.title || m.role) + '</small></span>' +
        '</span>' + (ch.length ? '<ul>' + ch.map(function (c) { return renderNode(c, nextSeen); }).join('') + '</ul>' : '') + '</li>';
      };
      return tg +
        '<p class="ppl-sumline">Set each person\'s manager in their profile. People with no manager appear at the top.</p>' +
        '<ul class="ppl-tree">' + roots.map(function (m) { return renderNode(m, new Set()); }).join('') + '</ul>';
    }

    var un = S.members.filter(function (m) { return !team(m.team); });
    var deptBoxes = S.departments.map(function (d) {
      var ts = S.teams.filter(function (t) { return t.deptId === d.id || t.dept === d.name; });
      if (!ts.length) return '';
      return '<div class="ppl-dept"><b><span>' + esc(d.name) + '</span></b>' +
        ts.map(function (t) {
          var tMems = S.members.filter(function (m) { return m.team === t.id; });
          return '<div class="ppl-tbox" data-drop="' + esc(t.id) + '">' +
            '<h5><span>' + esc(t.name) + '</span><span class="ppl-muted">' + tMems.length + '</span></h5>' +
            (tMems.map(chip).join('') || '<span class="ppl-muted" style="font-size:var(--ppl-fs-s)">Drop people here</span>') +
          '</div>';
        }).join('') +
      '</div>';
    }).join('');

    var ungroupedTeams = S.teams.filter(function (t) {
      return !S.departments.some(function (d) { return d.id === t.deptId || d.name === t.dept; });
    });
    var ungroupedBox = ungroupedTeams.length
      ? '<div class="ppl-dept"><b><span>Teams</span></b>' +
          ungroupedTeams.map(function (t) {
            var tMems = S.members.filter(function (m) { return m.team === t.id; });
            return '<div class="ppl-tbox" data-drop="' + esc(t.id) + '">' +
              '<h5><span>' + esc(t.name) + '</span><span class="ppl-muted">' + tMems.length + '</span></h5>' +
              (tMems.map(chip).join('') || '<span class="ppl-muted" style="font-size:var(--ppl-fs-s)">Drop people here</span>') +
            '</div>';
          }).join('') +
        '</div>'
      : '';

    return tg +
      '<p class="ppl-sumline">Drag a person onto another team to move them. Select a person to open their profile.</p>' +
      '<div class="ppl-orgwrap">' +
        deptBoxes + ungroupedBox +
        '<div class="ppl-dept"><b><span>Unassigned</span></b>' +
          '<div class="ppl-tbox" data-drop="-">' +
            (un.map(chip).join('') || '<span class="ppl-muted" style="font-size:var(--ppl-fs-s)">Everyone has a team</span>') +
          '</div>' +
        '</div>' +
      '</div>';
  }

  /* ---------- Tab 3: Skills & Capacity ---------- */
  function vSkills() {
    var subs = [
      ['matrix', 'Skills matrix'],
      ['experts', 'Find an expert'],
      ['gaps', 'Team coverage'],
      ['outlook', 'Capacity outlook']
    ];
    return '<div class="ppl-sub" role="tablist">' +
      subs.map(function (x) {
        return '<button type="button" class="' + (ui.sub === x[0] ? 'on' : '') + '" data-act="sub" data-s="' + x[0] + '">' + x[1] + '</button>';
      }).join('') +
    '</div>' + ({ matrix: sMatrix, experts: sExperts, gaps: sGaps, outlook: sOutlook })[ui.sub]();
  }

  function sMatrix() {
    var names = Array.from(new Set(S.members.flatMap(function (m) {
      return m.skills.map(function (k) { return k.n; });
    }))).sort(function (a, b) { return a.localeCompare(b); });

    var q = ui.find.trim().toLowerCase();
    var found = '';
    if (q) {
      var hits = [];
      S.members.forEach(function (m) {
        m.skills.forEach(function (k) {
          if (k.n.toLowerCase().indexOf(q) !== -1) hits.push({ m: m, k: k });
        });
      });
      hits.sort(function (a, b) { return (b.k.l - a.k.l) || (freeNow(b.m) - freeNow(a.m)); });
      found = '<h3 class="ppl-h">People with "' + esc(ui.find.trim()) + '"</h3>' +
        (hits.length
          ? '<table><thead><tr><th>Name</th><th>Skill</th><th>Level</th><th>Free this week</th><th>Status</th></tr></thead><tbody>' +
              hits.map(function (h) {
                return '<tr data-act="open" data-id="' + esc(h.m.id) + '" tabindex="0">' +
                  '<td><b>' + esc(h.m.name) + '</b></td>' +
                  '<td>' + esc(h.k.n) + '</td>' +
                  '<td>' + pips(h.k.l) + ' <span class="ppl-muted">' + LV[h.k.l] + '</span></td>' +
                  '<td>' + freeNow(h.m) + '%</td>' +
                  '<td>' + stat(h.m.status) + '</td>' +
                '</tr>';
              }).join('') +
            '</tbody></table>'
          : '<p class="ppl-muted">Nobody has this skill recorded.</p>');
    }

    return '<div class="ppl-bar">' +
        '<input type="search" id="ppl-fs" placeholder="Find a skill, for example Strategy" value="' + esc(ui.find) + '" aria-label="Find a skill" style="max-width:340px">' +
        '<span class="ppl-sumline" style="margin:0">Ordered by level, then free capacity this week.</span>' +
      '</div>' +
      found +
      '<h3 class="ppl-h">Skills matrix</h3>' +
      (names.length
        ? '<div class="ppl-wrapx"><table class="ppl-grid"><thead><tr><th>Name</th>' +
            names.map(function (n) { return '<th>' + esc(n) + '</th>'; }).join('') +
          '</tr></thead><tbody>' +
            S.members.map(function (m) {
              return '<tr data-act="open" data-id="' + esc(m.id) + '" tabindex="0"><td><b>' + esc(m.name) + '</b></td>' +
                names.map(function (n) {
                  var l = lvl(m, n);
                  return '<td>' + (l ? pips(l) : '<span class="ppl-muted">-</span>') + '</td>';
                }).join('') +
              '</tr>';
            }).join('') +
          '</tbody></table></div>' +
          '<p class="ppl-sumline" style="margin-top:8px">Three segments mean Expert, two Working, one Beginner.</p>'
        : '<div class="ppl-empty">No skills recorded yet. Select a person and add their skills.</div>');
  }

  function sExperts() {
    var toks = ui.ex.toLowerCase().split(/[\s,]+/).filter(Boolean);
    var rows = S.members.map(function (m) {
      var hit = 0, why = [];
      toks.forEach(function (t) {
        m.skills.forEach(function (k) {
          if (k.n.toLowerCase().indexOf(t) !== -1) { hit += k.l * 10; why.push(k.n); }
        });
        m.projects.forEach(function (p) {
          if (p.toLowerCase().indexOf(t) !== -1) { hit += 6; why.push(p); }
        });
        if ((m.title || '').toLowerCase().indexOf(t) !== -1) hit += 4;
      });
      return { m: m, hit: hit, why: Array.from(new Set(why)) };
    });
    if (toks.length) rows = rows.filter(function (r) { return r.hit > 0; });
    rows.sort(function (a, b) { return (b.hit - a.hit) || (score(b.m) - score(a.m)); });

    return '<div class="ppl-bar">' +
        '<input type="search" id="ppl-ex" placeholder="Who knows about... for example mobile payments or Strategy" value="' + esc(ui.ex) + '" aria-label="Find an expert" style="max-width:420px">' +
      '</div>' +
      (rows.length
        ? '<table><thead><tr><th>Name</th><th>Matches</th><th>Skills</th><th>Projects</th><th>Knowledge score</th><th>Free this week</th></tr></thead><tbody>' +
            rows.map(function (r) {
              return '<tr data-act="open" data-id="' + esc(r.m.id) + '" tabindex="0">' +
                '<td><div class="ppl-who"><span class="ppl-avatar">' + esc(ini(r.m.name)) + '</span><div><b>' + esc(r.m.name) + '</b><small>' + esc(r.m.title || r.m.role) + '</small></div></div></td>' +
                '<td>' + (r.why.length ? r.why.map(function (w) { return '<span class="ppl-tag">' + esc(w) + '</span>'; }).join('') : '<span class="ppl-muted">All people</span>') + '</td>' +
                '<td>' + (r.m.skills.map(function (k) { return '<span class="ppl-tag">' + esc(k.n) + ' ' + (k.l === 3 ? '(E)' : k.l === 2 ? '(W)' : '(B)') + '</span>'; }).join('') || '<span class="ppl-muted">None</span>') + '</td>' +
                '<td class="ppl-muted">' + (r.m.projects.map(esc).join(', ') || 'None') + '</td>' +
                '<td class="ppl-score">' + score(r.m) + '</td>' +
                '<td>' + freeNow(r.m) + '%</td>' +
              '</tr>';
            }).join('') +
          '</tbody></table>'
        : '<div class="ppl-empty">Nobody matches. Add skills and projects to member profiles to make them searchable.</div>') +
      '<p class="ppl-sumline" style="margin-top:8px">The score uses recorded skill levels, projects, and active boards (E expert, W working, B beginner).</p>';
  }

  function sGaps() {
    if (!S.teams.length) return '<div class="ppl-empty">Create a team first, then list the skills it needs.</div>';
    var withNeeds = S.teams.filter(function (t) { return t.needs && t.needs.length; });
    var rows = [], gaps = 0, single = 0;

    withNeeds.forEach(function (t) {
      var tm = S.members.filter(function (m) { return m.team === t.id; });
      t.needs.forEach(function (nd) {
        var have = tm.filter(function (m) { return lvl(m, nd.n) >= nd.l; });
        var others = S.members.filter(function (m) { return m.team !== t.id && lvl(m, nd.n) >= nd.l; });
        var st = have.length === 0 ? 'gap' : have.length === 1 ? 'one' : 'ok';
        if (st === 'gap') gaps++;
        if (st === 'one') single++;
        rows.push(
          '<tr class="is-static">' +
            '<td><b>' + esc(t.name) + '</b></td>' +
            '<td>' + esc(nd.n) + '</td>' +
            '<td>' + LV[nd.l] + ' or above</td>' +
            '<td>' + (have.length ? have.map(function (m) { return esc(m.name); }).join(', ') : '<span class="ppl-muted">Nobody</span>') + '</td>' +
            '<td class="ppl-st-' + st + '">' + (st === 'gap' ? 'Gap' : st === 'one' ? 'Single person' : 'Covered') + '</td>' +
            '<td class="ppl-muted">' + (st === 'ok' ? '' : (others.length ? 'Elsewhere: ' + others.map(function (m) { return esc(m.name); }).join(', ') : 'Nobody in the organisation')) + '</td>' +
            '<td style="text-align:right">' + (st === 'ok' ? '' : '<button type="button" class="ppl-btn sm" data-act="train" data-s="' + esc(nd.n) + '">Find training</button>') + '</td>' +
          '</tr>'
        );
      });
    });

    var without = S.teams.filter(function (t) { return !t.needs || !t.needs.length; });
    return (withNeeds.length
      ? '<p class="ppl-sumline"><b style="color:var(--ppl-text)">' + gaps + '</b> gap' + (gaps === 1 ? '' : 's') + ' and <b style="color:var(--ppl-text)">' + single + '</b> skill' + (single === 1 ? '' : 's') + ' held by one person only.</p>' +
        '<div class="ppl-wrapx"><table><thead><tr><th>Team</th><th>Required skill</th><th>Minimum level</th><th>Covered by</th><th>Status</th><th>Other people with this skill</th><th></th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div>'
      : '<div class="ppl-empty">No team has listed the skills it needs yet.</div>') +
      (without.length
        ? '<h3 class="ppl-h">Teams without required skills</h3><table><tbody>' +
            without.map(function (t) {
              return '<tr class="is-static"><td><b>' + esc(t.name) + '</b></td><td class="ppl-muted">No required skills set</td><td style="text-align:right"><button type="button" class="ppl-btn sm" data-act="edit-team" data-id="' + esc(t.id) + '">Set required skills</button></td></tr>';
            }).join('') +
          '</tbody></table>'
        : '');
  }

  function sOutlook() {
    var wl = wlabels(), ms = S.members;
    if (!ms.length) return '<div class="ppl-empty">No members yet.</div>';
    var cls = function (v) { return v === -1 ? 'leave' : v >= 85 ? 'hi' : v >= 60 ? 'mid' : ''; };
    var over = [];
    ms.forEach(function (m) {
      m.weeks.forEach(function (_, i) {
        var v = wkVal(m, i);
        if (v >= 85) over.push({ m: m, i: i, v: v });
      });
    });

    var warn = over.length
      ? '<div class="ppl-note"><b>Overload ahead.</b> ' +
          over.slice(0, 4).map(function (o) {
            var best = ms.filter(function (x) { return x.id !== o.m.id && wkVal(x, o.i) !== -1; })
              .sort(function (a, b) { return wkVal(a, o.i) - wkVal(b, o.i); })[0];
            return esc(o.m.name) + ' is at ' + o.v + '% in the week of ' + wl[o.i] +
              (best ? ' (' + esc(best.name) + ' has the most room at ' + (100 - wkVal(best, o.i)) + '% free)' : '') + '.';
          }).join(' ') +
          (over.length > 4 ? ' ' + (over.length - 4) + ' more.' : '') +
        '</div>'
      : '';

    var avg = function (i) {
      var a = ms.filter(function (m) { return wkVal(m, i) !== -1; });
      return a.length ? Math.round(a.reduce(function (x, m) { return x + wkVal(m, i); }, 0) / a.length) : null;
    };

    return warn +
      '<p class="ppl-sumline">Planned workload by week. Approved leave of three or more working days marks the week as leave automatically. Select a person to edit their plan.</p>' +
      '<div class="ppl-wrapx"><table class="ppl-grid"><thead><tr><th>Name</th>' +
        wl.map(function (w, i) { return '<th>' + (i === 0 ? 'This week' : w) + '</th>'; }).join('') +
      '</tr></thead><tbody>' +
        ms.map(function (m) {
          return '<tr data-act="open" data-id="' + esc(m.id) + '" tabindex="0"><td><b>' + esc(m.name) + '</b></td>' +
            m.weeks.map(function (_, i) {
              var v = wkVal(m, i);
              return '<td><span class="ppl-cell ' + cls(v) + '">' + (v === -1 ? 'Leave' : v + '%') + '</span></td>';
            }).join('') +
          '</tr>';
        }).join('') +
      '</tbody><tfoot><tr><td class="ppl-muted" style="padding:8px 10px;border-top:1px solid var(--ppl-line)">Team average</td>' +
        wl.map(function (_, i) {
          var a = avg(i);
          return '<td class="ppl-muted" style="border-top:1px solid var(--ppl-line)">' + (a === null ? '-' : a + '%') + '</td>';
        }).join('') +
      '</tr></tfoot></table></div>' +
      '<p class="ppl-sumline" style="margin-top:8px">Amber is 85% or more. Blue is 60% to 84%.</p>';
  }

  /* ---------- Tab 4: Leave ---------- */
  function vLeave() {
    var parts = ui.month.split('-').map(Number);
    var Y = parts[0], M = parts[1];
    var days = new Date(Y, M, 0).getDate();
    var mname = new Date(Y, M - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    var ds = Array.from({ length: days }, function (_, i) {
      var d = new Date(Y, M - 1, i + 1);
      var s = ymd(d);
      return { n: i + 1, s: s, we: d.getDay() === 0 || d.getDay() === 6, h: holName(s) };
    });
    var lv = S.leaves.slice().sort(function (a, b) { return String(b.from).localeCompare(String(a.from)); });
    var mhol = ds.filter(function (d) { return Boolean(d.h); });
    var canApprove = can(me(), 'members');

    return '<div class="ppl-bar">' +
        '<button type="button" class="ppl-btn sm" data-act="mprev" aria-label="Previous month">&lsaquo;</button>' +
        '<b style="min-width:130px;text-align:center">' + mname + '</b>' +
        '<button type="button" class="ppl-btn sm" data-act="mnext" aria-label="Next month">&rsaquo;</button>' +
        '<span class="ppl-spacer"></span>' +
        '<button type="button" class="ppl-btn primary sm" data-act="req-leave">Request leave</button>' +
      '</div>' +
      '<div class="ppl-wrapx"><table class="ppl-cal"><thead><tr><th>Name</th>' +
        ds.map(function (d) {
          return '<th class="' + (d.we ? 'we ' : '') + (d.h ? 'ho' : '') + '" title="' + esc(d.h || '') + '">' + d.n + '</th>';
        }).join('') +
      '</tr></thead><tbody>' +
        S.members.map(function (m) {
          return '<tr><td>' + esc(m.name) + '</td>' +
            ds.map(function (d) {
              var l = S.leaves.find(function (x) {
                return String(x.mid) === String(m.id) && x.status !== 'rejected' && x.from <= d.s && d.s <= x.to;
              });
              var cellCls = (d.we ? 'we ' : '') + (d.h ? 'ho ' : '') + (l && !d.we && !d.h ? (l.status === 'approved' ? 'lv' : 'lp') : '');
              return '<td class="' + cellCls.trim() + '"' + (l ? ' title="' + esc(l.type) + ' leave, ' + esc(l.status) + '"' : '') + '></td>';
            }).join('') +
          '</tr>';
        }).join('') +
      '</tbody></table></div>' +
      '<p class="ppl-sumline" style="margin-top:8px">Dark is approved leave, hatched is waiting for approval, amber is a public holiday, grey is a weekend.' +
        (mhol.length ? ' This month: ' + mhol.map(function (d) { return d.n + ' ' + esc(d.h); }).join(', ') + '.' : '') +
      '</p>' +
      '<h3 class="ppl-h">Leave requests</h3>' +
      (lv.length
        ? '<table><thead><tr><th>Name</th><th>Type</th><th>From</th><th>To</th><th>Working days</th><th>Status</th><th></th></tr></thead><tbody>' +
            lv.map(function (l) {
              var m = mem(l.mid);
              var stCls = l.status === 'approved' ? 'ppl-st-ok' : l.status === 'rejected' ? 'ppl-st-gap' : 'ppl-st-one';
              return '<tr class="is-static">' +
                '<td><b>' + (m ? esc(m.name) : 'Removed member') + '</b></td>' +
                '<td>' + esc(l.type) + '</td>' +
                '<td>' + fdate(l.from) + '</td>' +
                '<td>' + fdate(l.to) + '</td>' +
                '<td>' + wdays(l.from, l.to) + '</td>' +
                '<td class="' + stCls + '">' + esc(l.status.charAt(0).toUpperCase() + l.status.slice(1)) + '</td>' +
                '<td style="text-align:right;white-space:nowrap">' +
                  (l.status === 'pending' && canApprove
                    ? '<button type="button" class="ppl-btn sm" data-act="leave-ok" data-id="' + esc(l.id) + '">Approve</button> ' +
                      '<button type="button" class="ppl-btn sm" data-act="leave-no" data-id="' + esc(l.id) + '">Reject</button> '
                    : '') +
                  '<button type="button" class="ppl-btn sm danger" data-act="leave-del" data-id="' + esc(l.id) + '">Delete</button>' +
                '</td>' +
              '</tr>';
            }).join('') +
          '</tbody></table>'
        : '<div class="ppl-empty">No leave requests yet.</div>');
  }

  /* ---------- Tab 5: Roles & Access ---------- */
  function vRoles() {
    var canEditRoles = can(me(), 'settings') || can(me(), 'members');
    return '<p class="ppl-sumline">What each role can do. Owner always has every permission. Changes apply to everyone holding the role.</p>' +
      '<div class="ppl-wrapx"><table class="ppl-perm"><thead><tr><th>Role</th>' +
        PERMS.map(function (p) { return '<th>' + p[1] + '</th>'; }).join('') +
      '<th>Members</th><th></th></tr></thead><tbody>' +
        S.roles.map(function (r) {
          var cnt = S.members.filter(function (m) { return m.role.toLowerCase() === r.name.toLowerCase(); }).length;
          var isStd = ['Owner', 'Administrator', 'Manager', 'Member', 'Viewer'].indexOf(r.name) !== -1;
          return '<tr class="is-static"><td><b>' + esc(r.name) + '</b></td>' +
            PERMS.map(function (p) {
              return '<td><input type="checkbox" data-perm="' + p[0] + '" data-role="' + esc(r.name) + '" ' +
                (r.perms.indexOf(p[0]) !== -1 ? 'checked' : '') + ' ' +
                (r.locked || !canEditRoles ? 'disabled' : '') + ' aria-label="' + esc(r.name) + ': ' + p[1] + '"></td>';
            }).join('') +
            '<td>' + cnt + '</td>' +
            '<td>' + (isStd || !canEditRoles ? '' : '<button type="button" class="ppl-btn sm danger" data-act="del-role" data-r="' + esc(r.name) + '">Delete</button>') + '</td>' +
          '</tr>';
        }).join('') +
      '</tbody></table></div>' +
      (canEditRoles
        ? '<div class="ppl-bar" style="margin-top:16px">' +
            '<input id="ppl-newrole" placeholder="New role name, for example Finance officer" style="min-width:280px" aria-label="New role name">' +
            '<button type="button" class="ppl-btn" data-act="add-role">Add role</button>' +
          '</div>'
        : '');
  }

  /* ---------- Tab 6: Invitations & Join Requests ---------- */
  function daysLeft(i) {
    return Math.round((pd(i.expires) - pd(todayYmd())) / 86400000);
  }

  function vInvites() {
    var used = seatsUsed();
    return '<div class="ppl-seat">' +
        '<div><b>' + used + ' of ' + S.seats + ' seats in use</b><div class="ppl-sumline" style="margin:0">' + esc(S.planName) + ' plan. Pending invitations hold a seat until they expire.</div></div>' +
        '<div class="t" aria-hidden="true"><i class="' + (used >= S.seats ? 'full' : '') + '" style="width:' + Math.min(100, (used / Math.max(1, S.seats)) * 100) + '%"></i></div>' +
        '<button type="button" class="ppl-btn sm" data-act="upgrade">Upgrade plan</button>' +
      '</div>' +

      '<div class="ppl-bar">' +
        '<h3 style="font-size:16.5px;margin:0">Invitations</h3>' +
        '<span class="ppl-spacer"></span>' +
        '<button type="button" class="ppl-btn primary sm" data-act="invite-modal">Invite someone</button>' +
      '</div>' +

      (S.invites.length
        ? '<table><thead><tr><th>Email</th><th>Role</th><th>Sent</th><th>Expires</th><th></th></tr></thead><tbody>' +
            S.invites.map(function (i) {
              var d = daysLeft(i);
              var expCls = d < 0 ? 'ppl-st-gap' : d <= 2 ? 'ppl-st-one' : 'ppl-muted';
              var expTxt = d < 0 ? 'Expired' : d === 0 ? 'Today' : 'In ' + d + ' day' + (d === 1 ? '' : 's');
              return '<tr class="is-static">' +
                '<td>' + esc(i.email) + '</td>' +
                '<td>' + esc(i.role) + '</td>' +
                '<td class="ppl-muted">' + fdate(i.sent) + '</td>' +
                '<td class="' + expCls + '">' + expTxt + '</td>' +
                '<td style="text-align:right;white-space:nowrap">' +
                  '<button type="button" class="ppl-btn sm" data-act="copy-link" data-id="' + esc(i.id) + '">Copy link</button> ' +
                  '<button type="button" class="ppl-btn sm" data-act="resend" data-id="' + esc(i.id) + '">' + (d < 0 ? 'Renew' : 'Resend') + '</button> ' +
                  '<button type="button" class="ppl-btn sm danger" data-act="revoke" data-id="' + esc(i.id) + '">Revoke</button>' +
                '</td>' +
              '</tr>';
            }).join('') +
          '</tbody></table>'
        : '<div class="ppl-empty" style="padding:24px 0">No invitations yet.</div>') +

      '<div class="ppl-bar" style="margin-top:28px">' +
        '<h3 style="font-size:16.5px;margin:0">Join requests</h3>' +
        '<span class="ppl-spacer"></span>' +
        '<button type="button" class="ppl-btn sm" data-act="add-join-req">Record join request</button>' +
      '</div>' +
      (S.requests.length
        ? '<table><thead><tr><th>Name</th><th>Email</th><th>Requested</th><th></th></tr></thead><tbody>' +
            S.requests.map(function (r) {
              return '<tr class="is-static">' +
                '<td><b>' + esc(r.name || 'Not given') + '</b></td>' +
                '<td>' + esc(r.email) + '</td>' +
                '<td class="ppl-muted">' + fdate(r.date) + '</td>' +
                '<td style="text-align:right">' +
                  '<button type="button" class="ppl-btn sm" data-act="req-ok" data-id="' + esc(r.id) + '">Approve</button> ' +
                  '<button type="button" class="ppl-btn sm" data-act="req-no" data-id="' + esc(r.id) + '">Reject</button>' +
                '</td>' +
              '</tr>';
            }).join('') +
          '</tbody></table>'
        : '<p class="ppl-muted">Requests appear here when someone asks to join your workspace. Approving one adds them as a member.</p>');
  }

  function render() {
    if (!S.loaded) return;
    if (S.needsOnboarding) {
      renderOnboardingSetup();
      return;
    }
    renderFactsAndTabs();
    var viewFn = ({
      members: vMembers,
      teams: vTeams,
      skills: vSkills,
      leave: vLeave,
      roles: vRoles,
      invites: vInvites
    })[ui.tab] || vMembers;

    $('#ppl-content').innerHTML = viewFn();
    if (ui._focus) {
      var inp = $(ui._focus);
      if (inp) {
        inp.focus();
        try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (_) {}
      }
      ui._focus = 0;
    }
  }

  /* ---------- Drawer & Modal Helpers ---------- */
  function openDrawer(html) {
    var drw = $('#ppl-drawer');
    drw.innerHTML = html;
    drw.classList.add('show');
    $('#ppl-scrim').classList.add('show');
    var b = drw.querySelector('.body');
    if (b) b.scrollTop = 0;
  }

  function closeDrawer() {
    $('#ppl-drawer').classList.remove('show');
    if (!$('#ppl-modal').classList.contains('show')) $('#ppl-scrim').classList.remove('show');
  }

  function openModal(html) {
    $('#ppl-mbox').innerHTML = html;
    $('#ppl-modal').classList.add('show');
    $('#ppl-scrim').classList.add('show');
    var f = $('#ppl-mbox input:not([type="hidden"]), #ppl-mbox select');
    if (f) setTimeout(function () { f.focus(); }, 15);
  }

  function closeModal() {
    $('#ppl-modal').classList.remove('show');
    if (!$('#ppl-drawer').classList.contains('show')) $('#ppl-scrim').classList.remove('show');
  }

  var opt = function (arr, v) {
    return arr.map(function (a) {
      var k = Array.isArray(a) ? a[0] : a;
      var l = Array.isArray(a) ? a[1] : a;
      return '<option value="' + esc(k) + '" ' + (String(k) === String(v) ? 'selected' : '') + '>' + esc(l) + '</option>';
    }).join('');
  };

  var srow = function (k) {
    k = k || { n: '', l: 2 };
    return '<div class="ppl-srow">' +
      '<input class="sn" placeholder="Skill" value="' + esc(k.n) + '" aria-label="Skill name">' +
      '<select class="sl" aria-label="Level">' +
        [1, 2, 3].map(function (i) { return '<option value="' + i + '" ' + (Number(k.l) === i ? 'selected' : '') + '>' + LV[i] + '</option>'; }).join('') +
      '</select>' +
      '<button type="button" class="ppl-x" data-act="del-row" aria-label="Remove skill">&times;</button>' +
    '</div>';
  };

  var readRows = function (el) {
    if (!el) return [];
    var seen = new Set();
    return Array.from(el.querySelectorAll('.ppl-srow')).map(function (r) {
      return { n: r.querySelector('.sn').value.trim(), l: +r.querySelector('.sl').value };
    }).filter(function (k) {
      var low = k.n.toLowerCase();
      if (!k.n || seen.has(low)) return false;
      seen.add(low);
      return true;
    });
  };

  var parseWk = function (v) {
    v = String(v == null ? '' : v).trim().toLowerCase();
    if (v === 'l' || v === 'leave') return -1;
    var n = parseFloat(v);
    return isNaN(n) ? 0 : Math.max(0, Math.min(100, Math.round(n)));
  };

  var isLoop = function (id, mgr) {
    var c = mgr, n = 0;
    while (c && n++ < 50) {
      if (String(c) === String(id)) return true;
      c = (mem(c) || {}).manager;
    }
    return false;
  };

  function notesHtml(m) {
    if (!can(me(), 'members')) {
      return '<p class="ppl-muted" style="font-size:var(--ppl-fs-s)">Notes are visible to people who can manage people and teams.</p>';
    }
    return '<div id="ppl-notes">' +
        (m.notes.length
          ? m.notes.map(function (n) {
              return '<div class="ppl-li"><span class="d">' + fdate(n.date) + '</span>' +
                '<span style="flex:1"><span class="ppl-pill">' + esc(n.kind) + '</span> ' + esc(n.text) + '</span>' +
                '<button type="button" class="ppl-x" style="padding:0 4px;font-size:16px" data-act="del-note" data-id="' + esc(n.id) + '" data-m="' + esc(m.id) + '" aria-label="Delete note">&times;</button></div>';
            }).join('')
          : '<p class="ppl-muted" style="font-size:var(--ppl-fs-s)">No notes yet.</p>') +
      '</div>' +
      '<div class="ppl-fld" style="margin-top:10px">' +
        '<div class="ppl-two" style="grid-template-columns:140px 1fr;gap:8px">' +
          '<select id="ppl-nk" aria-label="Note type"><option>1-to-1</option><option>Recognition</option><option>Note</option></select>' +
          '<input id="ppl-nt" placeholder="Write a note" aria-label="Note text">' +
        '</div>' +
      '</div>' +
      '<button type="button" class="ppl-btn sm" data-act="add-note" data-id="' + esc(m.id) + '">Add note</button>' +
      '<small style="display:block;color:var(--ppl-muted);margin-top:4px">Private to people who can manage people and teams.</small>';
  }

  function openMember(id) {
    var m = mem(id);
    if (!m) return;
    var acts = S.log.filter(function (l) { return String(l.mid) === String(m.id); }).slice(0, 6);
    var deptNames = S.departments.length ? S.departments.map(function (d) { return d.name; }) : ['Operations'];
    if (m.dept && deptNames.indexOf(m.dept) === -1) deptNames.push(m.dept);

    openDrawer(
      '<header><h2>' + esc(m.name) + '</h2><button type="button" class="ppl-x" data-act="close" aria-label="Close">&times;</button></header>' +
      '<div class="body"><form id="ppl-mf" data-id="' + esc(m.id) + '">' +
        '<div class="ppl-fld"><label for="f-name">Full name</label><input id="f-name" name="name" value="' + esc(m.name) + '"><div class="ppl-err">Enter a name.</div></div>' +
        '<div class="ppl-two">' +
          '<div class="ppl-fld"><label for="f-email">Email</label><input id="f-email" name="email" type="email" value="' + esc(m.email) + '"></div>' +
          '<div class="ppl-fld"><label for="f-title">Job title</label><input id="f-title" name="title" value="' + esc(m.title) + '"></div>' +
        '</div>' +
        '<div class="ppl-two">' +
          '<div class="ppl-fld"><label for="f-role">Role</label><select id="f-role" name="role" ' + (m.role === 'Owner' ? 'disabled' : '') + '>' + opt(S.roles.map(function (r) { return r.name; }), m.role) + '</select></div>' +
          '<div class="ppl-fld"><label for="f-status">Status</label><select id="f-status" name="status">' + opt(STATUSES, m.status) + '</select></div>' +
        '</div>' +
        '<div class="ppl-two">' +
          '<div class="ppl-fld"><label for="f-dept">Department</label><select id="f-dept" name="dept">' + opt(deptNames, m.dept) + '</select></div>' +
          '<div class="ppl-fld"><label for="f-team">Team</label><select id="f-team" name="team"><option value="">Unassigned</option>' + opt(S.teams.map(function (t) { return [t.id, t.name]; }), m.team) + '</select></div>' +
        '</div>' +
        '<div class="ppl-fld"><label for="f-mgr">Reports to</label><select id="f-mgr" name="manager"><option value="">Nobody</option>' +
          opt(S.members.filter(function (x) { return x.id !== m.id; }).map(function (x) { return [x.id, x.name]; }), m.manager) +
        '</select></div>' +

        '<h4 class="ppl-sec2">Working pattern</h4>' +
        '<div class="ppl-two">' +
          '<div class="ppl-fld"><label for="f-tz">Time zone</label><select id="f-tz" name="tz">' + opt(ZONES, m.tz) + '</select><small>Local time now: ' + esc(localTime(m.tz)) + '</small></div>' +
          '<div class="ppl-fld"><label>Working hours</label><div class="ppl-two" style="gap:6px"><input type="time" name="hs" value="' + esc(m.hs) + '" aria-label="Start"><input type="time" name="he" value="' + esc(m.he) + '" aria-label="End"></div></div>' +
        '</div>' +

        '<h4 class="ppl-sec2">Work</h4>' +
        '<div class="ppl-fld"><label for="f-proj">Projects</label><input id="f-proj" name="projects" value="' + esc(m.projects.join(', ')) + '"><small>Separate projects with commas. Boards: ' + m.boards + ' &middot; Open tasks: ' + m.tasks + '.</small></div>' +
        '<div class="ppl-fld"><label>Skills</label><div id="ppl-sk">' + m.skills.map(function (k) { return srow(k); }).join('') + '</div><button type="button" class="ppl-btn sm" data-act="add-row" data-to="#ppl-sk">Add skill</button></div>' +
        '<div class="ppl-fld"><label>Planned workload by week (%)</label><div class="ppl-wk">' +
          m.weeks.map(function (v, i) {
            return '<div><label for="wk' + i + '">' + wlabels()[i] + '</label><input id="wk' + i + '" name="wk' + i + '" value="' + (v === -1 ? 'L' : v) + '"></div>';
          }).join('') +
        '</div><small>A number from 0 to 100, or L for leave. Approved leave also marks weeks automatically.</small></div>' +
      '</form>' +

      '<h4 class="ppl-sec2">Onboarding</h4>' +
      '<div id="ppl-onb">' +
        m.onb.map(function (o, i) {
          return '<label class="ppl-chkrow"><input type="checkbox" data-onb="' + i + '" data-m="' + esc(m.id) + '" ' + (o.done ? 'checked' : '') + '> ' + esc(o.t) + '</label>';
        }).join('') +
      '</div>' +

      '<h4 class="ppl-sec2">1-to-1 and recognition notes</h4>' + notesHtml(m) +

      '<h4 class="ppl-sec2">Recent activity</h4>' +
      (acts.length
        ? acts.map(function (a) { return '<div class="ppl-li"><span class="d">' + fdate(a.t) + '</span><span>' + esc(a.text) + '</span></div>'; }).join('')
        : '<p class="ppl-muted" style="font-size:var(--ppl-fs-s)">Nothing recorded on this page yet.</p>') +
      '<button type="button" class="ppl-btn sm" style="margin-top:8px" data-act="view-act" data-q="' + esc(m.name) + '">View in Activity Log</button>' +
      '</div>' +
      '<footer>' +
        '<button type="button" class="ppl-btn primary" data-act="save-member">Save changes</button>' +
        '<button type="button" class="ppl-btn" data-act="close">Cancel</button>' +
        '<span class="ppl-spacer"></span>' +
        (m.me || m.role === 'Owner' ? '' : '<button type="button" class="ppl-btn danger" data-act="remove-member" data-id="' + esc(m.id) + '">Remove</button>') +
      '</footer>'
    );
  }

  function openTeam(id) {
    var t = team(id);
    if (!t) return;
    var ms = S.members.filter(function (m) { return m.team === t.id; });
    var others = S.members.filter(function (m) { return m.team !== t.id; });
    var lead = mem(t.lead);
    var projs = Array.from(new Set(ms.flatMap(function (m) { return m.projects; })));

    openDrawer(
      '<header><h2>' + esc(t.name) + '</h2><button type="button" class="ppl-x" data-act="close" aria-label="Close">&times;</button></header>' +
      '<div class="body">' +
        '<div class="ppl-facts" style="padding:0 0 12px">' +
          '<span>' + esc(t.dept) + '</span>' +
          '<span>Lead <b>' + (lead ? esc(lead.name) : 'none') + '</b></span>' +
          '<span>Average load <b>' + avgLoad(ms) + '%</b></span>' +
        '</div>' +

        '<h4 class="ppl-sec2" style="margin-top:8px">Members (' + ms.length + ')</h4>' +
        (ms.length
          ? ms.map(function (m) {
              return '<div class="ppl-li" style="cursor:pointer;align-items:center" data-act="open" data-id="' + esc(m.id) + '">' +
                '<span class="ppl-avatar">' + esc(ini(m.name)) + '</span>' +
                '<span style="flex:1"><b>' + esc(m.name) + '</b><br><span class="ppl-muted">' + esc(m.title || m.role) + '</span></span>' +
                '<span>' + stat(m.status) + '</span>' +
              '</div>';
            }).join('')
          : '<p class="ppl-muted">No members yet. Add someone below or drag them on the org chart.</p>') +

        '<div class="ppl-bar" style="margin-top:10px;margin-bottom:0">' +
          (others.length
            ? '<select id="ppl-team-pick-member" style="flex:1"><option value="">Assign existing member…</option>' +
                others.map(function (m) { return '<option value="' + esc(m.id) + '">' + esc(m.name) + '</option>'; }).join('') +
              '</select>' +
              '<button type="button" class="ppl-btn sm" data-act="assign-to-team" data-id="' + esc(t.id) + '">Assign</button>'
            : '') +
          '<button type="button" class="ppl-btn sm primary" data-act="add-member-for-team" data-id="' + esc(t.id) + '">+ New member</button>' +
        '</div>' +

        '<h4 class="ppl-sec2">Required skills</h4>' +
        (t.needs.length
          ? t.needs.map(function (nd) {
              var have = ms.filter(function (m) { return lvl(m, nd.n) >= nd.l; }).length;
              var st = have === 0 ? 'gap' : have === 1 ? 'one' : 'ok';
              return '<div class="ppl-li"><span style="flex:1">' + esc(nd.n) + ' <span class="ppl-muted">(' + LV[nd.l] + '+)</span></span><span class="ppl-st-' + st + '">' + (st === 'gap' ? 'Gap' : st === 'one' ? 'Single person' : 'Covered') + '</span></div>';
            }).join('')
          : '<p class="ppl-muted" style="font-size:var(--ppl-fs-s)">None set. Use Edit team to add them.</p>') +

        '<h4 class="ppl-sec2">Projects</h4>' +
        (projs.length
          ? projs.map(function (p) { return '<span class="ppl-tag">' + esc(p) + '</span>'; }).join('')
          : '<p class="ppl-muted" style="font-size:var(--ppl-fs-s)">No projects recorded on member profiles.</p>') +

        '<h4 class="ppl-sec2">Recent activity</h4>' +
        (S.log.filter(function (l) { return l.tid === t.id; }).slice(0, 6).map(function (a) {
          return '<div class="ppl-li"><span class="d">' + fdate(a.t) + '</span><span>' + esc(a.text) + '</span></div>';
        }).join('') || '<p class="ppl-muted" style="font-size:var(--ppl-fs-s)">Nothing recorded yet.</p>') +
        '<button type="button" class="ppl-btn sm" style="margin-top:8px" data-act="view-act" data-q="' + esc(t.name) + '">View in Activity Log</button>' +
      '</div>' +
      '<footer>' +
        '<button type="button" class="ppl-btn primary" data-act="edit-team" data-id="' + esc(t.id) + '">Edit team</button>' +
        '<button type="button" class="ppl-btn" data-act="close">Close</button>' +
      '</footer>'
    );
  }

  function addMemberModal(mode, defaultTeamId) {
    ui.addMode = mode || 'direct';
    var selTeam = defaultTeamId || '';
    var deptNames = S.departments.length ? S.departments.map(function (d) { return d.name; }) : ['Operations'];
    var tObj = selTeam ? team(selTeam) : null;
    var defaultDept = tObj ? tObj.dept : deptNames[0];

    var isDirect = ui.addMode === 'direct';
    openModal(
      '<header><h2>' + (isDirect ? 'Add member' : 'Invite someone') + '</h2><button type="button" class="ppl-x" data-act="close" aria-label="Close">&times;</button></header>' +
      '<div class="body">' +
        '<div class="ppl-sub" style="margin-bottom:14px">' +
          '<button type="button" class="' + (isDirect ? 'on' : '') + '" data-act="switch-add-mode" data-m="direct" data-team="' + esc(selTeam) + '">Add member directly</button>' +
          '<button type="button" class="' + (!isDirect ? 'on' : '') + '" data-act="switch-add-mode" data-m="invite" data-team="' + esc(selTeam) + '">Send email invitation</button>' +
        '</div>' +
        (isDirect
          ? '<form id="ppl-direct-form">' +
              '<div class="ppl-two">' +
                '<div class="ppl-fld" id="df-name-fld"><label for="d-name">Full name</label><input id="d-name" name="name" placeholder="e.g. Maya Lin"><div class="ppl-err">Enter a full name.</div></div>' +
                '<div class="ppl-fld" id="df-email-fld"><label for="d-email">Email address</label><input id="d-email" name="email" type="email" placeholder="maya@company.com"><div class="ppl-err">Enter a valid email.</div></div>' +
              '</div>' +
              '<div class="ppl-two">' +
                '<div class="ppl-fld"><label for="d-title">Job title</label><input id="d-title" name="title" placeholder="e.g. Product Designer"></div>' +
                '<div class="ppl-fld"><label for="d-role">Role</label><select id="d-role" name="role">' + opt(S.roles.filter(function (r) { return !r.locked; }).map(function (r) { return r.name; }), 'Member') + '</select></div>' +
              '</div>' +
              '<div class="ppl-two">' +
                '<div class="ppl-fld"><label for="d-dept">Department</label><select id="d-dept" name="dept">' + opt(deptNames, defaultDept) + '</select></div>' +
                '<div class="ppl-fld"><label for="d-team">Team</label><select id="d-team" name="team"><option value="">Unassigned</option>' + opt(S.teams.map(function (t) { return [t.id, t.name]; }), selTeam) + '</select></div>' +
              '</div>' +
              '<p class="ppl-sumline" style="margin:0">' + seatsUsed() + ' of ' + S.seats + ' seats in use. Adds this person immediately to your directory and team.</p>' +
            '</form>'
          : '<form id="ppl-af">' +
              '<div class="ppl-fld"><label for="a-email">Email address</label><input id="a-email" name="email" type="email" placeholder="name@company.com"><div class="ppl-err">Enter a valid email address.</div></div>' +
              '<div class="ppl-fld"><label for="a-role">Role</label><select id="a-role" name="role">' + opt(S.roles.filter(function (r) { return !r.locked; }).map(function (r) { return r.name; }), 'Member') + '</select></div>' +
              '<div class="ppl-fld"><label for="a-team">Team</label><select id="a-team" name="team"><option value="">Unassigned</option>' + opt(S.teams.map(function (t) { return [t.id, t.name]; }), selTeam) + '</select></div>' +
              '<p class="ppl-sumline" style="margin:0">' + seatsUsed() + ' of ' + S.seats + ' seats in use. The invitation holds a seat until it expires.</p>' +
            '</form>') +
      '</div>' +
      '<footer>' +
        '<button type="button" class="ppl-btn" data-act="close">Cancel</button>' +
        (isDirect
          ? '<button type="button" class="ppl-btn primary" data-act="create-member-direct">Add member</button>'
          : '<button type="button" class="ppl-btn primary" data-act="send-invite">Send invitation</button>') +
      '</footer>'
    );
  }

  function teamModal(id) {
    var deptNames = S.departments.length ? S.departments.map(function (d) { return d.name; }) : ['Operations'];
    var t = id ? team(id) : { name: '', dept: deptNames[0], lead: '', needs: [] };
    if (!t) return;

    openModal(
      '<header><h2>' + (id ? 'Edit team' : 'New team') + '</h2><button type="button" class="ppl-x" data-act="close" aria-label="Close">&times;</button></header>' +
      '<div class="body"><form id="ppl-tf" data-id="' + esc(id || '') + '">' +
        '<div class="ppl-fld"><label for="t-name">Team name</label><input id="t-name" name="name" value="' + esc(t.name) + '"><div class="ppl-err">Enter a team name.</div></div>' +
        '<div class="ppl-fld"><label for="t-dept">Department</label><select id="t-dept" name="dept">' + opt(deptNames, t.dept) + '</select></div>' +
        '<div class="ppl-fld"><label>Required skills</label><div id="ppl-nd">' + (t.needs || []).map(function (k) { return srow(k); }).join('') + '</div><button type="button" class="ppl-btn sm" data-act="add-row" data-to="#ppl-nd">Add required skill</button><small>The level is the minimum each skill needs. Gaps appear under Skills &amp; capacity.</small></div>' +
        '<div class="ppl-fld"><label for="t-lead">Team lead</label><select id="t-lead" name="lead"><option value="">None</option>' + opt(S.members.map(function (m) { return [m.id, m.name]; }), t.lead) + '</select></div>' +
      '</form></div>' +
      '<footer>' +
        (id ? '<button type="button" class="ppl-btn danger" data-act="delete-team" data-id="' + esc(id) + '">Delete</button>' : '') +
        '<span class="ppl-spacer"></span>' +
        '<button type="button" class="ppl-btn" data-act="close">Cancel</button>' +
        '<button type="button" class="ppl-btn primary" data-act="save-team">Save team</button>' +
      '</footer>'
    );
  }

  function leaveModal() {
    var t = todayYmd();
    var myId = me() ? me().id : '';
    openModal(
      '<header><h2>Request leave</h2><button type="button" class="ppl-x" data-act="close" aria-label="Close">&times;</button></header>' +
      '<div class="body"><form id="ppl-lf">' +
        '<div class="ppl-fld"><label for="l-m">Person</label><select id="l-m" name="mid">' + opt(S.members.map(function (m) { return [m.id, m.name]; }), myId) + '</select></div>' +
        '<div class="ppl-fld"><label for="l-t">Type</label><select id="l-t" name="type">' + opt(LEAVE_TYPES, 'Annual') + '</select></div>' +
        '<div class="ppl-two">' +
          '<div class="ppl-fld"><label for="l-f">From</label><input id="l-f" type="date" name="from" value="' + t + '"></div>' +
          '<div class="ppl-fld"><label for="l-e">To</label><input id="l-e" type="date" name="to" value="' + t + '"></div>' +
        '</div>' +
        '<div class="ppl-err" id="ppl-l-err">Choose a start date that is not after the end date.</div>' +
      '</form></div>' +
      '<footer>' +
        '<button type="button" class="ppl-btn" data-act="close">Cancel</button>' +
        '<button type="button" class="ppl-btn primary" data-act="save-leave">Submit request</button>' +
      '</footer>'
    );
  }

  function upgradePlanModal() {
    var plans = Object.values(S.plans || {});
    if (!plans.length) {
      toast('Only the Organisation Owner can change subscription plans.');
      return;
    }
    openModal(
      '<header><h2>Workspace plan &amp; seats</h2><button type="button" class="ppl-x" data-act="close" aria-label="Close">&times;</button></header>' +
      '<div class="body">' +
        '<p class="ppl-sumline">' + seatsUsed() + ' of ' + S.seats + ' seats currently in use.</p>' +
        plans.map(function (p) {
          var cur = p.id === S.planId;
          return '<div class="ppl-li" style="align-items:center;padding:10px 0">' +
            '<div style="flex:1"><b>' + esc(p.name) + '</b> <span class="ppl-muted">&middot; $' + p.priceMonthly + '/user/mo</span><br><span class="ppl-muted">Up to ' + p.seatLimit.toLocaleString() + ' seats</span></div>' +
            '<button type="button" class="ppl-btn sm ' + (cur ? '' : 'primary') + '" data-act="pick-plan" data-plan="' + esc(p.id) + '" ' + (cur ? 'disabled' : '') + '>' + (cur ? 'Current' : 'Select') + '</button>' +
          '</div>';
        }).join('') +
      '</div>' +
      '<footer><button type="button" class="ppl-btn" data-act="close">Close</button></footer>'
    );
  }

  function deptModal() {
    openModal(
      '<header><h2>Add department</h2><button type="button" class="ppl-x" data-act="close" aria-label="Close">&times;</button></header>' +
      '<div class="body"><form id="ppl-df">' +
        '<div class="ppl-fld"><label for="dp-name">Department name</label><input id="dp-name" name="name" placeholder="e.g. Engineering, Operations, Finance"><div class="ppl-err">Enter a department name.</div></div>' +
      '</form></div>' +
      '<footer><button type="button" class="ppl-btn" data-act="close">Cancel</button><button type="button" class="ppl-btn primary" data-act="save-dept">Add department</button></footer>'
    );
  }

  function saveViewModal() {
    openModal(
      '<header><h2>Save current view</h2><button type="button" class="ppl-x" data-act="close" aria-label="Close">&times;</button></header>' +
      '<div class="body"><form id="ppl-vf">' +
        '<div class="ppl-fld"><label for="vw-name">View name</label><input id="vw-name" name="name" placeholder="e.g. Available Engineers"><div class="ppl-err">Enter a view name.</div></div>' +
      '</form></div>' +
      '<footer><button type="button" class="ppl-btn" data-act="close">Cancel</button><button type="button" class="ppl-btn primary" data-act="confirm-save-view">Save view</button></footer>'
    );
  }

  function joinReqModal() {
    openModal(
      '<header><h2>Record join request</h2><button type="button" class="ppl-x" data-act="close" aria-label="Close">&times;</button></header>' +
      '<div class="body"><form id="ppl-jrf">' +
        '<div class="ppl-fld"><label for="jr-name">Name</label><input id="jr-name" name="name" placeholder="Applicant name"></div>' +
        '<div class="ppl-fld" id="jr-em-fld"><label for="jr-email">Email</label><input id="jr-email" name="email" type="email" placeholder="applicant@company.com"><div class="ppl-err">Enter a valid email.</div></div>' +
      '</form></div>' +
      '<footer><button type="button" class="ppl-btn" data-act="close">Cancel</button><button type="button" class="ppl-btn primary" data-act="save-join-req">Save request</button></footer>'
    );
  }

  /* ---------- CSV Export & Open on Canvas ---------- */
  var csvCell = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
  function exportCsv() {
    var rows = filtered();
    var h = ['Name', 'Email', 'Title', 'Role', 'Department', 'Team', 'Manager', 'Status', 'Workload %', 'Skills', 'Projects'];
    var lines = [h.map(csvCell).join(',')].concat(rows.map(function (m) {
      return [
        m.name, m.email, m.title, m.role, m.dept,
        (team(m.team) || {}).name || '',
        (mem(m.manager) || {}).name || '',
        m.status,
        wkVal(m, 0) === -1 ? 'Leave' : wkVal(m, 0),
        m.skills.map(function (k) { return k.n + ' (' + LV[k.l] + ')'; }).join('; '),
        m.projects.join('; ')
      ].map(csvCell).join(',');
    }));
    var blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'people-' + todayYmd() + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    toast(rows.length + ' people exported');
  }

  function openOnCanvas() {
    var items = [];
    var connectors = [];
    var rootId = 'org-root';
    items.push({
      id: rootId,
      type: 'shape',
      shapeType: 'round',
      color: 'blue',
      x: 520,
      y: 80,
      w: 240,
      h: 72,
      text: '<strong>' + esc(S.orgName) + '</strong><br/>' + S.members.length + ' Members'
    });
    var groups = S.departments.length ? S.departments : [{ id: '__all__', name: 'Teams' }];
    var spacingX = 300;
    var startX = Math.max(80, 620 - ((groups.length - 1) * spacingX) / 2);
    groups.forEach(function (d, dIdx) {
      var dId = 'dept-' + dIdx;
      var dx = Math.round(startX + dIdx * spacingX);
      items.push({ id: dId, type: 'shape', shapeType: 'rect', color: 'purple', x: dx, y: 230, w: 220, h: 60, text: '<strong>' + esc(d.name) + '</strong>' });
      connectors.push({ id: 'cr-' + dIdx, from: rootId, to: dId });
      var ts = d.id === '__all__' ? S.teams : S.teams.filter(function (t) { return t.deptId === d.id || t.dept === d.name; });
      ts.forEach(function (t, tIdx) {
        var tId = 'tm-' + dIdx + '-' + tIdx;
        var names = S.members.filter(function (m) { return m.team === t.id; }).map(function (m) { return esc(m.name); }).join(', ') || 'No members';
        items.push({ id: tId, type: 'sticky', color: 'green', x: dx + 10, y: 350 + tIdx * 145, w: 205, h: 115, text: '<strong>' + esc(t.name) + '</strong><br/>' + names });
        connectors.push({ id: 'cd-' + dIdx + '-' + tIdx, from: dId, to: tId });
      });
    });

    toast('Generating org chart canvas…');
    apiJson('/api/boards', 'POST', {
      title: S.orgName + ' — Org Chart',
      category: 'Org Design & Teams',
      state: {
        version: 2,
        workspaceMode: 'canvas',
        activeModule: 'mindmap',
        enabledModules: ['mindmap', 'whiteboard'],
        modules: { mindmap: { version: 2, items: items, connectors: connectors, paths: [] } },
        items: items,
        connectors: connectors,
        paths: []
      }
    }).then(function (res) {
      if (res && res.board && res.board.id) {
        window.location.href = '/app/?board=' + encodeURIComponent(res.board.id) + '&module=mindmap';
      }
    }).catch(function () { toast('Could not create canvas board'); });
  }

  /* ---------- Action Dispatcher ---------- */
  var formObj = function (f) { return Object.fromEntries(new FormData(f)); };

  function ensureDeptIdByName(deptName) {
    var clean = String(deptName || '').trim();
    if (!clean) return Promise.resolve('');
    var existing = S.departments.find(function (d) { return d.name.toLowerCase() === clean.toLowerCase(); });
    if (existing) return Promise.resolve(existing.id);
    return apiJson('/api/orgs/current/departments', 'POST', { name: clean }).then(function (res) {
      var dep = res.department;
      S.departments.push({ id: dep.id, name: dep.name, description: '' });
      return dep.id;
    });
  }

  var A = {
    tab: function (el) { ui.tab = el.dataset.t; syncUrlTab(); render(); },
    sub: function (el) { ui.sub = el.dataset.s; render(); },
    tv: function (el) { ui.tv = el.dataset.v; render(); },
    orgmode: function (el) { ui.org = el.dataset.v; render(); },
    orgchart: function () { ui.tab = 'teams'; ui.tv = 'org'; syncUrlTab(); render(); },
    'open-canvas': openOnCanvas,
    'add-row': function (el) {
      var box = $(el.dataset.to);
      if (!box) return;
      box.insertAdjacentHTML('beforeend', srow());
      var last = box.lastElementChild && box.lastElementChild.querySelector('input');
      if (last) last.focus();
    },
    'del-row': function (el) { var r = el.closest('.ppl-srow'); if (r) r.remove(); },
    open: function (el) { openMember(el.dataset.id); },
    'open-team': function (el) { openTeam(el.dataset.id); },
    close: function () { closeDrawer(); closeModal(); },
    'add-member': function () {
      if (seatsUsed() >= S.seats) { toast('All ' + S.seats + ' seats are in use. Upgrade the plan to add more.'); return; }
      addMemberModal('direct', '');
    },
    'invite-modal': function () {
      if (seatsUsed() >= S.seats) { toast('All ' + S.seats + ' seats are in use. Upgrade the plan to add more.'); return; }
      addMemberModal('invite', '');
    },
    'add-member-for-team': function (el) {
      closeDrawer();
      addMemberModal('direct', el.dataset.id);
    },
    'switch-add-mode': function (el) {
      addMemberModal(el.dataset.m, el.dataset.team || '');
    },
    'assign-to-team': function (el) {
      var tid = el.dataset.id;
      var sel = $('#ppl-team-pick-member');
      if (!sel || !sel.value) return;
      var m = mem(sel.value);
      var t = team(tid);
      if (!m || !t) return;
      m.team = tid;
      m.dept = t.dept;
      m.deptId = t.deptId;
      logEv(m.name + ' added to ' + t.name, { mid: m.id, tid: tid });
      persistMemberToBackend(m).then(function () {
        savePeopleState();
        openTeam(tid);
        render();
        toast(m.name + ' added to ' + t.name);
      }).catch(function (err) { toast(err.message); });
    },
    'create-member-direct': function () {
      var f = $('#ppl-direct-form');
      if (!f) return;
      var d = formObj(f);
      var badName = !String(d.name || '').trim();
      var em = String(d.email || '').trim().toLowerCase();
      var badEmail = !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em);
      $('#df-name-fld').classList.toggle('bad', badName);
      $('#df-email-fld').classList.toggle('bad', badEmail);
      if (badName || badEmail) return;

      ensureDeptIdByName(d.dept).then(function (deptId) {
        return apiJson('/api/orgs/current/members', 'POST', {
          name: d.name.trim(),
          email: em,
          jobTitle: (d.title || '').trim(),
          role: backendRoleName(d.role || 'Member'),
          departmentId: deptId,
          teamId: d.team || '',
          availability: 'Available',
          workload: 40
        });
      }).then(function () {
        logEv(d.name.trim() + ' added to the workspace');
        savePeopleState();
        closeModal();
        toast(d.name.trim() + ' added');
        loadDirectory();
      }).catch(function (err) { toast(err.message || 'Could not add member'); });
    },
    'send-invite': function () {
      var f = $('#ppl-af');
      if (!f) return;
      var d = formObj(f);
      var em = String(d.email || '').trim().toLowerCase();
      var ok = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em);
      f.querySelector('.ppl-fld').classList.toggle('bad', !ok);
      if (!ok) return;
      if (S.members.some(function (m) { return m.email.toLowerCase() === em; }) || activeInv().some(function (i) { return i.email.toLowerCase() === em; })) {
        toast('That address is already a member or has a pending invitation.');
        return;
      }
      var tObj = d.team ? team(d.team) : null;
      apiJson('/api/orgs/current/invitations', 'POST', {
        email: em,
        role: backendRoleName(d.role || 'Member'),
        teamId: d.team || '',
        departmentId: tObj ? tObj.deptId : ''
      }).then(function () {
        logEv('Invitation sent to ' + em + ' as ' + d.role);
        savePeopleState();
        closeModal();
        ui.tab = 'invites';
        syncUrlTab();
        toast('Invitation recorded and synced');
        loadDirectory();
      }).catch(function (err) { toast(err.message); });
    },
    'new-team': function () { teamModal(); },
    'edit-team': function (el) { closeDrawer(); teamModal(el.dataset.id); },
    'save-team': function () {
      var f = $('#ppl-tf');
      if (!f) return;
      var d = formObj(f);
      var bad = !String(d.name || '').trim();
      f.querySelector('.ppl-fld').classList.toggle('bad', bad);
      if (bad) return;
      var needs = readRows($('#ppl-nd'));
      var editId = f.dataset.id;

      ensureDeptIdByName(d.dept).then(function (deptId) {
        var url = editId ? '/api/orgs/current/teams/' + encodeURIComponent(editId) : '/api/orgs/current/teams';
        var method = editId ? 'PATCH' : 'POST';
        return apiJson(url, method, {
          name: d.name.trim(),
          departmentId: deptId,
          leadUserId: d.lead ? Number(d.lead) : null,
          needs: needs
        });
      }).then(function (res) {
        var tid = editId || (res.team && res.team.id);
        logEv('Team "' + d.name.trim() + '" ' + (editId ? 'updated' : 'created'), { tid: tid });
        savePeopleState();
        closeModal();
        toast('Team saved');
        loadDirectory();
      }).catch(function (err) { toast(err.message); });
    },
    'delete-team': async function (el) {
      var t = team(el.dataset.id);
      if (!t) return;
      var ok = window.QFDialog && window.QFDialog.confirm
        ? await window.QFDialog.confirm({ title: 'Delete team?', message: 'Delete "' + t.name + '"? Members stay in the workspace and become unassigned.', confirmLabel: 'Delete', tone: 'danger' })
        : window.confirm('Delete this team? Members stay in the workspace and become unassigned.');
      if (!ok) return;
      apiJson('/api/orgs/current/teams/' + encodeURIComponent(t.id), 'DELETE').then(function () {
        logEv('Team "' + t.name + '" deleted');
        savePeopleState();
        closeModal();
        toast('Team deleted');
        loadDirectory();
      }).catch(function (err) { toast(err.message); });
    },
    'add-dept': function () { deptModal(); },
    'save-dept': function () {
      var f = $('#ppl-df');
      if (!f) return;
      var n = (f.querySelector('#dp-name').value || '').trim();
      f.querySelector('.ppl-fld').classList.toggle('bad', !n);
      if (!n) return;
      apiJson('/api/orgs/current/departments', 'POST', { name: n }).then(function () {
        logEv('Department "' + n + '" added');
        savePeopleState();
        closeModal();
        toast('Department added');
        loadDirectory();
      }).catch(function (err) { toast(err.message); });
    },
    'save-member': function () {
      var f = $('#ppl-mf');
      if (!f) return;
      var d = formObj(f);
      var m = mem(f.dataset.id);
      if (!m) return;
      var bad = !String(d.name || '').trim();
      f.querySelector('#f-name').closest('.ppl-fld').classList.toggle('bad', bad);
      if (bad) return;
      if (d.manager && isLoop(m.id, d.manager)) {
        toast('That would create a reporting loop. Choose another manager.');
        return;
      }

      var before = { role: m.role, team: m.team, status: m.status };
      m.name = d.name.trim();
      m.email = (d.email || '').trim();
      m.title = (d.title || '').trim();
      m.status = d.status;
      m.dept = d.dept;
      m.team = d.team || '';
      m.manager = d.manager || '';
      m.tz = d.tz || 'Africa/Lusaka';
      m.hs = d.hs || '08:00';
      m.he = d.he || '17:00';
      m.projects = String(d.projects || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      m.skills = readRows($('#ppl-sk'));
      m.weeks = Array.from({ length: 8 }, function (_, i) { return parseWk(d['wk' + i]); });
      m.load = m.weeks[0] === -1 ? 0 : m.weeks[0];
      if (m.role !== 'Owner' && d.role) m.role = d.role;

      if (before.role !== m.role) logEv(m.name + ' role changed from ' + before.role + ' to ' + m.role, { mid: m.id });
      if (before.team !== m.team) logEv(m.name + ' moved to ' + ((team(m.team) || {}).name || 'Unassigned'), { mid: m.id, tid: m.team });
      if (before.status !== m.status) logEv(m.name + ' status set to ' + m.status, { mid: m.id });
      logEv(m.name + ' profile updated', { mid: m.id });

      ensureDeptIdByName(m.dept).then(function (deptId) {
        m.deptId = deptId;
        return persistMemberToBackend(m);
      }).then(function () {
        savePeopleState();
        closeDrawer();
        render();
        toast('Changes saved');
      }).catch(function (err) { toast(err.message); });
    },
    'remove-member': async function (el) {
      var m = mem(el.dataset.id);
      if (!m) return;
      var ok = window.QFDialog && window.QFDialog.confirm
        ? await window.QFDialog.confirm({ title: 'Remove member?', message: 'Remove ' + m.name + ' from ' + S.orgName + '?', confirmLabel: 'Remove', tone: 'danger' })
        : window.confirm('Remove ' + m.name + ' from the workspace?');
      if (!ok) return;
      apiJson('/api/orgs/current/members/' + encodeURIComponent(m.userId || m.id), 'DELETE').then(function () {
        logEv(m.name + ' removed from the workspace');
        ui.sel.delete(m.id);
        savePeopleState();
        closeDrawer();
        toast('Member removed');
        loadDirectory();
      }).catch(function (err) { toast(err.message); });
    },
    'add-note': function (el) {
      var m = mem(el.dataset.id);
      var inp = $('#ppl-nt');
      if (!m || !inp) return;
      var txt = inp.value.trim();
      if (!txt) { inp.focus(); return; }
      m.notes.unshift({ id: uid(), kind: $('#ppl-nk').value, text: txt, date: todayYmd() });
      persistMemberToBackend(m);
      $('#ppl-notes').outerHTML = notesHtml(m).split('<div class="ppl-fld"')[0];
      inp.value = '';
      toast('Note added');
    },
    'del-note': function (el) {
      var m = mem(el.dataset.m);
      if (!m) return;
      m.notes = m.notes.filter(function (n) { return n.id !== el.dataset.id; });
      persistMemberToBackend(m);
      $('#ppl-notes').outerHTML = notesHtml(m).split('<div class="ppl-fld"')[0];
    },
    export: exportCsv,
    'save-view': saveViewModal,
    'confirm-save-view': function () {
      var n = ($('#vw-name').value || '').trim();
      $('#ppl-vf .ppl-fld').classList.toggle('bad', !n);
      if (!n) return;
      var v = { id: uid(), name: n, f: { q: ui.q, dept: ui.dept, team: ui.team, status: ui.status } };
      S.views.push(v);
      ui.view = v.id;
      savePeopleState({ savedViews: S.views });
      closeModal();
      render();
      toast('View saved');
    },
    'del-view': function () {
      S.views = S.views.filter(function (v) { return v.id !== ui.view; });
      ui.view = '';
      savePeopleState({ savedViews: S.views });
      render();
      toast('View deleted');
    },
    'clear-sel': function () { ui.sel.clear(); render(); },
    'bulk-remove': async function () {
      var ids = Array.from(ui.sel).filter(function (id) {
        var m = mem(id);
        return m && !m.me && m.role !== 'Owner';
      });
      if (!ids.length) { toast('The owner cannot be removed.'); return; }
      var ok = window.QFDialog && window.QFDialog.confirm
        ? await window.QFDialog.confirm({ title: 'Remove members?', message: 'Remove ' + ids.length + ' selected member' + (ids.length === 1 ? '' : 's') + '?', confirmLabel: 'Remove', tone: 'danger' })
        : window.confirm('Remove ' + ids.length + ' selected member(s)?');
      if (!ok) return;
      Promise.all(ids.map(function (id) {
        return apiJson('/api/orgs/current/members/' + encodeURIComponent(id), 'DELETE');
      })).then(function () {
        logEv(ids.length + ' member(s) removed');
        ui.sel.clear();
        savePeopleState();
        toast('Removed');
        loadDirectory();
      }).catch(function (err) { toast(err.message); });
    },
    upgrade: upgradePlanModal,
    'pick-plan': function (el) {
      var planId = el.dataset.plan;
      apiJson('/api/orgs/current', 'PATCH', { plan: planId }).then(function () {
        closeModal();
        toast('Workspace plan updated');
        loadDirectory();
      }).catch(function (err) { toast(err.message); });
    },
    train: function (el) {
      window.location.href = '/dashboard/knowledge/?q=' + encodeURIComponent(el.dataset.s || '');
    },
    'view-act': function (el) {
      window.location.href = '/dashboard/activity/?q=' + encodeURIComponent(el.dataset.q || '');
    },
    'copy-link': function (el) {
      var inv = S.invites.find(function (x) { return x.id === el.dataset.id; });
      if (!inv) return;
      var link = window.location.origin + '/get-started/?invite=' + encodeURIComponent(inv.token);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(link).then(function () { toast('Invitation link copied'); });
      }
    },
    resend: function (el) {
      apiJson('/api/orgs/current/invitations/' + encodeURIComponent(el.dataset.id), 'PATCH').then(function () {
        toast('Invitation renewed for 7 days');
        loadDirectory();
      }).catch(function (err) { toast(err.message); });
    },
    revoke: function (el) {
      var inv = S.invites.find(function (x) { return x.id === el.dataset.id; });
      apiJson('/api/orgs/current/invitations/' + encodeURIComponent(el.dataset.id), 'DELETE').then(function () {
        if (inv) logEv('Invitation to ' + inv.email + ' revoked');
        savePeopleState();
        toast('Invitation revoked');
        loadDirectory();
      }).catch(function (err) { toast(err.message); });
    },
    'add-join-req': joinReqModal,
    'save-join-req': function () {
      var f = $('#ppl-jrf');
      var d = formObj(f);
      var em = String(d.email || '').trim().toLowerCase();
      var ok = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em);
      $('#jr-em-fld').classList.toggle('bad', !ok);
      if (!ok) return;
      S.requests.push({ id: uid(), name: (d.name || '').trim(), email: em, date: todayYmd() });
      savePeopleState({ joinRequests: S.requests });
      closeModal();
      render();
      toast('Join request recorded');
    },
    'req-ok': function (el) {
      var r = S.requests.find(function (x) { return x.id === el.dataset.id; });
      if (!r) return;
      if (seatsUsed() >= S.seats) { toast('No free seat. Upgrade the plan or revoke an invitation first.'); return; }
      apiJson('/api/orgs/current/members', 'POST', {
        name: r.name || r.email.split('@')[0],
        email: r.email,
        role: 'MEMBER'
      }).then(function () {
        S.requests = S.requests.filter(function (x) { return x.id !== r.id; });
        logEv(r.email + ' approved to join');
        savePeopleState({ joinRequests: S.requests });
        toast('Request approved');
        loadDirectory();
      }).catch(function (err) { toast(err.message); });
    },
    'req-no': function (el) {
      var r = S.requests.find(function (x) { return x.id === el.dataset.id; });
      if (!r) return;
      S.requests = S.requests.filter(function (x) { return x.id !== r.id; });
      logEv('Join request from ' + r.email + ' rejected');
      savePeopleState({ joinRequests: S.requests });
      render();
      toast('Request rejected');
    },
    'add-role': function () {
      var inp = $('#ppl-newrole');
      if (!inp) return;
      var n = inp.value.trim();
      if (!n) return;
      if (S.roles.some(function (r) { return r.name.toLowerCase() === n.toLowerCase(); })) {
        toast('A role with that name already exists.');
        return;
      }
      S.roles.push({ name: n, perms: ['boards_view'] });
      logEv('Role "' + n + '" created');
      savePeopleState({ roles: S.roles });
      render();
      toast('Role added. Tick its permissions.');
    },
    'del-role': function (el) {
      var n = el.dataset.r;
      if (S.members.some(function (m) { return m.role.toLowerCase() === n.toLowerCase(); })) {
        toast('Move the people in this role to another role first.');
        return;
      }
      S.roles = S.roles.filter(function (r) { return r.name !== n; });
      logEv('Role "' + n + '" deleted');
      savePeopleState({ roles: S.roles });
      render();
      toast('Role deleted');
    },
    mprev: function () {
      var p = ui.month.split('-').map(Number);
      var d = new Date(p[0], p[1] - 2, 1);
      ui.month = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      render();
    },
    mnext: function () {
      var p = ui.month.split('-').map(Number);
      var d = new Date(p[0], p[1], 1);
      ui.month = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      render();
    },
    'req-leave': leaveModal,
    'save-leave': function () {
      var d = formObj($('#ppl-lf'));
      var bad = !d.from || !d.to || d.from > d.to;
      $('#ppl-l-err').style.display = bad ? 'block' : 'none';
      if (bad) return;
      var autoApprove = can(me(), 'members');
      S.leaves.push({
        id: uid(),
        mid: String(d.mid),
        type: d.type,
        from: d.from,
        to: d.to,
        status: autoApprove ? 'approved' : 'pending'
      });
      var person = mem(d.mid);
      logEv((person ? person.name : 'Member') + ' ' + d.type.toLowerCase() + ' leave ' + d.from + ' to ' + d.to + (autoApprove ? ' approved' : ' requested'), { mid: String(d.mid) });
      savePeopleState({ leaves: S.leaves });
      closeModal();
      render();
      toast(autoApprove ? 'Leave added and approved' : 'Leave request sent for approval');
    },
    'leave-ok': function (el) {
      var l = S.leaves.find(function (x) { return x.id === el.dataset.id; });
      if (!l) return;
      l.status = 'approved';
      logEv('Leave approved for ' + ((mem(l.mid) || {}).name || 'member'), { mid: l.mid });
      savePeopleState({ leaves: S.leaves });
      render();
      toast('Leave approved');
    },
    'leave-no': function (el) {
      var l = S.leaves.find(function (x) { return x.id === el.dataset.id; });
      if (!l) return;
      l.status = 'rejected';
      logEv('Leave rejected for ' + ((mem(l.mid) || {}).name || 'member'), { mid: l.mid });
      savePeopleState({ leaves: S.leaves });
      render();
      toast('Leave rejected');
    },
    'leave-del': function (el) {
      S.leaves = S.leaves.filter(function (x) { return x.id !== el.dataset.id; });
      savePeopleState({ leaves: S.leaves });
      render();
    }
  };

  /* ---------- Delegated Event Listeners ---------- */
  document.addEventListener('click', function (e) {
    if (e.target.closest('input[type="checkbox"], select, label, textarea')) return;
    var t = e.target.closest('[data-act]');
    if (!t) return;
    if (t.tagName === 'A') e.preventDefault();
    if (t.hasAttribute('draggable') && ui._dragged) { ui._dragged = 0; return; }
    var fn = A[t.dataset.act];
    if (fn) fn(t);
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') A.close();
    if (e.key === 'Enter') {
      var r = e.target.closest && e.target.closest('tr[data-act]');
      if (r && e.target === r && A[r.dataset.act]) A[r.dataset.act](r);
    }
  });

  document.addEventListener('input', function (e) {
    var id = e.target.id;
    if (id === 'ppl-q') { ui.q = e.target.value; ui.view = ''; ui._focus = '#ppl-q'; render(); }
    if (id === 'ppl-fs') { ui.find = e.target.value; ui._focus = '#ppl-fs'; render(); }
    if (id === 'ppl-ex') { ui.ex = e.target.value; ui._focus = '#ppl-ex'; render(); }
  });

  document.addEventListener('change', function (e) {
    var t = e.target, ds = t.dataset || {};
    if (ds.f === 'view') {
      ui.view = t.value;
      var v = S.views.find(function (x) { return x.id === t.value; });
      if (v && v.f) {
        ui.q = v.f.q || '';
        ui.dept = v.f.dept || '';
        ui.team = v.f.team || '';
        ui.status = v.f.status || '';
      }
      render();
      return;
    }
    if (ds.f) {
      ui[ds.f] = t.value;
      ui.view = '';
      render();
      return;
    }
    if (ds.sel) {
      if (t.checked) ui.sel.add(ds.sel);
      else ui.sel.delete(ds.sel);
      render();
      return;
    }
    if (t.hasAttribute('data-selall')) {
      filtered().forEach(function (m) {
        if (t.checked) ui.sel.add(m.id);
        else ui.sel.delete(m.id);
      });
      render();
      return;
    }
    if (ds.bulk && t.value) {
      var ids = Array.from(ui.sel).filter(function (id) { return Boolean(mem(id)); });
      var k = ds.bulk;
      ids.forEach(function (id) {
        var m = mem(id);
        if (k === 'team') {
          m.team = t.value === '-' ? '' : t.value;
          var tObj = team(m.team);
          if (tObj) { m.dept = tObj.dept; m.deptId = tObj.deptId; }
        }
        if (k === 'role' && m.role !== 'Owner') m.role = t.value;
        if (k === 'status') m.status = t.value;
        persistMemberToBackend(m);
      });
      logEv(ids.length + ' member' + (ids.length === 1 ? '' : 's') + ' updated in bulk (' + k + ')');
      savePeopleState();
      render();
      toast(ids.length + ' updated');
      return;
    }
    if (ds.perm) {
      var r = roleOf(ds.role);
      if (!r || r.locked) return;
      if (t.checked) {
        if (r.perms.indexOf(ds.perm) === -1) r.perms.push(ds.perm);
      } else {
        r.perms = r.perms.filter(function (p) { return p !== ds.perm; });
      }
      logEv('Permissions changed for ' + r.name);
      savePeopleState({ roles: S.roles });
      return;
    }
    if (ds.onb !== undefined) {
      var mOnb = mem(ds.m);
      if (mOnb && mOnb.onb[+ds.onb]) {
        mOnb.onb[+ds.onb].done = t.checked;
        persistMemberToBackend(mOnb);
      }
    }
  });

  /* ---------- Drag & Drop on Org Chart ---------- */
  document.addEventListener('dragstart', function (e) {
    var c = e.target.closest && e.target.closest('[data-drag]');
    if (c) {
      ui._dragged = 1;
      e.dataTransfer.setData('text/plain', c.dataset.drag);
      e.dataTransfer.effectAllowed = 'move';
    }
  });
  document.addEventListener('dragover', function (e) {
    var b = e.target.closest && e.target.closest('[data-drop]');
    if (b) {
      e.preventDefault();
      document.querySelectorAll('.ppl-tbox.over').forEach(function (x) { x.classList.remove('over'); });
      b.classList.add('over');
    }
  });
  document.addEventListener('dragend', function () {
    document.querySelectorAll('.ppl-tbox.over').forEach(function (x) { x.classList.remove('over'); });
    setTimeout(function () { ui._dragged = 0; }, 50);
  });
  document.addEventListener('drop', function (e) {
    var b = e.target.closest && e.target.closest('[data-drop]');
    if (!b) return;
    e.preventDefault();
    var m = mem(e.dataTransfer.getData('text/plain'));
    if (!m) return;
    var tid = b.dataset.drop === '-' ? '' : b.dataset.drop;
    if (m.team === tid) return;
    m.team = tid;
    var tObj = team(tid);
    if (tObj) { m.dept = tObj.dept; m.deptId = tObj.deptId; }
    logEv(m.name + ' moved to ' + (tObj ? tObj.name : 'Unassigned'), { mid: m.id, tid: tid });
    persistMemberToBackend(m);
    savePeopleState();
    render();
    toast(m.name + ' moved');
  });

  $('#ppl-scrim')?.addEventListener('click', function () { A.close(); });
  $('#ppl-modal')?.addEventListener('click', function (e) { if (e.target.id === 'ppl-modal') closeModal(); });
  $('#ppl-gsearch')?.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      ui.tab = 'members';
      ui.q = e.target.value;
      syncUrlTab();
      render();
    }
  });
  window.addEventListener('popstate', function () {
    ui.tab = initialTabFromUrl();
    render();
  });

  loadDirectory();
})();
