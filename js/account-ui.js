/* MFV account pages: #/signin, #/register, #/forgot, #/confirm, #/account */
(function (S) {
  'use strict';
  const { $, esc, icon } = S, A = S.auth, P = S.platform;
  const MIN = 10;

  const field = (id, label, type, auto, help) => {
    const input = '<input class="input" id="' + id + '" name="' + id + '" type="' + type + '" autocomplete="' + auto + '" required' +
      (type === 'email' ? ' maxlength="320"' : type === 'text' ? ' maxlength="80"' : auto === 'new-password' ? ' minlength="' + MIN + '" maxlength="72"' : '') + (help ? ' aria-describedby="' + id + '-h"' : '') + '>';
    return '<div class="ac-f"><label class="lbl" for="' + id + '">' + label + '</label>' + (type === 'password' ? S.pwBox(input, label) : input) + (help ? '<p class="muted sm" id="' + id + '-h">' + help + '</p>' : '') + '</div>';
  };
  const newPass = label => field('password', label, 'password', 'new-password', 'At least ' + MIN + ' characters. A few unrelated words work well.');
  const codeField = '<div class="ac-f"><label class="lbl" for="code">6-digit code</label><input class="input ac-code" id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" required></div>';
  const tick = (id, html, on, need) => '<label class="ac-tick"><input type="checkbox" id="' + id + '" name="' + id + '"' + (on ? ' checked' : '') + (need ? ' required' : '') + '><span>' + html + '</span></label>';
  const google = () => P.google ? '<button type="button" class="btn btn-ghost btn-block" data-google>Continue with Google</button><p class="ac-or">or</p>' : '';

  function shell(root, title, lead) {
    root.innerHTML = '<section class="page-head"><div class="wrap"><h1>' + title + '</h1>' + (lead ? '<p class="lead">' + lead + '</p>' : '') + '</div></section><section class="wrap ac-wrap"></section>';
    const m = $('.ac-wrap', root);
    if (!A.on) { m.innerHTML = '<div class="note">' + icon('info') + '<p>Accounts aren’t available yet. You can use every tool without one.</p></div>'; return null; }
    return m;
  }
  const card = (html, btn, extra) => '<form class="card ac-card" novalidate>' + html + '<div class="ac-bot"></div><div class="issues" role="alert"></div><button class="btn btn-primary btn-lg btn-block" type="submit">' + btn + '</button>' + (extra || '') + '</form>';
  const panel = (ok, title, text, actions) => '<div class="card done-card"><div class="done-head"><span class="done-ic' + (ok ? '' : ' warn') + '">' + icon(ok ? 'check' : 'info') + '</span><div><h2>' + esc(title) + '</h2><p class="muted">' + esc(text) + '</p></div></div>' + (actions ? '<div class="done-actions">' + actions + '</div>' : '') + '</div>';
  const issue = (f, msg) => { $('.issues', f).innerHTML = msg ? '<div class="issue">' + icon('alert') + '<div><p>' + esc(msg) + '</p></div></div>' : ''; };

  /* Connects a form: checks fields, blocks double clicks, shows errors in place. */
  function wire(form, run, bot) {
    const btn = $('[type=submit]', form), label = btn.innerHTML; let check = null;
    if (bot && P.turnstileKey) check = turnstile($('.ac-bot', form));
    form.addEventListener('submit', async e => {
      e.preventDefault(); issue(form, '');
      const bad = Array.from(form.elements).find(x => x.willValidate && !x.checkValidity());
      if (bad) { issue(form, bad.type === 'checkbox' ? 'Tick the box to accept the terms and privacy policy.' : (form.querySelector('label[for="' + bad.id + '"]') || bad).textContent + ': ' + bad.validationMessage); bad.focus(); return; }
      const np = $('[autocomplete=new-password]', form); // browsers skip minlength for values filled by a password manager
      if (np && np.value.length < MIN) { issue(form, 'Use at least ' + MIN + ' characters.'); np.focus(); return; }
      btn.disabled = true; btn.innerHTML = '<span class="spinner sm"></span>One moment…';
      try { await run(Object.fromEntries(new FormData(form)), check ? await check.token() : undefined); }
      catch (err) { issue(form, A.explain(err)); if (check) check.reset(); }
      if (btn.isConnected) { btn.disabled = false; btn.innerHTML = label; }
    });
    const g = $('[data-google]', form);
    if (g) g.addEventListener('click', async () => { g.disabled = true; try { await A.do(a => a.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } })); } catch (err) { g.disabled = false; issue(form, A.explain(err)); } });
    const first = $('.input', form); if (first && matchMedia('(pointer: fine)').matches) first.focus({ preventScroll: true });
  }
  let ts = null;
  function turnstile(box) {
    ts = ts || new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.onload = () => ok(window.turnstile); s.onerror = () => { ts = null; no(new Error('The security check could not load. Turn off any blocker for this page and reload.')); }; document.head.appendChild(s); });
    let id = null, value = null, wait = [];
    const ready = ts.then(t => { id = t.render(box, { sitekey: P.turnstileKey, theme: 'light', callback: v => { value = v; wait.forEach(w => w(v)); wait = []; }, 'expired-callback': () => { value = null; } }); });
    ready.catch(() => { /* shown when the form is sent */ });
    return { token: async () => { await ready; return value || Promise.race([new Promise(r => wait.push(r)), S.sleep(20000).then(() => { throw new Error('Complete the security check first.'); })]); }, reset: () => { value = null; ready.then(() => window.turnstile.reset(id)).catch(() => {}); } };
  }

  /* After any sign-in: ask for the two-step code if one is due, then carry on. */
  async function proceed(m, then) {
    await A.refresh();
    if (!A.needsCode) return then();
    m.innerHTML = card('<h2 class="h-md">Two-step sign-in</h2><p class="muted">Open your authenticator app and enter the code for MFV.</p>' + codeField, 'Continue', '<button type="button" class="link" data-out>Use a different account</button>');
    wire($('form', m), async v => { await A.verifyCode(v.code); then(); });
    $('[data-out]', m).onclick = async () => { await A.signOut().catch(() => {}); S.pages.signin($('#main')); };
  }
  const goAccount = () => { S.dash.watch(); if (/^#\/account/.test(location.hash)) dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = '#/account'; };
  const welcome = () => A.server({ action: 'welcome' }).catch(() => { /* only an email; the account works without it */ });

  S.pages.signin = function (root) {
    const m = shell(root, 'Sign in.', 'You don’t need an account to convert or send files.'); if (!m) return;
    if (A.user && !A.needsCode) { goAccount(); return; }
    if (A.user) { proceed(m, goAccount).catch(() => { /* session ended: the next visit shows the form */ }); return; }
    m.innerHTML = card(google() + field('email', 'Email', 'email', 'username') + field('password', 'Password', 'password', 'current-password') + tick('remember', 'Keep me signed in on this device', true), 'Sign in', '<p class="ac-links"><a href="#/forgot">Forgot your password?</a><a href="#/register">Create an account</a></p>');
    wire($('form', m), async (v, captchaToken) => { A.remember(!!v.remember); await A.do(a => a.signInWithPassword({ email: v.email.trim(), password: v.password, options: { captchaToken } })); await proceed(m, goAccount); }, true);
  };

  S.pages.register = function (root) {
    const m = shell(root, 'Create an account.', 'Free. Converting stays on your device either way.'); if (!m) return;
    if (A.user && !A.needsCode) { goAccount(); return; }
    m.innerHTML = card((P.google ? google() + '<p class="muted sm">Continuing with Google means you accept the <a href="#/terms">terms</a> and <a href="#/privacy">privacy policy</a>.</p>' : '') + field('name', 'Full name', 'text', 'name') + field('email', 'Email', 'email', 'username') + newPass('Password') + field('again', 'Confirm password', 'password', 'new-password') +
      tick('terms', 'I accept the <a href="#/terms" target="_blank">terms</a> and <a href="#/privacy" target="_blank">privacy policy</a>', false, true), 'Create account', '<p class="ac-links"><a href="#/signin">I already have an account</a></p>');
    wire($('form', m), async (v, captchaToken) => {
      const email = v.email.trim(), name = v.name.trim();
      if (!name) throw new Error('Enter your name.');
      if (v.password !== v.again) throw new Error('The two passwords don’t match.');
      if (v.password.toLowerCase().includes(email.split('@')[0].toLowerCase()) && email.split('@')[0].length > 3) throw new Error('Don’t use your email address in your password.');
      await A.do(a => a.signUp({ email, password: v.password, options: { captchaToken, data: { full_name: name, accepted_terms: true } } }));
      A.remember(true);
      // The same message whether or not the address already has an account.
      m.innerHTML = panel(true, 'Check your email', 'If ' + email + ' can be used, we’ve sent a link to confirm it. The link works for an hour. Look in spam if you don’t see it.', '<button class="btn btn-ghost" data-again>' + icon('refresh') + 'Send it again</button><a class="btn btn-ghost" href="#/register" data-other>Use another email</a>');
      $('[data-other]', m).onclick = e => { e.preventDefault(); S.pages.register(root); };
      $('[data-again]', m).onclick = async e => {
        if (P.turnstileKey) { S.pages.register(root); return; } // sending again needs a new security check
        const b = e.currentTarget; b.disabled = true;
        try { await A.do(a => a.resend({ type: 'signup', email })); S.toast('Sent again', 'ok'); } catch (err) { S.toast(A.explain(err), 'err'); }
        setTimeout(() => { b.disabled = false; }, 60000);
      };
    }, true);
  };

  S.pages.forgot = function (root) {
    const m = shell(root, 'Reset your password.', 'We’ll email you a link to choose a new one.'); if (!m) return;
    m.innerHTML = card(field('email', 'Email', 'email', 'username'), 'Send reset link', '<p class="ac-links"><a href="#/signin">Back to sign in</a></p>');
    wire($('form', m), async (v, captchaToken) => {
      await A.do(a => a.resetPasswordForEmail(v.email.trim(), { captchaToken }));
      m.innerHTML = panel(true, 'Check your email', 'If ' + v.email.trim() + ' has an account, a reset link is on its way. It works for an hour.', '<a class="btn btn-ghost" href="#/signin">Back to sign in</a>');
    }, true);
  };

  function choosePassword(m) {
    m.innerHTML = card('<h2 class="h-md">Choose a new password</h2>' + newPass('New password'), 'Save password');
    wire($('form', m), async v => {
      await A.do(a => a.updateUser({ password: v.password })); await A.signOut('others').catch(() => {});
      m.innerHTML = panel(true, 'Password changed', 'Your other devices have been signed out.', '<a class="btn btn-primary" href="#/account">Go to your account</a>');
    });
  }

  const CONFIRMED = panel(true, 'Confirmed', 'If we also emailed your other address, open that link too to finish the change.', '<a class="btn btn-primary" href="#/account">Go to your account</a>');

  /* Where email links and Google land. Email links wait for a click, because some mail scanners open every link. */
  S.pages.confirm = function (root) {
    const m = shell(root, 'Almost there.'); if (!m) return;
    const x = A.arrival; A.arrival = null;
    const failed = msg => { m.innerHTML = panel(false, 'That didn’t work', msg, '<a class="btn btn-primary" href="#/signin">Sign in</a><a class="btn btn-ghost" href="#/forgot">Reset your password</a>'); };
    if (!x) { failed('This page needs a link from one of our emails.'); return; }
    if (x.error) { failed(A.explain({ code: x.errorCode, message: x.error })); return; }
    if (x.half) { m.innerHTML = CONFIRMED; return; }
    if (x.code) {
      m.innerHTML = '<p class="muted"><span class="spinner sm"></span> Signing you in…</p>';
      A.exchange(x.code).then(d => proceed(m, () => { if (d.redirectType === 'recovery') { choosePassword(m); return; } welcome(); goAccount(); })).catch(e => failed(A.explain(e)));
      return;
    }
    const T = { signup: ['Confirm your email', 'Confirm email'], invite: ['Accept your invitation', 'Accept'], recovery: ['Reset your password', 'Continue'], email_change: ['Confirm your email change', 'Confirm change'], email: ['Sign in to MFV', 'Sign in'] }[x.type];
    if (!T) { failed('This link isn’t valid.'); return; }
    m.innerHTML = card('<h2 class="h-md">' + T[0] + '</h2>', T[1]);
    wire($('form', m), async () => {
      let d; try { d = await A.do(a => a.verifyOtp({ token_hash: x.hash, type: x.type })); }
      catch (e) { if (e.name === 'AuthRetryableFetchError') throw e; failed(A.explain(e)); return; }
      if (x.type === 'email_change' && !d.session) { m.innerHTML = CONFIRMED; return; }
      if (x.type === 'recovery' || x.type === 'invite') { await proceed(m, () => choosePassword(m)); return; }
      if (x.type === 'signup') welcome();
      await proceed(m, goAccount);
    });
  };

  /* ---------- dashboard ---------- */
  S.pages.account = async function (root, section, id) {
    const wrap = shell(root, 'Your account.'); if (!wrap) return;
    wrap.innerHTML = '<p class="muted"><span class="spinner sm"></span> Loading…</p>';
    let m = wrap;
    const again = () => S.pages.account(root, section, id);
    try {
      const u = await A.refresh();
      if (!wrap.isConnected) return;
      if (!u || A.needsCode) { location.hash = '#/signin'; return; }
      const cur = S.dash.SECTIONS.some(x => x[0] === section) ? section : 'overview';
      wrap.innerHTML = '<div class="ac-grid"><nav class="ac-nav" aria-label="Account">' + S.dash.SECTIONS.map(([k, t, ic]) => '<a href="#/account/' + k + '"' + (k === cur ? ' class="on" aria-current="page"' : '') + '>' + icon(ic) + t + (k === 'notifications' ? '<span class="ac-n" data-unread' + (A.unread ? '' : ' hidden') + '>' + (A.unread || '') + '</span>' : '') + '</a>').join('') +
        '<button class="btn btn-ghost btn-sm" data-signout>Sign out</button></nav><div class="ac-main"></div></div>';
      $('[data-signout]', wrap).onclick = async e => { e.currentTarget.disabled = true; await A.signOut().catch(() => {}); location.hash = '#/'; S.toast('Signed out', 'ok'); };
      const on = $('.ac-nav .on', wrap); if (on) on.parentNode.scrollLeft = on.offsetLeft - 20; // phones: keep the current tab in view
      m = $('.ac-main', wrap);
      await (cur === 'security' ? security(m, again) : S.dash[cur](m, id));
    } catch (e) {
      if (!m.isConnected) return;
      if (e.name === 'AuthApiError' && (e.status === 401 || e.status === 403)) { const why = A.explain(e); await A.signOut().catch(() => {}); wrap.innerHTML = panel(false, 'You’ve been signed out', why, '<a class="btn btn-primary" href="#/signin">Sign in</a>'); return; }
      m.innerHTML = panel(false, 'Could not load this page', A.explain(e), '<button class="btn btn-primary" data-re>Try again</button>'); $('[data-re]', m).onclick = again;
    }
  };

  /* A readable name for a browser's own description of itself. */
  function device(ua) {
    ua = ua || ''; const has = r => r.test(ua);
    const b = has(/Edg/) ? 'Edge' : has(/OPR|Opera/) ? 'Opera' : has(/SamsungBrowser/) ? 'Samsung Internet' : has(/Firefox|FxiOS/) ? 'Firefox' : has(/Chrome|CriOS/) ? 'Chrome' : has(/Safari/) ? 'Safari' : '';
    const o = has(/iPhone/) ? 'iPhone' : has(/iPad/) ? 'iPad' : has(/Android/) ? 'Android' : has(/Windows/) ? 'Windows' : has(/Mac OS/) ? 'Mac' : has(/CrOS/) ? 'Chromebook' : has(/Linux/) ? 'Linux' : '';
    return b && o ? b + ' on ' + o : b || o || 'Unknown device';
  }

  async function security(m, again) {
    m.innerHTML = '<p class="muted"><span class="spinner sm"></span> Loading…</p>';
    const u = (await A.do(a => a.getUser())).user, factors = (await A.do(a => a.mfa.listFactors())).totp;
    if (!m.isConnected) return;
    const hasPass = (u.identities || []).some(i => i.provider === 'email');
    const row = (id, title, text, btn) => '<section class="ac-row" data-row="' + id + '"><div><h2 class="h-sm">' + title + '</h2><p class="muted">' + text + '</p></div><button class="btn btn-ghost" data-open="' + id + '">' + btn + '</button><div class="ac-slot"></div></section>';
    m.innerHTML = '<div class="ac-head"><h2 class="h-md">Security</h2></div><div class="card ac-list">' +
      row('email', 'Email', esc(u.email) + (u.new_email ? '. Waiting for you to confirm ' + esc(u.new_email) + '.' : ''), 'Change') +
      row('pass', 'Password', hasPass ? 'Changing it signs out your other devices.' : 'You sign in with Google. Add a password if you’d like another way in.', hasPass ? 'Change' : 'Add') +
      row('mfa', 'Two-step sign-in', factors.length ? 'On. We ask for a code from your authenticator app when you sign in.' : 'Off. Add a code from an authenticator app, so a stolen password isn’t enough.', factors.length ? 'Turn off' : 'Turn on') +
      '<section class="ac-row" data-row="devices"><div><h2 class="h-sm">Signed-in devices</h2><p class="muted">A device you sign out can keep showing pages it has open for up to an hour.</p></div><button class="btn btn-ghost" data-open="others">Sign out others</button><div class="ac-slot" hidden></div><ul class="dl ac-dev"><li class="muted">Loading…</li></ul></section>' +
      row('delete', 'Delete account', 'Removes your account and everything saved with it. This can’t be undone.', 'Delete') +
      '</div>';
    const inline = (slot, html, btn) => { slot.innerHTML = '<form class="ac-inline" novalidate>' + html + '<div class="ac-bot"></div><div class="issues" role="alert"></div><div class="row-gap"><button class="btn btn-primary" type="submit">' + btn + '</button><button class="btn btn-ghost" type="button" data-close>Cancel</button></div></form>'; return $('form', slot); };
    const OPEN = {
      email: s => wire(inline(s, field('email', 'New email', 'email', 'email', 'We’ll send a link to both your old and new address.'), 'Send links'), async v => { await A.do(a => a.updateUser({ email: v.email.trim() })); S.toast('Check both inboxes to finish', 'ok'); again(); }),
      pass: s => wire(inline(s, (hasPass ? field('current', 'Current password', 'password', 'current-password') : '') + newPass('New password'), 'Save password'), async v => {
        await A.do(a => a.updateUser(Object.assign({ password: v.password }, hasPass ? { current_password: v.current } : {}))); await A.signOut('others').catch(() => {}); S.toast('Password changed', 'ok'); again(); }),
      mfa: async s => {
        if (factors.length) { wire(inline(s, '<p>Enter a code from your app to turn this off.</p>' + codeField, 'Turn off'), async v => { await A.verifyCode(v.code); await A.do(a => a.mfa.unenroll({ factorId: factors[0].id })); await A.do(a => a.refreshSession()); S.toast('Two-step sign-in is off', 'ok'); again(); }); return; }
        s.innerHTML = '<p class="muted"><span class="spinner sm"></span> Preparing…</p>';
        const all = (await A.do(a => a.mfa.listFactors())).all;
        for (const f of all) if (f.status !== 'verified') await A.do(a => a.mfa.unenroll({ factorId: f.id })); // clear unfinished attempts
        const f = await A.do(a => a.mfa.enroll({ factorType: 'totp', friendlyName: 'Authenticator app', issuer: 'MFV' }));
        const form = inline(s, '<div class="ac-qr"><div class="qt-qr"><div class="spinner"></div></div><div><p>Scan this with an authenticator app, such as Google Authenticator or 1Password. Then enter the code it shows.</p><p class="muted sm">Can’t scan? Type this key into the app:</p><p class="ac-key">' + esc(f.totp.secret) + '</p></div></div>' +
          '<div class="note">' + icon('info') + '<p>If you lose the app you can’t sign in, so save the key somewhere safe, such as a password manager.</p></div>' + codeField, 'Turn on');
        S.cloudUI.drawQR($('.qt-qr', form), f.totp.uri, 'QR code for your authenticator app');
        wire(form, async v => { await A.do(a => a.mfa.challengeAndVerify({ factorId: f.id, code: v.code.replace(/\D/g, '') })); await A.signOut('others').catch(() => {}); S.toast('Two-step sign-in is on', 'ok'); again(); });
      },
      others: async (s, b) => { b.disabled = true; try { await A.signOut('others'); S.toast('Other devices signed out', 'ok'); devices(); } finally { b.disabled = false; } },
      delete: s => wire(inline(s, (hasPass ? field('current', 'Password', 'password', 'current-password') : '<p class="muted">If you signed in more than 10 minutes ago, sign out and in again first.</p>') + (factors.length ? codeField : '') +
        '<div class="ac-f"><label class="lbl" for="confirm">Type DELETE to confirm</label><input class="input" id="confirm" name="confirm" autocomplete="off" pattern="DELETE" required></div>', 'Delete my account'), async (v, captchaToken) => {
        if (hasPass) await A.do(a => a.signInWithPassword({ email: u.email, password: v.current, options: { captchaToken } }));
        if (factors.length) await A.verifyCode(v.code);
        try { await A.server({ action: 'delete', confirm: v.confirm }); }
        catch (e) { if (e.code === 'reauth') throw new Error('For your security, sign out and sign in again, then delete within 10 minutes.'); throw e; }
        await A.signOut().catch(() => {});
        m.closest('.ac-wrap').innerHTML = panel(true, 'Your account is deleted', 'Your profile, history and settings have been removed.', '<a class="btn btn-primary" href="#/">Back to MFV</a>');
      }, hasPass)
    };
    async function devices() {
      const ul = $('.ac-dev', m); if (!ul) return; let rows;
      try { rows = (await S.dash.db(c => c.rpc('my_sessions'))).data; } catch (e) { ul.innerHTML = '<li class="muted">' + esc(A.explain(e)) + '</li>'; return; }
      ul.innerHTML = rows.map(r => '<li><div><p class="dl-t">' + esc(device(r.user_agent)) + '</p><p class="muted sm">' + (r.is_current ? 'This device' : 'Last used ' + new Date(r.last_used).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })) + '</p></div>' + (r.is_current ? '<span class="ac-tag">Now</span>' : '<button class="btn btn-ghost btn-sm" data-end="' + esc(r.id) + '">Sign out</button>') + '</li>').join('') || '<li class="muted">No devices to show.</li>';
    }
    devices();
    m.onclick = async e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.end) { b.disabled = true; try { await S.dash.db(c => c.rpc('end_my_session', { p_id: b.dataset.end })); S.toast('Device signed out', 'ok'); } catch (err) { S.toast(A.explain(err), 'err'); } devices(); return; }
      if (b.hasAttribute('data-close')) b.closest('.ac-slot').innerHTML = '';
      else if (b.dataset.open) {
        S.$$('.ac-slot', m).forEach(x => { x.innerHTML = ''; });
        const s = $('.ac-slot', b.closest('.ac-row'));
        try { await OPEN[b.dataset.open](s, b); } catch (err) { s.innerHTML = ''; S.toast(A.explain(err), 'err'); }
      }
    };
  };
})(window.MFV);
