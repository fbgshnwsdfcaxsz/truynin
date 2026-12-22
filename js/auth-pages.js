// Behaviour for login.html, signup.html, forgot-password.html and reset-password.html.
(function () {
  const page = document.body.dataset.page;
  const sb = Auth.client;
  const params = new URLSearchParams(location.search);
  const hashParams = new URLSearchParams(location.hash.slice(1));
  const urlError = params.get('error_description') || hashParams.get('error_description');
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const $ = id => document.getElementById(id);

  // Show / hide password buttons
  document.querySelectorAll('[data-toggle]').forEach(btn => {
    btn.addEventListener('click', () => {
      const input = $(btn.dataset.toggle);
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Hide' : 'Show';
      btn.setAttribute('aria-pressed', String(show));
    });
  });

  // Live password checklist
  function bindMeter(emailGetter) {
    const pw = $('password'), meter = $('meter');
    const update = () => {
      const r = Auth.checkPassword(pw.value, emailGetter());
      meter.dataset.score = r.score;
      document.querySelectorAll('#pwReqs [data-rule]').forEach(li => li.classList.toggle('ok', !!r.rules[li.dataset.rule]));
      return r;
    };
    pw.addEventListener('input', update);
    return update;
  }

  function invalid(input, on) { input.setAttribute('aria-invalid', on ? 'true' : 'false'); }

  function cooldown(btn, seconds) {
    const label = btn.textContent;
    btn.disabled = true;
    let left = seconds;
    const tick = () => {
      if (left <= 0) { btn.disabled = false; btn.textContent = label; return; }
      btn.textContent = `${label} (${left--}s)`;
      setTimeout(tick, 1000);
    };
    tick();
  }

  // ---------------------------------------------------------------- log in
  if (page === 'login') {
    const form = $('loginForm'), alert = $('alert'), btn = $('submit');
    const next = Auth.safeNext(params.get('next'));

    Auth.getSession().then(s => {
      if (s) location.replace(next);
    });
    if (urlError) Auth.showAlert(alert, 'error', Auth.friendlyError({ message: urlError }));
    else if (params.get('confirmed')) Auth.showAlert(alert, 'success', 'Your email is confirmed. Log in to open your workspace.');
    else if (params.get('reset')) Auth.showAlert(alert, 'success', 'Your password has been changed. Log in with your new password.');
    else if (params.get('signedout')) Auth.showAlert(alert, 'info', 'You have been logged out.');
    else if (params.get('deleted')) Auth.showAlert(alert, 'info', 'Your account and all of its data have been deleted.');

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const email = $('email').value.trim(), password = $('password').value;
      invalid($('email'), !EMAIL_RE.test(email)); invalid($('password'), !password);
      if (!EMAIL_RE.test(email) || !password) return Auth.showAlert(alert, 'error', 'Enter your email address and password.');
      Auth.setBusy(btn, true, 'Logging in…');
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) {
        Auth.setBusy(btn, false);
        Auth.showAlert(alert, 'error', Auth.friendlyError(error));
        $('resendWrap').classList.toggle('hidden', !/not confirmed/i.test(error.message || ''));
        $('password').value = '';
        $('password').focus();
        return;
      }
      location.replace(next);
    });

    $('resend').addEventListener('click', async () => {
      const email = $('email').value.trim();
      if (!EMAIL_RE.test(email)) return Auth.showAlert(alert, 'error', 'Enter your email address first.');
      const { error } = await sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: Auth.pageUrl('login.html?confirmed=1') } });
      if (error) return Auth.showAlert(alert, 'error', Auth.friendlyError(error));
      Auth.showAlert(alert, 'success', `We sent a new confirmation link to ${email}.`);
      cooldown($('resend'), 60);
    });
  }

  // --------------------------------------------------------------- sign up
  if (page === 'signup') {
    const form = $('signupForm'), alert = $('alert'), btn = $('submit');
    const check = bindMeter(() => $('email').value);
    let sentEmail = '';

    Auth.getSession().then(s => { if (s) location.replace('app.html'); });

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const name = $('name').value.trim(), email = $('email').value.trim(), password = $('password').value;
      const pw = check();
      invalid($('name'), !name); invalid($('email'), !EMAIL_RE.test(email)); invalid($('password'), !pw.ok);
      if (!name) return Auth.showAlert(alert, 'error', 'Enter your full name.');
      if (!EMAIL_RE.test(email)) return Auth.showAlert(alert, 'error', 'Enter a valid email address, for example name@firm.com.');
      if (!pw.ok) return Auth.showAlert(alert, 'error', 'Your password doesn’t meet all of the requirements listed under the field.');
      if (!$('terms').checked) return Auth.showAlert(alert, 'error', 'Please confirm the statement about reviewing AI output.');

      Auth.setBusy(btn, true, 'Creating account…');
      const { data, error } = await sb.auth.signUp({
        email, password,
        options: { data: { full_name: name }, emailRedirectTo: Auth.pageUrl('login.html?confirmed=1') }
      });
      Auth.setBusy(btn, false);
      if (error) return Auth.showAlert(alert, 'error', Auth.friendlyError(error));
      if (data.session) return location.replace('app.html');
      // Email confirmation is required. The same message is shown whether or
      // not the address was already registered, so the form can't be used to
      // discover who has an account.
      sentEmail = email;
      $('sentTo').textContent = email;
      form.classList.add('hidden');
      $('checkEmail').classList.remove('hidden');
    });

    $('resend').addEventListener('click', async () => {
      const { error } = await sb.auth.resend({ type: 'signup', email: sentEmail, options: { emailRedirectTo: Auth.pageUrl('login.html?confirmed=1') } });
      if (error) return Auth.showAlert($('alert2'), 'error', Auth.friendlyError(error));
      Auth.showAlert($('alert2'), 'success', 'We sent the link again.');
      cooldown($('resend'), 60);
    });
  }

  // ------------------------------------------------------- forgot password
  if (page === 'forgot') {
    const form = $('forgotForm'), alert = $('alert'), btn = $('submit');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const email = $('email').value.trim();
      invalid($('email'), !EMAIL_RE.test(email));
      if (!EMAIL_RE.test(email)) return Auth.showAlert(alert, 'error', 'Enter a valid email address.');
      Auth.setBusy(btn, true, 'Sending…');
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: Auth.pageUrl('reset-password.html') });
      Auth.setBusy(btn, false);
      if (error && (error.status === 429 || /fetch|network/i.test(error.message))) return Auth.showAlert(alert, 'error', Auth.friendlyError(error));
      // Same answer whether or not the account exists.
      Auth.showAlert(alert, 'success', `If an account exists for ${email}, we’ve sent a link to reset the password. It expires in one hour.`);
      cooldown(btn, 60);
    });
  }

  // -------------------------------------------------------- reset password
  if (page === 'reset') {
    const form = $('resetForm'), alert = $('alert'), btn = $('submit');
    const check = bindMeter(() => ($('who').textContent || ''));

    Auth.getSession().then(session => {
      $('checking').classList.add('hidden');
      if (!session || urlError) { $('invalid').classList.remove('hidden'); return; }
      $('who').textContent = session.user.email;
      form.classList.remove('hidden');
      $('password').focus();
    });

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const pw = check(), password = $('password').value, confirm = $('confirm').value;
      invalid($('password'), !pw.ok); invalid($('confirm'), password !== confirm);
      if (!pw.ok) return Auth.showAlert(alert, 'error', 'Your password doesn’t meet all of the requirements listed under the field.');
      if (password !== confirm) return Auth.showAlert(alert, 'error', 'The two passwords don’t match.');
      Auth.setBusy(btn, true, 'Saving…');
      const { error } = await sb.auth.updateUser({ password });
      if (error) { Auth.setBusy(btn, false); return Auth.showAlert(alert, 'error', Auth.friendlyError(error)); }
      // End every other session that may have been using the old password.
      await sb.auth.signOut({ scope: 'global' });
      location.replace('login.html?reset=1');
    });
  }
})();
