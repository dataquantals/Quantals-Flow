/* ==========================================================================
   QuantalFlow Native Convex Auth 2.0 Client (`assets/js/convex-auth-bridge.js`)
   - Google OAuth via Convex Auth 2.0 (`startSignInWithGoogle` / `completeSignInWithGoogle`)
   - Passwordless Passkeys via WebAuthn + Convex Auth 2.0 (`setupUsernamePasskey`)
   - Passkey Registration & Management in Profile & Settings (Face ID / Touch ID / Windows Hello)
   - Zero third-party auth SDKs.
   ========================================================================== */
(function () {
  'use strict';

  var CONVEX_TOKEN_KEY = 'qf_convex_auth_token';
  var msgEl = document.getElementById('login-msg') || document.getElementById('signup-msg') || document.getElementById('prof-passkey-msg');

  function setMsg(text, state, customEl) {
    var target = customEl || msgEl;
    if (!target) return;
    target.textContent = text || '';
    if (target.id === 'prof-passkey-msg') {
      target.className = 'profile-status-msg' + (state === 'ok' ? ' is-ok' : state === 'error' ? ' is-error' : '');
    } else {
      target.className = (target.id === 'signup-msg' ? 'form-msg' : 'auth__msg') + (state ? ' is-' + state : '');
    }
  }

  function safeNextTarget() {
    var raw = new URLSearchParams(window.location.search || '').get('next');
    if (!raw || raw.charAt(0) !== '/' || raw.charAt(1) === '/' || raw.charAt(1) === '\\') {
      return '/dashboard/';
    }
    try {
      if (new URL(raw, window.location.origin).origin !== window.location.origin) return '/dashboard/';
    } catch {
      return '/dashboard/';
    }
    return raw;
  }

  function b64urlToBuf(b64url) {
    var base64 = String(b64url || '').replace(/-/g, '+').replace(/_/g, '/');
    var pad = base64.length % 4 === 0 ? '' : '===='.slice(base64.length % 4);
    var bin = atob(base64 + pad);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  function bufToB64url(buf) {
    var bytes = new Uint8Array(buf);
    var bin = '';
    for (var i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function getStoredConvexToken() {
    try { return sessionStorage.getItem(CONVEX_TOKEN_KEY) || ''; } catch { return ''; }
  }

  function storeConvexToken(token) {
    try {
      if (token) sessionStorage.setItem(CONVEX_TOKEN_KEY, token);
      else sessionStorage.removeItem(CONVEX_TOKEN_KEY);
    } catch {}
  }

  function serializeCreationCredential(cred) {
    var resp = cred.response;
    var transports = typeof resp.getTransports === 'function' ? resp.getTransports() : undefined;
    return {
      id: cred.id,
      rawId: bufToB64url(cred.rawId),
      type: cred.type,
      clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {},
      authenticatorAttachment: cred.authenticatorAttachment || undefined,
      response: {
        clientDataJSON: bufToB64url(resp.clientDataJSON),
        attestationObject: bufToB64url(resp.attestationObject),
        transports: transports
      }
    };
  }

  function serializeAssertionCredential(cred) {
    var resp = cred.response;
    return {
      id: cred.id,
      rawId: bufToB64url(cred.rawId),
      type: cred.type,
      clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {},
      authenticatorAttachment: cred.authenticatorAttachment || undefined,
      response: {
        clientDataJSON: bufToB64url(resp.clientDataJSON),
        authenticatorData: bufToB64url(resp.authenticatorData),
        signature: bufToB64url(resp.signature),
        userHandle: resp.userHandle ? bufToB64url(resp.userHandle) : undefined
      }
    };
  }

  function prepareCreationOptions(opts) {
    var out = Object.assign({}, opts);
    out.challenge = b64urlToBuf(opts.challenge);
    out.user = Object.assign({}, opts.user, { id: b64urlToBuf(opts.user.id) });
    if (Array.isArray(opts.excludeCredentials)) {
      out.excludeCredentials = opts.excludeCredentials.map(function (c) {
        return Object.assign({}, c, { id: b64urlToBuf(c.id) });
      });
    }
    return out;
  }

  function prepareAssertionOptions(opts) {
    var out = Object.assign({}, opts);
    out.challenge = b64urlToBuf(opts.challenge);
    if (Array.isArray(opts.allowCredentials)) {
      out.allowCredentials = opts.allowCredentials.map(function (c) {
        return Object.assign({}, c, { id: b64urlToBuf(c.id) });
      });
    }
    return out;
  }

  /* ---------- Google OAuth (Convex Auth 2.0) ---------- */
  async function startGoogleSignIn() {
    setMsg('Redirecting to Google…', '');
    var nextParam = new URLSearchParams(window.location.search || '').get('next');
    var redirectTo = window.location.origin + '/login/?oauth_provider=google' +
      (nextParam ? '&next=' + encodeURIComponent(nextParam) : '');
    try {
      var res = await fetch('/api/auth/google/start', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ redirectTo: redirectTo })
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || !data.redirect) {
        setMsg(data.error || 'Google sign-in is not configured on this deployment yet.', 'error');
        return;
      }
      if (data.state) {
        try { sessionStorage.setItem('qf_google_oauth_state', data.state); } catch {}
      }
      window.location.assign(data.redirect);
    } catch (err) {
      setMsg((err && err.message) || 'Could not start Google sign-in.', 'error');
    }
  }

  async function completeGoogleCallback(code, state) {
    setMsg('Completing Google sign-in…', '');
    try {
      var res = await fetch('/api/auth/google/complete', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code, state: state })
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || !data.user) {
        setMsg(data.error || 'Google sign-in could not be completed.', 'error');
        return;
      }
      if (data.convexAccessToken) storeConvexToken(data.convexAccessToken);
      setMsg('Signed in with Google — redirecting…', 'ok');
      window.location.replace(data.needsOnboarding ? '/onboarding/' : safeNextTarget());
    } catch (err) {
      setMsg((err && err.message) || 'Google sign-in failed.', 'error');
    }
  }

  /* ---------- Passwordless Passkey Sign-In (WebAuthn + Convex Auth 2.0) ---------- */
  async function startPasskeySignIn() {
    if (!window.PublicKeyCredential || !navigator.credentials) {
      setMsg('Passkeys are not supported in this browser.', 'error');
      return;
    }
    var emailEl = document.getElementById('login-email') || document.getElementById('s-email');
    var username = emailEl ? emailEl.value.trim() : '';
    setMsg('Waiting for Face ID, Touch ID, or Windows Hello…', '');
    try {
      var startRes = await fetch('/api/auth/passkey/start', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username })
      });
      var startData = await startRes.json().catch(function () { return {}; });
      if (!startRes.ok || startData.success === false || !startData.options) {
        var errCode = (startData.userError && startData.userError.error) || startData.error || 'Could not start passkey sign-in.';
        setMsg(errCode, 'error');
        return;
      }

      var step = startData.step || 'authenticate';
      var cred;
      var finishArgs;
      if (step === 'register') {
        cred = await navigator.credentials.create({ publicKey: prepareCreationOptions(startData.options) });
        if (!cred) throw new Error('Passkey creation was cancelled.');
        finishArgs = {
          username: username,
          credential: serializeCreationCredential(cred),
          challenge: startData.options.challenge
        };
      } else {
        cred = await navigator.credentials.get({ publicKey: prepareAssertionOptions(startData.options) });
        if (!cred) throw new Error('Passkey verification was cancelled.');
        finishArgs = {
          credential: serializeAssertionCredential(cred),
          challenge: startData.options.challenge
        };
      }

      var finRes = await fetch('/api/auth/passkey/finish', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ step: step, username: username, args: finishArgs })
      });
      var finData = await finRes.json().catch(function () { return {}; });
      if (!finRes.ok || !finData.user) {
        setMsg(finData.error || 'Passkey verification failed.', 'error');
        return;
      }
      if (finData.convexAccessToken) storeConvexToken(finData.convexAccessToken);
      setMsg('Signed in with Passkey — redirecting…', 'ok');
      window.location.replace(finData.needsOnboarding ? '/onboarding/' : safeNextTarget());
    } catch (err) {
      setMsg((err && err.message) || 'Passkey sign-in was cancelled or failed.', 'error');
    }
  }

  /* ---------- Profile & Settings: Register & Manage Passkeys ---------- */
  async function registerNewPasskey(statusEl) {
    if (!window.PublicKeyCredential || !navigator.credentials) {
      setMsg('Passkeys are not supported on this browser/device.', 'error', statusEl);
      return;
    }
    var convexToken = getStoredConvexToken();
    if (!convexToken) {
      setMsg('Sign in with Google or Passkey first to register an additional Convex Auth passkey.', 'error', statusEl);
      return;
    }
    setMsg('Verify your identity with Face ID, Touch ID, or Windows Hello…', '', statusEl);
    try {
      var startRes = await fetch('/api/auth/passkey/add/start', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'x-convex-auth-token': convexToken },
        body: JSON.stringify({})
      });
      var startData = await startRes.json().catch(function () { return {}; });
      if (!startRes.ok || !startData.options) {
        setMsg(startData.error || 'Could not start passkey registration.', 'error', statusEl);
        return;
      }
      var cred = await navigator.credentials.create({ publicKey: prepareCreationOptions(startData.options) });
      if (!cred) throw new Error('Passkey registration cancelled.');

      var finRes = await fetch('/api/auth/passkey/add/finish', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'x-convex-auth-token': convexToken },
        body: JSON.stringify({
          credential: serializeCreationCredential(cred),
          challenge: startData.options.challenge
        })
      });
      var finData = await finRes.json().catch(function () { return {}; });
      if (!finRes.ok) {
        setMsg(finData.error || 'Could not finish passkey registration.', 'error', statusEl);
        return;
      }
      setMsg('Passkey registered! You can now sign in with Face ID, Touch ID, or Windows Hello.', 'ok', statusEl);
      loadRegisteredPasskeys();
    } catch (err) {
      setMsg((err && err.message) || 'Passkey registration cancelled.', 'error', statusEl);
    }
  }

  async function loadRegisteredPasskeys() {
    var listEl = document.getElementById('passkeys-list');
    if (!listEl) return;
    var convexToken = getStoredConvexToken();
    if (!convexToken) {
      listEl.innerHTML = '<p style="font-size:13px;color:#64748b;margin:8px 0 0;">No passkeys loaded in this session. Click <strong>Register Passkey</strong> after signing in with Google or Passkey to add Face ID, Touch ID, or Windows Hello.</p>';
      return;
    }
    try {
      var res = await fetch('/api/auth/passkey/list', {
        credentials: 'same-origin',
        headers: { 'x-convex-auth-token': convexToken }
      });
      var data = await res.json().catch(function () { return {}; });
      var list = Array.isArray(data.passkeys) ? data.passkeys : [];
      if (!list.length) {
        listEl.innerHTML = '<p style="font-size:13px;color:#64748b;margin:8px 0 0;">No passkeys registered yet.</p>';
        return;
      }
      listEl.innerHTML = list.map(function (pk) {
        var name = pk.name || pk.deviceType || 'Registered Passkey';
        return '<div style="display:flex;align-items:center;justify-content:space-between;padding:10px 12px;border:1px solid #e2e8f0;border-radius:10px;margin-top:8px;">' +
          '<div><strong style="font-size:13.5px;color:#0f172a;">' + name + '</strong></div>' +
          '<span style="font-size:12px;color:#059669;font-weight:600;">Active</span>' +
        '</div>';
      }).join('');
    } catch {}
  }

  /* ---------- Wire UI Buttons ---------- */
  document.querySelectorAll('[data-auth-google], [data-sso="google"]').forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      startGoogleSignIn();
    });
  });

  document.querySelectorAll('[data-auth-passkey], #btn-passkey-signin').forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      startPasskeySignIn();
    });
  });

  var regBtn = document.getElementById('btn-register-passkey');
  if (regBtn) {
    regBtn.addEventListener('click', function () {
      registerNewPasskey(document.getElementById('prof-passkey-msg'));
    });
    loadRegisteredPasskeys();
  }

  // Complete Google OAuth callback if returning with ?code=...&state=...
  var params = new URLSearchParams(window.location.search || '');
  var oauthCode = params.get('code');
  var oauthState = params.get('state') || (function () { try { return sessionStorage.getItem('qf_google_oauth_state') || ''; } catch { return ''; } })();
  if (oauthCode && oauthState) {
    completeGoogleCallback(oauthCode, oauthState);
  }

  window.QFConvexAuth = {
    startGoogleSignIn: startGoogleSignIn,
    startPasskeySignIn: startPasskeySignIn,
    registerPasskey: registerNewPasskey,
    loadRegisteredPasskeys: loadRegisteredPasskeys
  };
})();
