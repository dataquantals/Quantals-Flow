/* ==========================================================================
   Dashboard — Workspace Hub & Hierarchical Client Router
   - Authenticates user session via /api/auth/me
   - Hierarchical sub-routes:
       /dashboard/                      -> All Boards
       /dashboard/starred/              -> Starred Boards
       /dashboard/space/ai-strategy/    -> AI & Product Strategy
       /dashboard/space/engineering/    -> Engineering & Delivery
       /dashboard/space/ux-discovery/   -> UX & Discovery
   - Generates clean hierarchical board routes:
       /app/<slug>/<code>/<template>    (e.g. /app/assap/002c5f/mindmap)
       /app/<boardId>                   (e.g. /app/q4-intelligent-canvas)
   ========================================================================== */
(function () {
  'use strict';

  var allBoards = [];
  var activeFilter = 'all';
  var searchQuery = '';
  var activeWorkspaceId = 'default';

  function getWorkspaceId() {
    if (activeWorkspaceId && activeWorkspaceId !== 'default') return activeWorkspaceId;
    try {
      var ctx = window.__qfOrgContext;
      if (ctx && ctx.activeOrg && ctx.activeOrg.id) return String(ctx.activeOrg.id);
      var usr = window.__qfUser;
      if (usr && usr.activeOrg && usr.activeOrg.id) return String(usr.activeOrg.id);
    } catch (e) {}
    return activeWorkspaceId || 'default';
  }

  function getLastActiveBoardId(workspaceId) {
    var wsId = String(workspaceId || getWorkspaceId() || 'default').trim() || 'default';
    try {
      return localStorage.getItem('quantalflow_last_active_board_' + wsId) || '';
    } catch (e) {
      return '';
    }
  }

  function saveLastActiveBoardId(boardId, workspaceId) {
    if (!boardId) return;
    var wsId = String(workspaceId || getWorkspaceId() || 'default').trim() || 'default';
    try {
      localStorage.setItem('quantalflow_last_active_board_' + wsId, String(boardId));
    } catch (e) {}
  }

  function boardRouteUrl(boardId) {
    return '/board/' + encodeURIComponent(String(boardId || ''));
  }

  /* Open a board on the page the user last worked on (e.g. Leaf), else the canvas route. */
  function boardOpenUrl(board) {
    var id = board && (board._id || board.id);
    if (!id) return '/app/';
    var mod = board.lastActiveModule || board.activeModule || '';
    if (mod === 'leaf') {
      var mods = Array.isArray(board.enabledModules) ? board.enabledModules.slice() : [];
      if (mods.indexOf('leaf') === -1) mods.push('leaf');
      return '/dashboard/leaf/?board=' + encodeURIComponent(id) +
        '&title=' + encodeURIComponent(board.title || 'Untitled Board') +
        '&modules=' + encodeURIComponent(mods.join(','));
    }
    return boardRouteUrl(id);
  }

  function findBoardById(id) {
    for (var i = 0; i < allBoards.length; i++) {
      if ((allBoards[i]._id || allBoards[i].id) === id) return allBoards[i];
    }
    return null;
  }

  var SPACE_ROUTE_MAP = {
    'all': '/dashboard/',
    'starred': '/dashboard/starred/',
    'files': '/dashboard/files/',
    'team': '/dashboard/team/',
    'AI & Product Strategy': '/dashboard/space/ai-strategy/',
    'Engineering & Delivery': '/dashboard/space/engineering/',
    'UX & Discovery': '/dashboard/space/ux-discovery/'
  };

  function parseDashboardRoute(pathname) {
    var clean = String(pathname || '/dashboard/').replace(/\/+$/, '');
    if (clean === '/dashboard/starred') return 'starred';
    if (clean === '/dashboard/files') return 'files';
    if (clean === '/dashboard/team') return 'team';
    if (clean === '/dashboard/space/ai-strategy') return 'AI & Product Strategy';
    if (clean === '/dashboard/space/engineering') return 'Engineering & Delivery';
    if (clean === '/dashboard/space/ux-discovery') return 'UX & Discovery';
    return 'all';
  }

  function slugify(text) {
    return String(text || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);
  }

  function buildBoardPath(id, template, title) {
    var cleanId = String(id || 'q4-intelligent-canvas').trim();
    // Only append ?module= when the caller asks for a specific module. A bare
    // link lets app.js open the board's own saved activeModule — defaulting to
    // 'project-planning' here is what made canvas boards (mind maps etc.) jump
    // into the planning suite, and the next save then persisted that flip.
    var querySuffix = template ? '?module=' + encodeURIComponent(template) : '';

    // Readable URLs win: /app/data-quantals-plan rather than /app/<slug>/<code>.
    var slug = slugify(title);
    if (slug) return '/app/' + encodeURIComponent(slug) + querySuffix;

    var tokenMatch = cleanId.match(/^(.+)-([0-9a-f]{6})$/i);
    if (tokenMatch) {
      return '/app/' + encodeURIComponent(tokenMatch[1]) + '/' + encodeURIComponent(tokenMatch[2]) + querySuffix;
    }
    return '/app/' + encodeURIComponent(cleanId) + querySuffix;
  }

  function goToLogin() {
    var currentPath = window.location.pathname || '/dashboard/';
    window.location.replace('/login/?next=' + encodeURIComponent(currentPath));
  }

  function timeAgo(ts, verb) {
    var prefix = verb || 'Edited';
    var diffSec = Math.max(1, Math.floor((Date.now() - (ts || Date.now())) / 1000));
    if (diffSec < 60) return prefix + ' just now';
    var m = Math.floor(diffSec / 60);
    if (m < 60) return prefix + ' ' + m + 'm ago';
    var h = Math.floor(m / 60);
    if (h < 24) return prefix + ' ' + h + 'h ago';
    return prefix + ' ' + Math.floor(h / 24) + 'd ago';
  }

  /* ---------- Card tints ----------
     Every board card gets its own colour, assigned automatically: the hue is
     derived from a hash of the board id, so a board keeps the same colour
     across reloads, filters and searches, and a board created later gets one
     with no extra bookkeeping. When two boards hash to the same hue the later
     one walks to the next free slot, so a visible grid never shows the same
     colour twice. The map is built from the full board list (not the filtered
     one) so switching space or searching cannot shuffle anyone's colour. */
  var CARD_HUES = [210, 245, 275, 305, 335, 8, 32, 78, 148, 180];

  function hashString(str) {
    var h = 0;
    for (var i = 0; i < str.length; i++) {
      h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    }
    return Math.abs(h);
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function buildTintMap(boards) {
    var map = {};
    var taken = {};
    var count = CARD_HUES.length;
    (boards || []).forEach(function (b) {
      var slot = hashString(String(b.id || b.title || '')) % count;
      for (var step = 0; step < count && taken[slot]; step++) {
        slot = (slot + 1) % count;
      }
      taken[slot] = true;
      map[b.id] = CARD_HUES[slot];
    });
    return map;
  }

  function applyFilterState(filterName, pushHistoryEntry) {
    if (!document.getElementById('dash-boards-view')) return;
    activeFilter = filterName || 'all';
    document.querySelectorAll('.dash-sidebar .dash-nav__item').forEach(function (item) {
      if (item.classList.contains('dash-nav-group__trigger')) {
        item.classList.remove('has-active-child');
        return;
      }
      var isActive = Boolean(item.dataset && item.dataset.filter && item.dataset.filter === activeFilter);
      item.classList.toggle('is-active', isActive);
      if (isActive) {
        item.setAttribute('aria-current', 'page');
      } else {
        item.removeAttribute('aria-current');
      }
    });

    var boardsView = document.getElementById('dash-boards-view');
    var filesView = document.getElementById('dash-files-view');
    var teamView = document.getElementById('dash-team-view');
    var isFiles = activeFilter === 'files';
    var isTeam = activeFilter === 'team';
    if (boardsView) boardsView.hidden = isFiles || isTeam;
    if (filesView) filesView.hidden = !isFiles;
    if (teamView) teamView.hidden = !isTeam;

    var heading = document.getElementById('dash-boards-heading');
    if (heading) {
      heading.textContent = activeFilter === 'all'
        ? 'Boards in this workspace'
        : activeFilter === 'starred'
          ? 'Starred boards'
          : activeFilter;
    }

    document.title = (activeFilter === 'all' ? 'Dashboard' : activeFilter === 'files' ? 'Files' : activeFilter === 'team' ? 'Team Members' : activeFilter) + ' | QuantalFlow';

    var targetUrl = SPACE_ROUTE_MAP[activeFilter] || '/dashboard/';
    if (pushHistoryEntry && window.history && window.history.pushState && window.location.pathname !== targetUrl) {
      window.history.pushState({ filter: activeFilter }, '', targetUrl);
    }

    if (isFiles) {
      if (window.DashboardFiles && typeof window.DashboardFiles.onShow === 'function') {
        window.DashboardFiles.onShow();
      }
    } else if (isTeam) {
      window.location.replace('/dashboard/people/');
      return;
    } else {
      renderBoards();
    }
  }

  function renderBoards() {
    var grid = document.getElementById('dash-boards-grid');
    if (!grid) return;

    var filtered = allBoards.filter(function (b) {
      if (activeFilter === 'starred' && !b.starred) return false;
      if (activeFilter !== 'all' && activeFilter !== 'starred' && b.category !== activeFilter) return false;
      if (searchQuery) {
        var q = searchQuery.toLowerCase();
        return (b.title || '').toLowerCase().indexOf(q) !== -1 ||
               (b.category || '').toLowerCase().indexOf(q) !== -1;
      }
      return true;
    });

    var countEl = document.getElementById('dash-board-count');
    var starCountEl = document.getElementById('dash-starred-count');
    if (countEl) countEl.textContent = String(allBoards.length);
    if (starCountEl) starCountEl.textContent = String(allBoards.filter(function (b) { return b.starred; }).length);

    var html =
      '<a class="dash-card dash-card--new" href="/app/" id="card-new-blank">' +
        '<span class="dash-card__plus" aria-hidden="true">+</span>' +
        '<p class="dash-card__new-title"><span>Start New</span><span>Collaborative Board</span></p>' +
      '</a>';
    var tintMap = buildTintMap(allBoards);

    filtered.forEach(function (b, idx) {
      var starClass = b.starred ? 'is-starred' : '';
      var safeTitle = escapeHtml(b.title || 'Untitled Board');
      var boardId = b._id || b.id || '';
      var safeId = escapeHtml(boardId);
      var starLabel = (b.starred ? 'Unstar ' : 'Star ') + safeTitle;
      var delLabel = 'Delete ' + safeTitle;
      var boardHref = boardOpenUrl(b);
      var isMruEntry = idx === 0 && activeFilter === 'all' && !searchQuery;
      var perm = b.permission || 'owner';
      var canDel = perm === 'owner' || perm === 'admin' || b.canDelete === true;
      var permLabels = { owner: 'Owner', admin: 'Admin', editor: 'Can Edit', commenter: 'Can Comment', viewer: 'Can View' };
      var sharedTag = b.isShared
        ? ' &bull; <span class="dash-card__role-tag">Shared (' + escapeHtml(permLabels[perm] || perm) + ')</span>'
        : '';
      var timeLabel = b.lastOpenedAt ? timeAgo(b.lastOpenedAt, 'Opened') : timeAgo(b.updatedAt, 'Edited');
      html +=
        '<div class="dash-card dash-card--interactive dash-card--tinted' + (isMruEntry ? ' dash-card--mru' : '') + '" data-board-id="' + safeId + '"' + (isMruEntry ? ' data-mru-entry="true"' : '') + ' style="--dash-tint:' + (tintMap[b.id] || CARD_HUES[0]) + '">' +
          '<div class="dash-card__actions">' +
            '<button class="dash-icon-btn ' + starClass + '" data-star-id="' + safeId + '" type="button" aria-pressed="' + (b.starred ? 'true' : 'false') + '" title="' + starLabel + '" aria-label="' + starLabel + '">&#9733;</button>' +
            (canDel ? '<button class="dash-icon-btn dash-icon-btn--del" data-del-id="' + safeId + '" type="button" title="' + delLabel + '" aria-label="' + delLabel + '"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>' : '') +
          '</div>' +
          '<a class="dash-card__link" href="' + boardHref + '">' +
            '<p>' + safeTitle + '</p>' +
            '<span class="dash-card__meta">' + timeLabel + sharedTag + ' &bull; Open in App &rarr;</span>' +
          '</a>' +
        '</div>';
    });

    if (filtered.length === 0 && (searchQuery || activeFilter !== 'all')) {
      var emptyMsg = searchQuery
        ? 'No boards match “' + escapeHtml(searchQuery) + '”. Try a different search term or start a new board.'
        : activeFilter === 'starred'
          ? 'No starred boards yet. Star any board card to pin it here for quick access.'
          : 'No boards in this space yet. Start a new collaborative board to begin.';
      html += '<div class="dash-empty-state" role="status">' + emptyMsg + '</div>';
    }

    grid.innerHTML = html;

    grid.querySelectorAll('[data-star-id]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        var id = btn.dataset.starId;
        var board = allBoards.find(function (item) { return item.id === id; });
        if (!board) return;
        var nextStarred = !board.starred;

        window.QFOptimistic.run({
          key: 'board:star:' + id,
          snapshot: function () { return allBoards; },
          applyOptimistic: function () {
            var target = allBoards.find(function (item) { return item.id === id; });
            if (target) target.starred = nextStarred;
            renderBoards();
          },
          execute: function (signal) {
            return window.QFOptimistic.fetchJson('/api/boards/' + encodeURIComponent(id), {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              signal: signal,
              body: JSON.stringify({ starred: nextStarred })
            });
          },
          rollback: function (prevBoards) {
            if (Array.isArray(prevBoards)) {
              allBoards = prevBoards;
              renderBoards();
            }
          },
          errorMessage: "We couldn't update your starred board right now. Please check your connection and click Try again."
        });
      });
    });

    grid.querySelectorAll('[data-del-id]').forEach(function (btn) {
      btn.addEventListener('click', async function (e) {
        e.preventDefault();
        e.stopPropagation();
        var id = btn.dataset.delId;
        var board = allBoards.find(function (item) { return item.id === id; });
        var label = board ? '“' + board.title + '”' : 'this board';
        var confirmed = await window.QFDialog.confirm({
          title: 'Delete ' + label + '?',
          message: 'Its plan and saved records will be permanently removed from your workspace.',
          confirmLabel: 'Delete',
          cancelLabel: 'Cancel',
          tone: 'danger'
        });
        if (!confirmed) return;

        window.QFOptimistic.run({
          key: 'board:delete:' + id,
          snapshot: function () { return allBoards; },
          applyOptimistic: function () {
            allBoards = allBoards.filter(function (item) { return item.id !== id; });
            renderBoards();
          },
          execute: function (signal) {
            return window.QFOptimistic.fetchJson('/api/boards/' + encodeURIComponent(id), {
              method: 'DELETE',
              signal: signal
            });
          },
          onCommit: function (data) {
            if (data && data.convexSynced === false) {
              console.warn('[dashboard] board removed locally but Convex mirror failed for', id);
            }
          },
          rollback: function (prevBoards) {
            if (Array.isArray(prevBoards)) {
              allBoards = prevBoards;
              renderBoards();
            }
          },
          errorMessage: "We couldn't delete " + label + " right now. Your board is safe — please check your connection and click Try again."
        });
      });
    });
  }

  async function loadBoards() {
    try {
      var res = await fetch('/api/boards', { credentials: 'same-origin' });
      if (res.ok) {
        var data = await res.json();
        if (data.workspaceId) activeWorkspaceId = String(data.workspaceId);
        allBoards = data.boards || [];
        if (allBoards.length > 0) {
          saveLastActiveBoardId(allBoards[0]._id || allBoards[0].id, activeWorkspaceId);
        }
        applyFilterState(parseDashboardRoute(window.location.pathname), false);
      }
    } catch (e) {}
  }

  var createModal = document.getElementById('modal-create-board');
  var modalHeadingEl = document.getElementById('modal-create-heading');
  var modalSubtitleEl = document.getElementById('modal-create-subtitle');
  var modalServicePillEl = document.getElementById('modal-service-pill');
  var modalTemplatesHeadingEl = document.getElementById('modal-templates-heading');
  var modalSubmitBtnEl = document.getElementById('modal-create-submit');
  var newBoardTitleLabelEl = document.getElementById('new-board-title-label');
  var newBoardDescLabelEl = document.getElementById('new-board-desc-label');
  var newBoardTitleInput = document.getElementById('new-board-title');
  var newBoardCategorySelect = document.getElementById('new-board-category');
  var newBoardDescInput = document.getElementById('new-board-description');
  var frameworkGrid = document.getElementById('create-board-frameworks');
  var templatesGrid = document.getElementById('create-board-templates');
  var createSpaceEl = document.getElementById('create-board-space');
  var frameworkList = Array.isArray(window.WorkspaceFrameworks) ? window.WorkspaceFrameworks : [];
  var selectedFrameworkId = frameworkList.length ? frameworkList[0].id : '';
  var selectedTemplateId = '';
  var boardNameTouched = false;
  var boardCategoryTouched = false;

  function selectedFramework() {
    if (window.WorkspaceFrameworks && window.WorkspaceFrameworks.byId) {
      return window.WorkspaceFrameworks.byId(selectedFrameworkId) || frameworkList[0] || null;
    }
    return frameworkList[0] || null;
  }

  function selectedSuggestedTemplate() {
    var f = selectedFramework();
    if (!f || !Array.isArray(f.templates) || !f.templates.length) return null;
    for (var i = 0; i < f.templates.length; i++) {
      if (f.templates[i].id === selectedTemplateId) return f.templates[i];
    }
    return f.templates[0];
  }

  function renderFrameworkCards() {
    if (!frameworkGrid) return;
    frameworkGrid.innerHTML = frameworkList.map(function (f) {
      var selected = f.id === selectedFrameworkId;
      return '<button class="service-tab-chip' + (selected ? ' is-selected' : '') + '"' +
        ' data-framework="' + f.id + '" type="button" role="radio" aria-checked="' + (selected ? 'true' : 'false') + '">' +
        '<span class="service-tab-chip__icon" aria-hidden="true">' + f.icon + '</span>' +
        '<span class="service-tab-chip__label">' + escapeHtml(f.label) + '</span>' +
      '</button>';
    }).join('');
  }

  function renderSuggestedTemplates() {
    if (!templatesGrid) return;
    var f = selectedFramework();
    var list = (f && Array.isArray(f.templates)) ? f.templates.slice() : [];
    if (modalTemplatesHeadingEl) {
      modalTemplatesHeadingEl.textContent = list.length > 3 ? ('Start from (' + list.length + ' templates)') : 'Start from';
    }
    if (!list.length) {
      templatesGrid.innerHTML = '';
      return;
    }
    var currentTpl = selectedSuggestedTemplate();
    var activeId = currentTpl ? currentTpl.id : list[0].id;
    templatesGrid.innerHTML = list.map(function (tpl) {
      var selected = tpl.id === activeId;
      var previewHtml = (window.WorkspaceFrameworks && typeof window.WorkspaceFrameworks.renderTemplatePreview === 'function')
        ? window.WorkspaceFrameworks.renderTemplatePreview(f.id, tpl, { width: 200, height: 74 })
        : (tpl.previewSvg || '<div style="width:100%;height:100%;display:grid;place-items:center;background:#f3f4f6;color:#2563eb;">' + (f.icon || '') + '</div>');
      var badgeText = (window.WorkspaceFrameworks && typeof window.WorkspaceFrameworks.getTemplateBadge === 'function')
        ? window.WorkspaceFrameworks.getTemplateBadge(f.id, tpl)
        : (tpl.structure || '');

      return '<button class="template-pick-card template-pick-card--visual' + (selected ? ' is-selected' : '') + '"' +
        ' data-suggested-template="' + escapeHtml(tpl.id) + '" type="button" role="radio" aria-checked="' + (selected ? 'true' : 'false') + '" aria-label="' + escapeHtml(tpl.label) + '" title="' + escapeHtml(tpl.label + (badgeText ? ' — ' + badgeText : '')) + '">' +
        '<div class="template-pick-card__preview">' +
          previewHtml +
          '<span class="template-pick-card__check" aria-hidden="true"><svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5 6.5 11.5 12.5 5"/></svg></span>' +
        '</div>' +
        '<span class="template-pick-card__label">' + escapeHtml(tpl.label) + '</span>' +
        (badgeText ? '<span class="template-pick-card__meta" style="display:block;font-size:11px;color:#64748b;margin-top:2px;">' + escapeHtml(badgeText) + '</span>' : '') +
      '</button>';
    }).join('');
  }

  function updateModalCopyForService(f) {
    if (!f) return;
    var shortName = String(f.label || 'workspace').toLowerCase();
    if (modalHeadingEl) {
      modalHeadingEl.textContent = 'New ' + shortName;
    }
    if (modalSubtitleEl) {
      modalSubtitleEl.textContent = 'Pick a type and a starting point. You can change both later.';
    }
    if (newBoardTitleLabelEl) {
      newBoardTitleLabelEl.textContent = 'Name';
    }
    if (newBoardTitleInput && f.namePlaceholder) {
      newBoardTitleInput.placeholder = f.namePlaceholder;
    }
    if (newBoardDescLabelEl) {
      newBoardDescLabelEl.innerHTML = 'Goal <span class="create-board-optional">(optional)</span>';
    }
    if (newBoardDescInput) {
      newBoardDescInput.placeholder = 'What should your team decide or produce here?';
    }
    if (modalTemplatesHeadingEl) {
      modalTemplatesHeadingEl.textContent = 'Start from';
    }
    if (modalSubmitBtnEl) {
      modalSubmitBtnEl.textContent = 'Create ' + shortName;
    }
  }

  function selectSuggestedTemplate(templateId) {
    var f = selectedFramework();
    if (!f || !Array.isArray(f.templates)) return;
    var found = null;
    for (var i = 0; i < f.templates.length; i++) {
      if (f.templates[i].id === templateId) {
        found = f.templates[i];
        break;
      }
    }
    if (!found) return;
    selectedTemplateId = found.id;
    if (newBoardTitleInput && !boardNameTouched) {
      newBoardTitleInput.value = found.defaultTitle || f.defaultTitle;
    }
    renderSuggestedTemplates();
  }

  function selectFramework(id) {
    var f = window.WorkspaceFrameworks && window.WorkspaceFrameworks.byId
      ? window.WorkspaceFrameworks.byId(id)
      : null;
    if (!f) return;
    selectedFrameworkId = f.id;
    var firstTpl = (Array.isArray(f.templates) && f.templates[0]) ? f.templates[0] : null;
    selectedTemplateId = firstTpl ? firstTpl.id : '';
    if (newBoardCategorySelect && !boardCategoryTouched) {
      newBoardCategorySelect.value = f.category;
    }
    var activeSpace = (newBoardCategorySelect && newBoardCategorySelect.value) || f.category;
    if (createSpaceEl) createSpaceEl.textContent = activeSpace;
    if (newBoardTitleInput && !boardNameTouched) {
      newBoardTitleInput.value = (firstTpl && firstTpl.defaultTitle) || f.defaultTitle;
    }
    updateModalCopyForService(f);
    renderFrameworkCards();
    renderSuggestedTemplates();
  }

  function closeCreateBoardModal() {
    if (!createModal) return;
    createModal.hidden = true;
    createModal.classList.remove('is-open');
    createModal.style.display = 'none';
  }

  async function openCreateBoardModal(defaultFrameworkId) {
    if (!frameworkList.length && window.QFLazy) {
      if (createModal) {
        createModal.hidden = false;
        createModal.classList.add('is-open');
        createModal.style.display = 'grid';
        if (templatesGrid) templatesGrid.innerHTML = window.QFLazy.createRouteSkeleton();
      }
      try {
        await window.QFLazy.ensureTemplateCatalogs();
        frameworkList = Array.isArray(window.WorkspaceFrameworks) ? window.WorkspaceFrameworks : [];
        if (frameworkList.length && !selectedFrameworkId) selectedFrameworkId = frameworkList[0].id;
      } catch (err) {
        if (templatesGrid && window.QFLazy) {
          templatesGrid.innerHTML = '';
          window.QFLazy.showRetryBanner(templatesGrid, 'Could not load workspace templates.', function () {
            openCreateBoardModal(defaultFrameworkId);
          });
        }
        return;
      }
    }

    var fallback = defaultFrameworkId || (frameworkList[0] && frameworkList[0].id) || '';
    var framework = window.WorkspaceFrameworks && window.WorkspaceFrameworks.byId
      ? window.WorkspaceFrameworks.byId(fallback)
      : null;

    if (!createModal || !frameworkList.length) {
      createNewBoard(framework || { module: 'project-planning', category: 'Strategy & Planning' }, framework ? framework.defaultTitle : null);
      return;
    }

    var activeFw = framework || frameworkList[0];
    selectedFrameworkId = activeFw.id;
    var firstTpl = (Array.isArray(activeFw.templates) && activeFw.templates[0]) ? activeFw.templates[0] : null;
    selectedTemplateId = firstTpl ? firstTpl.id : '';
    boardNameTouched = false;
    boardCategoryTouched = false;
    if (newBoardTitleInput) {
      newBoardTitleInput.value = (firstTpl && firstTpl.defaultTitle) || activeFw.defaultTitle || 'New Collaborative Board';
    }
    if (newBoardCategorySelect) {
      newBoardCategorySelect.value = activeFw.category;
    }
    if (newBoardDescInput) {
      newBoardDescInput.value = '';
    }
    if (createSpaceEl) createSpaceEl.textContent = activeFw.category;
    updateModalCopyForService(activeFw);
    renderFrameworkCards();
    renderSuggestedTemplates();

    createModal.hidden = false;
    createModal.classList.add('is-open');
    createModal.style.display = 'grid';
    if (newBoardTitleInput) {
      setTimeout(function () {
        newBoardTitleInput.focus();
        newBoardTitleInput.select();
      }, 40);
    }
  }

  async function createNewBoard(framework, titleText, categoryText, descriptionText, templateId) {
    var f = framework || {
      id: 'project-planning',
      module: 'project-planning',
      category: 'Strategy & Planning',
      defaultTitle: 'New Collaborative Board'
    };
    var mod = f.module || 'project-planning';
    var title = String(titleText || f.defaultTitle || 'New Collaborative Board').trim() || 'New Collaborative Board';
    var category = String(categoryText || f.category || 'AI & Product Strategy').trim();
    var description = String(descriptionText || '').trim();
    var built = (window.WorkspaceFrameworks && window.WorkspaceFrameworks.buildInitialWorkspace)
      ? window.WorkspaceFrameworks.buildInitialWorkspace(f.id || mod, templateId, title, description)
      : { items: [], connectors: [], plan: null };

    var initialItems = Array.isArray(built.items) ? built.items : [];
    var initialConnectors = Array.isArray(built.connectors) ? built.connectors : [];
    var modulesMap = {};
    if (mod === 'whiteboard' && built.whiteboardState) {
      modulesMap.whiteboard = {
        version: 2,
        items: initialItems,
        connectors: initialConnectors,
        paths: [],
        whiteboardState: built.whiteboardState
      };
    } else if (mod !== 'project-planning' && initialItems.length) {
      modulesMap[mod] = {
        version: 2,
        items: initialItems,
        connectors: initialConnectors,
        paths: []
      };
    }

    try {
      var res = await fetch('/api/boards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title,
          category: category,
          state: {
            version: 2,
            items: initialItems,
            connectors: initialConnectors,
            paths: [],
            modules: modulesMap,
            enabledModules: [mod],
            description: description,
            selectedTemplate: templateId || '',
            workspaceMode: mod === 'project-planning' ? 'project-planning' : 'canvas',
            activeModule: mod
          }
        })
      });
      if (res.ok) {
        var data = await res.json();
        var id = data.board && data.board.id;
        if (id) {
          if (mod === 'project-planning' && built.plan) {
            try {
              localStorage.setItem('quantalflow_pp_state_v2_' + id, JSON.stringify(built.plan));
            } catch (e) {}
            try {
              await fetch('/api/projects/' + encodeURIComponent(id), {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ plan: built.plan, stateVersion: 2 })
              });
            } catch (e) {}
          }
          window.location.href = '/app/?board=' + encodeURIComponent(id) +
            '&template=' + encodeURIComponent(mod) +
            '&module=' + encodeURIComponent(mod);
          return;
        }
      }
    } catch (e) {}
    window.location.href = '/app/?module=' + encodeURIComponent(mod);
  }

  document.getElementById('modal-create-close')?.addEventListener('click', closeCreateBoardModal);
  document.getElementById('modal-create-cancel')?.addEventListener('click', closeCreateBoardModal);
  createModal?.addEventListener('click', function (e) {
    if (e.target === createModal) closeCreateBoardModal();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && createModal && !createModal.hidden) {
      closeCreateBoardModal();
    }
  });

  frameworkGrid?.addEventListener('click', function (e) {
    var card = e.target.closest('[data-framework]');
    if (!card) return;
    selectFramework(card.dataset.framework);
  });

  templatesGrid?.addEventListener('click', function (e) {
    var card = e.target.closest('[data-suggested-template]');
    if (!card) return;
    selectSuggestedTemplate(card.dataset.suggestedTemplate);
  });

  templatesGrid?.addEventListener('dblclick', function (e) {
    var card = e.target.closest('[data-suggested-template]');
    if (!card) return;
    selectSuggestedTemplate(card.dataset.suggestedTemplate);
    document.getElementById('modal-create-submit')?.click();
  });

  document.getElementById('modal-create-submit')?.addEventListener('click', function () {
    var framework = selectedFramework();
    var tpl = selectedSuggestedTemplate();
    var title = (newBoardTitleInput && newBoardTitleInput.value.trim()) ||
      (tpl && tpl.defaultTitle) ||
      (framework && framework.defaultTitle) ||
      'New Collaborative Board';
    var category = (newBoardCategorySelect && newBoardCategorySelect.value) ||
      (framework && framework.category) ||
      'Strategy & Planning';
    var description = (newBoardDescInput && newBoardDescInput.value.trim()) || '';
    closeCreateBoardModal();
    createNewBoard(framework, title, category, description, tpl ? tpl.id : '');
  });

  newBoardTitleInput?.addEventListener('input', function () {
    boardNameTouched = true;
  });

  newBoardCategorySelect?.addEventListener('change', function () {
    boardCategoryTouched = true;
    if (createSpaceEl) createSpaceEl.textContent = newBoardCategorySelect.value;
  });

  newBoardTitleInput?.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('modal-create-submit')?.click();
    }
  });

  newBoardDescInput?.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('modal-create-submit')?.click();
    }
  });

  /* Intercept sidebar "Workspaces & Pages" clicks (Project Planning WBS,
     Mind Map Ideas, Kanban Board Agile, Perspective Matrix, Brainstorm Canvas)
     so they open the service-specific project details & template dialog
     rather than navigating straight to the canvas. */
  document.querySelectorAll('[data-create-framework]').forEach(function (link) {
    link.addEventListener('click', function (e) {
      e.preventDefault();
      var fwId = link.getAttribute('data-create-framework') || 'project-planning';
      openCreateBoardModal(fwId);
    });
  });

  /* The "Start New Collaborative Board" card exists twice: as static markup for
     the first paint, then again inside renderBoards() after the boards load.
     Delegating on the grid keeps one handler for both copies instead of
     rebinding after every render, and the static href stays as a no-JS fallback.
     Keep "Start New Collaborative Board" strictly for creating a brand-new canvas,
     while the main board entry card immediately routes to the user's MRU board. */
  var boardsGrid = document.getElementById('dash-boards-grid');
  if (boardsGrid) {
    boardsGrid.addEventListener('click', function (e) {
      if (e.target.closest('[data-star-id], [data-del-id]')) return;

      var newCard = e.target.closest('.dash-card--new');
      if (newCard) {
        e.preventDefault();
        openCreateBoardModal('project-planning');
        return;
      }

      var boardCard = e.target.closest('.dash-card--tinted');
      if (!boardCard) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;

      var clickedBoardId = boardCard.getAttribute('data-board-id') || '';
      var isMruCard = boardCard.hasAttribute('data-mru-entry') || !clickedBoardId;
      if (isMruCard) {
        if (allBoards.length > 0) {
          e.preventDefault();
          var mruBoard = allBoards[0];
          var mruId = mruBoard._id || mruBoard.id;
          saveLastActiveBoardId(mruId, getWorkspaceId());
          window.location.href = boardOpenUrl(mruBoard);
          return;
        }
        var cachedId = getLastActiveBoardId(getWorkspaceId());
        if (cachedId) {
          e.preventDefault();
          window.location.href = boardRouteUrl(cachedId);
          return;
        }
      }

      if (clickedBoardId) {
        e.preventDefault();
        saveLastActiveBoardId(clickedBoardId, getWorkspaceId());
        var clickedBoard = findBoardById(clickedBoardId);
        window.location.href = clickedBoard ? boardOpenUrl(clickedBoard) : boardRouteUrl(clickedBoardId);
      }
    });
  }

  /* Sidebar filters with Client-Side History API Navigation */
  document.querySelectorAll('.dash-nav__item[data-filter]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      applyFilterState(btn.dataset.filter || 'all', true);
    });
  });

  window.addEventListener('popstate', function (e) {
    var filter = (e.state && e.state.filter) || parseDashboardRoute(window.location.pathname);
    applyFilterState(filter, false);
  });

  var searchInput = document.getElementById('dash-search-input');
  if (searchInput) {
    searchInput.addEventListener('input', function () {
      searchQuery = searchInput.value.trim();
      renderBoards();
    });
  }

  var createBoardBtn = document.getElementById('btn-create-board');
  if (createBoardBtn) {
    createBoardBtn.addEventListener('click', function () {
      openCreateBoardModal('project-planning');
    });
  }

  document.getElementById('nav-service-ai')?.addEventListener('click', function () {
    openCreateBoardModal('brainstorm');
  });
  document.getElementById('nav-service-workshop')?.addEventListener('click', function () {
    openCreateBoardModal('kanban');
  });
  document.getElementById('nav-service-assets')?.addEventListener('click', function () {
    applyFilterState('files', true);
  });

  // Immediately sync active tab and panel based on URL pathname
  applyFilterState(parseDashboardRoute(window.location.pathname), false);

  /* Cross-page service links (e.g. the Quotation page's sidebar) land here
     with ?service= and expect the same create-board modal the in-page
     service buttons open. */
  var svcParam = new URLSearchParams(window.location.search).get('service');
  if (svcParam === 'brainstorm') openCreateBoardModal('brainstorm');
  else if (svcParam === 'kanban') openCreateBoardModal('kanban');

  /* Auth Check */
  fetch('/api/auth/me', { credentials: 'same-origin' })
    .then(function (res) {
      if (res.status === 401) {
        goToLogin();
        return null;
      }
      if (!res.ok) throw new Error('Request failed');
      return res.json();
    })
    .then(function (data) {
      if (!data || !data.user) return;

      var user = data.user;
      if (user.activeOrg && user.activeOrg.id) {
        activeWorkspaceId = String(user.activeOrg.id);
      }
      var name = user.name || user.email;

      var emailEl = document.getElementById('dash-email');
      if (emailEl) emailEl.textContent = user.email;

      var nameEl = document.getElementById('dash-name');
      if (nameEl) nameEl.textContent = name;

      var profileNameEl = document.getElementById('dash-profile-name') ||
        (document.querySelector('.dash-profile-btn span:last-child'));
      if (profileNameEl && name) profileNameEl.textContent = name;

      var initialEl = document.getElementById('dash-initial');
      if (initialEl) {
        var imgUrl = user.avatar_url || user.avatarUrl || user.imageUrl || user.avatar;
        if (imgUrl) {
          initialEl.innerHTML = '<img src="' + imgUrl + '" alt="" style="width:100%;height:100%;border-radius:50%;object-fit:cover;display:block;" />';
        } else {
          initialEl.textContent = name.charAt(0).toUpperCase();
        }
      }

      var roleLabel = user.workspaceRoleLabel || (user.role.charAt(0).toUpperCase() + user.role.slice(1));
      var roleEl = document.getElementById('dash-role');
      if (roleEl) roleEl.textContent = roleLabel;

      var roleStatEl = document.getElementById('dash-role-stat');
      if (roleStatEl) roleStatEl.textContent = roleLabel;

      var teamRolePill = document.getElementById('team-my-role-pill');
      if (teamRolePill) teamRolePill.textContent = roleLabel;

      loadBoards();
      if (activeFilter === 'team') loadTeamMembers();

      var logout = document.getElementById('logout');
      if (logout) logout.addEventListener('click', async function () {
        logout.disabled = true;
        logout.textContent = 'Logging out…';
        try {
          Object.keys(localStorage).forEach(function (k) {
            if (k.indexOf('quantalflow_') === 0) localStorage.removeItem(k);
          });
          sessionStorage.clear();
          if (window.Clerk && window.Clerk.signOut) {
            await window.Clerk.signOut();
          }
          await fetch('/api/auth/logout', {
            method: 'POST',
            credentials: 'same-origin'
          });
        } catch (e) {}
        goToLogin();
      });
    })
    .catch(function () {
      document.getElementById('dash-name').textContent = 'Unavailable';
      document.querySelector('.dash__hero p').textContent =
        'We could not reach the server. Please refresh to try again.';
    });

  /* ---------- Team Members & Email Invitations ---------- */
  var teamState = { canManage: false, members: [] };

  function setTeamStatus(msg, isError) {
    var el = document.getElementById('team-status');
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    el.hidden = false;
    el.textContent = msg;
    el.className = 'team-status ' + (isError ? 'is-error' : 'is-success');
  }

  function renderTeamMembers() {
    var listEl = document.getElementById('team-members-list');
    var countEl = document.getElementById('team-member-count');
    var formEl = document.getElementById('team-invite-form');
    if (!listEl) return;

    var members = teamState.members || [];
    if (countEl) countEl.textContent = String(members.length);
    if (formEl) formEl.hidden = !teamState.canManage;

    if (!members.length) {
      listEl.innerHTML = '<div class="dash-empty-state">No team members yet. Invite teammates above to collaborate.</div>';
      return;
    }

    listEl.innerHTML = members.map(function (m) {
      var initial = escapeHtml((m.name || m.email || 'U').charAt(0).toUpperCase());
      var avatarHtml = m.avatarUrl
        ? '<img src="' + escapeHtml(m.avatarUrl) + '" alt="" />'
        : initial;
      var statusBadge = m.status === 'pending'
        ? '<span class="team-status-pill is-pending">Pending</span>'
        : '<span class="team-status-pill is-active">Active</span>';
      var controlsHtml = '';
      if (m.isOwner) {
        controlsHtml = '<span class="team-role-pill">Owner</span>';
      } else if (teamState.canManage) {
        controlsHtml =
          '<select class="team-perm-select" data-member-perm="' + escapeHtml(m.id) + '" aria-label="Permission for ' + escapeHtml(m.email) + '">' +
            '<option value="admin"' + (m.permission === 'admin' ? ' selected' : '') + '>Admin</option>' +
            '<option value="editor"' + (m.permission === 'editor' ? ' selected' : '') + '>Can Edit</option>' +
            '<option value="commenter"' + (m.permission === 'commenter' ? ' selected' : '') + '>Can Comment</option>' +
            '<option value="viewer"' + (m.permission === 'viewer' ? ' selected' : '') + '>Can View</option>' +
          '</select>' +
          '<button class="team-remove-btn" data-member-remove="' + escapeHtml(m.id) + '" type="button" title="Remove ' + escapeHtml(m.email) + '" aria-label="Remove ' + escapeHtml(m.email) + '">Remove</button>';
      } else {
        controlsHtml = '<span class="team-role-pill">' + escapeHtml(m.permissionLabel || m.permission) + '</span>';
      }

      return '<div class="team-member-row">' +
        '<div class="team-member-info">' +
          '<span class="team-member-avatar" aria-hidden="true">' + avatarHtml + '</span>' +
          '<div class="team-member-text">' +
            '<div class="team-member-name">' + escapeHtml(m.name || m.email) + ' ' + statusBadge + '</div>' +
            '<div class="team-member-email">' + escapeHtml(m.email) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="team-member-controls">' + controlsHtml + '</div>' +
      '</div>';
    }).join('');
  }

  async function loadTeamMembers() {
    try {
      var res = await fetch('/api/workspace/members', { credentials: 'same-origin' });
      if (!res.ok) return;
      var data = await res.json();
      teamState = { canManage: Boolean(data.canManage), members: data.members || [] };
      var pill = document.getElementById('team-my-role-pill');
      if (pill && data.effectiveRoleLabel) pill.textContent = data.effectiveRoleLabel;
      renderTeamMembers();
    } catch (e) {}
  }

  var teamForm = document.getElementById('team-invite-form');
  if (teamForm) {
    teamForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var emailInput = document.getElementById('team-invite-emails');
      var permSelect = document.getElementById('team-invite-permission');
      if (!emailInput || !permSelect) return;

      var emails = emailInput.value.trim();
      var permission = permSelect.value || 'editor';
      if (!emails) return;

      var parsedEmails = emails.split(/[\s,;]+/).map(function (s) { return s.trim(); }).filter(Boolean);

      window.QFOptimistic.run({
        key: 'dashboard:team:invite',
        snapshot: function () { return teamState; },
        applyOptimistic: function () {
          setTeamStatus('Invitation sent to ' + parsedEmails.join(', ') + '.', false);
          var optimisticMembers = parsedEmails.map(function (addr, idx) {
            return {
              id: 'opt-invite-' + Date.now() + '-' + idx,
              name: addr.split('@')[0] || addr,
              email: addr,
              permission: permission,
              status: 'pending'
            };
          });
          teamState = {
            canManage: teamState.canManage,
            members: (teamState.members || []).concat(optimisticMembers)
          };
          renderTeamMembers();
          emailInput.value = '';
        },
        execute: function (signal) {
          return window.QFOptimistic.fetchJson('/api/workspace/invitations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: signal,
            body: JSON.stringify({ emails: emails, permission: permission })
          });
        },
        onCommit: function (data) {
          if (data && data.workspace) {
            teamState = { canManage: Boolean(data.workspace.canManage), members: data.workspace.members || [] };
            renderTeamMembers();
          } else {
            loadTeamMembers();
          }
          var summary = ((data && data.invited) || []).filter(function (x) { return !x.skipped; }).map(function (x) {
            return x.email + ' (' + (x.status === 'active' ? 'Active immediately' : 'Pending signup') + ')';
          }).join(', ');
          setTeamStatus(summary ? 'Invited: ' + summary : 'Invitation updated.', false);
        },
        rollback: function (prevState) {
          if (prevState) {
            teamState = prevState;
            renderTeamMembers();
          }
          setTeamStatus('', false);
        },
        restoreInput: function () {
          emailInput.value = emails;
          permSelect.value = permission;
          emailInput.focus();
        },
        errorMessage: "We couldn't send those team invitations right now. Your email list is still here — please check your connection and click Try again."
      });
    });
  }

  var teamListEl = document.getElementById('team-members-list');
  if (teamListEl) {
    teamListEl.addEventListener('change', function (e) {
      var sel = e.target.closest('[data-member-perm]');
      if (!sel) return;
      var memberId = sel.getAttribute('data-member-perm');
      var permission = sel.value;

      window.QFOptimistic.run({
        key: 'dashboard:team:perm:' + memberId,
        snapshot: function () { return teamState; },
        applyOptimistic: function () {
          teamState = {
            canManage: teamState.canManage,
            members: (teamState.members || []).map(function (m) {
              return String(m.id) === String(memberId) ? Object.assign({}, m, { permission: permission }) : m;
            })
          };
          renderTeamMembers();
          setTeamStatus('Member permission updated.', false);
        },
        execute: function (signal) {
          return window.QFOptimistic.fetchJson('/api/workspace/members/' + encodeURIComponent(memberId), {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            signal: signal,
            body: JSON.stringify({ permission: permission })
          });
        },
        onCommit: function (data) {
          if (data && data.workspace) {
            teamState = { canManage: Boolean(data.workspace.canManage), members: data.workspace.members || [] };
            renderTeamMembers();
          }
        },
        rollback: function (prevState) {
          if (prevState) {
            teamState = prevState;
            renderTeamMembers();
          }
          setTeamStatus('', false);
        },
        errorMessage: "We couldn't update that member's role right now. Please check your connection and click Try again."
      });
    });

    teamListEl.addEventListener('click', async function (e) {
      var btn = e.target.closest('[data-member-remove]');
      if (!btn) return;
      var memberId = btn.getAttribute('data-member-remove');
      var confirmed = await window.QFDialog.confirm({
        title: 'Remove this member from your workspace?',
        message: 'They will immediately lose access to shared boards and workspace resources.',
        confirmLabel: 'Remove',
        cancelLabel: 'Cancel',
        tone: 'danger'
      });
      if (!confirmed) return;

      window.QFOptimistic.run({
        key: 'dashboard:team:remove:' + memberId,
        snapshot: function () { return teamState; },
        applyOptimistic: function () {
          teamState = {
            canManage: teamState.canManage,
            members: (teamState.members || []).filter(function (m) { return String(m.id) !== String(memberId); })
          };
          renderTeamMembers();
          setTeamStatus('Member removed.', false);
        },
        execute: function (signal) {
          return window.QFOptimistic.fetchJson('/api/workspace/members/' + encodeURIComponent(memberId), {
            method: 'DELETE',
            signal: signal
          });
        },
        onCommit: function (data) {
          if (data && data.workspace) {
            teamState = { canManage: Boolean(data.workspace.canManage), members: data.workspace.members || [] };
            renderTeamMembers();
          }
        },
        rollback: function (prevState) {
          if (prevState) {
            teamState = prevState;
            renderTeamMembers();
          }
          setTeamStatus('', false);
        },
        errorMessage: "We couldn't remove that team member right now. Please check your connection and click Try again."
      });
    });
  }

  /* ==========================================================================
     Dashboard "My Tasks" Widget (synced with /api/todos & /dashboard/todo/)
     ========================================================================== */
  (function initDashboardTasks() {
    var section = document.getElementById('dash-tasks-section');
    var listEl = document.getElementById('dash-tasks-list');
    var summaryEl = document.getElementById('dash-tasks-summary');
    var formEl = document.getElementById('dash-tasks-form');
    var inputEl = document.getElementById('dash-tasks-input');
    var dueEl = document.getElementById('dash-tasks-due');
    var footerEl = document.getElementById('dash-tasks-footer');
    var moreBtn = document.getElementById('dash-tasks-more');
    if (!section || !listEl) return;

    var DEFAULT_LIMIT = 8;
    var DEFTIME = '08:00';
    var tasksState = [];
    var listsState = ['General'];
    var showAll = false;
    var inFlight = 0;

    var escHtml = function (s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
      });
    };
    var ymd = function (d) {
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    };
    var todayS = function () { return ymd(new Date()); };
    var pd = function (s) { return new Date(s + 'T00:00:00'); };
    var addD = function (d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; };
    var dueTs = function (t) { return t.due ? new Date(t.due + 'T' + (t.time || DEFTIME) + ':00').getTime() : null; };
    var isOverdue = function (t) { return !t.done && t.due && (t.time ? dueTs(t) < Date.now() : t.due < todayS()); };
    var fmtDue = function (t) {
      if (!t.due) return '';
      var td = todayS();
      var tm = ymd(addD(new Date(), 1));
      var day = t.due === td ? 'Today' : t.due === tm ? 'Tomorrow' : pd(t.due).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
      return day + (t.time ? ', ' + t.time : '');
    };
    var nextDue = function (t) {
      var d = pd(t.due);
      if (t.repeat === 'daily') d.setDate(d.getDate() + 1);
      else if (t.repeat === 'weekly') d.setDate(d.getDate() + 7);
      else if (t.repeat === 'monthly') d.setMonth(d.getMonth() + 1);
      else if (t.repeat === 'weekdays') { do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6); }
      return ymd(d);
    };
    var sortOpen = function (a, b) {
      var ao = isOverdue(a) ? 0 : 1;
      var bo = isOverdue(b) ? 0 : 1;
      if (ao !== bo) return ao - bo;
      return ((a.due || '9') + (a.time || DEFTIME)).localeCompare((b.due || '9') + (b.time || DEFTIME)) ||
        String(a.title || '').localeCompare(String(b.title || ''));
    };

    var syncChannel = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        syncChannel = new BroadcastChannel('qf_todos_sync');
        syncChannel.onmessage = function () {
          if (inFlight === 0) fetchDashboardTasks(true);
        };
      }
    } catch (e) {}

    function notifySync() {
      if (syncChannel) {
        try { syncChannel.postMessage({ ts: Date.now() }); } catch (e) {}
      }
    }

    function renderTasks() {
      var open = tasksState.filter(function (t) { return !t.done; }).sort(sortOpen);
      var td = todayS();
      var overCount = open.filter(isOverdue).length;
      var todayCount = open.filter(function (t) { return !isOverdue(t) && t.due === td; }).length;

      if (summaryEl) {
        if (!open.length) {
          summaryEl.textContent = 'All caught up';
        } else {
          var parts = [open.length + ' open'];
          if (overCount) parts.push(overCount + ' overdue');
          if (todayCount) parts.push(todayCount + ' due today');
          summaryEl.textContent = parts.join(' \u00b7 ');
        }
      }

      if (!open.length) {
        listEl.innerHTML = '<div class="dash-tasks__empty">No open tasks. Add one above or open your To-do List.</div>';
        if (footerEl) footerEl.hidden = true;
        return;
      }

      var visible = showAll ? open : open.slice(0, DEFAULT_LIMIT);
      listEl.innerHTML = visible.map(function (t) {
        var over = isOverdue(t);
        var isToday = !over && t.due === td;
        var dueClass = over ? 'dash-tasks__due dash-tasks__due--over' : isToday ? 'dash-tasks__due dash-tasks__due--today' : 'dash-tasks__due';
        var prio = t.prio === 'high' ? 'high' : t.prio === 'low' ? 'low' : 'med';
        var prioTitle = prio === 'high' ? 'High priority' : prio === 'low' ? 'Low priority' : 'Medium priority';
        return '<div class="dash-tasks__item">' +
          '<input class="dash-tasks__check" type="checkbox" data-dash-todo-done="' + escHtml(t.id) + '" aria-label="Mark ' + escHtml(t.title) + ' as done" />' +
          '<div class="dash-tasks__body">' +
            '<a class="dash-tasks__title" href="/dashboard/todo/" title="' + escHtml(t.title) + '">' + escHtml(t.title) + '</a>' +
            '<div class="dash-tasks__meta">' +
              (t.due ? '<span class="' + dueClass + '">' + escHtml(fmtDue(t)) + '</span>' : '') +
              (t.list ? '<span class="dash-tasks__list-tag">' + escHtml(t.list) + '</span>' : '') +
              '<span class="dash-tasks__prio dash-tasks__prio--' + prio + '" title="' + prioTitle + '"></span>' +
            '</div>' +
          '</div>' +
        '</div>';
      }).join('');

      if (footerEl && moreBtn) {
        if (open.length > DEFAULT_LIMIT) {
          footerEl.hidden = false;
          moreBtn.textContent = showAll ? 'Show fewer' : 'Show all ' + open.length + ' tasks';
        } else {
          footerEl.hidden = true;
        }
      }
    }

    async function fetchDashboardTasks(silent) {
      try {
        var res = await fetch('/api/todos', { credentials: 'same-origin', cache: 'no-store' });
        if (!res.ok) {
          if (!silent && !tasksState.length) {
            listEl.innerHTML = '<div class="dash-tasks__empty">Could not load tasks right now.</div>';
          }
          return;
        }
        var data = await res.json();
        if (inFlight > 0) return;
        tasksState = Array.isArray(data.tasks) ? data.tasks : [];
        if (Array.isArray(data.lists) && data.lists.length) listsState = data.lists;
        renderTasks();
      } catch (e) {
        if (!silent && !tasksState.length) {
          listEl.innerHTML = '<div class="dash-tasks__empty">Could not load tasks right now.</div>';
        }
      }
    }

    if (moreBtn) {
      moreBtn.addEventListener('click', function () {
        showAll = !showAll;
        renderTasks();
      });
    }

    if (formEl && inputEl) {
      formEl.addEventListener('submit', async function (e) {
        e.preventDefault();
        var title = inputEl.value.trim();
        if (!title) {
          inputEl.focus();
          return;
        }
        var due = dueEl ? dueEl.value : '';
        var newTask = {
          id: 'td_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4),
          title: title,
          notes: '',
          due: due,
          time: '',
          prio: 'med',
          list: listsState[0] || 'General',
          repeat: '',
          remind: due ? [0] : [],
          custom: '',
          alert: 'ring',
          sound: 'bell',
          done: false,
          doneAt: 0,
          doneCount: 0,
          snooze: 0,
          fired: {},
          est: 0,
          pomos: 0
        };

        var prev = tasksState.slice();
        tasksState.push(newTask);
        inputEl.value = '';
        if (dueEl) dueEl.value = '';
        renderTasks();

        inFlight++;
        try {
          var res = await fetch('/api/todos', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(newTask)
          });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          var saved = await res.json().catch(function () { return {}; });
          if (saved && saved.task) {
            var idx = tasksState.findIndex(function (x) { return x.id === newTask.id; });
            if (idx !== -1) tasksState[idx] = saved.task;
          }
          notifySync();
        } catch (err) {
          tasksState = prev;
          inputEl.value = title;
          if (dueEl) dueEl.value = due;
          renderTasks();
        } finally {
          inFlight = Math.max(0, inFlight - 1);
        }
      });
    }

    listEl.addEventListener('change', async function (e) {
      var cb = e.target.closest('[data-dash-todo-done]');
      if (!cb) return;
      var id = cb.getAttribute('data-dash-todo-done');
      var t = tasksState.find(function (x) { return x.id === id; });
      if (!t) return;

      var snapshot = Object.assign({}, t);
      var payload = (t.repeat && t.due)
        ? { done: true, nextDue: nextDue(t) }
        : { done: true, doneAt: Date.now() };

      if (payload.nextDue) {
        t.due = payload.nextDue;
        t.fired = {};
        t.snooze = 0;
        t.doneCount = (t.doneCount || 0) + 1;
      } else {
        t.done = true;
        t.doneAt = payload.doneAt;
      }
      renderTasks();

      inFlight++;
      try {
        var res = await fetch('/api/todos/' + encodeURIComponent(id) + '/toggle', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        notifySync();
      } catch (err) {
        Object.assign(t, snapshot);
        renderTasks();
      } finally {
        inFlight = Math.max(0, inFlight - 1);
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && inFlight === 0) fetchDashboardTasks(true);
    });
    window.addEventListener('focus', function () {
      if (inFlight === 0) fetchDashboardTasks(true);
    });

    fetchDashboardTasks(false);
  })();
})();
