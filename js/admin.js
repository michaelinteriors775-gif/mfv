/* Owner dashboard (#/admin). Data comes from /api/stats and needs the ADMIN_TOKEN set in Vercel.
   The key is kept in sessionStorage only, so it is forgotten when the tab closes. */
(function (S) {
  'use strict';
  const { $, esc, icon } = S;
  const KEY = 'mfv.owner';
  const n = v => Number(v || 0).toLocaleString('en');

  S.pages.admin = function (root) {
    root.innerHTML = '<section class="page-head"><div class="wrap"><h1>Owner dashboard</h1><p class="lead">Usage, storage and limits for MFV Convert and MFV Transfer.</p></div></section><section class="wrap adm"></section>';
    const main = $('.adm', root);
    let key = ''; try { key = sessionStorage.getItem(KEY) || ''; } catch (e) { /* storage blocked */ }
    if (key) load(key); else login();

    function login(err) {
      main.innerHTML = '<form class="card qt-recv adm-login"><label class="lbl" for="ok">Owner key</label><div class="qt-copyrow"><input id="ok" class="input" type="password" autocomplete="off" required><button class="btn btn-primary">Open dashboard</button></div>' +
        '<p class="muted sm">This is the ADMIN_TOKEN value from the project’s settings in Vercel.</p>' + (err ? '<div class="issue">' + icon('alert') + '<div><p>' + esc(err) + '</p></div></div>' : '') + '</form>';
      $('form', main).addEventListener('submit', e => { e.preventDefault(); load($('#ok', main).value.trim()); });
    }
    async function call(path, k) {
      let r; try { r = await fetch(path, { headers: { authorization: 'Bearer ' + k } }); } catch (e) { throw new Error('Could not reach the server.'); }
      const j = await r.json().catch(() => null);
      if (!r.ok || !j) throw Object.assign(new Error((j && j.error) || 'The statistics service is not available here.'), { status: r.status });
      return j;
    }
    async function load(k) {
      main.innerHTML = '<p class="muted"><span class="spinner sm"></span> Loading…</p>';
      try { const d = await call('/api/stats', k); try { sessionStorage.setItem(KEY, k); } catch (e) { /* storage blocked */ } show(d, k); }
      catch (e) { try { sessionStorage.removeItem(KEY); } catch (e2) { /* storage blocked */ } login(e.message); }
    }
    function show(d, k) {
      const t = d.totals, pct = Math.min(100, d.stored / d.limits.storageCapBytes * 100);
      const cells = a => '<dl class="adm-grid">' + a.map(([l, v, s]) => '<div><dt>' + l + '</dt><dd>' + v + '</dd>' + (s ? '<p>' + s + '</p>' : '') + '</div>').join('') + '</dl>';
      const tools = Object.entries(d.tools).sort((a, b) => b[1] - a[1]).slice(0, 10);
      main.innerHTML =
        '<div class="adm-bar"><p class="muted sm">Updated ' + new Date().toLocaleTimeString() + (d.r2 ? '' : ' · <b>Cloud storage is not configured</b>') + '</p><div class="row-gap"><button class="btn btn-ghost btn-sm" data-re>' + icon('refresh') + 'Refresh</button><button class="btn btn-ghost btn-sm" data-cl>' + icon('trash') + 'Delete expired files now</button><button class="btn btn-ghost btn-sm" data-out>Sign out</button></div></div>' +
        '<h2 class="h-md">Overall</h2>' + cells([
          ['Transfers', n((t.transfers_ready || 0) + (t.direct_completed || 0)), 'Completed, cloud and direct'],
          ['Files transferred', n((t.files_uploaded || 0) + (t.direct_files || 0))],
          ['Active links', n(d.active), n(d.uploading) + ' uploading now'],
          ['Conversions', n(t.conversions), n(t.conversion_files) + ' files · ' + n(t.conversions_failed) + ' failed']]) +
        '<h2 class="h-md">Cloud storage and bandwidth</h2><div class="adm-store"><p><b>' + S.bytes(d.stored) + '</b> of ' + S.bytes(d.limits.storageCapBytes) + ' in use</p><div class="bar"><span style="width:' + pct + '%"></span></div><p class="muted sm">New uploads are refused when the cap is reached.</p></div>' + cells([
          ['Uploaded', S.bytes(t.bytes_uploaded || 0), 'All time'],
          ['Downloaded', S.bytes(t.bytes_download_issued || 0), 'Upper estimate: counts each download started, even if stopped early'],
          ['Downloads started', n(t.downloads)]]) +
        '<h2 class="h-md">Cloud links by outcome</h2>' + cells([['Created', n(t.transfers_created)], ['Expired', n(t.transfers_expired)], ['Deleted by sender', n(t.transfers_revoked)], ['Cancelled', n(t.transfers_cancelled)], ['Failed', n(t.transfers_failed), 'Upload never finished']]) +
        '<h2 class="h-md">Direct transfers</h2>' + cells([['Started', n(t.direct_started)], ['Completed', n(t.direct_completed)], ['Failed', n(t.direct_failed)], ['Data moved', S.bytes(t.direct_bytes || 0), 'Device to device, costs nothing']]) +
        '<h2 class="h-md">Last 14 days</h2><div class="card table-card"><table><thead><tr><th>Day (UTC)</th><th>Conversions</th><th>Cloud links</th><th>Direct</th><th>Uploaded</th></tr></thead><tbody>' + d.days.slice().reverse().map(x => '<tr><td>' + x.date + '</td><td>' + n(x.conversions) + '</td><td>' + n(x.transfers_ready) + '</td><td>' + n(x.direct_completed) + '</td><td>' + S.bytes(x.bytes_uploaded || 0) + '</td></tr>').join('') + '</tbody></table></div>' +
        '<h2 class="h-md">Most used tools</h2>' + (tools.length ? '<div class="card table-card"><table><tbody>' + tools.map(([id, c]) => '<tr><td>' + esc((S.toolById(id) || { name: id }).name) + '</td><td>' + n(c) + '</td></tr>').join('') + '</tbody></table></div>' : '<p class="muted">No conversions counted yet.</p>') +
        '<h2 class="h-md">Limits in force</h2><p class="muted">' + S.bytes(d.limits.maxTransferBytes) + ' per cloud link · ' + d.limits.uploadsPerHour + ' links per hour per visitor · ' + d.limits.maxDownloads + ' downloads per link · expiry ' + d.limits.expiryHours.join(' or ') + ' h. Change them in Vercel’s environment variables.</p>';
      main.onclick = async e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.hasAttribute('data-re')) load(k);
        else if (b.hasAttribute('data-out')) { try { sessionStorage.removeItem(KEY); } catch (e2) { /* storage blocked */ } login(); }
        else if (b.hasAttribute('data-cl')) { b.disabled = true; try { const r = await call('/api/cleanup', k); S.toast(r.expired + ' expired and ' + r.failed + ' unfinished removed', 'ok'); load(k); } catch (err) { b.disabled = false; S.toast(err.message, 'err'); } }
      };
    }
  };
})(window.MFV);
