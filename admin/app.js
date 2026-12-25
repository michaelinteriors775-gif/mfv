/* MFV Admin. This page only decides what to show. The database checks the role, the two-step sign-in and the
   reason for every request, so changing this code in a browser gives nobody extra power. */
(function () {
  'use strict';
  const C = window.MFV_ADMIN, app = document.getElementById('app'), PAGE = 25, IDLE = 30 * 60e3;
  const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = t => t ? new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Never';
  const num = n => Number(n || 0).toLocaleString();
  const bytes = n => { n = Number(n || 0); const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return (i && n < 10 ? n.toFixed(1) : Math.round(n)) + ' ' + u[i]; };
  const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  const ROLES = { super_admin: 'Super Admin', admin: 'Admin', support: 'Support', analyst: 'Analyst' };
  const words = s => { s = String(s).replace(/[._]/g, ' '); return s[0].toUpperCase() + s.slice(1); };
  function toast(t) { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; $('#toasts').append(d); setTimeout(() => d.remove(), 4000); }

  /* ---------- Talking to the database ---------- */
  let sb = null, me = null, can = new Set(), role = null;
  function plain(e) {
    if (['22023', '54000', 'P0002'].includes(e.code)) return new Error(e.message);
    if (e.code === '42501') { recheck(); return new Error(/^(Remove this|You cannot|The last)/.test(e.message) ? e.message : 'Your role doesn’t allow this.'); }
    const MSG = { invalid_credentials: 'That email and password don’t match.', email_not_confirmed: 'Confirm your email on the main site first.', over_request_rate_limit: 'Too many attempts. Wait a few minutes, then try again.', captcha_failed: 'The security check didn’t pass. Please try again.', mfa_verification_failed: 'That code isn’t right. Try the newest code.', mfa_challenge_expired: 'That code took too long. Try the newest one.' };
    if (MSG[e.code]) return new Error(MSG[e.code]);
    console.warn('Request failed', e.code, e.message);
    return new Error(/fetch|network/i.test(e.message || '') ? 'Could not reach the server. Check your connection and try again.' : /^PGRST30/.test(e.code) ? 'Your session ended. Sign in again.' : 'Something went wrong. Please try again.');
  }
  const db = async q => { const r = await q; if (r.error) throw plain(r.error); return r.data; };
  const rpc = (name, args) => db(sb.rpc(name, args));
  /* Someone's role can change while they are signed in. */
  let checking = false;
  async function recheck() {
    if (checking || !me) return; checking = true;
    try { const a = (await db(sb.rpc('my_staff_access')))[0]; if (!a || a.needs_two_step) start(); else if (a.role !== role) { access(a); shell(); route(); } } catch (e) { /* the page already shows the error */ } finally { checking = false; }
  }
  const access = a => { role = a.role; can = new Set(a.permissions); };

  /* Names for account IDs, remembered for this visit. */
  const names = new Map();
  async function people(ids) {
    const need = [...new Set(ids.filter(i => i && !names.has(i)))];
    if (need.length && can.has('users.read')) for (const p of await rpc('admin_people', { p_ids: need })) names.set(p.id, p.email);
  }
  const person = id => !id ? '<span class="muted">Guest</span>' : names.has(id) ? '<a href="#/users/' + esc(id) + '">' + esc(names.get(id)) + '</a>' : '<span class="muted">Deleted account</span>';

  /* ---------- Signing in ---------- */
  const gate = html => { app.innerHTML = '<main class="gate" id="main"><p class="brand">MFV <span>Admin</span></p>' + html + '</main>'; const i = $('.input', app); if (i) i.focus(); };
  function form(f, run) {
    f.noValidate = true;
    f.addEventListener('submit', async e => {
      e.preventDefault(); const box = $('.issue', f), b = $('[type=submit]', f); box.textContent = '';
      const bad = Array.from(f.elements).find(x => x.willValidate && !x.checkValidity());
      if (bad) { const l = $('label[for="' + bad.id + '"]', f); box.textContent = (l ? l.textContent + ': ' : '') + bad.validationMessage; bad.focus(); return; }
      b.disabled = true; try { await run(Object.fromEntries(new FormData(f))); } catch (err) { box.textContent = err.message; } b.disabled = false;
    });
  }
  const F = (id, label, attrs) => '<div class="f"><label for="' + id + '">' + label + '</label><input class="input" id="' + id + '" name="' + id + '" ' + attrs + '></div>';
  /* The password box gets an eye button that shows or hides what was typed. */
  const EYE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
  const eye = shown => EYE + (shown ? '<path d="M10.6 5.1A10.6 10.6 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4M6.5 6.6C3.6 8.5 2 12 2 12s3.6 7 10 7a10 10 0 0 0 5-1.3"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18"/>' : '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>') + '</svg>';
  function peek(i) {
    const w = document.createElement('div'), b = document.createElement('button'); w.className = 'pw'; b.type = 'button'; b.className = 'pw-toggle'; i.replaceWith(w); w.append(i, b);
    const set = shown => { const at = i.selectionStart, on = document.activeElement === i; i.type = shown ? 'text' : 'password'; b.innerHTML = eye(shown); b.title = (shown ? 'Hide' : 'Show') + ' password'; b.setAttribute('aria-label', b.title); if (on) i.setSelectionRange(at, at); };
    b.onmousedown = e => e.preventDefault(); b.onclick = () => set(i.type === 'password'); i.form.addEventListener('submit', () => set(false), true); set(false);
  }
  const BAD = '<div class="issue" role="alert"></div>';

  async function start() {
    clear(); app.innerHTML = '<main class="gate" id="main"><p class="muted">Loading…</p></main>';
    try {
      const s = (await db(sb.auth.getSession())).session; me = s ? s.user : null;
      if (!me) return signIn();
      const a = (await db(sb.rpc('my_staff_access')))[0];
      if (!a) return refuse('No staff access', me.email + ' isn’t a staff account. A Super Admin can add you.');
      if (a.needs_two_step) {
        const f = (await db(sb.auth.mfa.listFactors())).totp;
        return f.length ? secondStep(f[0].id) : refuse('Turn on two-step sign-in', 'Staff need an authenticator app. Set it up on the main site under Account, Security, then come back here.', '<a class="btn go" href="' + esc(C.siteUrl) + '/#/account/security" target="_blank" rel="noopener">Set it up</a>');
      }
      access(a); shell(); route(); wake();
    } catch (e) { gate('<div class="panel"><h1>Couldn’t open</h1><p>' + esc(e.message) + '</p><div class="acts"><button class="btn go" data-retry>Try again</button><button class="btn" data-out>Sign out</button></div></div>'); $('[data-retry]').onclick = start; $('[data-out]').onclick = signOut; }
  }
  function refuse(title, text, extra) { gate('<div class="panel"><h1>' + title + '</h1><p>' + esc(text) + '</p><div class="acts">' + (extra || '') + '<button class="btn" data-out>Sign out</button></div></div>'); $('[data-out]').onclick = signOut; }
  function signIn(note) {
    gate('<form><h1>Staff sign in</h1>' + (note ? '<p>' + esc(note) + '</p>' : '') + F('email', 'Email', 'type="email" autocomplete="username" required') + F('password', 'Password', 'type="password" autocomplete="current-password" required') + '<div data-bot></div>' + BAD + '<button class="btn go" type="submit">Sign in</button></form><p class="muted">Use your MFV account. Forgot your password? <a href="' + esc(C.siteUrl) + '/#/forgot">Reset it on the main site</a>.</p>');
    peek($('#password'));
    const bot = turnstile($('[data-bot]'));
    form($('form'), async v => { try { await db(sb.auth.signInWithPassword({ email: v.email.trim(), password: v.password, options: { captchaToken: bot.token() } })); } catch (e) { bot.reset(); throw e; } await start(); });
  }
  function secondStep(factorId) {
    gate('<form><h1>Two-step sign-in</h1><p>Enter the code from your authenticator app.</p>' + F('code', '6-digit code', 'inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" required') + BAD + '<div class="acts"><button class="btn go" type="submit">Continue</button><button class="btn" type="button" data-out>Use a different account</button></div></form>');
    $('#code').classList.add('code'); $('[data-out]').onclick = signOut;
    form($('form'), async v => { await db(sb.auth.mfa.challengeAndVerify({ factorId, code: v.code.replace(/\D/g, '') })); await start(); });
  }
  function turnstile(box) {
    let value, id; if (!C.turnstileKey) return { token: () => undefined, reset() {} };
    const s = document.createElement('script'); s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.onload = () => { if (box.isConnected) id = window.turnstile.render(box, { sitekey: C.turnstileKey, theme: 'light', callback: v => { value = v; }, 'expired-callback': () => { value = undefined; } }); }; document.head.append(s);
    return { token: () => { if (!value) throw new Error('Complete the security check first.'); return value; }, reset: () => { value = undefined; if (id !== undefined) window.turnstile.reset(id); } };
  }
  function clear() { me = null; role = null; can = new Set(); names.clear(); clearTimeout(idle); $$('dialog').forEach(d => d.remove()); }
  async function signOut(note) { try { await sb.auth.signOut({ scope: 'local' }); } catch (e) { /* the session is dropped here either way */ } clear(); signIn(typeof note === 'string' ? note : ''); }
  let idle = 0;
  function wake() { clearTimeout(idle); if (role) idle = setTimeout(() => signOut('You were signed out after 30 minutes without activity.'), IDLE); }
  ['pointerdown', 'keydown', 'scroll'].forEach(t => addEventListener(t, wake, { passive: true }));

  /* ---------- Frame ---------- */
  const NAV = [['overview', 'Overview', 'analytics.read'], ['users', 'Users', 'users.read'], ['transfers', 'Transfers', 'transfers.read'], ['support', 'Support', 'support.manage'], ['announce', 'Announcements', 'notifications.send'],
    ['events', 'Security events', 'security.read'], ['audit', 'Audit log', 'audit.read'], ['staff', 'Staff', 'staff.read'], ['controls', 'Platform controls', 'settings.read'], ['health', 'System health', 'analytics.read'], ['settings', 'Settings', 'settings.read']];
  function shell() {
    app.innerHTML = '<div class="shell"><div class="side"><p class="brand">MFV <span>Admin</span></p><nav aria-label="Sections">' + NAV.filter(n => can.has(n[2])).map(n => '<a href="#/' + n[0] + '">' + n[1] + '</a>').join('') + '</nav><div class="who"><span><b>' + ROLES[role] + '</b><br>' + esc(me.email) + '</span><button class="btn s" data-out>Sign out</button></div></div><main id="main" tabindex="-1"></main></div>';
    $('[data-out]').onclick = signOut;
  }
  function route() {
    if (!role) return;
    const [a, b] = location.hash.replace(/^#\/?/, '').split('/'), n = NAV.find(x => x[0] === (a || 'overview')), old = $('#main'), m = old.cloneNode(false);
    old.replaceWith(m); $$('dialog').forEach(d => d.remove()); // a late answer for the last page has nowhere to land
    $$('.side nav a').forEach(l => { const on = !!n && l.hash === '#/' + n[0]; l.classList.toggle('on', on); if (on) { l.setAttribute('aria-current', 'page'); l.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } else l.removeAttribute('aria-current'); });
    document.title = (n ? n[1] + ' · ' : '') + 'MFV Admin'; scrollTo(0, 0);
    if (!n) { m.innerHTML = head('Page not found') + '<p>Choose a section from the menu.</p>'; return; }
    if (!can.has(n[2])) { m.innerHTML = head(n[1]) + '<p>Your role doesn’t include this section.</p>'; return; }
    m.innerHTML = '<p class="muted">Loading…</p>';
    Promise.resolve(VIEW[n[0]](m, b)).catch(e => failed(m, e, route));
  }
  function failed(m, e, again) { m.innerHTML = '<div class="issue" role="alert">' + esc(e.message) + '</div><button class="btn back">Try again</button>'; $('button', m).onclick = again; }
  const head = (t, sub, right) => '<div class="head"><div><h1>' + t + '</h1>' + (sub ? '<p class="muted">' + sub + '</p>' : '') + '</div>' + (right || '') + '</div>';

  /* A table that loads 25 rows at a time. load(offset) returns rows; row(r) returns the cells. */
  async function table(box, cols, load, row, none) {
    const mine = box._run = {}; box.classList.add('busy'); let rows;
    try { rows = await load(0); } catch (e) { if (box._run === mine) { box.classList.remove('busy'); failed(box, e, () => table(box, cols, load, row, none)); } return; }
    if (box._run !== mine) return; box.classList.remove('busy');
    if (!rows.length) { box.innerHTML = '<div class="tbl"><p class="empty">' + none + '</p></div>'; return; }
    const html = list => list.map(r => '<tr>' + row(r).map((c, i) => '<td' + (cols[i] ? ' data-l="' + cols[i] + '"' : ' class="r"') + '>' + c + '</td>').join('') + '</tr>').join('');
    box.innerHTML = '<div class="tbl"><table><thead><tr>' + cols.map(c => '<th scope="col">' + (c || '<span class="muted">Actions</span>') + '</th>').join('') + '</tr></thead><tbody>' + html(rows) + '</tbody></table></div><p><button class="btn" data-more>Show more</button></p>';
    const b = $('[data-more]', box); let at = rows.length; b.hidden = rows.length < PAGE;
    b.onclick = async () => { b.disabled = true; try { const r = await load(at); if (box._run !== mine) return; at += r.length; $('tbody', box).insertAdjacentHTML('beforeend', html(r)); b.hidden = r.length < PAGE; } catch (e) { toast(e.message); } b.disabled = false; };
  }
  const select = (name, label, opts, val) => '<select class="input" name="' + name + '" id="' + name + '" aria-label="' + label + '">' + opts.map(o => '<option value="' + esc(o[0]) + '"' + (o[0] === val ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('') + '</select>';

  /* Asks for what an action needs, then runs it. Stays open and shows the reason if it is refused. */
  const REASON = '<div class="f"><label for="reason">Reason</label><textarea class="input" id="reason" name="reason" rows="3" minlength="5" maxlength="500" required></textarea></div>';
  function ask(o) {
    const d = document.createElement('dialog'), from = document.activeElement;
    d.innerHTML = '<form><h2>' + esc(o.title) + '</h2>' + (o.text ? '<p>' + esc(o.text) + '</p>' : '') + (o.html || '') + BAD + '<div class="acts"><button class="btn ' + (o.bad ? 'bad' : 'go') + '" type="submit">' + esc(o.button) + '</button><button class="btn" type="button" data-no>Cancel</button></div></form>';
    document.body.append(d); d.addEventListener('close', () => { d.remove(); if (from && from.isConnected) from.focus(); });
    $('[data-no]', d).onclick = () => d.close();
    form($('form', d), async v => { const msg = await o.run(v); d.close(); toast(msg || o.done); if (o.then) o.then(); });
    if (o.setup) o.setup(d); d.showModal();
  }

  /* ---------- Sections ---------- */
  const VIEW = {};
  const status = u => { const over = u.status === 'suspended' && u.status_until && new Date(u.status_until) <= new Date(); return u.status === 'active' || over ? '<span class="tag ok">Active</span>' : u.status === 'banned' ? '<span class="tag bad">Banned</span>' : '<span class="tag warn">Suspended</span>'; };

  VIEW.overview = async function (m) {
    let days = 30;
    m.innerHTML = head('Overview', 'Totals only. Nothing here identifies a person or a file.') + '<dl class="figs"></dl><div class="bar"><label for="days">Show</label>' + select('days', 'Period', [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days']], '30') + '<span class="muted">Days are in UTC.</span></div><div class="charts"></div>';
    const figs = $('.figs', m), box = $('.charts', m);
    const usage = async () => {
      const want = days; box.classList.add('busy');
      try {
        const u = await rpc('admin_usage', { p_days: want }); if (want !== days) return; box.innerHTML = '';
        [['Conversions', 'conversions'], ['Failed conversions', 'conversions_failed'], ['Direct transfers completed', 'direct_completed'], ['Cloud links shared', 'transfers_ready'], ['Cloud downloads', 'downloads']].forEach(([t, k]) => columns(box, t, u.days.map(d => [d.day, Number(d.metrics[k] || 0)])));
        ranked(box, u.tools);
      } catch (e) { if (want === days) failed(box, e, usage); }
      box.classList.remove('busy');
    };
    $('#days', m).onchange = e => { days = +e.target.value; usage(); };
    const [o] = await Promise.all([rpc('admin_overview'), usage()]);
    const fig = (label, value, sub, bad) => '<div><dt>' + label + '</dt><dd' + (bad ? ' class="bad"' : '') + '><b>' + value + '</b><small>' + (bad ? 'Needs attention. ' : '') + sub + '</small></dd></div>';
    figs.innerHTML = fig('Accounts', num(o.users), num(o.users_new) + ' new in 7 days') + fig('Active today', num(o.users_active), 'signed in during the last 24 hours') + fig('Suspended', num(o.users_suspended), 'accounts') + fig('Banned', num(o.users_banned), 'accounts') +
      fig('Conversions', num(o.conversions), 'finished, ' + num(o.conversions_failed) + ' failed') + fig('Transfers', num(o.transfers), 'completed, direct and by link') + fig('Support waiting', num(o.support_open), 'open requests') + fig('Live cloud links', num(o.links_active), num(o.links_uploading) + ' still uploading') +
      fig('Cloud storage used', bytes(o.storage_used), 'of ' + bytes(o.storage_cap) + (o.deletions_late ? '. ' + num(o.deletions_late) + ' files failed to delete' : ''), o.deletions_late > 0 || o.storage_used > .9 * o.storage_cap) +
      fig('Emails waiting', num(o.emails_queued), num(o.emails_failed) + ' failed in 7 days', o.emails_failed > 0);
  };

  const dayName = d => new Date(d + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const NS = 'http://www.w3.org/2000/svg', el = (n, a, t) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (t != null) e.textContent = t; return e; };
  /* One measure per day: columns from zero, with a value on hover or arrow keys and the same numbers in a table. */
  function columns(host, title, rows) {
    const total = rows.reduce((s, r) => s + r[1], 0), top = Math.max(...rows.map(r => r[1])), mag = 10 ** Math.floor(Math.log10(Math.max(top, 1))), max = Math.max(2, [1, 2, 4, 5, 10].map(x => x * mag).find(x => x >= top));
    const c = document.createElement('section'); c.className = 'chart';
    c.innerHTML = '<header><h2>' + title + '</h2><b>' + num(total) + '</b></header><div class="plot" tabindex="0" role="img" aria-label="' + title + ' per day. Total ' + num(total) + ', highest ' + num(top) + ' in a day. Use the arrow keys to read each day."><svg aria-hidden="true"></svg><div class="tip" role="status" hidden></div></div><details><summary>Show as a table</summary><div class="scroll"><table><thead><tr><th scope="col">Day</th><th scope="col" class="num">' + title + '</th></tr></thead><tbody>' + rows.map(r => '<tr><td>' + dayName(r[0]) + '</td><td class="num">' + num(r[1]) + '</td></tr>').join('') + '</tbody></table></div></details>';
    host.append(c); const plot = $('.plot', c), svg = $('svg', c), tip = $('.tip', c), L = 44, H = 150, B = 22, T = 8; let at = -1, step = 0, W = 0;
    const y = v => T + (H - B - T) * (1 - v / max);
    const draw = () => {
      W = plot.clientWidth; if (!W) return; svg.replaceChildren(); step = (W - L) / rows.length; const w = Math.max(1, Math.min(24, step - 2));
      [0, max / 2, max].forEach(v => { svg.append(el('line', { class: 'grid', x1: L, x2: W, y1: y(v), y2: y(v) }), el('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, v >= 1e4 ? v / 1e3 + 'K' : num(v))); });
      rows.forEach((r, i) => {
        const x = L + i * step, h = y(0) - y(r[1]), k = Math.min(4, w / 2, h), x0 = x + (step - w) / 2;
        svg.append(el('rect', { class: 'hit', x, y: 0, width: step, height: H - B }));
        if (h > 0) svg.append(el('path', { class: 'col', d: `M${x0},${y(0)}v${-(h - k)}q0,${-k} ${k},${-k}h${w - 2 * k}q${k},0 ${k},${k}v${h - k}z` }));
      });
      [[0, 'start', L], [rows.length - 1, 'end', W]].forEach(([i, anchor, x]) => svg.append(el('text', { x, y: H - 5, 'text-anchor': anchor }, dayName(rows[i][0]))));
    };
    const show = i => {
      at = Math.max(0, Math.min(rows.length - 1, i)); $$('.hit', svg).forEach((h, j) => h.classList.toggle('on', j === at)); tip.hidden = false; tip.replaceChildren();
      const b = document.createElement('b'); b.textContent = num(rows[at][1]); tip.append(b, dayName(rows[at][0])); tip.style.left = Math.max(40, Math.min(W - 40, L + (at + .5) * step)) + 'px';
    };
    const hide = () => { tip.hidden = true; $$('.hit.on', svg).forEach(h => h.classList.remove('on')); };
    plot.onpointermove = plot.onpointerdown = e => { const x = e.clientX - plot.getBoundingClientRect().left - L; if (x < 0) hide(); else show(Math.floor(x / step)); };
    plot.onpointerleave = hide; plot.onblur = hide; plot.onfocus = () => { if (plot.matches(':focus-visible')) show(rows.length - 1); };
    plot.onkeydown = e => { const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (k) { e.preventDefault(); show(at + k); } };
    draw(); new ResizeObserver(() => { hide(); draw(); }).observe(plot);
  }
  function ranked(host, tools) {
    const c = document.createElement('section'), top = Math.max(1, ...tools.map(t => +t.count)); c.className = 'chart';
    c.innerHTML = '<header><h2>Most used tools</h2></header>' + (tools.length ? '<ol class="rank">' + tools.map(t => '<li><span>' + esc(words(t.tool.replace(/-/g, ' '))) + '</span><svg aria-hidden="true"><rect width="' + (100 * t.count / top).toFixed(1) + '%" height="14" rx="4"/><rect width="4" height="14"/></svg><span class="num">' + num(t.count) + '</span></li>').join('') + '</ol>' : '<p class="muted">Nothing converted in this period.</p>');
    host.append(c);
  }

  /* Users */
  VIEW.users = async function (m, id) {
    if (id) return user(m, id);
    m.innerHTML = head('Users') + '<form class="bar" role="search"><input class="input grow" type="search" name="q" aria-label="Search by email, name or account ID" placeholder="Email, name or account ID" maxlength="200">' + select('status', 'Status', [['', 'Any status'], ['active', 'Active'], ['suspended', 'Suspended'], ['banned', 'Banned']], '') + '<button class="btn" type="submit">Search</button></form><div class="stack"></div>';
    const f = $('form', m), go = () => { const q = f.q.value.trim(), s = f.status.value || null; return table($('.stack', m), ['Account', 'Status', 'Joined', 'Last sign-in'], o => rpc('admin_list_users', { p_search: q, p_status: s, p_limit: PAGE, p_offset: o }),
      u => ['<a href="#/users/' + u.id + '">' + esc(u.email) + '</a>' + (u.display_name ? '<small>' + esc(u.display_name) + '</small>' : ''), status(u) + (u.role ? ' <span class="tag ink">' + ROLES[u.role] + '</span>' : ''), when(u.created_at), when(u.last_sign_in_at)], q || s ? 'No accounts match.' : 'No accounts yet.'); };
    f.onsubmit = e => { e.preventDefault(); go(); }; f.status.onchange = go; await go();
  };
  async function user(m, id) {
    if (!UUID.test(id)) throw new Error('That isn’t an account ID.');
    const u = await rpc('admin_view_user', { p_user: id }), act = u.activity;
    names.set(u.id, u.email); const again = () => { if (m.isConnected) user(m, id).catch(e => failed(m, e, again)); }, free = !u.role && id !== me.id, live = u.status === 'active' || (u.status_until && new Date(u.status_until) <= new Date());
    const b = (k, t, bad) => '<button class="btn' + (bad ? ' bad' : '') + '" data-do="' + k + '">' + t + '</button>';
    const acts = (can.has('notifications.send') ? b('note', 'Send a notice') : '') + (free && can.has('users.suspend') ? (live ? b('suspend', 'Suspend') : u.status === 'suspended' || can.has('users.ban') ? b('restore', 'Restore') : '') : '') + (free && can.has('users.ban') && u.status !== 'banned' ? b('ban', 'Ban', 1) : '') + (free && can.has('users.delete') ? b('delete', 'Delete', 1) : '');
    const kv = (k, v) => '<dt>' + k + '</dt><dd>' + v + '</dd>';
    m.innerHTML = '<a class="btn s back" href="#/users">Back to users</a>' + head(esc(u.email), esc(u.display_name || 'No display name')) + (acts ? '<div class="acts">' + acts + '</div>' : '') + (u.role ? '<p class="muted">This person is staff. Remove their staff access before suspending, banning or deleting the account.</p>' : '') +
      '<div class="cols"><section class="stack"><h2>Recent activity</h2><div class="tbl">' + (act.length ? '<table><thead><tr><th scope="col">What</th><th scope="col">When</th></tr></thead><tbody>' + act.map(a => '<tr><td>' + esc(words(a.action.replace(/^account\./, ''))) + '</td><td data-l="When">' + when(a.created_at) + '</td></tr>').join('') + '</tbody></table>' : '<p class="empty">Nothing in the last 90 days.</p>') + '</div></section>' +
      '<aside class="panel"><dl class="kv">' + kv('Status', status(u) + (!live ? '<small>' + (u.status_until ? 'Until ' + when(u.status_until) + '. ' : '') + esc(u.status_reason || '') + '</small>' : '')) + (u.role ? kv('Staff role', ROLES[u.role]) : '') + kv('Email', u.verified ? 'Confirmed' : 'Not confirmed') + kv('Two-step sign-in', u.two_step ? 'On' : 'Off') + kv('Joined', when(u.created_at)) + kv('Last sign-in', when(u.last_sign_in_at)) +
      kv('Saved conversions', num(u.conversions)) + kv('Transfers', num(u.transfers)) + kv('Support requests', num(u.requests)) + kv('Account ID', '<span class="mono">' + esc(u.id) + '</span>') + '</dl></aside></div>';
    const set = (s, title, button, done, html, bad) => ask({ title, button, done, bad, then: again, text: s === 'active' ? 'They get an email saying the account works again.' : 'They get an email that includes this reason, and can’t use the account from now.', html: (html || '') + REASON,
      run: v => rpc('admin_set_user_status', { p_user: id, p_status: s, p_reason: v.reason, p_until: v.until ? new Date(v.until).toISOString() : null }) });
    const DO = {
      note: () => ask({ title: 'Send a notice', text: 'It appears in their notifications on MFV. It isn’t emailed.', button: 'Send', done: 'Sent', html: MESSAGE, run: v => rpc('admin_notify_user', { p_user: id, p_title: v.title, p_body: v.body }) }),
      suspend: () => set('suspended', 'Suspend ' + u.email, 'Suspend', 'Suspended', F('until', 'Until (leave empty for no end date)', 'type="datetime-local"')),
      restore: () => set('active', 'Restore ' + u.email, 'Restore', 'Restored'),
      ban: () => set('banned', 'Ban ' + u.email, 'Ban', 'Banned', '', true),
      delete: () => ask({ title: 'Delete ' + u.email, text: 'This removes the account, its history, support requests and shared links for good. It can’t be undone.', button: 'Delete account', done: 'Account deleted', bad: true, html: REASON + F('sure', 'Type DELETE to confirm', 'pattern="DELETE" autocomplete="off" required'), run: v => rpc('admin_delete_user', { p_user: id, p_reason: v.reason }), then: () => { names.delete(id); location.hash = '#/users'; } })
    };
    $$('[data-do]', m).forEach(x => { x.onclick = () => DO[x.dataset.do](); });
  }
  const MESSAGE = F('title', 'Title', 'minlength="3" maxlength="140" required') + '<div class="f"><label for="body">Message</label><textarea class="input" id="body" name="body" rows="5" minlength="3" maxlength="2000" required></textarea></div>';

  /* Transfers */
  VIEW.transfers = async function (m) {
    const S = { uploading: 'Uploading', ready: 'Live', completed: 'Completed', expired: 'Expired', revoked: 'Removed by staff', cancelled: 'Removed by sender', failed: 'Did not finish' };
    m.innerHTML = head('Transfers', 'Cloud links and signed-in people’s direct transfers. Files and their names aren’t shown.') + '<form class="bar" role="search"><input class="input grow" type="search" name="q" aria-label="Find a link" placeholder="Paste a link or its ID" maxlength="300">' + select('status', 'Status', [['', 'Any status'], ...Object.entries(S)], '') + '<button class="btn" type="submit">Find</button></form><div class="stack"></div>';
    const f = $('form', m), box = $('.stack', m), go = () => {
      const q = f.q.value.trim(), id = (/(?:^|\/get\/)([A-Za-z0-9_-]{22})(?:$|[/?#])/.exec(q) || [])[1], s = f.status.value;
      if (q && !id) { box._run = null; box.innerHTML = '<div class="tbl"><p class="empty">That isn’t an MFV link. It should look like ' + esc(C.siteUrl) + '/#/get/… The short code can’t be looked up, because MFV doesn’t store it.</p></div>'; return; }
      return table(box, ['Link', 'Sender', 'Size', 'Downloads', 'Status', ''], async o => {
        let r = sb.from('transfer_sessions').select('id,owner_id,method,status,file_count,total_bytes,downloads,created_at,expires_at').order('created_at', { ascending: false }).order('id').range(o, o + PAGE - 1);
        if (id) r = r.eq('id', id); if (s) r = r.eq('status', s); r = await db(r); await people(r.map(t => t.owner_id)); return r;
      }, t => { const live = ['uploading', 'ready'].includes(t.status) && new Date(t.expires_at) > new Date(); return ['<span class="mono">' + esc(t.id) + '</span><small>' + (t.method === 'direct' ? 'Direct' : 'Cloud') + ', ' + when(t.created_at) + '</small>', person(t.owner_id), num(t.file_count) + (t.file_count === 1 ? ' file, ' : ' files, ') + bytes(t.total_bytes), t.method === 'direct' ? 'Not counted' : num(t.downloads),
        '<span class="tag' + (live ? ' ok' : '') + '">' + (live ? S[t.status] : ['uploading', 'ready'].includes(t.status) ? 'Expired' : S[t.status]) + '</span>' + (live ? '<small>Until ' + when(t.expires_at) + '</small>' : ''), live && can.has('transfers.revoke') ? '<button class="btn s bad" data-rev="' + esc(t.id) + '">Remove</button>' : '']; }, id || s ? 'No transfers match.' : 'No transfers in the last 90 days.');
    };
    f.onsubmit = e => { e.preventDefault(); go(); }; f.status.onchange = go;
    box.onclick = e => { const b = e.target.closest('[data-rev]'); if (b) ask({ title: 'Remove this link', text: 'The link stops working now and its files are deleted from storage. This can’t be undone.', button: 'Remove link', bad: true, done: 'Link removed', html: REASON, then: go, run: v => rpc('admin_revoke_transfer', { p_id: b.dataset.rev, p_reason: v.reason }) }); };
    await go();
  };

  /* Support */
  const SUP = { open: 'Open', pending: 'Waiting for user', resolved: 'Resolved', closed: 'Closed' }, PRI = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' }, ABOUT = { general: 'General', conversion: 'Converting', transfer: 'Transfers', account: 'Account', privacy: 'Privacy', bug: 'Bug' };
  const supTag = s => '<span class="tag' + (s === 'open' ? ' warn' : '') + '">' + SUP[s] + '</span>', priTag = p => '<span class="tag' + (p === 'urgent' ? ' bad' : '') + '">' + PRI[p] + '</span>';
  VIEW.support = async function (m, id) {
    if (id) return request(m, id);
    m.innerHTML = head('Support') + '<div class="bar"><label for="status">Show</label>' + select('status', 'Status', [...Object.entries(SUP), ['', 'All']], 'open') + select('about', 'Category', [['', 'Any category'], ...Object.entries(ABOUT)], '') + '<label class="chk"><input type="checkbox" name="mine"> Assigned to me</label></div><div class="stack"></div>';
    const go = () => { const s = $('#status', m).value, about = $('#about', m).value, mine = $('[name=mine]', m).checked; return table($('.stack', m), ['Request', 'From', 'Priority', 'Status', 'Updated'], async o => {
      let r = sb.from('support_requests').select('id,user_id,email,subject,category,status,priority,assigned_to,updated_at').order('priority', { ascending: false }).order('updated_at').order('id').range(o, o + PAGE - 1);
      if (s) r = r.eq('status', s); if (about) r = r.eq('category', about); if (mine) r = r.eq('assigned_to', me.id); r = await db(r); await people(r.flatMap(x => [x.user_id, x.assigned_to])); return r;
    }, r => ['<a href="#/support/' + r.id + '">' + esc(r.subject) + '</a><small>' + esc(ABOUT[r.category] || '') + (r.assigned_to ? (r.assigned_to === me.id ? ' · Assigned to you' : ' · Assigned to ' + esc(names.get(r.assigned_to) || 'someone')) : '') + '</small>', r.user_id ? person(r.user_id) : esc(r.email), priTag(r.priority), supTag(r.status), when(r.updated_at)], s === 'open' && !mine && !about ? 'No one is waiting. Nice.' : 'No requests match.'); };
    $('.bar', m).onchange = go; await go();
  };
  async function request(m, id) {
    if (!UUID.test(id)) throw new Error('That isn’t a request ID.');
    const [r] = await db(sb.from('support_requests').select('id,user_id,email,subject,category,status,priority,assigned_to,created_at,messages:support_messages(id,author_id,internal,body,created_at)').eq('id', id).order('id', { referencedTable: 'support_messages' }));
    if (!r) throw new Error('That request doesn’t exist. The person may have deleted their account.');
    await people([r.user_id, r.assigned_to, ...r.messages.map(x => x.author_id)]);
    const again = () => { if (m.isConnected) request(m, id).catch(e => failed(m, e, again)); }, by = x => x.author_id === r.user_id ? person(r.user_id) : esc(names.get(x.author_id) || 'Former staff');
    const who = [['', 'Nobody'], [me.id, 'Me']]; if (r.assigned_to && r.assigned_to !== me.id) who.push([r.assigned_to, names.get(r.assigned_to) || 'Someone']);
    m.innerHTML = '<a class="btn s back" href="#/support">Back to support</a>' + head(esc(r.subject), esc(ABOUT[r.category] || '') + ' · Opened ' + when(r.created_at) + ' by ' + (r.user_id ? person(r.user_id) : esc(r.email))) + '<div class="cols"><section class="stack"><ol class="msgs">' +
      r.messages.map(x => '<li class="' + (x.internal ? 'note' : x.author_id === r.user_id ? '' : 'staff') + '"><p class="muted">' + by(x) + (x.internal ? ' · Private note' : '') + ' · ' + when(x.created_at) + '</p><p>' + esc(x.body) + '</p></li>').join('') + '</ol>' +
      '<form class="panel"><div class="f"><label for="body">Your message</label><textarea class="input" id="body" name="body" rows="5" maxlength="5000" required></textarea></div><label class="chk"><input type="checkbox" name="internal"> <span>Private note. Only staff see it.</span></label>' + BAD + '<div class="acts"><button class="btn go" type="submit">Send reply</button></div></form></section>' +
      '<form class="panel" data-set><div class="f"><label for="st">Status</label>' + select('st', 'Status', Object.entries(SUP), r.status) + '</div><div class="f"><label for="pr">Priority</label>' + select('pr', 'Priority', Object.entries(PRI), r.priority) + '</div><div class="f"><label for="as">Assigned to</label>' + select('as', 'Assigned to', who, r.assigned_to || '') + '</div>' + BAD + '<button class="btn" type="submit">Save</button></form></div>';
    const f = $('.stack form', m); f.internal.onchange = () => { $('[type=submit]', f).textContent = f.internal.checked ? 'Save note' : 'Send reply'; };
    form(f, async v => { const note = !!v.internal; await rpc('admin_reply_support', { p_request: id, p_body: v.body, p_internal: note }); toast(note ? 'Note saved' : 'Reply sent'); again(); });
    form($('[data-set]', m), async v => { await rpc('admin_update_support', { p_request: id, p_status: v.st, p_priority: v.pr, p_assign: v.as || null }); toast('Saved'); again(); });
  }

  /* Announcements */
  VIEW.announce = function (m) {
    m.innerHTML = head('Announcements', 'Appears in every active account’s notifications. Up to 5 a day.') + '<form class="panel">' + MESSAGE + '<label class="chk"><input type="checkbox" name="mail"> <span>Also email people who asked for announcements. These wait behind account emails, so large sends can take several days.</span></label>' + BAD + '<div class="acts"><button class="btn go" type="submit">Send announcement</button></div></form>';
    const f = $('form', m);
    form(f, async v => ask({ title: 'Send to everyone?', text: '“' + v.title + '” goes to every active account' + (v.mail ? ', and by email to people who asked for it' : '') + '. It can’t be taken back.', button: 'Send now',
      run: async () => { const r = await rpc('admin_announce', { p_title: v.title, p_body: v.body, p_email: !!v.mail }); f.reset(); return 'Sent to ' + num(r.shown) + ' accounts' + (v.mail ? ', ' + num(r.emailed) + ' emails queued' : ''); } }));
  };

  /* Logs */
  VIEW.events = async function (m) {
    m.innerHTML = head('Security events', 'Password, email, account and staff changes. Kept for 12 months.') + '<div class="bar"><label for="sev">Show</label>' + select('sev', 'Severity', [['', 'Everything'], ['warning', 'Warnings'], ['critical', 'Critical']], '') + '</div><div class="stack"></div>';
    const go = () => { const s = $('#sev', m).value; return table($('.stack', m), ['Event', 'Account', 'Severity', 'When'], async o => { let r = sb.from('security_events').select('id,user_id,kind,severity,details,created_at').order('id', { ascending: false }).range(o, o + PAGE - 1); if (s) r = r.eq('severity', s); r = await db(r); await people(r.map(x => x.user_id)); return r; },
      e => [esc(words(e.kind)) + (e.details && e.details.role ? '<small>' + esc(ROLES[e.details.role] || e.details.role) + '</small>' : ''), e.user_id ? person(e.user_id) : '<span class="muted">Deleted account</span>', '<span class="tag' + ({ warning: ' warn', critical: ' bad' }[e.severity] || '') + '">' + words(e.severity) + '</span>', when(e.created_at)], 'No events.'); };
    $('#sev', m).onchange = go; await go();
  };
  VIEW.audit = async function (m) {
    m.innerHTML = head('Audit log', 'Everything staff do. Nobody can edit or remove entries. Kept for 24 months.') + '<div class="bar"><label for="kind">Show</label>' + select('kind', 'Kind', [['', 'Everything'], ['user', 'Accounts'], ['transfer', 'Transfers'], ['support', 'Support'], ['setting', 'Settings'], ['everyone', 'Announcements']], '') + '</div><div class="stack"></div>';
    const val = (k, v) => /assigned_to|owner/.test(k) && v ? names.get(v) || 'Deleted account' : k === 'until' && v ? when(v) : k === 'bytes' ? bytes(v) : k === 'role' ? ROLES[v] || v : v == null || v === '' ? 'none' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    const change = a => { const b = a.before, c = a.after; if (a.target_type === 'setting') return val('', b) + ' → ' + val('', c); if (b && c) return Object.keys(c).filter(k => JSON.stringify(b[k]) !== JSON.stringify(c[k])).map(k => words(k) + ': ' + val(k, b[k]) + ' → ' + val(k, c[k])).join(', '); return Object.entries(c || b || {}).map(([k, v]) => words(k) + ': ' + val(k, v)).join(', '); };
    const go = () => { const s = $('#kind', m).value; return table($('.stack', m), ['Action', 'By', 'Target', 'Details', 'When'], async o => { let r = sb.from('admin_activity_logs').select('id,actor_id,actor_role,action,target_type,target_id,before,after,reason,created_at').order('id', { ascending: false }).range(o, o + PAGE - 1); if (s) r = r.eq('target_type', s); r = await db(r);
      await people(r.flatMap(a => [a.actor_id, a.target_type === 'user' ? a.target_id : null, ...[a.before, a.after].flatMap(x => x && typeof x === 'object' ? [x.assigned_to, x.owner] : [])])); return r; },
      a => [esc(words(a.action)), a.actor_id ? person(a.actor_id) + (a.actor_role ? '<small>' + ROLES[a.actor_role] + '</small>' : '') : 'Database owner', a.target_type === 'user' ? person(a.target_id) : a.target_type === 'support' ? '<a href="#/support/' + esc(a.target_id) + '">Request</a>' : a.target_type === 'everyone' ? 'Everyone' : '<span class="mono">' + esc(a.target_id) + '</span>', esc(change(a)) + (a.reason ? '<small>Reason: ' + esc(a.reason) + '</small>' : ''), when(a.created_at)], 'No entries.'); };
    $('#kind', m).onchange = go; await go();
  };

  /* Staff */
  VIEW.staff = async function (m) {
    const edit = can.has('staff.manage'), roles = Object.entries(ROLES).reverse();
    m.innerHTML = head('Staff', edit ? 'Everyone here needs two-step sign-in. You can’t change your own access.' : 'Only a Super Admin can change this list.', edit ? '<button class="btn go" data-add>Add staff</button>' : '') + '<div class="stack"></div>';
    const box = $('.stack', m), go = () => table(box, ['Person', 'Role', 'Added by', 'Since', ''], async o => { const r = await db(sb.from('admin_members').select('user_id,role,granted_by,disabled_at,created_at').order('created_at').order('user_id').range(o, o + PAGE - 1)); await people(r.flatMap(s => [s.user_id, s.granted_by])); return r; },
      s => [person(s.user_id), '<span class="tag ink">' + ROLES[s.role] + '</span>' + (s.disabled_at ? ' <span class="tag bad">Disabled</span>' : ''), s.granted_by ? person(s.granted_by) : 'Database owner', when(s.created_at), edit && s.user_id !== me.id ? '<span class="acts"><button class="btn s" data-role="' + s.user_id + '" data-now="' + s.role + '">Change role</button><button class="btn s bad" data-rm="' + s.user_id + '">Remove</button></span>' : ''], 'No staff yet.');
    const pick = now => '<div class="f"><label for="role">Role</label>' + select('role', 'Role', roles, now) + '<p class="muted" data-what></p></div>';
    const WHAT = { analyst: 'Sees totals only, no personal details.', support: 'Sees accounts and transfers, and answers support requests.', admin: 'Also suspends, bans and deletes accounts, removes links and sends announcements.', super_admin: 'Can do everything, including adding and removing staff.' };
    const setup = d => { const s = $('#role', d), w = () => { $('[data-what]', d).textContent = WHAT[s.value]; }; s.onchange = w; w(); };
    if (edit) $('[data-add]', m).onclick = () => ask({ title: 'Add staff', text: 'They need an MFV account with a confirmed email.', button: 'Add', done: 'Staff added', setup, then: go, html: F('email', 'Their email', 'type="email" autocomplete="off" required') + pick('support') + REASON, run: async v => {
      const e = v.email.trim().toLowerCase(), u = (await rpc('admin_list_users', { p_search: e, p_limit: 100 })).find(x => x.email.toLowerCase() === e);
      if (!u) throw new Error('No account uses that email.'); if (u.role) throw new Error('That person is already staff. Use Change role instead.');
      await rpc('admin_set_staff_role', { p_user: u.id, p_role: v.role, p_reason: v.reason }); } });
    box.onclick = e => {
      const c = e.target.closest('[data-role]'), r = e.target.closest('[data-rm]');
      if (c) ask({ title: 'Change role for ' + names.get(c.dataset.role), button: 'Change role', done: 'Role changed', setup, then: go, html: pick(c.dataset.now) + REASON, run: v => rpc('admin_set_staff_role', { p_user: c.dataset.role, p_role: v.role, p_reason: v.reason }) });
      if (r) ask({ title: 'Remove ' + names.get(r.dataset.rm) + ' from staff', text: 'They lose access straight away. Their MFV account stays.', button: 'Remove', bad: true, done: 'Removed from staff', then: go, html: REASON, run: v => rpc('admin_remove_staff', { p_user: r.dataset.rm, p_reason: v.reason }) });
    };
    await go();
  };

  /* Platform controls: each change is one setting, needs a reason and is logged. The site picks it up within five minutes. */
  const SWITCH = [['maintenance_mode', 'Maintenance mode', 'Visitors see a “Back soon” page instead of the tools.', true], ['transfer_enabled', 'New transfers', 'Direct transfers and new cloud links.'], ['signups_enabled', 'New accounts', 'Registration, on the site and on the server.']];
  const SIZE = [['max_mb_image', 'Images to convert'], ['max_mb_pdf', 'PDFs to convert'], ['max_mb_doc', 'Documents to convert'], ['max_mb_any', 'Any other file'], ['direct_max_mb', 'Direct transfer'], ['transfer_max_mb', 'Cloud link']];
  const TYPES = ['pdf', 'jpg', 'png', 'webp', 'heic', 'svg', 'gif', 'bmp', 'docx', 'rtf', 'txt', 'html', 'csv', 'zip'];
  VIEW.controls = async function (m) {
    const edit = can.has('settings.write'), all = await db(sb.from('platform_settings').select('key,value')), v = Object.fromEntries(all.map(s => [s.key, s.value])), T = window.MFV_TOOLS || [];
    if (!m.isConnected) return;
    const again = () => { if (m.isConnected) VIEW.controls(m).catch(e => failed(m, e, again)); }, off = () => edit ? '' : ' disabled';
    const save = (o, key, value) => ask(Object.assign({ button: 'Save', done: 'Saved', then: again, html: REASON, run: f => rpc('admin_set_setting', { p_key: key, p_value: value, p_reason: f.reason }) }, o));
    const checks = (name, list, bad) => '<div class="checks">' + list.map(([id, t]) => '<label class="chk"><input type="checkbox" name="' + name + '" value="' + esc(id) + '"' + (bad.includes(id) ? '' : ' checked') + off() + '> <span>' + esc(t) + '</span></label>').join('') + '</div>';
    const toolsOff = v.tools_disabled || [], typesOff = v.formats_disabled || [], groups = [...new Set(T.map(t => t[2]))];
    m.innerHTML = head('Platform controls', edit ? 'The site picks up changes within five minutes. Every change is logged.' : 'Only a Super Admin can change these.') +
      '<section class="panel wide"><h2>Switches</h2>' + SWITCH.map(([k, t, d, warn]) => '<div class="line"><div><b>' + t + '</b><small>' + d + '</small></div><span class="tag ' + (warn ? (v[k] ? 'bad' : '') : v[k] ? 'ok' : 'bad') + '">' + (v[k] ? 'On' : 'Off') + '</span>' + (edit ? '<button class="btn s" data-sw="' + k + '">Turn ' + (v[k] ? 'off' : 'on') + '</button>' : '') + '</div>').join('') + '</section>' +
      '<section class="panel wide"><h2>Largest files</h2>' + SIZE.map(([k, t]) => '<div class="line"><div><b>' + t + '</b></div><span class="num">' + num(v[k]) + ' MB</span>' + (edit ? '<button class="btn s" data-mb="' + k + '">Change</button>' : '') + '</div>').join('') + '</section>' +
      '<form class="panel wide" data-list="formats_disabled"><h2>File types</h2><p class="muted">Untick a type and no tool accepts it.</p>' + checks('x', TYPES.map(x => [x, x.toUpperCase()]), typesOff) + (edit ? '<div class="acts"><button class="btn go" type="submit">Save file types</button></div>' : '') + '</form>' +
      '<form class="panel wide" data-list="tools_disabled"><h2>Tools</h2><p class="muted">Untick a tool to pause it. ' + (toolsOff.length ? num(toolsOff.length) + ' paused now.' : 'All are on.') + '</p>' + groups.map(g => '<h3>' + esc(g) + '</h3>' + checks('x', T.filter(t => t[2] === g), toolsOff)).join('') + (edit ? '<div class="acts"><button class="btn go" type="submit">Save tools</button></div>' : '') + '</form>';
    m.onclick = e => {
      const s = e.target.closest('[data-sw]'), z = e.target.closest('[data-mb]');
      if (s) { const k = s.dataset.sw, x = SWITCH.find(y => y[0] === k), to = !v[k], stops = x[3] ? to : !to; save({ title: 'Turn ' + (to ? 'on ' : 'off ') + x[1].toLowerCase() + '?', text: x[2], button: 'Turn ' + (to ? 'on' : 'off'), bad: stops }, k, to); }
      if (z) { const k = z.dataset.mb, t = SIZE.find(y => y[0] === k)[1]; ask({ title: t, text: 'Converting runs in the visitor’s browser, so very large files can make it slow or stop.', button: 'Save', done: 'Saved', then: again, html: F('value', 'Largest size (MB)', 'type="number" min="1" max="4096" step="1" required value="' + esc(v[k]) + '"') + REASON, run: f => rpc('admin_set_setting', { p_key: k, p_value: Number(f.value), p_reason: f.reason }) }); }
    };
    $$('form', m).forEach(f => { f.onsubmit = e => {
      e.preventDefault(); const k = f.dataset.list, shown = $$('input', f).map(i => i.value), was = v[k] || [], now = was.filter(x => !shown.includes(x)).concat($$('input:not(:checked)', f).map(i => i.value));
      const stop = now.filter(x => !was.includes(x)), start = was.filter(x => !now.includes(x)), name = x => (T.find(t => t[0] === x) || [x, x.toUpperCase()])[1];
      if (!stop.length && !start.length) { toast('Nothing changed'); return; }
      save({ title: 'Save changes?', text: [stop.length ? 'Pauses: ' + stop.map(name).join(', ') + '.' : '', start.length ? 'Turns back on: ' + start.map(name).join(', ') + '.' : ''].filter(Boolean).join(' '), bad: stop.length > 0 }, k, now);
    }; });
  };

  /* System health */
  VIEW.health = async function (m) {
    const t0 = performance.now(), h = await rpc('admin_health'), ms = Math.round(performance.now() - t0);
    let auth = false; try { auth = (await fetch(C.supabaseUrl + '/auth/v1/health', { headers: { apikey: C.supabaseKey } })).ok; } catch (e) { /* shown as not answering */ }
    if (!m.isConnected) return;
    const job = n => h.jobs.find(j => j.name === n) || {}, late = (j, hours) => !j.last || Date.now() - new Date(j.last) > hours * 36e5, c = job('mfv-jobs'), r = job('mfv-retention');
    const line = (t, ok, d) => '<div class="line"><div><b>' + t + '</b><small>' + d + '</small></div><span class="tag ' + (ok ? 'ok' : 'bad') + '">' + (ok ? 'Working' : 'Needs attention') + '</span></div>';
    m.innerHTML = head('System health', 'Checked ' + when(new Date()) + '.', '<button class="btn" data-re>Check again</button>') + '<section class="panel wide">' +
      line('Database', true, 'Answered in ' + num(ms) + ' ms. ' + bytes(h.database_bytes) + ' used.') + line('Sign-in service', auth, auth ? 'Answering.' : 'Not answering.') +
      line('Expiry clean-up', !late(c, .5) && c.status !== 'failed', c.last ? 'Last ran ' + when(c.last) + ', ' + esc(c.status) + '.' : 'Has not run yet.') +
      line('Daily record clean-up', !r.last || (!late(r, 26) && r.status !== 'failed'), r.last ? 'Last ran ' + when(r.last) + ', ' + esc(r.status) + '.' : 'Runs each night. Has not run yet.') +
      line('Link to the server functions', h.jobs_connected, h.jobs_connected ? 'The database knows the project address.' : 'Run private.set_project_url in the SQL Editor, or stored files and queued emails wait.') +
      line('Stored file deletion', !(h.deletions_late > 0), num(h.deletions_waiting) + ' waiting, ' + num(h.deletions_late) + ' failing repeatedly.') + line('Queued email', !(h.emails_failed > 0), num(h.emails_waiting) + ' waiting, ' + num(h.emails_failed) + ' failed in 7 days.') + '</section>';
    $('[data-re]', m).onclick = route;
  };

  /* Settings */
  const HERE = new Set([...SWITCH, ...SIZE].map(x => x[0]).concat('tools_disabled', 'formats_disabled')); // shown under Platform controls
  VIEW.settings = async function (m) {
    const edit = can.has('settings.write'), LABEL = { signups_enabled: 'New accounts', maintenance_message: 'Site message', transfer_max_mb: 'Largest cloud link (MB)', transfer_max_files: 'Files per cloud link', transfer_expiry_hours: 'Expiry choices (hours)', transfer_max_downloads: 'Downloads per link', transfer_per_hour: 'Links per visitor per hour', storage_cap_gb: 'Storage cap (GB)', email_daily_limit: 'Queued emails per day' };
    const show = v => v === true ? 'On' : v === false ? 'Off' : v === '' ? '<span class="muted">Empty</span>' : esc(Array.isArray(v) ? v.join(', ') : v);
    m.innerHTML = head('Settings', edit ? 'Changes apply straight away. Switches, tools and file sizes are under Platform controls.' : 'Only a Super Admin can change these.') + '<div class="stack"></div>'; const box = $('.stack', m); let rows = [];
    const go = () => table(box, ['Setting', 'Value', 'Changed', ''], async o => { if (o) return []; rows = (await db(sb.from('platform_settings').select('key,value,description,updated_by,updated_at').order('key'))).filter(s => !HERE.has(s.key)); await people(rows.map(s => s.updated_by)); return rows; },
      s => ['<b>' + esc(LABEL[s.key] || words(s.key)) + '</b><small>' + esc(s.description) + '</small>', show(s.value), s.updated_by ? when(s.updated_at) + '<small>' + esc(names.get(s.updated_by) || 'Deleted account') + '</small>' : '<span class="muted">Default</span>', edit ? '<button class="btn s" data-key="' + esc(s.key) + '">Change</button>' : ''], 'No settings.').then(() => { const b = $('[data-more]', box); if (b) b.hidden = true; });
    box.onclick = e => {
      const b = e.target.closest('[data-key]'); if (!b) return; const s = rows.find(x => x.key === b.dataset.key), v = s.value, kind = Array.isArray(v) ? 'list' : typeof v, name = LABEL[s.key] || words(s.key);
      const field = kind === 'boolean' ? '<div class="f"><label for="value">' + name + '</label>' + select('value', name, [['true', 'On'], ['false', 'Off']], String(v)) + '</div>' : F('value', name, kind === 'number' ? 'type="number" min="1" step="any" required value="' + esc(v) + '"' : kind === 'list' ? 'required value="' + esc(v.join(', ')) + '"' : 'maxlength="300" value="' + esc(v) + '"');
      ask({ title: 'Change ' + name.toLowerCase(), text: s.description + '.', button: 'Save', done: 'Saved', then: go, html: field + REASON, run: f => {
        const x = kind === 'boolean' ? f.value === 'true' : kind === 'number' ? Number(f.value) : kind === 'list' ? f.value.split(/[,\s]+/).filter(Boolean).map(Number) : f.value.trim();
        if (kind === 'list' && x.some(n => !Number.isInteger(n))) throw new Error('Use whole numbers separated by commas.');
        return rpc('admin_set_setting', { p_key: s.key, p_value: x, p_reason: f.reason }); } });
    };
    await go();
  };

  /* ---------- Start ---------- */
  if (!C.supabaseUrl || !C.supabaseKey) gate('<div class="panel"><h1>Not connected</h1><p>Add the project address and publishable key to config.js to use MFV Admin.</p></div>');
  else if (!window.supabase) gate('<div class="panel"><h1>Couldn’t load</h1><p>A component from cdn.jsdelivr.net didn’t load. Turn off any blocker for this page and reload.</p></div>');
  else {
    // The session lives in this tab only, and ends when the tab closes.
    sb = window.supabase.createClient(C.supabaseUrl, C.supabaseKey, { auth: { storage: sessionStorage, storageKey: 'mfv.admin', detectSessionInUrl: false } });
    sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT' && role) { clear(); signIn('Your session ended. Sign in again.'); } });
    addEventListener('hashchange', route); start();
  }
})();
