/* MFV account dashboard: the sections of #/account, and saving conversion history. */
(function (S) {
  'use strict';
  const { $, $$, esc, icon } = S, A = S.auth, D = S.dash = {};
  const PAGE = 25;
  const when = t => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  const uid = () => A.user.id;
  /* Runs a database call and returns its rows. Every query also names the user: staff can see more than their own rows. */
  const db = D.db = async fn => { const c = await A.client(); const r = await fn(c); if (r.error) throw plain(r.error); return r; };
  /* Our own database functions write messages for people. Anything else gets a plain one, with the detail in the console. */
  function plain(e) {
    if (['22023', '54000', 'P0002'].includes(e.code)) return new Error(e.message);
    console.warn('Database error', e.code, e.message);
    return new Error(/fetch|network/i.test(e.message || '') && !e.code ? 'Could not reach the account service. Check your connection and try again.' : /^PGRST30/.test(e.code) ? 'Please sign in again.' : e.code === '42501' ? 'Your account can’t do that at the moment.' : 'Something went wrong. Please try again.');
  }

  D.SECTIONS = [['history', 'Conversions', 'refresh'], ['notifications', 'Notifications', 'info'], ['activity', 'Activity', 'clock'], ['support', 'Support', 'mail'], ['profile', 'Profile', 'grip'], ['privacy', 'Privacy', 'shield'], ['security', 'Security', 'lock']];

  /* ---------- settings and history ---------- */
  let settings = null;
  D.forget = () => { settings = null; unread(0); if (live) { live(); live = null; } };
  D.settings = async function () {
    if (!settings || settings.user_id !== uid()) settings = (await db(c => c.from('user_settings').select('user_id,save_history,save_file_names').eq('user_id', uid()).single())).data;
    return settings;
  };
  /* Called after each conversion. Only for signed-in people, and only what their privacy settings allow. */
  S.record = async function (tool, files, results) {
    if (!A.on || !A.user || A.needsCode) return;
    try {
      const s = await D.settings(); if (!s.save_history) return;
      const sum = l => l.reduce((n, f) => n + ((f && f.size) || 0), 0);
      const row = { tool, file_count: Math.min(files.length, 1000), bytes_in: sum(files), bytes_out: sum(results.map(r => r.blob)), status: 'completed' };
      if (s.save_file_names) row.file_names = files.slice(0, 20).map(f => f.name.slice(0, 200));
      await db(c => c.from('conversion_history').insert(row));
    } catch (e) { console.warn('History was not saved:', e.message); }
  };

  /* ---------- unread badge, updated live ---------- */
  let live = null;
  function unread(n) { A.unread = Math.max(0, n); A.paint(); $$('[data-unread]').forEach(x => { x.textContent = A.unread || ''; x.hidden = !A.unread; }); }
  D.watch = async function () {
    if (!A.user || A.needsCode) return;
    const count = async () => { const r = await db(c => c.from('notifications').select('id', { count: 'exact', head: true }).eq('user_id', uid()).is('read_at', null)); unread(r.count || 0); };
    try {
      await count(); if (live) return;
      const c = await A.client();
      const ch = c.channel('mfv-notices').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: 'user_id=eq.' + uid() }, p => { unread((A.unread || 0) + 1); S.toast(p.new.title); }).subscribe();
      live = () => { c.removeChannel(ch); };
    } catch (e) { /* the badge is optional; the page itself reports errors */ }
  };

  /* ---------- shared pieces ---------- */
  const empty = (title, text, action) => '<div class="card ac-empty"><h3 class="h-sm">' + title + '</h3><p class="muted">' + text + '</p>' + (action || '') + '</div>';
  const loading = '<p class="muted"><span class="spinner sm"></span> Loading…</p>';
  const issue = msg => '<div class="issue">' + icon('alert') + '<div><p>' + esc(msg) + '</p></div></div>';
  /* A list that loads 25 rows at a time. */
  async function list(box, query, row, none) {
    box.innerHTML = loading; let from = 0;
    async function more(btn) {
      if (btn) { btn.disabled = true; }
      let rows; try { rows = (await db(c => query(c).range(from, from + PAGE))).data; }
      catch (e) { if (btn) { btn.disabled = false; S.toast(A.explain(e), 'err'); } else box.innerHTML = issue(A.explain(e)); return; }
      if (!box.isConnected) return;
      if (!from) { if (!rows.length) { box.innerHTML = none; return; } box.innerHTML = '<ul class="card dl"></ul>'; }
      if (btn) btn.remove();
      $('.dl', box).insertAdjacentHTML('beforeend', rows.slice(0, PAGE).map(row).join('')); from += PAGE;
      if (rows.length > PAGE) { box.insertAdjacentHTML('beforeend', '<button class="btn btn-ghost" data-more>Show more</button>'); $('[data-more]', box).onclick = e => more(e.currentTarget); }
    }
    await more();
  }
  /* Asks for a second click before removing something. */
  function sure(btn, label, run) {
    if (!btn.dataset.sure) { btn.dataset.sure = '1'; const old = btn.innerHTML; btn.textContent = label; setTimeout(() => { if (btn.isConnected && btn.dataset.sure) { delete btn.dataset.sure; btn.innerHTML = old; } }, 4000); return; }
    delete btn.dataset.sure; btn.disabled = true; run().catch(e => { btn.disabled = false; S.toast(A.explain(e), 'err'); });
  }

  /* ---------- sections ---------- */
  D.history = async function (m) {
    m.innerHTML = '<div class="ac-head"><div><h2 class="h-md">Conversions</h2><p class="muted">What you converted, not the files themselves. Those never leave your device.</p></div><button class="btn btn-ghost btn-sm" data-clear hidden>' + icon('trash') + 'Clear all</button></div><div class="ac-list-box"></div>';
    const box = $('.ac-list-box', m), clear = $('[data-clear]', m);
    let off = false; try { off = !(await D.settings()).save_history; } catch (e) { /* the list reports errors */ }
    await list(box, c => c.from('conversion_history').select('id,tool,file_count,bytes_in,bytes_out,file_names,created_at').eq('user_id', uid()).order('created_at', { ascending: false }).order('id', { ascending: false }), r => {
      const t = S.toolById(r.tool);
      return '<li data-id="' + Number(r.id) + '"><div><p class="dl-t">' + (t ? '<a href="#/tool/' + t.id + '">' + esc(t.name) + '</a>' : esc(r.tool)) + '</p><p class="muted sm">' + plural(r.file_count, 'file') + ' · ' + S.bytes(r.bytes_in) + ' to ' + S.bytes(r.bytes_out) + ' · ' + when(r.created_at) + '</p>' +
        (Array.isArray(r.file_names) && r.file_names.length ? '<p class="sm dl-n">' + esc(r.file_names.join(', ')) + '</p>' : '') + '</div><button class="icon-btn" data-del aria-label="Remove this entry">' + icon('x') + '</button></li>';
    }, empty(off ? 'History is off' : 'Nothing here yet', off ? 'Turn it on under Privacy to keep a list of what you convert.' : 'Files you convert while signed in will be listed here.', '<p><a class="btn btn-primary" href="' + (off ? '#/account/privacy' : '#/') + '">' + (off ? 'Open Privacy' : 'Convert a file') + '</a></p>'));
    if (!m.isConnected) return;
    clear.hidden = !$('.dl', box);
    clear.onclick = () => sure(clear, 'Click again to clear everything', async () => { await db(c => c.from('conversion_history').delete().eq('user_id', uid())); S.toast('History cleared', 'ok'); D.history(m); });
    box.addEventListener('click', async e => {
      const b = e.target.closest('[data-del]'); if (!b) return; const li = b.closest('li'); b.disabled = true;
      try { await db(c => c.from('conversion_history').delete().eq('user_id', uid()).eq('id', li.dataset.id)); li.remove(); if (!$('.dl li', box)) D.history(m); } catch (err) { b.disabled = false; S.toast(A.explain(err), 'err'); }
    });
  };

  D.notifications = async function (m) {
    m.innerHTML = '<div class="ac-head"><h2 class="h-md">Notifications</h2><button class="btn btn-ghost btn-sm" data-all' + (A.unread ? '' : ' hidden') + '>' + icon('check') + 'Mark all as read</button></div><div class="ac-list-box"></div>';
    const box = $('.ac-list-box', m), all = $('[data-all]', m);
    all.onclick = async () => { all.disabled = true; try { await db(c => c.from('notifications').update({ read_at: new Date().toISOString() }).eq('user_id', uid()).is('read_at', null)); unread(0); D.notifications(m); } catch (e) { all.disabled = false; S.toast(A.explain(e), 'err'); } };
    await list(box, c => c.from('notifications').select('id,title,body,link,read_at,created_at').eq('user_id', uid()).order('created_at', { ascending: false }).order('id', { ascending: false }), r =>
      '<li data-id="' + Number(r.id) + '"' + (r.read_at ? '' : ' class="new"') + '><div><p class="dl-t">' + (r.read_at ? '' : '<span class="sr">Unread: </span>') + esc(r.title) + '</p>' + (r.body ? '<p>' + esc(r.body) + '</p>' : '') + '<p class="muted sm">' + when(r.created_at) + (/^#\//.test(r.link || '') ? ' · <a href="' + esc(r.link) + '">Open</a>' : '') + '</p></div>' +
      '<button class="icon-btn" data-del aria-label="Remove this notification">' + icon('x') + '</button></li>', empty('No notifications', 'Security alerts and replies from support appear here.'));
    box.addEventListener('click', async e => {
      const b = e.target.closest('[data-del]'); if (!b) return; const li = b.closest('li'); b.disabled = true;
      try { await db(c => c.from('notifications').delete().eq('user_id', uid()).eq('id', li.dataset.id)); if (li.classList.contains('new')) unread(A.unread - 1); li.remove(); if (!$('.dl li', box)) D.notifications(m); } catch (err) { b.disabled = false; S.toast(A.explain(err), 'err'); }
    });
  };

  const DID = { 'account.created': 'Account created', 'account.verified': 'Email confirmed', 'account.signed_in': 'Signed in', 'account.password_changed': 'Password changed', 'account.email_changed': 'Email address changed' };
  D.activity = m => {
    m.innerHTML = '<div class="ac-head"><div><h2 class="h-md">Activity</h2><p class="muted">Sign-ins and account changes from the last 90 days. See something that wasn’t you? <a href="#/account/security">Change your password</a>.</p></div></div><div class="ac-list-box"></div>';
    return list($('.ac-list-box', m), c => c.from('user_activity').select('id,action,created_at').eq('user_id', uid()).order('created_at', { ascending: false }).order('id', { ascending: false }),
      r => '<li><p class="dl-t">' + esc(DID[r.action] || r.action) + '</p><p class="muted sm">' + when(r.created_at) + '</p></li>', empty('No activity yet', 'Sign-ins and account changes appear here.'));
  };

  const form = (html, btn) => '<form class="card ac-card" novalidate>' + html + '<div class="issues" role="alert"></div><div><button class="btn btn-primary" type="submit">' + btn + '</button></div></form>';
  function submit(f, run) {
    f.addEventListener('submit', async e => {
      e.preventDefault(); const b = $('[type=submit]', f), out = $('.issues', f); out.innerHTML = ''; b.disabled = true;
      try { await run(new FormData(f)); } catch (err) { out.innerHTML = issue(A.explain(err)); }
      if (b.isConnected) b.disabled = false;
    });
  }

  D.profile = async function (m) {
    m.innerHTML = loading;
    const [p, pr] = await Promise.all([db(c => c.from('profiles').select('display_name,created_at').eq('id', uid()).single()), db(c => c.from('user_preferences').select('default_expiry_hours').eq('user_id', uid()).single())]);
    if (!m.isConnected) return;
    const conf = await S.cloud.config(), opts = conf.limits.expiryHours, cur = pr.data.default_expiry_hours;
    if (!m.isConnected) return;
    m.innerHTML = '<div class="ac-head"><div><h2 class="h-md">Profile</h2><p class="muted">Member since ' + new Date(p.data.created_at).toLocaleDateString(undefined, { dateStyle: 'long' }) + '</p></div></div>' +
      form('<div class="ac-f"><label class="lbl" for="name">Name</label><input class="input" id="name" name="name" maxlength="80" autocomplete="name" value="' + esc(p.data.display_name || '') + '"><p class="muted sm">Only you and our support team see this.</p></div>' +
        (!conf.cloud ? '' : '<fieldset class="ac-f ac-set"><legend class="lbl">Delete my cloud links after</legend><div class="seg">' + opts.map(h => '<label><input type="radio" name="hours" value="' + h + '"' + (h === cur ? ' checked' : '') + '><span>' + (h === 1 ? '1 hour' : h + ' hours') + '</span></label>').join('') + '</div><p class="muted sm">You can still change this for each link.</p></fieldset>'), 'Save');
    submit($('form', m), async v => {
      await db(c => c.from('profiles').update({ display_name: v.get('name').trim() || null }).eq('id', uid()));
      if (v.get('hours')) { await db(c => c.from('user_preferences').update({ default_expiry_hours: +v.get('hours') }).eq('user_id', uid())); }
      S.toast('Saved', 'ok');
    });
  };
  /* The saved choice for new cloud links, or null for guests. */
  D.expiry = async function () {
    if (!A.on || !A.user || A.needsCode) return null;
    try { return (await db(c => c.from('user_preferences').select('default_expiry_hours').eq('user_id', uid()).single())).data.default_expiry_hours; } catch (e) { return null; }
  };

  D.privacy = async function (m) {
    m.innerHTML = loading; const s = await D.settings(); if (!m.isConnected) return;
    const sw = (k, t, d) => '<label class="ac-sw"><input type="checkbox" name="' + k + '"' + (s[k] ? ' checked' : '') + '><span><b>' + t + '</b><span class="muted">' + d + '</span></span></label>';
    m.innerHTML = '<div class="ac-head"><div><h2 class="h-md">Privacy</h2><p class="muted">Changes are saved straight away.</p></div></div><div class="card ac-list">' +
      sw('save_history', 'Keep a list of my conversions', 'The tool, number of files, sizes and time. Never the files.') + sw('save_file_names', 'Include file names in that list', 'Off unless you want it. Names can reveal what a file is about.') + '</div>' +
      '<div class="card ac-list"><section class="ac-row"><div><h3 class="h-sm">Download my data</h3><p class="muted">Everything saved with your account, in one file.</p></div><button class="btn btn-ghost" data-export>' + icon('download') + 'Download</button></section>' +
      '<section class="ac-row"><div><h3 class="h-sm">Delete my account</h3><p class="muted">Removes your account and everything saved with it.</p></div><a class="btn btn-ghost" href="#/account/security">Go to Security</a></section></div>';
    const names = $('[name=save_file_names]', m); names.disabled = !s.save_history;
    m.onchange = async e => {
      const x = e.target, k = x.name; if (!(k in s)) return; x.disabled = true;
      try { await db(c => c.from('user_settings').update({ [k]: x.checked }).eq('user_id', uid())); s[k] = x.checked; S.toast('Saved', 'ok'); } catch (err) { x.checked = !x.checked; S.toast(A.explain(err), 'err'); }
      x.disabled = false; names.disabled = !s.save_history;
    };
    $('[data-export]', m).onclick = async e => { const b = e.currentTarget; b.disabled = true; try { await exportAll(); } catch (err) { S.toast(A.explain(err), 'err'); } b.disabled = false; };
  };
  async function exportAll() {
    const out = { exported_at: new Date().toISOString(), email: A.user.email };
    const T = [['profiles', 'id', 'id'], ['user_preferences', 'user_id', 'user_id'], ['user_settings', 'user_id', 'user_id'], ['user_activity', 'user_id', 'id'], ['conversion_history', 'user_id', 'id'], ['notifications', 'user_id', 'id'],
      ['transfer_sessions', 'owner_id', 'id', 'id,method,status,file_count,total_bytes,downloads,created_at,expires_at,ended_at,files:transfer_files(name,size,mime)'], ['support_requests', 'user_id', 'id', 'id,subject,status,created_at,messages:support_messages(body,created_at,author_id,internal)']];
    for (const [t, own, key, cols] of T) {
      out[t] = [];
      for (let from = 0; ; from += 200) { const r = (await db(c => c.from(t).select(cols || '*').eq(own, uid()).order(key).range(from, from + 199))).data; out[t].push(...r); if (r.length < 200) break; }
    }
    out.support_requests.forEach(r => { r.messages = (r.messages || []).filter(x => !x.internal).map(x => ({ from: x.author_id === uid() ? 'you' : 'support', body: x.body, created_at: x.created_at })); });
    S.download(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }), 'mfv-my-data.json'); S.toast('Your data is ready', 'ok');
  }

  const STATE = { open: 'Open', pending: 'Waiting for you', resolved: 'Resolved', closed: 'Closed' };
  D.support = async function (m, id) {
    if (id) return thread(m, id);
    m.innerHTML = '<div class="ac-head"><div><h2 class="h-md">Support</h2><p class="muted">Ask us anything about MFV. Please don’t include passwords or private files.</p></div><button class="btn btn-primary btn-sm" data-new>' + icon('plus') + 'New request</button></div><div class="ac-new"></div><div class="ac-list-box"></div>';
    $('[data-new]', m).onclick = () => {
      const n = $('.ac-new', m); if (n.innerHTML) { n.innerHTML = ''; return; }
      n.innerHTML = form('<div class="ac-f"><label class="lbl" for="subject">Subject</label><input class="input" id="subject" name="subject" maxlength="200"></div><div class="ac-f"><label class="lbl" for="body">What’s happening?</label><textarea class="input ac-ta" id="body" name="body" maxlength="5000" rows="6"></textarea></div>', 'Send');
      $('#subject', n).focus();
      submit($('form', n), async v => { const r = await db(c => c.rpc('create_support_request', { p_subject: v.get('subject'), p_body: v.get('body') })); S.toast('Sent', 'ok'); location.hash = '#/account/support/' + r.data; });
    };
    await list($('.ac-list-box', m), c => c.from('support_requests').select('id,subject,status,updated_at').eq('user_id', uid()).order('updated_at', { ascending: false }).order('id'),
      r => '<li><div><p class="dl-t"><a href="#/account/support/' + esc(r.id) + '">' + esc(r.subject) + '</a></p><p class="muted sm">' + when(r.updated_at) + '</p></div><span class="ac-tag">' + (STATE[r.status] || '') + '</span></li>', empty('No requests', 'When you contact support, the conversation stays here.'));
  };
  async function thread(m, id) {
    m.innerHTML = loading;
    const bad = '<p><a class="link" href="#/account/support">All requests</a></p>' + issue('This request could not be found.');
    if (!/^[0-9a-f-]{36}$/.test(id)) { m.innerHTML = bad; return; }
    const r = (await db(c => c.from('support_requests').select('id,subject,status').eq('user_id', uid()).eq('id', id).maybeSingle())).data;
    if (!m.isConnected) return; if (!r) { m.innerHTML = bad; return; }
    const msgs = (await db(c => c.from('support_messages').select('author_id,body,created_at').eq('request_id', id).eq('internal', false).order('created_at').order('id').limit(200))).data;
    if (!m.isConnected) return;
    m.innerHTML = '<p><a class="link" href="#/account/support">All requests</a></p><div class="ac-head"><h2 class="h-md">' + esc(r.subject) + '</h2><span class="ac-tag">' + (STATE[r.status] || '') + '</span></div><ol class="ac-thread">' +
      msgs.map(x => { const me = x.author_id === uid(); return '<li class="' + (me ? 'me' : '') + '"><p class="muted sm"><b>' + (me ? 'You' : 'MFV support') + '</b> · ' + when(x.created_at) + '</p><p class="ac-msg">' + esc(x.body) + '</p></li>'; }).join('') + '</ol>' +
      (r.status === 'closed' ? '<p class="muted">This request is closed. Open a new one if you need more help.</p>' : form('<div class="ac-f"><label class="lbl" for="body">Reply</label><textarea class="input ac-ta" id="body" name="body" maxlength="5000" rows="4"></textarea></div>', 'Send reply'));
    const f = $('form', m); if (f) submit(f, async v => { await db(c => c.rpc('reply_support_request', { p_request: id, p_body: v.get('body') })); thread(m, id).catch(() => {}); });
  }
})(window.MFV);
