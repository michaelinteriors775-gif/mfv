/* Pages: home, tool listings, compression centre and information pages. */
(function (S) {
  'use strict';
  const { $, $$, esc, icon } = S;

  /* Animated black-and-white portrait of the creator */
  S.portrait = (cls) => '<figure class="portrait ' + (cls || '') + '"><div class="pt-wrap"><div class="pt-frame"><img src="images/creator.jpg" alt="Portrait of the creator of Miko File Converter" loading="lazy" decoding="async">' +
    '<span class="pt-sweep" aria-hidden="true"></span><span class="pt-grain" aria-hidden="true"></span></div>' +
    '<span class="pt-ring" aria-hidden="true"></span></div><figcaption>Creator of MFV</figcaption></figure>';

  S.toolCard = t => '<a class="tool-card" href="#/tool/' + t.id + '"><span class="tile-icon c-' + t.cat + '">' + icon(t.icon) + '</span>' +
    '<span class="tc-body"><span class="tc-name">' + esc(t.name) + '</span><span class="tc-desc">' + esc(t.short) + '</span></span>' +
    '<span class="tc-go">' + icon('arrow') + '</span></a>';

  const FORMATS = ['PDF', 'JPG', 'PNG', 'WEBP', 'HEIC', 'SVG', 'GIF', 'BMP', 'DOCX', 'RTF', 'TXT', 'HTML', 'CSV', 'ZIP'];

  /* ================= HOME ================= */
  S.pages = {};
  S.pages.home = function (root) {
    const cats = S.categories;
    root.innerHTML =
      '<section class="hero"><div class="wrap hero-grid">' +
      '<div class="hero-copy">' +
      '<span class="eyebrow">' + icon('gift') + 'Free forever · No sign-up</span>' +
      '<h1>Everything You Need to Convert Your Files.</h1>' +
      '<p class="lead">Convert, compress and transform your files in seconds. Simple, secure and completely free. No accounts. No installations. No complicated processes.</p>' +
      '<ul class="hero-points"><li>' + icon('shield') + 'Files never leave your device</li><li>' + icon('layers') + S.tools.length + ' tools for images, PDFs and documents</li><li>' + icon('bolt') + 'Batch conversion, instant downloads</li></ul>' +
      '<div class="row-gap"><a class="btn btn-primary btn-lg" href="#/tools">Explore all tools' + icon('arrow') + '</a><a class="btn btn-ghost btn-lg" href="#/help">How it works</a></div>' +
      '</div>' +
      '<div class="hero-upload card" id="start">' +
      '<div class="dropzone hero-dz" tabindex="0" role="button" aria-label="Choose files to convert, or drop them here"><div class="dz-inner">' +
      '<div class="dz-stack" aria-hidden="true"><span class="ds ds-1">PDF</span><span class="ds ds-2">JPG</span><span class="ds ds-3">DOCX</span><span class="dz-icon">' + icon('upload') + '</span></div>' +
      '<p class="dz-title">Drop files here to get started</p><p class="dz-sub">We’ll suggest the right tool for your file</p>' +
      '<span class="btn btn-primary" data-browse>' + icon('plus') + 'Browse files</span></div></div>' +
      '<div class="hero-pick" hidden></div>' +
      '<div class="hero-foot"><p class="fmt-line"><span class="muted sm">Supported:</span>' + FORMATS.map(f => '<span class="fmt">' + f + '</span>').join('') + '</p>' +
      '<p class="privacy-line">' + icon('shield') + 'Private by design: processing happens in your browser. Nothing is uploaded.</p></div>' +
      '</div></div></section>' +

      '<section class="band"><div class="wrap"><div class="sec-head"><div><h2 class="h-lg">Popular tools</h2><p class="muted">The conversions people use most, one click away.</p></div><a class="link" href="#/tools">All ' + S.tools.length + ' tools' + icon('arrow') + '</a></div>' +
      '<div class="tool-grid popular">' + S.popular.map(id => S.toolCard(S.toolById(id))).join('') + '</div></div></section>' +

      '<section class="band alt"><div class="wrap"><div class="sec-head"><div><h2 class="h-lg">Browse by category</h2><p class="muted">Every tool works the same way: add files, choose settings, download.</p></div></div>' +
      '<div class="cat-grid">' + cats.map(c => {
        const list = S.toolsIn(c.id);
        return '<article class="cat-card" id="cat-' + c.id + '"><div class="cc-head"><span class="tile-icon c-' + c.id + '">' + icon(c.icon) + '</span><div><h3>' + esc(c.name) + '</h3><p class="muted sm">' + list.length + ' tools</p></div></div>' +
          '<p class="cc-blurb">' + esc(c.blurb) + '</p><ul class="cc-links">' + list.slice(0, 8).map(t => '<li><a href="#/tool/' + t.id + '">' + esc(t.name) + '</a></li>').join('') + '</ul>' +
          '<a class="link" href="#/tools/' + c.id + '">' + (c.id === 'compress' ? 'Open the compression centre' : 'See all ' + esc(c.name.toLowerCase())) + icon('arrow') + '</a></article>';
      }).join('') + '</div></div></section>' +

      '<section class="band" id="how"><div class="wrap"><div class="sec-head center"><div><h2 class="h-lg">How it works</h2><p class="muted">Three steps. No waiting in a queue, no email, no watermark.</p></div></div>' +
      '<ol class="steps">' +
      step('upload', 'Step 1', 'Select your file', 'Drag and drop, browse, or paste files. Add several at once for batch conversion.') +
      step('tool', 'Step 2', 'Choose your conversion', 'Pick a tool and fine-tune quality, size, pages or layout. Sensible defaults are already set.') +
      step('download', 'Step 3', 'Download your converted file', 'Preview the result, then download files one by one or all together as a ZIP.') +
      '</ol></div></section>' +

      '<section class="band privacy-band"><div class="wrap privacy-grid"><div class="pv-art" aria-hidden="true"><div class="pv-device">' + icon('device') + '<span class="pv-file f1">' + icon('pdf') + '</span><span class="pv-file f2">' + icon('image') + '</span><span class="pv-lock">' + icon('lock') + '</span></div><div class="pv-cloud">' + icon('x') + '<span>No server</span></div></div>' +
      '<div><span class="eyebrow">' + icon('shield') + 'Privacy first</span><h2 class="h-lg">Your files stay on your device.</h2>' +
      '<p class="lead">All conversions happen directly in your browser. We don’t upload or store your files.</p>' +
      '<ul class="checks"><li>' + icon('check') + '<div><b>No uploads.</b> Your browser does the work using your own device.</div></li><li>' + icon('check') + '<div><b>No accounts.</b> Nothing to sign up for, no email to give.</div></li><li>' + icon('check') + '<div><b>No storage.</b> Close the tab and every trace of your files is gone.</div></li></ul>' +
      '<a class="link" href="#/privacy">Read the privacy policy' + icon('arrow') + '</a></div></div></section>' +

      '<section class="qt-band"><div class="wrap"><div class="qt-band-card"><span class="tile-icon c-util lg">' + icon('transfer') + '</span>' +
        '<div><h2>New: Quick Transfer</h2><p class="muted">Send files straight from your laptop to your phone, or the other way round. Scan a QR code, no account needed. Files go device to device and are never stored on a server.</p></div>' +
        '<div class="row-gap"><a class="btn btn-primary" href="#/transfer">' + icon('send') + 'Send files</a><a class="btn btn-ghost" href="#/transfer/receive">' + icon('receive') + 'Receive files</a></div></div></div></section>' +
      '<section class="band creator-band"><div class="wrap creator">' + S.portrait() +
      '<div><span class="eyebrow">' + icon('bolt') + 'Meet the creator</span><h2 class="h-lg">Built by one person who was tired of uploading files to strangers.</h2>' +
      '<p class="lead">MFV started as a simple idea: converting a file should be fast, free and private. So every tool here runs on your own device, with no accounts, no limits and nothing stored.</p>' +
      '<a class="link" href="#/about">Read the story' + icon('arrow') + '</a></div></div></section>' +
      '<section class="band cta-band"><div class="wrap cta"><div><h2 class="h-lg">Ready when you are.</h2><p class="muted">Free, private and fast. Start with any file.</p></div><a class="btn btn-primary btn-lg" href="#/" data-start>' + icon('upload') + 'Convert a file</a></div></section>';

    // Hero upload: detect type and suggest tools
    const dzEl = $('.hero-dz', root), pick = $('.hero-pick', root);
    S.dropzone(dzEl, { multiple: true, onFiles: files => suggest(files) });
    function suggest(files) {
      const exts = Array.from(new Set(files.map(f => S.ext(f.name))));
      const main = exts.length === 1 ? exts[0] : null;
      let tools = main ? S.toolsForExt(main) : S.tools.filter(t => !t.accept.includes('*') && exts.every(e => t.accept.includes(e)));
      const rank = t => { const i = S.popular.indexOf(t.id); return i < 0 ? 99 : i; };
      tools = tools.filter(t => !t.accept.includes('*')).sort((a, b) => rank(a) - rank(b)).concat(S.tools.filter(t => t.id === 'create-zip'));
      const allImages = exts.every(e => ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'svg', 'heic', 'heif'].includes(e));
      if (!main && allImages) tools = ['images-to-pdf', 'image-converter', 'image-compressor', 'resize-image', 'create-zip'].map(S.toolById);
      const total = files.reduce((n, f) => n + f.size, 0);
      dzEl.hidden = true; pick.hidden = false;
      pick.innerHTML = '<div class="hp-head"><span class="tile-icon c-' + (main === 'pdf' ? 'pdf' : allImages ? 'image' : 'doc') + '">' + icon(S.fileIconFor(main || (allImages ? 'png' : 'file'))) + '</span><div><p class="hp-title">' +
        (files.length === 1 ? esc(files[0].name) : files.length + ' files selected') + '</p><p class="muted sm">' + S.bytes(total) + ' · ' + exts.map(e => (e || 'file').toUpperCase()).join(', ') + '</p></div>' +
        '<button class="icon-btn" data-reset aria-label="Choose different files">' + icon('x') + '</button></div>' +
        (tools.length > 1 ? '<p class="hp-q">What would you like to do?</p><div class="hp-tools">' + tools.slice(0, 9).map(t => '<button class="hp-tool" data-tool="' + t.id + '"><span class="tile-icon sm c-' + t.cat + '">' + icon(t.icon) + '</span>' + esc(t.name) + '</button>').join('') + '</div>'
          : '<p class="hp-q">We don’t have a converter for ' + esc((main || 'these').toUpperCase()) + ' files yet. You can still bundle them into a ZIP.</p><div class="hp-tools"><button class="hp-tool" data-tool="create-zip"><span class="tile-icon sm c-util">' + icon('zip') + '</span>Create ZIP</button></div>');
      pick.onclick = e => {
        const b = e.target.closest('[data-tool]');
        if (b) { S.handoff.files = files; location.hash = '#/tool/' + b.dataset.tool; }
        if (e.target.closest('[data-reset]')) { pick.hidden = true; dzEl.hidden = false; dzEl.focus(); }
      };
    }
    $('[data-start]', root).addEventListener('click', e => { e.preventDefault(); $('#start').scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => dzEl.focus({ preventScroll: true }), 400); });
  };
  const step = (ic, k, t, d) => '<li class="step"><span class="step-ic">' + icon(ic) + '</span><span class="step-k">' + k + '</span><h3>' + t + '</h3><p class="muted">' + d + '</p></li>';

  /* ================= ALL TOOLS ================= */
  S.pages.tools = function (root, cat) {
    if (cat === 'compress') return S.pages.compress(root);
    const c = S.categories.find(x => x.id === cat);
    if (cat && !c) return S.pages.notFound(root);
    const cats = c ? [c] : S.categories;
    root.innerHTML =
      '<section class="page-head"><div class="wrap"><nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Home</a>' + icon('arrow') + (c ? '<a href="#/tools">All tools</a>' + icon('arrow') + '<span aria-current="page">' + esc(c.name) + '</span>' : '<span aria-current="page">All tools</span>') + '</nav>' +
      '<h1>' + (c ? esc(c.name) : 'All tools') + '</h1><p class="lead">' + (c ? esc(c.blurb) : S.tools.length + ' free tools for images, PDFs and documents. Everything runs in your browser.') + '</p>' +
      (c ? '' : '<div class="search"><span>' + icon('search') + '</span><input type="search" id="tool-search" placeholder="Search tools, e.g. “heic” or “merge”" aria-label="Search tools" autocomplete="off"></div>' +
        '<div class="chips" role="tablist">' + ['all'].concat(S.categories.map(x => x.id)).map(id => '<button class="chip' + (id === 'all' ? ' on' : '') + '" data-cat="' + id + '">' + (id === 'all' ? 'All' : esc(S.categories.find(x => x.id === id).name)) + '</button>').join('') + '</div>') +
      '</div></section><section class="wrap tools-list">' +
      cats.map(x => '<div class="tl-sec" data-sec="' + x.id + '">' + (c ? '' : '<h2 class="h-md"><span class="tile-icon sm c-' + x.id + '">' + icon(x.icon) + '</span>' + esc(x.name) + '</h2>') +
        '<div class="tool-grid">' + S.toolsIn(x.id).map(t => S.toolCard(t).replace('<a ', '<a data-search="' + esc((t.name + ' ' + t.short + ' ' + t.from + ' ' + t.to + ' ' + t.accept.join(' ')).toLowerCase()) + '" ')).join('') + '</div></div>').join('') +
      '<p class="empty-search muted" hidden>No tools match your search. Try a file type such as “pdf”, “png” or “docx”.</p></section>';
    if (c) return;
    const q = $('#tool-search'); let catSel = 'all';
    const apply = () => {
      const term = q.value.trim().toLowerCase(); let any = false;
      $$('.tl-sec', root).forEach(sec => {
        let vis = 0;
        $$('.tool-card', sec).forEach(a => { const ok = (!term || term.split(/\s+/).every(w => a.dataset.search.includes(w))); a.hidden = !ok; if (ok) vis++; });
        sec.hidden = !vis || (catSel !== 'all' && sec.dataset.sec !== catSel); if (!sec.hidden) any = true;
      });
      $('.empty-search', root).hidden = any;
    };
    q.addEventListener('input', apply);
    $('.chips', root).addEventListener('click', e => { const b = e.target.closest('[data-cat]'); if (!b) return; catSel = b.dataset.cat; $$('.chip', root).forEach(x => x.classList.toggle('on', x === b)); apply(); });
  };

  /* ================= COMPRESSION CENTRE ================= */
  S.pages.compress = function (root) {
    const L = S.pdf.levels;
    const imgTools = ['image-compressor', 'compress-jpg', 'compress-png', 'compress-webp'].map(S.toolById);
    root.innerHTML =
      '<section class="page-head"><div class="wrap"><nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Home</a>' + icon('arrow') + '<a href="#/tools">All tools</a>' + icon('arrow') + '<span aria-current="page">Compression centre</span></nav>' +
      '<h1>Compression centre</h1><p class="lead">Make images and PDFs smaller without guesswork. Every result shows the exact before and after size, and if a file can’t be made meaningfully smaller, we tell you and keep your original.</p></div></section>' +
      '<section class="wrap"><h2 class="h-md"><span class="tile-icon sm c-image">' + icon('image') + '</span>Image compression</h2><div class="tool-grid">' + imgTools.map(S.toolCard).join('') + '</div>' +
      '<div class="explain"><div><h3>JPG and WEBP</h3><p class="muted">Lossy compression with a quality slider. Around 70% usually looks identical on screen and is often 50–80% smaller.</p></div>' +
      '<div><h3>PNG</h3><p class="muted">Reduces the number of colours (quantisation). Excellent for screenshots, logos and graphics; photos are better saved as JPG or WEBP.</p></div>' +
      '<div><h3>Resize while compressing</h3><p class="muted">Limiting the longest side, for example to 1920 px, is the single biggest saving for phone photos.</p></div></div></section>' +
      '<section class="wrap" style="margin-top:56px"><h2 class="h-md"><span class="tile-icon sm c-pdf">' + icon('pdf') + '</span>PDF compression</h2><div class="tool-grid">' + S.toolCard(S.toolById('compress-pdf')) + '</div>' +
      '<div class="levels-table card"><table><thead><tr><th>Level</th><th>What it does</th><th>Text selectable</th><th>Best for</th></tr></thead><tbody>' +
      '<tr><td><b>' + L.basic.label + '</b></td><td>' + esc(L.basic.note) + '</td><td>Yes</td><td>Files that must stay identical</td></tr>' +
      '<tr><td><b>' + L.balanced.label + '</b></td><td>' + esc(L.balanced.note) + '</td><td>Yes</td><td>Reports, brochures, email attachments</td></tr>' +
      '<tr><td><b>' + L.strong.label + '</b></td><td>' + esc(L.strong.note) + '</td><td>Yes</td><td>Uploading to size-limited portals</td></tr>' +
      '<tr><td><b>' + L.maximum.label + '</b></td><td>' + esc(L.maximum.note) + '</td><td>No</td><td>Scans and photo-heavy files</td></tr>' +
      '</tbody></table></div>' +
      '<div class="note">' + icon('info') + '<p><b>Why doesn’t every PDF get smaller?</b> Most of a PDF’s size comes from images and embedded fonts. Text-only PDFs, files exported with “smallest size” settings, and files that were already compressed have little left to remove. In those cases MFV keeps your original and says so, rather than giving you a larger or damaged file.</p></div></section>';
  };

  /* ================= INFO PAGES ================= */
  const page = (root, title, lead, html, crumb) => {
    root.innerHTML = '<section class="page-head"><div class="wrap narrow"><nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Home</a>' + icon('arrow') + '<span aria-current="page">' + esc(crumb || title) + '</span></nav><h1>' + esc(title) + '</h1><p class="lead">' + lead + '</p></div></section><section class="wrap narrow prose">' + html + '</section>';
  };

  S.pages.about = root => page(root, 'About MFV', 'Miko File Converter is a free toolkit for converting, compressing and editing files, built to run entirely in your web browser.',
    '<div class="about-creator">' + S.portrait('sm') + '<p>Hi, I’m the creator of MFV. I built it because converting a file shouldn’t mean handing it to someone else’s server. Everything you do here stays on your device.</p></div>' +
    '<div class="stat-row"><div><b>' + S.tools.length + '</b><span>tools</span></div><div><b>0</b><span>files uploaded</span></div><div><b>0</b><span>accounts needed</span></div><div><b>100%</b><span>free</span></div></div>' +
    '<h2>Why we built it</h2><p>Converting a file shouldn’t mean handing it to a stranger’s server, creating an account, or waiting in a queue behind a paywall. Modern browsers are powerful enough to do this work themselves, so MFV lets them.</p>' +
    '<h2>How it works</h2><p>When you open a tool, your browser loads the small pieces of open-source code it needs, such as a PDF engine or an image encoder. Your files are then read and processed in memory on your own device. The results are created on your device and downloaded straight from it.</p>' +
    '<h2>What we believe</h2><ul><li><b>Honesty over hype.</b> When a conversion has limits, for example PDF to Word with complex layouts, we say so on the tool.</li><li><b>Privacy by architecture.</b> There is no server that could receive your files, so there is nothing to leak.</li><li><b>Free, without a catch.</b> No premium tier, no watermarks, no daily limits.</li></ul>' +
    '<h2>Open-source credits</h2><p>MFV stands on excellent open-source projects: pdf-lib, PDF.js, JSZip, Mammoth, docx-preview, html2canvas, heic2any, UPNG.js, pako and Tesseract.js. Thank you to their authors and contributors.</p>');

  S.pages.help = function (root) {
    const faqs = [
      ['Are my files uploaded anywhere?', 'No. Every tool runs inside your browser. Your files are read from your device, processed in memory and downloaded back to your device. You can even disconnect from the internet after a tool has loaded and it will keep working.'],
      ['How does Quick Transfer work?', 'Quick Transfer sends files directly from one of your devices to another over an encrypted WebRTC connection. Open Quick Transfer (or press “Transfer to another device” after a conversion), then scan the QR code, open the link or type the code on the other device. Both pages must stay open until the transfer finishes. A small connection service helps the two devices find each other, but your files never pass through or get stored on it.'],
      ['My transfer won’t connect.', 'Make sure the sending page is still open and the code has not expired (codes last ' + S.config.transfer.sessionMinutes + ' minutes). Some networks, such as office, school or hotel Wi-Fi and some mobile data plans, block direct device-to-device connections. Putting both devices on the same Wi-Fi network usually fixes it.'],
      ['Is MFV really free?', 'Yes. There are no paid plans, limits, watermarks or sign-ups.'],
      ['What is the maximum file size?', 'Limits depend on your device’s memory. To keep things responsive MFV accepts images up to ' + S.config.maxFileMB.image + ' MB, PDFs up to ' + S.config.maxFileMB.pdf + ' MB and documents up to ' + S.config.maxFileMB.doc + ' MB each. Phones and older computers may struggle with very large files; if a conversion fails, try fewer files at once or a lower quality setting.'],
      ['Can I convert several files at once?', 'Yes. Most tools accept multiple files. Add them all, adjust the settings once, and download each result or everything together as a ZIP.'],
      ['Why is my compressed PDF not much smaller?', 'PDFs that contain mostly text, or that were already optimised, have little to remove. MFV shows the exact saving and keeps your original if compression would not help. For scanned documents, the Maximum level gives the biggest saving.'],
      ['How accurate is PDF to Word?', 'Text, paragraphs and headings are rebuilt into an editable document. Complex layouts such as multi-column pages, tables and positioned graphics are simplified. Scanned pages have no text layer; turn on OCR to recognise their text, and proofread the result.'],
      ['Why is the text in my Word to PDF result not selectable?', 'To preserve the layout faithfully, each page is rendered exactly as laid out and saved as a high-resolution image. If you need selectable text, use “Save as PDF” in Word or another word processor.'],
      ['My HEIC photo will not convert.', 'Most iPhone photos work. Some HEIC variants, such as Live Photos, bursts or 10-bit HDR images, cannot be decoded in the browser. On iPhone you can set Settings → Camera → Formats → Most Compatible to save JPGs directly.'],
      ['Can you remove a password I don’t know?', 'No. Unlock PDF only removes a password you enter correctly. MFV does not crack or guess passwords.'],
      ['Which browsers are supported?', 'The latest versions of Chrome, Edge, Firefox and Safari on desktop and mobile. Creating WEBP images requires Chrome, Edge, Firefox or Safari 17 and later.']
    ];
    page(root, 'Help centre', 'Answers to common questions, and what to do when a conversion doesn’t go as planned.',
      '<h2>Getting started</h2><ol class="numbered"><li>Pick a tool from <a href="#/tools">All tools</a>, or drop a file on the homepage to get suggestions.</li><li>Add your files by dragging them in, clicking Browse files, or pasting.</li><li>Adjust the settings on the right. The defaults work well for most files.</li><li>Click the action button, wait for the progress bar, then preview and download.</li></ol>' +
      '<h2>Frequently asked questions</h2><div class="faq">' + faqs.map(([q, a]) => '<details><summary>' + esc(q) + icon('plus') + '</summary><p>' + esc(a) + '</p></details>').join('') + '</div>' +
      '<h2>Troubleshooting</h2><ul><li><b>“Could not load a processing component.”</b> Tools download their engine the first time you use them. Check your connection and try again.</li><li><b>“Could not be read” or “may be damaged”.</b> The file may be corrupted or have the wrong extension. Try opening it in another app and re-saving it.</li><li><b>Browser becomes slow.</b> Process fewer or smaller files at once, or lower the resolution setting.</li><li><b>Download doesn’t start.</b> Allow downloads for this site in your browser’s settings; on iPhone, look for the file in the Files app under Downloads.</li></ul>');
  };

  S.pages.privacy = root => page(root, 'Privacy policy', 'The short version: we never upload, see, store or share your files. They stay on your devices.',
    '<p class="muted sm">Last updated: 19 December 2026</p>' +
    '<h2>Your files</h2><p>All file processing on MFV happens locally in your web browser. Files you select are read into your device’s memory, converted there, and offered back to you as downloads. They are never transmitted to us or to any third party, and they are discarded when you close or leave the page.</p>' +
    '<h2>Quick Transfer</h2><p>If you choose to use Quick Transfer, your files are sent directly from your device to the device that opens your transfer link or code, over an encrypted WebRTC connection. They are not uploaded to or stored on any server. To let the two devices find each other, both browsers briefly connect to a connection (signalling) service, currently the free public PeerJS server, and to public STUN servers run by Google and Cloudflare. These services see the random transfer code, your IP address and technical connection details, but never your file names or contents. If a direct connection is impossible and a relay (TURN) server is configured, the encrypted data passes through it without being readable or stored. Transfer codes expire after ' + S.config.transfer.sessionMinutes + ' minutes, work for one transfer at a time, and the connection is closed as soon as the transfer finishes. Received files stay only in the receiving browser’s memory until you download them or leave the page. Anyone who has your code can receive the files while it is active, so share it only with people you trust.</p>' +
    '<h2>No accounts, no personal data</h2><p>MFV has no accounts, sign-up forms or payment features, so we do not collect names, email addresses or payment details.</p>' +
    '<h2>Code delivered by third parties</h2><p>To keep the site fast, the open-source processing engines are delivered by a public content delivery network (jsDelivr). When a tool loads, your browser requests that code, which means the CDN receives standard technical information such as your IP address and browser type, as it does for any website resource. It receives no file content. When you use text recognition (OCR) for the first time, the language model is downloaded the same way.</p>' +
    '<h2>Cookies and storage</h2><p>MFV does not set tracking cookies. Your browser may cache the processing engines to make later visits faster.</p>' +
    '<h2>Analytics</h2><p>This version of MFV contains no analytics or advertising scripts. If that ever changes, this policy will be updated first.</p>' +
    '<h2>Children</h2><p>MFV does not knowingly collect any information from anyone, including children.</p>' +
    '<h2>Changes</h2><p>We may update this policy. The date at the top shows when it last changed.</p>', 'Privacy policy');

  S.pages.terms = root => page(root, 'Terms of use', 'Simple terms for a simple, free service.',
    '<p class="muted sm">Last updated: 19 December 2026</p>' +
    '<h2>Using MFV</h2><p>MFV is free to use for personal and commercial purposes. You may use it to convert, compress and edit files that you own or have the right to process.</p>' +
    '<h2>Your responsibility</h2><p>You are responsible for the files you process and for complying with copyright and other laws. Do not use MFV to remove protection from documents you are not authorised to open.</p>' +
    '<h2>No warranty</h2><p>MFV is provided “as is”. Conversions are performed by your browser and may not be perfect, particularly for complex documents. Always keep your original files and check results before relying on them. To the extent permitted by law, we are not liable for any loss arising from use of the service.</p>' +
    '<h2>Availability</h2><p>We may change, add or remove tools at any time. Because processing happens in your browser, tool behaviour can vary between browsers and devices.</p>' +
    '<h2>Open-source software</h2><p>MFV uses open-source libraries that are subject to their own licences, including MIT, Apache 2.0 and BSD licences.</p>');

  S.pages.formats = function (root) {
    const rows = [
      ['PDF', 'JPG, PNG, WEBP, DOCX; merge, split, compress, rotate, reorder, protect, unlock, number, watermark'],
      ['JPG / JPEG', 'PNG, WEBP, PDF; compress, resize, rotate, OCR'],
      ['PNG', 'JPG, WEBP, PDF; compress, resize, rotate, OCR'],
      ['WEBP', 'JPG, PNG, PDF; compress, resize, rotate'],
      ['HEIC / HEIF', 'JPG, PNG, WEBP, PDF'],
      ['SVG', 'PNG, JPG, WEBP, PDF'],
      ['GIF', 'PNG, JPG, WEBP, PDF (first frame)'],
      ['BMP', 'PNG, JPG, WEBP, PDF'],
      ['DOCX', 'PDF; text, HTML or Markdown extraction'],
      ['RTF', 'PDF'], ['TXT', 'PDF'], ['HTML', 'PDF'], ['CSV / TSV', 'PDF table'],
      ['ZIP', 'Extract files; create from any files']
    ];
    page(root, 'Supported formats', 'Every format MFV can read, and what it can turn each one into.',
      '<div class="card table-card"><table class="stack"><thead><tr><th>Input format</th><th>Convert to / actions</th></tr></thead><tbody>' + rows.map(r => '<tr><td><b>' + r[0] + '</b></td><td>' + r[1] + '</td></tr>').join('') + '</tbody></table></div>' +
      '<h2>Not supported</h2><p>Legacy Microsoft Office formats (.doc, .xls, .ppt), spreadsheets to PDF (.xlsx), audio and video are not supported, because they cannot be converted reliably in the browser. Save Word documents as .docx and spreadsheets as .csv to use MFV.</p>', 'Supported formats');
  };

  S.pages.contact = function (root) {
    const email = S.config.contactEmail;
    page(root, 'Contact', 'Questions, ideas or a conversion that didn’t work? We’d like to hear from you.',
      (email ? '<div class="contact-card card">' + icon('mail') + '<div><h2 class="h-sm">Email us</h2><p><a href="mailto:' + esc(email) + '">' + esc(email) + '</a></p><p class="muted sm">We read every message and reply as soon as we can.</p></div></div>'
        : '<div class="note">' + icon('info') + '<p>A contact address hasn’t been set up for this copy of MFV yet. The site owner can add one in <code>js/core.js</code> (<code>contactEmail</code>).</p></div>') +
      '<h2>Before you write</h2><p>Many common questions are answered in the <a href="#/help">Help centre</a>. If a file fails to convert, please tell us the tool, your browser and device, and the error message. <b>Please don’t send us your files</b>: MFV is designed so that nobody but you ever has them.</p>');
  };

  S.pages.notFound = root => page(root, 'Page not found', 'That page doesn’t exist. It may have moved.', '<p><a class="btn btn-primary" href="#/tools">Browse all tools</a></p>', 'Not found');
})(window.MFV);
