/* App shell: header, footer and hash router. */
(function (S) {
  'use strict';
  const { $, $$, esc, icon } = S;

  const NAV = [
    ['#/', 'Home'], ['#/tools', 'All tools'], ['#/tools/image', 'Images'], ['#/tools/pdf', 'PDF'],
    ['#/tools/doc', 'Documents'], ['#/tools/compress', 'Compress'], ['#/transfer', 'Transfer'], ['#/about', 'About'], ['#/help', 'Help']
  ];

  let leaveFns = [];
  S.onLeave = fn => leaveFns.push(fn);

  function header() {
    return '<a class="skip" href="#main">Skip to content</a><header class="site-head"><div class="wrap head-row">' +
      '<a class="logo" href="#/" aria-label="MFV home"><span class="logo-mark">' + icon('logo') + '</span><span class="logo-txt"><b>MFV</b><span>Miko File Converter</span></span></a>' +
      '<nav class="nav" aria-label="Main">' + NAV.map(([h, l]) => '<a href="' + h + '" data-nav="' + h + '">' + l + '</a>').join('') + '</nav>' +
      '<a class="btn btn-primary btn-sm head-cta" href="#/" data-getstarted>Convert a file<span class="arr">' + icon('arrow') + '</span></a>' +
      '<button class="icon-btn menu-btn" aria-label="Open menu" aria-expanded="false" aria-controls="drawer">' + icon('menu') + '</button>' +
      '</div><div class="drawer" id="drawer" hidden><nav aria-label="Mobile">' + NAV.map(([h, l]) => '<a href="' + h + '" data-nav="' + h + '">' + l + '</a>').join('') +
      '<a class="btn btn-primary btn-block btn-lg" href="#/" data-getstarted>Convert a file</a></nav></div></header>';
  }
  function footer() {
    const col = (t, links) => '<div><h3>' + t + '</h3><ul>' + links.map(([h, l]) => '<li><a href="' + h + '">' + l + '</a></li>').join('') + '</ul></div>';
    return '<footer class="site-foot"><div class="wrap foot-grid">' +
      '<div class="foot-brand"><a class="logo" href="#/"><span class="logo-mark">' + icon('logo') + '</span><span class="logo-txt"><b>MFV</b><span>Miko File Converter</span></span></a>' +
      '<p class="muted">Free file conversion that runs entirely in your browser. No uploads, no accounts, no limits.</p>' +
      '<p class="pill-ok">' + icon('shield') + 'Your files are never uploaded</p></div>' +
      col('Tools', [['#/tools', 'All Tools'], ['#/tools/image', 'Image Tools'], ['#/tools/pdf', 'PDF Tools'], ['#/tools/doc', 'Document Tools'], ['#/tools/compress', 'Compression Centre'], ['#/transfer', 'Quick Transfer']]) +
      col('Popular', [['#/tool/pdf-to-jpg', 'PDF to JPG'], ['#/tool/jpg-to-pdf', 'JPG to PDF'], ['#/tool/merge-pdf', 'Merge PDF'], ['#/tool/compress-pdf', 'Compress PDF'], ['#/tool/heic-to-jpg', 'HEIC to JPG']]) +
      col('Company', [['#/formats', 'Supported Formats'], ['#/about', 'About'], ['#/help', 'Help'], ['#/privacy', 'Privacy Policy'], ['#/terms', 'Terms of Use'], ['#/contact', 'Contact']]) +
      '</div><div class="wrap" aria-hidden="true"><p class="foot-mark">MFV<span>.</span></p></div><div class="wrap foot-base"><span>© ' + new Date().getFullYear() + ' Miko File Converter. Free to use.</span><span>Made for the open web · Works in Chrome, Edge, Firefox and Safari</span></div></footer>';
  }

  const TITLES = { tools: 'All tools', about: 'About', help: 'Help', privacy: 'Privacy policy', terms: 'Terms of use', formats: 'Supported formats', contact: 'Contact' };

  function route() {
    leaveFns.forEach(fn => { try { fn(); } catch (e) { /* ignore */ } }); leaveFns = [];
    S.releaseUrls();
    $$('.modal').forEach(m => m.remove()); document.body.classList.remove('modal-open');
    const main = $('#main');
    const hash = location.hash.replace(/^#\/?/, '');
    const [a, b] = hash.split('/');
    let title = 'Free online file converter';
    main.classList.remove('enter'); void main.offsetWidth; main.classList.add('enter');
    if (!a) S.pages.home(main);
    else if (a === 'tools') { S.pages.tools(main, b); const c = S.categories.find(x => x.id === b); title = c ? (b === 'compress' ? 'Compression centre' : c.name) : 'All tools'; }
    else if (a === 'transfer') { S.pages.transfer(main, b === 'receive' ? 'receive' : 'send'); title = b === 'receive' ? 'Receive files' : 'Quick Transfer'; }
    else if (a === 'receive') { S.pages.transfer(main, 'receive', b); title = 'Receive files'; }
    else if (a === 'tool') {
      const t = S.toolById(b);
      if (t) { S.renderTool(main, t); title = t.name + ' – free, private, in your browser'; } else S.pages.notFound(main);
    }
    else if (S.pages[a] && a !== 'home' && a !== 'notFound' && a !== 'tools' && a !== 'transfer') { S.pages[a](main); title = TITLES[a] || a; }
    else { S.pages.notFound(main); title = 'Not found'; }
    document.title = title + ' · MFV';
    // active nav state
    const cur = '#/' + hash;
    $$('[data-nav]').forEach(l => {
      const h = l.dataset.nav;
      const on = h === '#/' ? !a : (h === '#/tools' ? cur === '#/tools' : cur.startsWith(h)) ||
        (a === 'tool' && S.toolById(b) && h === '#/tools/' + S.toolById(b).cat);
      l.classList.toggle('on', !!on); if (on) l.setAttribute('aria-current', 'page'); else l.removeAttribute('aria-current');
    });
    closeDrawer();
    if (!S._skipScroll) window.scrollTo(0, 0);
    S._skipScroll = false;
  }

  function closeDrawer() { const d = $('#drawer'); if (d) { d.hidden = true; $('.menu-btn').setAttribute('aria-expanded', 'false'); } }

  function boot() {
    document.body.insertAdjacentHTML('afterbegin', header());
    document.body.insertAdjacentHTML('beforeend', footer());
    $('.menu-btn').addEventListener('click', () => { const d = $('#drawer'); d.hidden = !d.hidden; $('.menu-btn').setAttribute('aria-expanded', String(!d.hidden)); });
    document.addEventListener('click', e => {
      const g = e.target.closest('[data-getstarted]');
      if (!g) return;
      e.preventDefault(); closeDrawer();
      const go = () => { const s = $('#start'); if (s) { s.scrollIntoView({ behavior: 'smooth', block: 'center' }); const dz = $('.hero-dz'); dz && setTimeout(() => dz.focus({ preventScroll: true }), 450); } };
      if (location.hash.replace(/^#\/?/, '')) { location.hash = '#/'; setTimeout(go, 80); } else go();
    });
    const head = $('.site-head');
    addEventListener('scroll', () => head.classList.toggle('scrolled', scrollY > 4), { passive: true });
    // Stop the browser from opening files dropped outside a dropzone.
    addEventListener('dragover', e => { if (!e.target.closest || !e.target.closest('.dropzone')) e.preventDefault(); });
    addEventListener('drop', e => { if (!e.target.closest || !e.target.closest('.dropzone')) { e.preventDefault(); const dz = $('.dropzone:not([hidden])'); if (dz && e.dataTransfer.files.length) { const ev = new DragEvent('drop', { dataTransfer: e.dataTransfer, bubbles: true, cancelable: true }); dz.dispatchEvent(ev); } } });
    addEventListener('hashchange', route);
    route();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})(window.MFV);
