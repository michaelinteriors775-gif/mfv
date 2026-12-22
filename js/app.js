/* App shell: header, footer and hash router. */
(function (S) {
  'use strict';
  const { $, $$, esc, icon } = S;

  /* Two products share one shell: each has its own links and main action. */
  const NAVS = {
    convert: { cta: ['#/', 'Convert a file'], links: [['#/tools', 'All tools'], ['#/tools/image', 'Images'], ['#/tools/pdf', 'PDF'], ['#/tools/doc', 'Documents'], ['#/tools/compress', 'Compress']] },
    transfer: { cta: ['#/transfer', 'Send files'], links: [['#/transfer', 'Send'], ['#/transfer/receive', 'Receive'], ['#/transfer/links', 'My links']] }
  };
  const PRODUCTS = [['convert', '#/', 'Convert'], ['transfer', '#/transfer', 'Transfer']];
  const navLinks = l => l.map(([h, t]) => '<a href="' + h + '" data-nav="' + h + '">' + t + '</a>').join('');

  let leaveFns = [];
  S.onLeave = fn => leaveFns.push(fn);

  function header() {
    return '<a class="skip" href="#main">Skip to content</a><header class="site-head"><div class="wrap head-row">' +
      '<a class="logo" href="#/" aria-label="MFV home"><span class="logo-mark">' + icon('logo') + '</span><span class="logo-txt"><b>MFV</b></span></a>' +
      '<nav class="products" aria-label="Products">' + PRODUCTS.map(([id, h, t]) => '<a href="' + h + '" data-product="' + id + '"><span>MFV </span>' + t + '</a>').join('') + '</nav>' +
      '<nav class="nav" aria-label="Main"></nav>' +
      '<a class="acct" data-acct href="#/signin" hidden>Sign in</a><a class="btn btn-primary btn-sm head-cta" href="#/"></a>' +
      '<button class="icon-btn menu-btn" aria-label="Open menu" aria-expanded="false" aria-controls="drawer">' + icon('menu') + '</button>' +
      '</div><div class="drawer" id="drawer" hidden><nav aria-label="Mobile"><p class="dr-h">MFV Convert</p>' + navLinks([['#/', 'Converter']].concat(NAVS.convert.links)) +
      '<p class="dr-h">MFV Transfer</p>' + navLinks(NAVS.transfer.links) + '<p class="dr-h">More</p>' + navLinks([['#/help', 'Help'], ['#/about', 'About']]) + '<a data-acct href="#/signin" hidden>Sign in</a></nav></div></header>';
  }
  function footer() {
    const col = (t, links) => '<div><h3>' + t + '</h3><ul>' + links.map(([h, l]) => '<li><a href="' + h + '">' + l + '</a></li>').join('') + '</ul></div>';
    return '<footer class="site-foot"><div class="wrap foot-grid">' +
      '<div class="foot-brand"><a class="logo" href="#/"><span class="logo-mark">' + icon('logo') + '</span><span class="logo-txt"><b>MFV</b><span>Miko File Converter</span></span></a>' +
      '<p class="muted">Convert files in your browser and send them to any device. Free, with no account needed.</p>' +
      '<p class="pill-ok">' + icon('shield') + 'Converting never uploads your files</p></div>' +
      col('MFV Convert', [['#/tools', 'All Tools'], ['#/tools/image', 'Image Tools'], ['#/tools/pdf', 'PDF Tools'], ['#/tools/doc', 'Document Tools'], ['#/tools/compress', 'Compression Centre'], ['#/tool/pdf-to-jpg', 'PDF to JPG'], ['#/tool/merge-pdf', 'Merge PDF']]) +
      col('MFV Transfer', [['#/transfer', 'Send files'], ['#/transfer/receive', 'Receive files'], ['#/transfer/links', 'My links']]) +
      col('Company', [['#/formats', 'Supported Formats'], ['#/about', 'About'], ['#/help', 'Help'], ['#/privacy', 'Privacy Policy'], ['#/terms', 'Terms of Use'], ['#/contact', 'Contact']]) +
      '</div><div class="wrap" aria-hidden="true"><p class="foot-mark">MFV<span>.</span></p></div><div class="wrap foot-base"><span>© ' + new Date().getFullYear() + ' Miko File Converter. Free to use.</span><span>Made for the open web · Works in Chrome, Edge, Firefox and Safari</span></div></footer>';
  }

  const TITLES = { tools: 'All tools', about: 'About', help: 'Help', privacy: 'Privacy policy', terms: 'Terms of use', formats: 'Supported formats', contact: 'Contact', signin: 'Sign in', register: 'Create an account', forgot: 'Reset your password', confirm: 'Confirm', account: 'Your account', unsubscribe: 'Unsubscribe' };

  function route() {
    leaveFns.forEach(fn => { try { fn(); } catch (e) { /* ignore */ } }); leaveFns = [];
    S.releaseUrls();
    $$('.modal').forEach(m => m.remove()); document.body.classList.remove('modal-open');
    const main = $('#main');
    const hash = location.hash.replace(/^#\/?/, '');
    const [a, b, c2] = hash.split('/');
    let title = 'Free online file converter';
    main.classList.remove('enter'); void main.offsetWidth; main.classList.add('enter');
    const K = S.controls; K.refresh(moved);
    if ((!a || a === 'tools') && K.blocked(main)) title = 'Back soon';
    else if (!a) S.pages.home(main);
    else if (a === 'tools') { S.pages.tools(main, b); const c = S.categories.find(x => x.id === b); title = c ? (b === 'compress' ? 'Compression centre' : c.name) : 'All tools'; }
    else if ((a === 'transfer' && b !== 'links' || a === 'receive') && K.blocked(main, 'transfer')) title = 'Transfers are paused';
    else if (a === 'transfer') { S.pages.transfer(main, b === 'receive' || b === 'links' ? b : 'send'); title = b === 'receive' ? 'Receive files' : b === 'links' ? 'My links' : 'Send files · Transfer'; }
    else if (a === 'get') { S.pages.transfer(main, 'get', b); title = 'Files for you'; }
    else if (a === 'receive') { S.pages.transfer(main, 'receive', b); title = 'Receive files'; }
    else if (a === 'tool') {
      const t = S.toolById(b);
      if (t && K.blocked(main, 'tool', t)) title = t.name + ' is paused';
      else if (t) { S.renderTool(main, t); title = t.name + ' – free, private, in your browser'; } else S.pages.notFound(main);
    }
    else if (S.pages[a] && a !== 'home' && a !== 'notFound' && a !== 'tools' && a !== 'transfer') { S.pages[a](main, b, c2); title = TITLES[a] || a; }
    else { S.pages.notFound(main); title = 'Not found'; }
    document.title = title + ' · MFV';
    // active nav state
    const cur = '#/' + hash;
    const product = ['transfer', 'receive', 'get'].includes(a) ? 'transfer' : 'convert', set = NAVS[product];
    document.body.dataset.product = product;
    $('.site-head .nav').innerHTML = navLinks(set.links) + navLinks([['#/help', 'Help']]);
    const cta = $('.head-cta'); cta.href = set.cta[0]; cta.innerHTML = set.cta[1] + '<span class="arr">' + icon('arrow') + '</span>'; cta.toggleAttribute('data-getstarted', product === 'convert');
    $$('[data-product]', $('.site-head')).forEach(l => { const on = l.dataset.product === product; l.classList.toggle('on', on); if (on) l.setAttribute('aria-current', 'true'); else l.removeAttribute('aria-current'); });
    $$('[data-nav]').forEach(l => {
      const h = l.dataset.nav;
      const on = h === '#/' ? !a : (h === '#/tools' || h === '#/transfer' ? cur === h : cur.startsWith(h) || (h === '#/transfer/receive' && a === 'receive')) ||
        (a === 'tool' && S.toolById(b) && h === '#/tools/' + S.toolById(b).cat);
      l.classList.toggle('on', !!on); if (on) l.setAttribute('aria-current', 'page'); else l.removeAttribute('aria-current');
    });
    closeDrawer();
    if (!S._skipScroll) window.scrollTo(0, 0);
    S._skipScroll = false;
  }

  function closeDrawer() { const d = $('#drawer'); if (d) { d.hidden = true; $('.menu-btn').setAttribute('aria-expanded', 'false'); } }

  /* A switch in the admin app moved. Redraw, unless someone is in the middle of something: they see it on the next page. */
  function moved() {
    if (!['', 'tools', 'tool', 'transfer', 'about', 'help', 'formats'].includes(location.hash.replace(/^#\/?/, '').split('/')[0])) return;
    const busy = $('.tool-body:not([data-stage="empty"]), .ws:not([data-state="idle"]), .qt-files, .qt-qr, .qt-prog, .qt-results, form');
    if (!busy) { S._skipScroll = true; route(); }
  }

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
    S.auth.start();
    S.controls.start(moved);
    route();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})(window.MFV);
