/* Mobile workspace navigation drawer (hamburger menu) & pinned profile footer.
   Shared across dashboard, quotation, invoice, notepad, and files pages. */
(function () {
  'use strict';

  var MOBILE_MQ = '(max-width: 960px)';

  function renderUserInFooter(user, footer) {
    if (!user || !footer) return;
    var name = (user.name && user.name.trim()) ? user.name.trim() : (user.email || 'Account');
    var role = user.role ? (user.role.charAt(0).toUpperCase() + user.role.slice(1)) : 'Member';
    var imgUrl = user.avatar_url || user.avatarUrl || user.imageUrl || user.avatar || '';

    var avEl = footer.querySelector('.dash-drawer-user__avatar');
    var nameEl = footer.querySelector('.dash-drawer-user__name');
    var roleEl = footer.querySelector('.dash-drawer-user__role');

    if (avEl) {
      if (imgUrl) {
        avEl.textContent = '';
        var img = document.createElement('img');
        img.src = imgUrl;
        img.alt = '';
        avEl.appendChild(img);
      } else {
        avEl.textContent = (name.charAt(0) || 'U').toUpperCase();
      }
    }
    if (nameEl) nameEl.textContent = name;
    if (roleEl) roleEl.textContent = role;
  }

  function hydrateFooterUser(footer) {
    if (window.__qfUser) {
      renderUserInFooter(window.__qfUser, footer);
      return;
    }
    fetch('/api/auth/me', { credentials: 'same-origin' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (data && data.user) {
          window.__qfUser = data.user;
          renderUserInFooter(data.user, footer);
        }
      })
      .catch(function () {});
  }

  var WORKSPACE_CHILD_LABELS = [
    'whiteboarding',
    'project planning',
    'mind map',
    'kanban board',
    'perspective',
    'brainstorm',
    'document generation',
    'leaf'
  ];

  var WORKSPACE_MODULE_CATALOG = [
    {
      key: 'whiteboard',
      label: 'Whiteboarding',
      blurb: 'Infinite visual canvas for diagrams, stickies, wireframes, and collaboration',
      tint: '#eef2ff',
      ink: '#4262ff',
      icon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/><path d="m7.5 12.5 2.5-2.5 2 2 4-4"/></svg>'
    },
    {
      key: 'project-planning',
      label: 'Project Planning',
      blurb: 'Interactive Gantt & Milestones, Kanban, WBS Tree, Timesheets, and RAID Log',
      tint: '#f1f5f9',
      ink: '#0f172a',
      icon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><path d="M8 14h4M8 17h8"/></svg>'
    },
    {
      key: 'mindmap',
      label: 'Mind Map',
      blurb: 'Central idea with branching concept nodes and AI expansion',
      tint: '#eef2ff',
      ink: '#4f46e5',
      icon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><circle cx="5" cy="6" r="2"/><circle cx="19" cy="6" r="2"/><circle cx="5" cy="18" r="2"/><circle cx="19" cy="18" r="2"/><path d="M9.5 10.5 6.5 7.5M14.5 10.5l3-3M9.5 13.5l-3 3M14.5 13.5l3 3"/></svg>'
    },
    {
      key: 'kanban',
      label: 'Kanban Board',
      blurb: 'Structured To Do, In Progress, and Done workflow lanes',
      tint: '#fff7ed',
      ink: '#ea580c',
      icon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="6" height="14" x="4" y="5" rx="1"/><rect width="6" height="10" x="14" y="5" rx="1"/></svg>'
    },
    {
      key: 'perspective',
      label: 'Perspective',
      blurb: 'Multi-angle strategy matrices, SWOT, and decision frameworks',
      tint: '#f5f3ff',
      ink: '#7c3aed',
      icon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>'
    },
    {
      key: 'brainstorm',
      label: 'Brainstorm',
      blurb: 'Rapid ideation sticky clusters, voting, and theme synthesis',
      tint: '#fef9c3',
      ink: '#ca8a04',
      icon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2Z"/></svg>'
    },
    {
      key: 'docs',
      label: 'Document Generation',
      blurb: 'Structured specs, proposals, and AI-assisted canvas documents',
      tint: '#ecfdf5',
      ink: '#059669',
      icon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>'
    },
    {
      key: 'leaf',
      label: 'Leaf',
      blurb: 'Collaborative knowledge pages linked directly to your project workspace',
      tint: '#ecfdf5',
      ink: '#15803d',
      icon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/></svg>'
    }
  ];

  var LABEL_TO_MODULE_KEY = {
    'whiteboarding': 'whiteboard',
    'project planning': 'project-planning',
    'mind map': 'mindmap',
    'kanban board': 'kanban',
    'perspective': 'perspective',
    'brainstorm': 'brainstorm',
    'document generation': 'docs',
    'leaf': 'leaf'
  };

  function resolveModuleKeyFromLink(linkEl) {
    if (!linkEl) return 'whiteboard';
    var fw = (linkEl.getAttribute('data-create-framework') || '').trim().toLowerCase();
    if (fw) {
      if (fw === 'document-generation' || fw === 'doc-gen' || fw === 'document') return 'docs';
      if (fw === 'whiteboarding') return 'whiteboard';
      if (fw === 'mind-map') return 'mindmap';
      return fw;
    }
    var txt = (linkEl.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    return LABEL_TO_MODULE_KEY[txt] || 'whiteboard';
  }

  /* ---- Global "Add Workspace & Templates" Modal (Convex-synced across all workspace pages) ---- */
  var wsModalState = {
    project: null,
    enabledModules: ['whiteboard', 'project-planning', 'mindmap', 'perspective', 'brainstorm', 'leaf'],
    activeModule: 'whiteboard',
    focusedModule: null,
    busy: false
  };

  function ensureGlobalAddWorkspaceModal() {
    var backdrop = document.getElementById('qf-global-add-workspace-modal');
    if (backdrop) return backdrop;

    backdrop = document.createElement('div');
    backdrop.id = 'qf-global-add-workspace-modal';
    backdrop.className = 'qf-ws-modal-backdrop';
    backdrop.hidden = true;
    backdrop.innerHTML =
      '<div class="qf-ws-modal" role="dialog" aria-modal="true" aria-labelledby="qf-ws-modal-heading">' +
        '<button class="qf-ws-modal__close" id="qf-ws-modal-close" type="button" aria-label="Close modal">&times;</button>' +
        '<h3 class="qf-ws-modal__title" id="qf-ws-modal-heading">Add Workspace &amp; Templates</h3>' +
        '<p class="qf-ws-modal__sub">Add or switch to a workspace module in this project, or insert a starter template:</p>' +
        '<div class="qf-ws-modal__project-pill" id="qf-ws-modal-project-pill">Syncing active project…</div>' +
        '<div class="qf-ws-modal__grid" id="qf-ws-modal-grid"></div>' +
        '<div class="qf-ws-modal__foot">' +
          '<button class="btn btn--ghost" id="qf-ws-modal-browse-templates" type="button" style="display:inline-flex;align-items:center;gap:7px;">' +
            '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="7" x="3" y="3" rx="1"/><rect width="9" height="7" x="3" y="14" rx="1"/><rect width="5" height="7" x="16" y="14" rx="1"/></svg>' +
            '<span>Browse All Canvas Templates&hellip;</span>' +
          '</button>' +
          '<button class="btn btn--ghost" id="qf-ws-modal-cancel" type="button">Close</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(backdrop);

    function closeModal() {
      backdrop.classList.remove('is-open');
      setTimeout(function () {
        if (!backdrop.classList.contains('is-open')) backdrop.hidden = true;
      }, 170);
    }

    backdrop.querySelector('#qf-ws-modal-close').addEventListener('click', closeModal);
    backdrop.querySelector('#qf-ws-modal-cancel').addEventListener('click', closeModal);
    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop) closeModal();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !backdrop.hidden) closeModal();
    });

    backdrop.querySelector('#qf-ws-modal-browse-templates').addEventListener('click', function () {
      closeModal();
      window.location.href = '/resources/templates/';
    });

    backdrop.querySelector('#qf-ws-modal-grid').addEventListener('click', function (e) {
      var tplBtn = e.target.closest('[data-qf-open-templates]');
      if (tplBtn) {
        closeModal();
        window.location.href = '/resources/templates/';
        return;
      }
      var card = e.target.closest('[data-qf-ws-module]');
      if (!card || wsModalState.busy) return;
      var modKey = card.getAttribute('data-qf-ws-module');
      handleGlobalWorkspaceModuleAction(modKey, card, closeModal);
    });

    return backdrop;
  }

  function renderGlobalAddWorkspaceCards() {
    var grid = document.getElementById('qf-ws-modal-grid');
    var pill = document.getElementById('qf-ws-modal-project-pill');
    if (!grid) return;

    if (pill) {
      pill.textContent = wsModalState.project && wsModalState.project.title
        ? ('Project: ' + wsModalState.project.title)
        : 'Current Project Workspace';
    }

    var cardsHtml = WORKSPACE_MODULE_CATALOG.map(function (meta) {
      var isCurrent = wsModalState.activeModule === meta.key;
      var isAdded = isCurrent || wsModalState.enabledModules.indexOf(meta.key) !== -1;
      var isFocused = wsModalState.focusedModule === meta.key;
      var badgeClass = isCurrent
        ? 'qf-ws-badge qf-ws-badge--active'
        : (isAdded ? 'qf-ws-badge qf-ws-badge--added' : 'qf-ws-badge qf-ws-badge--add');
      var badgeText = isCurrent ? 'Active' : (isAdded ? 'Added' : '+ Add');

      return '<button class="qf-ws-modal__card' + (isFocused ? ' is-focused' : '') + '" data-qf-ws-module="' + meta.key + '" type="button">' +
        '<span class="qf-ws-modal__icon" style="background:' + meta.tint + ';color:' + meta.ink + ';" aria-hidden="true">' + meta.icon + '</span>' +
        '<span class="qf-ws-modal__body">' +
          '<span class="qf-ws-modal__top">' +
            '<strong>' + meta.label + '</strong>' +
            '<span class="' + badgeClass + '">' + badgeText + '</span>' +
          '</span>' +
          '<small>' + meta.blurb + '</small>' +
        '</span>' +
      '</button>';
    }).join('');

    cardsHtml +=
      '<button class="qf-ws-modal__card" data-qf-open-templates="true" type="button">' +
        '<span class="qf-ws-modal__icon" style="background:#f1f5f9;color:#475569;" aria-hidden="true">' +
          '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="7" x="3" y="3" rx="1"/><rect width="9" height="7" x="3" y="14" rx="1"/><rect width="5" height="7" x="16" y="14" rx="1"/></svg>' +
        '</span>' +
        '<span class="qf-ws-modal__body">' +
          '<span class="qf-ws-modal__top">' +
            '<strong>Templates</strong>' +
            '<span class="qf-ws-badge qf-ws-badge--library">Library</span>' +
          '</span>' +
          '<small>Insert structural frameworks &amp; starter layouts onto the canvas</small>' +
        '</span>' +
      '</button>';

    grid.innerHTML = cardsHtml;

    if (wsModalState.focusedModule) {
      var focusedEl = grid.querySelector('[data-qf-ws-module="' + wsModalState.focusedModule + '"]');
      if (focusedEl && typeof focusedEl.scrollIntoView === 'function') {
        focusedEl.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  async function hydrateActiveProjectForModal() {
    try {
      var res = await fetch('/api/boards', { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) return;
      var data = await res.json();
      var boards = Array.isArray(data.boards) ? data.boards : [];
      if (!boards.length) return;
      var latest = boards[0];
      wsModalState.project = latest;
      wsModalState.activeModule = latest.activeModule || 'whiteboard';
      wsModalState.enabledModules = Array.isArray(latest.enabledModules) && latest.enabledModules.length
        ? latest.enabledModules.slice()
        : [wsModalState.activeModule];
      renderGlobalAddWorkspaceCards();
    } catch (err) {}
  }

  async function handleGlobalWorkspaceModuleAction(modKey, cardEl, closeModal) {
    wsModalState.busy = true;
    if (cardEl) cardEl.classList.add('is-busy');
    try {
      var targetBoard = wsModalState.project;
      if (!targetBoard || !targetBoard.id) {
        var meta = WORKSPACE_MODULE_CATALOG.find(function (m) { return m.key === modKey; }) || { label: 'Project Workspace' };
        var createRes = await fetch('/api/boards', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: meta.label + ' Workspace',
            category: 'Strategy & Planning',
            state: {
              version: 2,
              items: [],
              connectors: [],
              paths: [],
              enabledModules: [modKey],
              activeModule: modKey,
              workspaceMode: modKey === 'project-planning' ? 'project-planning' : 'canvas'
            }
          })
        });
        if (createRes.ok) {
          var createdData = await createRes.json();
          targetBoard = createdData.board || null;
          wsModalState.project = targetBoard;
        }
      } else {
        var modRes = await fetch('/api/boards/' + encodeURIComponent(targetBoard.id) + '/modules', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            addModule: modKey,
            activeModule: modKey,
            enabledModules: wsModalState.enabledModules
          })
        });
        if (modRes.ok) {
          var modData = await modRes.json();
          if (Array.isArray(modData.enabledModules)) wsModalState.enabledModules = modData.enabledModules;
          wsModalState.activeModule = modData.activeModule || modKey;
        }
      }

      if (wsModalState.enabledModules.indexOf(modKey) === -1) {
        wsModalState.enabledModules.push(modKey);
      }
      wsModalState.activeModule = modKey;
      renderGlobalAddWorkspaceCards();

      var boardId = targetBoard && targetBoard.id ? targetBoard.id : '';
      var boardTitle = targetBoard && targetBoard.title ? targetBoard.title : 'Project Workspace';
      closeModal();

      if (modKey === 'leaf') {
        window.location.href = '/dashboard/leaf/' +
          (boardId ? ('?board=' + encodeURIComponent(boardId) + '&title=' + encodeURIComponent(boardTitle)) : '');
        return;
      }
      if (boardId) {
        window.location.href = '/app/?board=' + encodeURIComponent(boardId) + '&module=' + encodeURIComponent(modKey);
      } else {
        window.location.href = '/app/?module=' + encodeURIComponent(modKey);
      }
    } finally {
      wsModalState.busy = false;
      if (cardEl) cardEl.classList.remove('is-busy');
    }
  }

  function openGlobalAddWorkspaceModal(focusedMod) {
    wsModalState.focusedModule = focusedMod || null;
    var backdrop = ensureGlobalAddWorkspaceModal();
    renderGlobalAddWorkspaceCards();
    backdrop.hidden = false;
    requestAnimationFrame(function () {
      backdrop.classList.add('is-open');
    });
    hydrateActiveProjectForModal();
  }

  window.QFOpenAddWorkspaceModal = openGlobalAddWorkspaceModal;

  function initWorkspacesDropdown(sidebar) {
    if (!sidebar) return;
    // Unify duplicate "Team Members" (/dashboard/team/) into "People & Teams" (/dashboard/people/)
    sidebar.querySelectorAll('a[href="/dashboard/team/"], button#nav-team, [data-filter="team"]').forEach(function (dup) {
      dup.hidden = true;
      dup.style.display = 'none';
    });
    var navEl = sidebar.querySelector('.dash-nav');
    if (!navEl || navEl.querySelector('.dash-nav-group[data-ws-group="workspaces-pages"]')) return;

    var labels = Array.prototype.slice.call(navEl.querySelectorAll('.dash-sidebar__section-label'));
    var wsLabel = null;
    for (var i = 0; i < labels.length; i += 1) {
      if ((labels[i].textContent || '').trim().toLowerCase() === 'workspaces & pages') {
        wsLabel = labels[i];
        break;
      }
    }
    if (!wsLabel) return;

    // Collect the exact 7 child links belonging to Workspaces & Pages (leaving Templates outside)
    var foundMap = Object.create(null);
    var node = wsLabel.nextElementSibling;
    while (node && !node.classList.contains('dash-sidebar__section-label')) {
      var next = node.nextElementSibling;
      if (node.tagName === 'A' && node.classList.contains('dash-nav__item')) {
        var text = (node.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (WORKSPACE_CHILD_LABELS.indexOf(text) !== -1 && !foundMap[text]) {
          foundMap[text] = node;
        }
      }
      node = next;
    }

    var childLinks = [];
    for (var j = 0; j < WORKSPACE_CHILD_LABELS.length; j += 1) {
      var key = WORKSPACE_CHILD_LABELS[j];
      if (foundMap[key]) childLinks.push(foundMap[key]);
    }
    if (!childLinks.length) return;

    // Build the collapsible dropdown group
    var group = document.createElement('div');
    group.className = 'dash-nav-group';
    group.setAttribute('data-ws-group', 'workspaces-pages');

    var trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'dash-nav__item dash-nav-group__trigger';
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', 'dash-ws-children');
    trigger.innerHTML =
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<polygon points="12 2 2 7 12 12 22 7 12 2"/>' +
        '<polyline points="2 17 12 22 22 17"/>' +
        '<polyline points="2 12 12 17 22 12"/>' +
      '</svg>' +
      '<span class="dash-nav-group__label">Workspaces &amp; Pages</span>' +
      '<span class="dash-nav-group__chevron" aria-hidden="true">' +
        '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
          '<polyline points="6 9 12 15 18 9"/>' +
        '</svg>' +
      '</span>';

    var list = document.createElement('div');
    list.className = 'dash-nav-group__list';
    list.id = 'dash-ws-children';
    list.hidden = true;

    wsLabel.parentNode.insertBefore(group, wsLabel);
    wsLabel.remove();
    group.appendChild(trigger);
    group.appendChild(list);

    var hasActiveChild = false;
    childLinks.forEach(function (link) {
      link.classList.add('dash-nav-group__child');
      if (link.classList.contains('is-active')) hasActiveChild = true;
      var modKey = resolveModuleKeyFromLink(link);
      link.setAttribute('data-ws-modal-module', modKey);
      link.addEventListener('click', function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        openGlobalAddWorkspaceModal(modKey);
      }, true);
      list.appendChild(link);
    });

    function setInlineExpanded(expanded) {
      trigger.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      group.classList.toggle('is-open', expanded);
      list.hidden = !expanded;
    }

    if (hasActiveChild) {
      trigger.classList.add('has-active-child');
      setInlineExpanded(true);
    }

    // Build floating hover dialog popup mounted on document.body (never clipped by sidebar scroll)
    var existingPopover = document.getElementById('dash-ws-popover');
    if (existingPopover) existingPopover.remove();

    var popover = document.createElement('div');
    popover.id = 'dash-ws-popover';
    popover.className = 'dash-ws-popover';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', 'Workspaces & Pages');
    popover.hidden = true;

    var popHead = document.createElement('div');
    popHead.className = 'dash-ws-popover__head';
    popHead.innerHTML =
      '<span class="dash-ws-popover__title">Workspaces &amp; Pages</span>' +
      '<span class="dash-ws-popover__count">' + childLinks.length + '</span>';

    var popList = document.createElement('div');
    popList.className = 'dash-ws-popover__list';

    var popoverPairs = [];
    childLinks.forEach(function (origLink) {
      var item = document.createElement('a');
      item.className = 'dash-ws-popover__item';
      item.href = origLink.getAttribute('href') || '#';
      if (origLink.hasAttribute('data-create-framework')) {
        item.setAttribute('data-create-framework', origLink.getAttribute('data-create-framework'));
      }
      var svg = origLink.querySelector('svg');
      var labelSpan = origLink.querySelector('span');
      if (svg) item.appendChild(svg.cloneNode(true));
      var textSpan = document.createElement('span');
      textSpan.className = 'dash-ws-popover__item-label';
      textSpan.textContent = labelSpan ? labelSpan.textContent.trim() : (origLink.textContent || '').trim();
      item.appendChild(textSpan);

      item.addEventListener('click', function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        hidePopover(true);
        openGlobalAddWorkspaceModal(resolveModuleKeyFromLink(origLink));
      }, true);

      popList.appendChild(item);
      popoverPairs.push({ orig: origLink, item: item });
    });

    popover.appendChild(popHead);
    popover.appendChild(popList);
    document.body.appendChild(popover);

    var closeTimer = null;
    var popoverVisible = false;
    var finePointerMq = window.matchMedia('(hover: hover) and (pointer: fine)');

    function syncPopoverActive() {
      var anyActive = false;
      popoverPairs.forEach(function (pair) {
        var active = pair.orig.classList.contains('is-active');
        pair.item.classList.toggle('is-active', active);
        if (active) anyActive = true;
      });
      trigger.classList.toggle('has-active-child', anyActive);
    }

    function positionPopover() {
      var triggerRect = trigger.getBoundingClientRect();
      var sidebarRect = sidebar.getBoundingClientRect();
      var gap = 10;
      var left = Math.round(sidebarRect.right + gap);
      var popHeight = popover.offsetHeight || 320;
      var popWidth = popover.offsetWidth || 248;

      if (left + popWidth > window.innerWidth - 12) {
        left = Math.max(12, Math.round(triggerRect.right + 8));
      }
      var top = Math.round(triggerRect.top - 8);
      if (top + popHeight > window.innerHeight - 12) {
        top = Math.max(12, window.innerHeight - popHeight - 12);
      }
      if (top < 12) top = 12;

      popover.style.left = left + 'px';
      popover.style.top = top + 'px';
    }

    function showPopover() {
      if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
      syncPopoverActive();
      popover.hidden = false;
      positionPopover();
      popoverVisible = true;
      requestAnimationFrame(function () {
        if (popoverVisible) popover.classList.add('is-open');
      });
    }

    function hidePopover(immediate) {
      if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
      if (!popoverVisible && popover.hidden) return;
      popoverVisible = false;
      popover.classList.remove('is-open');
      if (immediate) {
        popover.hidden = true;
      } else {
        closeTimer = setTimeout(function () {
          if (!popoverVisible) popover.hidden = true;
          closeTimer = null;
        }, 160);
      }
    }

    function scheduleHidePopover() {
      if (closeTimer) clearTimeout(closeTimer);
      closeTimer = setTimeout(function () {
        hidePopover(false);
      }, 180);
    }

    trigger.addEventListener('mouseenter', function () {
      if (!finePointerMq.matches) return;
      if (sidebar.classList.contains('is-drawer-open')) return;
      showPopover();
    });

    trigger.addEventListener('mouseleave', function () {
      if (!finePointerMq.matches) return;
      scheduleHidePopover();
    });

    popover.addEventListener('mouseenter', function () {
      if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
    });

    popover.addEventListener('mouseleave', function () {
      scheduleHidePopover();
    });

    trigger.addEventListener('click', function (e) {
      e.preventDefault();
      var nextExpanded = trigger.getAttribute('aria-expanded') !== 'true';
      hidePopover(true);
      setInlineExpanded(nextExpanded);
    });

    window.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && popoverVisible) {
        hidePopover(true);
        trigger.focus();
      }
    });

    document.addEventListener('click', function (e) {
      if (!popoverVisible) return;
      if (popover.contains(e.target) || trigger.contains(e.target)) return;
      hidePopover(true);
    });

    window.addEventListener('resize', function () {
      if (popoverVisible) positionPopover();
    });
  }

  function initWorkspaceNav() {
    var sidebar = document.querySelector('.dash-sidebar');
    var topbar = document.querySelector('.dash-top');
    if (!sidebar || !topbar) return;

    if (!sidebar.id) sidebar.id = 'dash-sidebar';

    // 1. Ensure hamburger button exists in the sticky top header
    var btn = document.getElementById('dash-menu-toggle') || topbar.querySelector('.dash-hamburger');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'dash-menu-toggle';
      btn.className = 'dash-hamburger';
      btn.setAttribute('aria-label', 'Open navigation menu');
      btn.setAttribute('aria-expanded', 'false');
      btn.setAttribute('aria-controls', sidebar.id);
      btn.innerHTML =
        '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
          '<line x1="3" y1="6" x2="21" y2="6"/>' +
          '<line x1="3" y1="12" x2="21" y2="12"/>' +
          '<line x1="3" y1="18" x2="21" y2="18"/>' +
        '</svg>';

      var leftWrap = topbar.querySelector('.dash-top__left');
      if (leftWrap) {
        leftWrap.insertBefore(btn, leftWrap.firstChild);
      } else {
        var logo = topbar.querySelector('.logo');
        leftWrap = document.createElement('div');
        leftWrap.className = 'dash-top__left';
        topbar.insertBefore(leftWrap, topbar.firstChild);
        leftWrap.appendChild(btn);
        if (logo) leftWrap.appendChild(logo);
      }
    }

    // 2. Ensure mobile drawer top header (brand logo + close 'X' button)
    var drawerHead = sidebar.querySelector('.dash-sidebar__mobile-head');
    if (!drawerHead) {
      drawerHead = document.createElement('div');
      drawerHead.className = 'dash-sidebar__mobile-head';
      drawerHead.innerHTML =
        '<a class="logo" href="/" aria-label="QuantalFlow home">' +
          '<img class="logo__mark" src="/assets/img/logo.png" width="28" height="28" alt="" />' +
          '<span class="logo__word">QuantalFlow</span>' +
        '</a>' +
        '<button type="button" class="dash-sidebar__close" aria-label="Close navigation menu">' +
          '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">' +
            '<line x1="18" y1="6" x2="6" y2="18"/>' +
            '<line x1="6" y1="6" x2="18" y2="18"/>' +
          '</svg>' +
        '</button>';
      sidebar.insertBefore(drawerHead, sidebar.firstChild);
    }

    // 3. Ensure "Main" category label sits above primary links when grouped
    var navEl = sidebar.querySelector('.dash-nav');
    if (navEl && navEl.children.length > 5 && !navEl.firstElementChild.classList.contains('dash-sidebar__section-label')) {
      var mainLabel = document.createElement('div');
      mainLabel.className = 'dash-sidebar__section-label dash-sidebar__section-label--first';
      mainLabel.textContent = 'Main';
      navEl.insertBefore(mainLabel, navEl.firstChild);
    }

    // 3b. Convert "Workspaces & Pages" into a dropdown group with hover popup dialog
    initWorkspacesDropdown(sidebar);

    // 4. Wrap scrollable body (CTA + nav) so header & footer stay pinned on mobile
    if (!sidebar.querySelector('.dash-sidebar__scroll')) {
      var scrollWrap = document.createElement('div');
      scrollWrap.className = 'dash-sidebar__scroll';
      var cta = sidebar.querySelector('.dash-sidebar__create');
      if (cta) scrollWrap.appendChild(cta);
      if (navEl) scrollWrap.appendChild(navEl);
      sidebar.appendChild(scrollWrap);
    }

    // 5. Pinned bottom footer: user profile summary + Settings & Log out actions
    var footer = sidebar.querySelector('.dash-sidebar__footer');
    if (!footer) {
      footer = document.createElement('div');
      footer.className = 'dash-sidebar__footer';
      footer.innerHTML =
        '<a class="dash-drawer-user" href="/profile/" aria-label="Open profile settings">' +
          '<span class="dash-drawer-user__avatar" aria-hidden="true">&mdash;</span>' +
          '<span class="dash-drawer-user__meta">' +
            '<span class="dash-drawer-user__name">Loading&hellip;</span>' +
            '<span class="dash-drawer-user__role">Workspace</span>' +
          '</span>' +
        '</a>' +
        '<div class="dash-drawer-footer__actions">' +
          '<a class="dash-drawer-footer__btn" href="/profile/" aria-label="Settings">' +
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>' +
            '<span>Settings</span>' +
          '</a>' +
          '<button type="button" class="dash-drawer-footer__btn dash-drawer-footer__btn--logout" aria-label="Log out">' +
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>' +
            '<span>Log out</span>' +
          '</button>' +
        '</div>';
      sidebar.appendChild(footer);
      hydrateFooterUser(footer);

      var drawerLogout = footer.querySelector('.dash-drawer-footer__btn--logout');
      if (drawerLogout) {
        drawerLogout.addEventListener('click', async function () {
          drawerLogout.disabled = true;
          var labelSpan = drawerLogout.querySelector('span');
          if (labelSpan) labelSpan.textContent = 'Logging out…';
          try {
            Object.keys(localStorage).forEach(function (k) {
              if (k.indexOf('quantalflow_') === 0) localStorage.removeItem(k);
            });
            sessionStorage.clear();
            await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
          } catch (e) {}
          window.location.replace('/login/?logged_out=1');
        });
      }
    }

    // 6. Ensure semi-transparent dark backdrop exists
    var backdrop = document.querySelector('.dash-sidebar-backdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.className = 'dash-sidebar-backdrop';
      backdrop.setAttribute('aria-hidden', 'true');
      document.body.appendChild(backdrop);
    }

    var closeBtn = drawerHead.querySelector('.dash-sidebar__close');
    var isOpen = false;

    function openDrawer() {
      if (isOpen) return;
      isOpen = true;
      sidebar.classList.add('is-drawer-open');
      sidebar.setAttribute('role', 'dialog');
      sidebar.setAttribute('aria-modal', 'true');
      backdrop.classList.add('is-visible');
      btn.setAttribute('aria-expanded', 'true');
      btn.setAttribute('aria-label', 'Close navigation menu');
      document.documentElement.classList.add('dash-drawer-locked');
      document.body.classList.add('dash-drawer-locked');
      if (closeBtn) closeBtn.focus();
    }

    function closeDrawer(restoreFocus) {
      if (!isOpen) return;
      isOpen = false;
      sidebar.classList.remove('is-drawer-open');
      sidebar.removeAttribute('role');
      sidebar.removeAttribute('aria-modal');
      backdrop.classList.remove('is-visible');
      btn.setAttribute('aria-expanded', 'false');
      btn.setAttribute('aria-label', 'Open navigation menu');
      document.documentElement.classList.remove('dash-drawer-locked');
      document.body.classList.remove('dash-drawer-locked');
      if (restoreFocus) btn.focus();
    }

    btn.addEventListener('click', function () {
      if (isOpen) closeDrawer(true);
      else openDrawer();
    });

    if (closeBtn) {
      closeBtn.addEventListener('click', function () { closeDrawer(true); });
    }

    backdrop.addEventListener('click', function () { closeDrawer(true); });

    sidebar.addEventListener('click', function (e) {
      if (!isOpen) return;
      if (e.target.closest('.dash-nav-group__trigger')) return;
      var item = e.target.closest('.dash-nav__item, .dash-sidebar__create, .dash-drawer-user, .dash-drawer-footer__btn');
      if (item) closeDrawer(false);
    });

    window.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && isOpen) {
        closeDrawer(true);
      }
    });

    var mq = window.matchMedia(MOBILE_MQ);
    var onMqChange = function (e) {
      if (!e.matches && isOpen) closeDrawer(false);
    };
    if (mq.addEventListener) mq.addEventListener('change', onMqChange);
    else if (mq.addListener) mq.addListener(onMqChange);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initWorkspaceNav);
  } else {
    initWorkspaceNav();
  }
})();
