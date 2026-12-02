/* ==========================================================================
   Account Profile Management (assets/js/profile.js)
   Apple HIG & Emil Kowalski Polish:
   - Intentional whitespace, calm typography, fluid tactile feedback
   - Seamless PATCH /api/auth/me and POST /api/auth/change-password
   - Instant avatar and presence re-synchronization
   ========================================================================== */
(function () {
  'use strict';

  var currentUser = null;

  function $(id) {
    return document.getElementById(id);
  }

  function setStatus(el, text, isSuccess) {
    if (!el) return;
    el.textContent = text || '';
    el.className = 'profile-status-msg' + (text ? (isSuccess ? ' is-success' : ' is-error') : '');
  }

  function scorePassword(pass) {
    var p = String(pass || '');
    if (!p) return 0;
    var score = 0;
    if (p.length >= 6) score += 25;
    if (p.length >= 10) score += 25;
    if (/[A-Z]/.test(p) && /[a-z]/.test(p)) score += 25;
    if (/[0-9]/.test(p) && /[^A-Za-z0-9]/.test(p)) score += 25;
    return score;
  }

  function updateStrength(pass) {
    var bar = $('prof-strength-bar');
    var label = $('prof-strength-label');
    if (!bar || !label) return;

    if (!pass) {
      bar.style.width = '0%';
      bar.className = 'strength__bar';
      label.textContent = 'Minimum 6 characters.';
      label.style.color = '#64748b';
      return;
    }

    var score = scorePassword(pass);
    bar.style.width = Math.max(15, score) + '%';

    if (pass.length < 6) {
      bar.className = 'strength__bar strength__bar--weak';
      label.textContent = 'Too short (min 6 characters)';
      label.style.color = '#ef4444';
    } else if (score < 50) {
      bar.className = 'strength__bar strength__bar--weak';
      label.textContent = 'Weak password';
      label.style.color = '#ea580c';
    } else if (score < 80) {
      bar.className = 'strength__bar strength__bar--fair';
      label.textContent = 'Good password';
      label.style.color = '#3b82f6';
    } else {
      bar.className = 'strength__bar strength__bar--strong';
      label.textContent = 'Strong password';
      label.style.color = '#10b981';
    }
  }

  function formatDate(ts) {
    if (!ts) return 'Recent';
    try {
      var d = new Date(ts);
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    } catch {
      return 'Recent';
    }
  }

  function renderUserData(user) {
    currentUser = user;
    var name = user.name || 'QuantalFlow Collaborator';
    var email = user.email || '';
    var initial = name.trim().charAt(0).toUpperCase() || 'U';

    var av = $('profile-avatar-preview');
    var removeBtn = $('btn-remove-avatar');
    var headAv = $('prof-header-initial');
    var avUrl = user.avatar_url || user.avatarUrl || user.avatar || user.imageUrl;
    if (av) {
      if (avUrl) {
        av.innerHTML = '<img src="' + avUrl + '" alt="Profile photo" style="width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;" />';
        if (removeBtn) removeBtn.style.display = 'inline-flex';
      } else {
        av.textContent = initial;
        if (removeBtn) removeBtn.style.display = 'none';
      }
    }

    if (headAv) {
      if (avUrl) {
        headAv.innerHTML = '<img src="' + avUrl + '" alt="" style="width:100%;height:100%;border-radius:50%;object-fit:cover;display:block;" />';
      } else {
        headAv.textContent = initial;
      }
    }

    var headName = $('prof-header-name') || $('dash-profile-name') || document.querySelector('.dash-profile-btn span:last-child');
    if (headName) {
      headName.textContent = name;
    }

    var dispName = $('profile-display-name');
    if (dispName) dispName.textContent = name;

    var dispEmail = $('profile-display-email');
    if (dispEmail) dispEmail.textContent = email;

    var nameInput = $('prof-name');
    if (nameInput) nameInput.value = user.name || '';

    var emailInput = $('prof-email');
    if (emailInput) emailInput.value = email;

    var titleInput = $('prof-title');
    if (titleInput) titleInput.value = user.title || '';

    var companyInput = $('prof-company');
    if (companyInput) companyInput.value = user.company || '';

    var bioInput = $('prof-bio');
    if (bioInput) {
      bioInput.value = user.bio || '';
      var bioCount = $('prof-bio-count');
      if (bioCount) bioCount.textContent = (user.bio || '').length;
    }

    var roleBadge = $('profile-role-badge');
    if (roleBadge) {
      var roleText = (user.role || 'member').toUpperCase();
      roleBadge.textContent = roleText;
      roleBadge.className = 'profile-role-badge' + (user.role === 'owner' ? ' is-owner' : '');
    }

    var infraId = $('profile-infra-id');
    if (infraId) infraId.textContent = 'usr_' + (user.id || 1);

    var infraRole = $('profile-infra-role');
    if (infraRole) infraRole.textContent = user.role === 'owner' ? 'Workspace Owner & Admin' : 'Active Team Member';

    var infraDate = $('profile-infra-date');
    if (infraDate) infraDate.textContent = formatDate(user.created_at);
  }

  // Load current session
  fetch('/api/auth/me', { credentials: 'same-origin' })
    .then(function (r) {
      if (!r.ok) {
        window.location.replace('/login/?next=' + encodeURIComponent('/profile/'));
        return null;
      }
      return r.json();
    })
    .then(function (data) {
      if (data && data.user) {
        renderUserData(data.user);
      }
    })
    .catch(function () {
      window.location.replace('/login/?next=' + encodeURIComponent('/profile/'));
    });

  // Bio character counter
  var bioInput = $('prof-bio');
  if (bioInput) {
    bioInput.addEventListener('input', function () {
      var count = $('prof-bio-count');
      if (count) count.textContent = bioInput.value.length;
    });
  }

  // Password visibility toggles
  document.querySelectorAll('[data-toggle-pass]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var inputId = btn.getAttribute('data-toggle-pass');
      var input = $(inputId);
      if (!input) return;
      var isPass = input.type === 'password';
      input.type = isPass ? 'text' : 'password';
      btn.textContent = isPass ? 'Hide' : 'Show';
    });
  });

  // New password strength listening
  var newPassInput = $('prof-new-pass');
  if (newPassInput) {
    newPassInput.addEventListener('input', function () {
      updateStrength(newPassInput.value);
    });
  }

  // Handle Profile Info Update (PATCH /api/auth/me) — Fault-tolerant Optimistic UI
  var infoForm = $('profile-info-form');
  if (infoForm) {
    infoForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var msgEl = $('prof-info-msg');
      setStatus(msgEl, '');

      var nameVal = ($('prof-name')?.value || '').trim();
      var titleVal = ($('prof-title')?.value || '').trim();
      var companyVal = ($('prof-company')?.value || '').trim();
      var bioVal = ($('prof-bio')?.value || '').trim();

      if (!nameVal) {
        setStatus(msgEl, 'Full Name is required.', false);
        $('prof-name')?.focus();
        return;
      }

      var draft = { name: nameVal, title: titleVal, company: companyVal, bio: bioVal };

      window.QFOptimistic.run({
        key: 'profile:info',
        snapshot: function () {
          return currentUser;
        },
        applyOptimistic: function () {
          var nextUser = Object.assign({}, currentUser || {}, draft);
          renderUserData(nextUser);
          setStatus(msgEl, 'Profile changes saved.', true);
        },
        execute: function (signal) {
          return window.QFOptimistic.fetchJson('/api/auth/me', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            signal: signal,
            body: JSON.stringify(draft)
          });
        },
        onCommit: function (data) {
          if (data && data.user) {
            renderUserData(data.user);
          }
          setTimeout(function () {
            setStatus(msgEl, '');
          }, 3500);
        },
        rollback: function (prevUser) {
          if (prevUser) {
            renderUserData(prevUser);
          }
          setStatus(msgEl, '');
        },
        restoreInput: function () {
          if ($('prof-name')) $('prof-name').value = draft.name;
          if ($('prof-title')) $('prof-title').value = draft.title;
          if ($('prof-company')) $('prof-company').value = draft.company;
          if ($('prof-bio')) {
            $('prof-bio').value = draft.bio;
            var bioCount = $('prof-bio-count');
            if (bioCount) bioCount.textContent = draft.bio.length;
          }
          $('prof-name')?.focus();
        },
        errorMessage: "We couldn't save your profile updates right now. Your edits are still here — please check your connection and click Try again."
      });
    });
  }

  // Handle Password Change (POST /api/auth/change-password)
  var passForm = $('profile-pass-form');
  if (passForm) {
    passForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      var msgEl = $('prof-pass-msg');
      var submitBtn = $('prof-pass-submit');
      setStatus(msgEl, '');

      var currentPass = $('prof-current-pass')?.value || '';
      var newPass = $('prof-new-pass')?.value || '';
      var confirmPass = $('prof-confirm-pass')?.value || '';

      if (!currentPass) {
        setStatus(msgEl, 'Current password is required.', false);
        $('prof-current-pass')?.focus();
        return;
      }
      if (!newPass) {
        setStatus(msgEl, 'New password is required.', false);
        $('prof-new-pass')?.focus();
        return;
      }
      if (newPass.length < 6) {
        setStatus(msgEl, 'New password must be at least 6 characters.', false);
        $('prof-new-pass')?.focus();
        return;
      }
      if (newPass !== confirmPass) {
        setStatus(msgEl, 'New passwords do not match.', false);
        $('prof-confirm-pass')?.focus();
        return;
      }

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Updating password…';
      }

      try {
        var res = await fetch('/api/auth/change-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({
            currentPassword: currentPass,
            newPassword: newPass
          })
        });

        var data = await res.json();
        if (res.ok) {
          setStatus(msgEl, 'Password updated successfully.', true);
          passForm.reset();
          updateStrength('');
          setTimeout(function () {
            setStatus(msgEl, '');
          }, 4000);
        } else {
          setStatus(msgEl, data.error || 'Failed to update password.', false);
        }
      } catch (err) {
        setStatus(msgEl, 'Network error. Please try again.', false);
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Update Password';
        }
      }
    });
  }

  // Handle Avatar Upload & Removal
  var avatarInput = $('profile-avatar-input');
  var triggerBtn = $('btn-trigger-upload');
  var removeBtn = $('btn-remove-avatar');
  var avatarStatus = $('profile-avatar-status');

  function setAvatarStatus(msg, isSuccess) {
    if (!avatarStatus) return;
    if (!msg) {
      avatarStatus.style.display = 'none';
      avatarStatus.textContent = '';
      return;
    }
    avatarStatus.style.display = 'block';
    avatarStatus.style.color = isSuccess ? '#059669' : '#dc2626';
    avatarStatus.textContent = msg;
  }

  if (triggerBtn && avatarInput) {
    triggerBtn.addEventListener('click', function () {
      avatarInput.click();
    });
  }

  if (avatarInput) {
    avatarInput.addEventListener('change', function () {
      var file = avatarInput.files && avatarInput.files[0];
      if (!file) return;

      var MAX_SIZE = 5 * 1024 * 1024; // 5MB
      if (file.size > MAX_SIZE) {
        var sizeMb = (file.size / (1024 * 1024)).toFixed(1);
        setAvatarStatus('Selected image is ' + sizeMb + 'MB. Please upload an image 5MB and below.', false);
        avatarInput.value = '';
        return;
      }

      var allowedPrefixes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml'];
      var isAllowed = file.type && allowedPrefixes.some(function (p) { return file.type.indexOf(p) !== -1; });
      if (!isAllowed && !file.type.startsWith('image/')) {
        setAvatarStatus('Please select a valid image file (PNG, JPG, WebP, GIF, or SVG).', false);
        avatarInput.value = '';
        return;
      }

      var previewUrl = URL.createObjectURL(file);
      avatarInput.value = '';

      window.QFOptimistic.run({
        key: 'profile:avatar',
        snapshot: function () {
          return currentUser;
        },
        applyOptimistic: function () {
          var nextUser = Object.assign({}, currentUser || {}, {
            avatar_url: previewUrl,
            avatarUrl: previewUrl
          });
          renderUserData(nextUser);
          setAvatarStatus('Profile photo updated.', true);
        },
        execute: function (signal) {
          return window.QFOptimistic.fetchJson('/api/profile/avatar', {
            method: 'POST',
            headers: {
              'Content-Type': file.type || 'image/png',
              'X-File-Name': encodeURIComponent(file.name)
            },
            signal: signal,
            body: file
          });
        },
        onCommit: function (data) {
          URL.revokeObjectURL(previewUrl);
          if (data && data.user) {
            renderUserData(data.user);
          } else if (data && data.avatarUrl) {
            renderUserData(Object.assign({}, currentUser || {}, {
              avatar_url: data.avatarUrl,
              avatarUrl: data.avatarUrl
            }));
          }
          setAvatarStatus('Photo saved.', true);
        },
        rollback: function (prevUser) {
          URL.revokeObjectURL(previewUrl);
          if (prevUser) renderUserData(prevUser);
          setAvatarStatus('', false);
        },
        errorMessage: "We couldn't upload your profile photo right now. Please check your connection and click Try again."
      });
    });
  }

  if (removeBtn) {
    removeBtn.addEventListener('click', async function () {
      var confirmed = await window.QFDialog.confirm({
        title: 'Remove profile photo?',
        message: 'Your avatar will revert to your account initial.',
        confirmLabel: 'Remove',
        cancelLabel: 'Cancel',
        tone: 'danger'
      });
      if (!confirmed) return;

      window.QFOptimistic.run({
        key: 'profile:avatar',
        snapshot: function () {
          return currentUser;
        },
        applyOptimistic: function () {
          var nextUser = Object.assign({}, currentUser || {}, {
            avatar_url: '',
            avatarUrl: '',
            avatar: '',
            imageUrl: ''
          });
          renderUserData(nextUser);
          setAvatarStatus('Profile photo removed.', true);
        },
        execute: function (signal) {
          return window.QFOptimistic.fetchJson('/api/profile/avatar', {
            method: 'DELETE',
            signal: signal
          });
        },
        onCommit: function (data) {
          if (data && data.user) renderUserData(data.user);
        },
        rollback: function (prevUser) {
          if (prevUser) renderUserData(prevUser);
          setAvatarStatus('', false);
        },
        errorMessage: "We couldn't remove your profile photo right now. Please check your connection and click Try again."
      });
    });
  }

  // Handle Logout
  var logoutBtn = $('profile-logout');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async function () {
      logoutBtn.disabled = true;
      try {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
      } catch {}
      window.location.replace('/login/');
    });
  }
})();
