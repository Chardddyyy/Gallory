'use strict';

(async function () {
  const G = window.Gallory;
  if (!G) return;
  G.initHeader('login');

  const params = new URLSearchParams(window.location.search);
  const loginForm = document.getElementById('login-form');
  const regForm = document.getElementById('register-form');
  const loginErr = document.getElementById('login-error');
  const regErr = document.getElementById('reg-error');
  const regOk = document.getElementById('reg-ok');
  const title = document.getElementById('auth-title');
  const sub = document.getElementById('auth-sub');

  // Show banner if already signed in (without blocking switching accounts)
  const session = await G.refreshSession();
  if (session) {
    const asi = document.getElementById('already-signed-in');
    const portal = session.role === 'superadmin' ? 'superadmin.html' : session.role === 'admin' ? 'admin.html' : 'customer.html';
    document.getElementById('asi-name').textContent = session.displayName;
    document.getElementById('asi-role').textContent = session.role;
    document.getElementById('asi-portal').href = portal;
    asi.classList.remove('hidden');
    document.getElementById('asi-logout').addEventListener('click', async () => {
      await G.logout();
      asi.classList.add('hidden');
    });
  }

  function setMode(mode) {
    const isReg = mode === 'register';
    document.querySelectorAll('[data-mode]').forEach((b) => {
      const active = b.dataset.mode === mode;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });
    loginForm.classList.toggle('hidden', isReg);
    regForm.classList.toggle('hidden', !isReg);
    loginErr.classList.add('hidden');
    regErr.classList.add('hidden');
    regOk.classList.add('hidden');
    title.textContent = isReg ? 'Create account' : 'Sign in';
    sub.textContent = isReg
      ? 'Register with your email and password. An Admin or Super Admin will review and approve your access.'
      : 'One sign-in for customers, admins, and super admins. You will be redirected to your portal automatically.';
  }

  document.querySelectorAll('[data-mode]').forEach((b) => {
    b.addEventListener('click', () => setMode(b.dataset.mode));
  });
  if (params.get('mode') === 'register') setMode('register');

  // Show / hide password toggles
  document.querySelectorAll('[data-pw-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.pwToggle);
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Hide' : 'Show';
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
  });

  function showErr(el, msg, focusId) {
    el.textContent = msg;
    el.classList.remove('hidden');
    if (focusId) {
      const target = document.getElementById(focusId);
      if (target) target.focus();
    }
  }

  document.querySelectorAll('[data-quick-login]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [email, password] = btn.dataset.quickLogin.split(':');
      document.getElementById('login-email').value = email;
      document.getElementById('login-password').value = password;
      loginErr.classList.add('hidden');
      if (typeof loginForm.requestSubmit === 'function') {
        loginForm.requestSubmit();
      } else {
        loginForm.dispatchEvent(new Event('submit', { cancelable: true }));
      }
    });
  });

  const emailRegex = /^[^\s@]+@gmail\.com$/i;

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginErr.classList.add('hidden');

    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;

    if (!email) return showErr(loginErr, 'Enter your Gmail address.', 'login-email');
    if (!emailRegex.test(email)) return showErr(loginErr, 'Please use a valid @gmail.com email address.', 'login-email');
    if (!password) return showErr(loginErr, 'Enter your password.', 'login-password');

    const btn = document.getElementById('login-submit');
    btn.disabled = true;
    btn.textContent = 'Signing in...';
    try {
      const res = await G.login(email, password);
      if (!res.ok) {
        return showErr(loginErr, res.error || 'Unable to sign in.');
      }
      const next = params.get('next');
      if (next === 'order' && res.session.role === 'customer') {
        window.location.href = 'customer.html#order';
      } else {
        window.location.href = res.redirect || 'index.html';
      }
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign in';
    }
  });

  regForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    regErr.classList.add('hidden');
    regOk.classList.add('hidden');

    const fullName = document.getElementById('reg-name').value.trim();
    const email = document.getElementById('reg-email').value.trim();
    const role = document.getElementById('reg-role').value;
    const password = document.getElementById('reg-password').value;
    const confirm = document.getElementById('reg-confirm').value;

    if (!fullName) return showErr(regErr, 'Enter your full name.', 'reg-name');
    if (!emailRegex.test(email)) return showErr(regErr, 'Please use a valid @gmail.com email address.', 'reg-email');
    if (password.length < 6) return showErr(regErr, 'Password must be at least 6 characters.', 'reg-password');
    if (password !== confirm) return showErr(regErr, 'Passwords do not match.', 'reg-confirm');
    const termsBox = document.getElementById('reg-terms');
    if (!termsBox.checked) return showErr(regErr, 'You must agree to the Terms of Use and Privacy Policy to create an account.', 'reg-terms');

    const btn = document.getElementById('reg-submit');
    btn.disabled = true;
    btn.textContent = 'Submitting...';
    try {
      const res = await G.register({ fullName, email, role, password, acceptedTerms: true });
      if (!res.ok) {
        return showErr(regErr, res.error || 'Could not create account.');
      }
      regOk.textContent = res.message;
      regOk.classList.remove('hidden');
      regForm.reset();
    } finally {
      btn.disabled = false;
      btn.textContent = 'Submit for approval';
    }
  });

  // Terms of Use & Privacy Policy modal
  const legalModal = document.getElementById('legal-modal');
  const legalAgreeBtn = document.getElementById('legal-agree');
  function setLegalTab(tab) {
    const isPrivacy = tab === 'privacy';
    document.querySelectorAll('[data-legal-tab]').forEach((b) => {
      const active = b.dataset.legalTab === tab;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });
    document.getElementById('legal-terms').classList.toggle('hidden', isPrivacy);
    document.getElementById('legal-privacy').classList.toggle('hidden', !isPrivacy);
  }
  function openLegal(tab) {
    setLegalTab(tab || 'terms');
    legalAgreeBtn.classList.toggle('hidden', regForm.classList.contains('hidden'));
    legalModal.classList.remove('hidden');
  }
  function closeLegal() {
    legalModal.classList.add('hidden');
  }
  document.querySelectorAll('[data-open-legal]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openLegal(btn.dataset.openLegal);
    });
  });
  document.querySelectorAll('[data-legal-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setLegalTab(btn.dataset.legalTab));
  });
  document.getElementById('legal-close').addEventListener('click', closeLegal);
  document.getElementById('legal-done').addEventListener('click', closeLegal);
  legalAgreeBtn.addEventListener('click', () => {
    document.getElementById('reg-terms').checked = true;
    regErr.classList.add('hidden');
    closeLegal();
  });
  legalModal.addEventListener('click', (e) => {
    if (e.target === legalModal) closeLegal();
  });
})();
