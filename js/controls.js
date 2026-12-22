/* Platform switches set in the admin app: maintenance, tools, file types, size limits, transfers and the site message.
   They hide and explain things here. For cloud links the server refuses as well; converting never touches a server. */
(function (S) {
  'use strict';
  const P = S.platform, KEY = 'mfv.controls', FRESH = 5 * 60e3;
  const K = S.controls = { maintenance: false, transfer: true, message: '', typeOff: () => false };
  const NAMES = ['maintenance_mode', 'maintenance_message', 'transfer_enabled', 'tools_disabled', 'formats_disabled', 'max_mb_image', 'max_mb_pdf', 'max_mb_doc', 'max_mb_any', 'direct_max_mb'];
  const base = { maxFileMB: Object.assign({}, S.config.maxFileMB), direct: S.config.transfer.maxTotalMB }, all = S.tools.slice();
  all.forEach(t => { t.accepts = t.accept; });
  S.toolById = id => all.find(t => t.id === id); // also finds paused tools, for history and the paused page
  let last = '', asked = 0;

  const words = v => new Set(Array.isArray(v) ? v.filter(x => typeof x === 'string') : []);
  const mb = (v, d) => Number.isFinite(v) && v >= 1 ? v : d;
  function apply(v) {
    K.maintenance = v.maintenance_mode === true; K.transfer = v.transfer_enabled !== false;
    K.message = typeof v.maintenance_message === 'string' ? v.maintenance_message.trim() : '';
    const off = words(v.tools_disabled), types = words(v.formats_disabled);
    if (types.has('jpg')) types.add('jpeg'); if (types.has('heic')) types.add('heif'); if (types.has('html')) types.add('htm');
    K.typeOff = x => types.has(x);
    all.forEach(t => { t.accept = t.accepts.filter(x => !types.has(x)); t.off = off.has(t.id) || !t.accept.length; });
    S.tools.splice(0, S.tools.length, ...all.filter(t => !t.off)); // the lists everywhere read this array
    for (const k of ['image', 'pdf', 'doc', 'any']) S.config.maxFileMB[k] = mb(v['max_mb_' + k], base.maxFileMB[k]);
    S.config.transfer.maxTotalMB = mb(v.direct_max_mb, base.direct);
    banner();
  }
  function banner() {
    const head = S.$('.site-head'); if (!head) return;
    let p = S.$('.site-msg'); if (!K.message) { if (p) p.remove(); return; }
    if (!p) { p = document.createElement('p'); p.className = 'site-msg'; p.setAttribute('role', 'status'); head.before(p); }
    p.textContent = K.message;
  }

  /* Asks again at most every five minutes, when a page is opened. changed() runs only if a switch moved. */
  K.refresh = async function (changed) {
    if (!P.supabaseUrl || !P.supabaseKey || Date.now() - asked < FRESH) return;
    asked = Date.now();
    try {
      const r = await fetch(P.supabaseUrl + '/rest/v1/platform_settings?select=key,value&key=in.(' + NAMES.join(',') + ')', { headers: { apikey: P.supabaseKey } });
      if (!r.ok) return;
      const v = {}; (await r.json()).forEach(x => { v[x.key] = x.value; });
      const s = JSON.stringify(v, Object.keys(v).sort()); if (s === last) return;
      last = s; try { localStorage.setItem(KEY, s); } catch (e) { /* storage blocked */ }
      apply(v); if (changed) changed();
    } catch (e) { /* the site works with what it last knew */ }
  };
  /* Start from the last known switches, so a paused tool does not flash up first. */
  K.start = function (changed) {
    if (!P.supabaseUrl || !P.supabaseKey) return;
    let s = null; try { s = localStorage.getItem(KEY); if (s) { apply(JSON.parse(s)); last = s; } } catch (e) { /* unreadable: ask */ }
    K.refresh(changed);
  };

  K.page = function (root, title, text, action) {
    root.innerHTML = '<section class="page-head"><div class="wrap"><h1>' + S.esc(title) + '</h1><p class="lead">' + S.esc(text) + '</p><p>' + (action || '<a class="btn btn-primary" href="#/tools">See all tools</a>') + '</p></div></section>';
  };
  /* Shows a notice instead of the page if a switch covers it. True if it did. */
  K.blocked = function (root, kind, tool) {
    const later = 'Please try again later.';
    if (K.maintenance) { K.page(root, 'Back soon.', K.message || 'MFV is being worked on. ' + later, '<a class="btn btn-ghost" href="#/help">Help</a>'); return true; }
    if (kind === 'transfer' && !K.transfer) { K.page(root, 'Transfers are paused.', 'New transfers are switched off at the moment. Links already shared keep working. ' + later, '<a class="btn btn-primary" href="#/">Convert a file</a>'); return true; }
    if (kind === 'tool' && tool.off) { K.page(root, tool.name + ' is paused.', 'This tool is switched off at the moment. ' + later); return true; }
    return false;
  };
})(window.MFV);
