// Shared authentication helpers (Supabase Auth).
const Auth = (function () {
  const cfg = window.TRUYNIN_CONFIG;
  const client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' }
  });

  // Absolute URL of a page in this site, so links in emails work on any host
  // (localhost, GitHub Pages sub-folder, custom domain).
  const pageUrl = page => new URL(page, location.href).href;

  // Only allow redirects to our own pages, never to another site.
  const ALLOWED = ['app.html'];
  function safeNext(raw) {
    if (!raw) return 'app.html';
    const m = /^([a-z-]+\.html)(#\/[A-Za-z0-9/_-]*)?$/.exec(raw);
    return m && ALLOWED.includes(m[1]) ? raw : 'app.html';
  }

  function friendlyError(err) {
    const msg = (err && (err.message || err.error_description || String(err))) || '';
    const code = err && err.code;
    if (/invalid login credentials/i.test(msg) || code === 'invalid_credentials') return 'That email and password don’t match an account. Check them and try again.';
    if (/email not confirmed/i.test(msg) || code === 'email_not_confirmed') return 'Your email address hasn’t been confirmed yet. Open the link we emailed you, or send a new one below.';
    if (/already registered|already exists/i.test(msg) || code === 'user_already_exists') return 'An account with this email already exists. Log in instead, or reset your password.';
    if (/rate limit|too many|security purposes/i.test(msg) || err?.status === 429) return 'Too many attempts. Please wait a minute and try again.';
    if (/weak|pwned|password should/i.test(msg) || code === 'weak_password') return 'Choose a stronger password: at least 10 characters that are hard to guess.';
    if (/same.*password|different from the old/i.test(msg) || code === 'same_password') return 'Your new password must be different from your current one.';
    if (/expired|invalid.*(token|code|link)|code verifier|flow state/i.test(msg)) return 'This link has expired or was opened in a different browser. Request a new one.';
    if (/fetch|network|failed to load|load failed/i.test(msg)) return 'We couldn’t reach the server. Check your internet connection and try again.';
    if (/signups? not allowed|disabled/i.test(msg)) return 'New sign-ups are currently closed.';
    return 'Something went wrong. Please try again.';
  }

  // Password rules shown to the user while they type.
  const COMMON = ['password', 'passw0rd', '123456', '12345678', 'qwerty', 'letmein', 'welcome', 'iloveyou', 'admin', 'abc123', 'lawyer', 'attorney', 'truynin'];
  function checkPassword(pw, email) {
    const local = (email || '').split('@')[0].toLowerCase();
    const lower = pw.toLowerCase();
    const rules = {
      length: pw.length >= 10,
      mix: /[a-z]/.test(pw) && /[A-Z]/.test(pw),
      number: /\d/.test(pw) || /[^A-Za-z0-9]/.test(pw),
      unique: pw.length > 0 && !COMMON.some(w => lower.includes(w)) && !(local.length >= 3 && lower.includes(local))
    };
    let score = Object.values(rules).filter(Boolean).length;
    if (!rules.length) score = Math.min(score, 1);
    if (pw.length >= 14 && score === 4) score = 4;
    return { ok: Object.values(rules).every(Boolean), rules, score: pw ? score : 0 };
  }

  function setBusy(btn, busy, busyLabel) {
    if (busy) {
      btn.dataset.label = btn.textContent;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner" aria-hidden="true"></span>';
      btn.append(' ' + (busyLabel || 'Please wait…'));
    } else {
      btn.disabled = false;
      btn.textContent = btn.dataset.label || btn.textContent;
    }
  }

  function showAlert(el, type, text) {
    el.className = 'alert alert-' + type;
    el.textContent = text;
    el.hidden = false;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  }

  async function getSession() {
    const { data } = await client.auth.getSession();
    return data.session;
  }

  // For protected pages: returns the session or sends the visitor to log in.
  async function requireSession() {
    const session = await getSession();
    if (!session) {
      const next = encodeURIComponent(location.pathname.split('/').pop() + location.hash);
      location.replace('login.html?next=' + next);
      return null;
    }
    client.auth.onAuthStateChange(event => {
      if (event === 'SIGNED_OUT') location.replace('login.html');
    });
    return session;
  }

  return { client, pageUrl, safeNext, friendlyError, checkPassword, setBusy, showAlert, getSession, requireSession };
})();
