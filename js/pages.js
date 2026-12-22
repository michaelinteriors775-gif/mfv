/* Pages: home, tool listings, compression centre and information pages. */
(function (S) {
  'use strict';
  const { $, $$, esc, icon } = S;

  /* Animated black-and-white portrait of the creator */
  S.portrait = (cls) => '<figure class="portrait ' + (cls || '') + '"><div class="pt-wrap"><div class="pt-frame"><img src="images/creator.jpg" alt="Portrait of the creator of Miko File Converter" loading="lazy" decoding="async">' +
    '<span class="pt-sweep" aria-hidden="true"></span><span class="pt-grain" aria-hidden="true"></span></div>' +
    '<span class="pt-ring" aria-hidden="true"></span></div><figcaption>Creator of MFV</figcaption></figure>';

  S.toolCard = t => '<a class="tool-card" href="#/tool/' + t.id + '"><span class="tc-flow">' + esc(t.from) + '<i>→</i>' + esc(t.to) + '</span>' +
    '<span class="tc-body"><span class="tc-name">' + esc(t.name) + '</span><span class="tc-desc">' + esc(t.short) + '</span></span>' +
    '<span class="tc-go">' + icon('arrow') + '</span></a>';

  const FORMATS = ['PDF', 'JPG', 'PNG', 'WEBP', 'HEIC', 'SVG', 'GIF', 'BMP', 'DOCX', 'RTF', 'TXT', 'HTML', 'CSV', 'ZIP'];
  const secHead = (n, title, lead, link) => '<header class="sec-head"><span class="idx"><b>' + n + '</b> /</span><div><h2 class="h-lg">' + title + '</h2>' + (lead ? '<p class="lead">' + lead + '</p>' : '') + '</div>' + (link || '<span></span>') + '</header>';

  /* ================= HOME ================= */
  S.pages = {};
  S.pages.home = function (root) {
    const cats = S.categories;
    root.innerHTML =
      '<section class="hero"><div class="wrap">' +
      '<div class="hero-top"><h1 class="display"><span class="ln"><span>Any file.</span></span><span class="ln"><span>Any format.</span></span><span class="ln"><span><em>Never uploaded.</em></span></span></h1>' +
      '<div class="hero-side"><p class="lead">MFV Convert changes, compresses and edits images, PDFs and documents inside your browser. Then MFV Transfer gets them to any device.</p>' +
      '<dl class="spec"><div><dt>Tools</dt><dd>' + S.tools.length + '</dd></div><div><dt>Formats</dt><dd>' + FORMATS.length + '</dd></div><div><dt>Uploaded</dt><dd class="acc">0 B</dd></div><div><dt>Price</dt><dd>Free</dd></div></dl></div></div>' +
      '<div class="ws" id="start"></div>' +
      '<p class="fmt-line"><span>Reads</span>' + FORMATS.map(f => '<b>' + f + '</b>').join('') + '</p>' +
      '</div></section>' +

      '<section class="sec tx-sec"><div class="wrap qt-home"><div><p class="tx-mark">' + icon('transfer') + 'MFV Transfer</p><h2 class="h-lg">Files on this screen. Now on that one.</h2>' +
      '<p class="lead">Pick files and show a QR code. Send them straight to a device next to you, or create a link that deletes itself. No account, no app.</p>' +
      '<div class="row-gap"><a class="btn btn-primary btn-lg" href="#/transfer">' + icon('send') + 'Send files</a><a class="btn btn-ghost btn-lg" href="#/transfer/receive">' + icon('receive') + 'Receive files</a></div></div>' +
      '<dl class="tx-cmp"><div><dt>Direct</dt><dd>Device to device over an encrypted connection. Never stored. Up to ' + S.config.transfer.maxTotalMB / 1024 + ' GB.</dd></div><div><dt>Shareable link</dt><dd>Send it by WhatsApp or email. Files sit in temporary storage and are deleted when the link expires.</dd></div><div><dt>Transfer code</dt><dd>Ten characters to type on any device, for when there is no camera to scan with.</dd></div></dl></div></section>' +

      '<section class="sec"><div class="wrap">' + secHead('01', 'The toolkit.', S.tools.length + ' tools in five groups. Each one works the same way: add files, adjust if you like, download.', '<a class="link" href="#/tools">Browse all tools' + icon('arrow') + '</a>') +
      '<div class="index">' + cats.map((c, i) => {
        const list = S.toolsIn(c.id);
        return '<div class="ix-row"><span class="ix-n">0' + (i + 1) + '</span><div class="ix-name"><h3>' + esc(c.name) + '</h3><p>' + list.length + ' tools</p></div>' +
          '<ul class="ix-tools">' + list.slice(0, 10).map(t => '<li><a href="#/tool/' + t.id + '">' + esc(t.name) + '</a></li>').join('') + (list.length > 10 ? '<li><a href="#/tools/' + c.id + '">+' + (list.length - 10) + ' more</a></li>' : '') + '</ul>' +
          '<a class="ix-go" href="#/tools/' + c.id + '" aria-label="All ' + esc(c.name) + ' tools">' + icon('arrow') + '</a></div>';
      }).join('') + '</div></div></section>' +

      '<section class="sec" id="how"><div class="wrap">' + secHead('02', 'How it works.', 'Your browser is the converter. MFV loads the right open-source engine, runs it on your device and hands you the result.') +
      '<ol class="proc">' +
      '<li><span class="proc-n">1</span><h3>Choose a file</h3><p>Drop, browse or paste. Add several at once to convert a whole batch.</p><code>File → memory</code></li>' +
      '<li><span class="proc-n">2</span><h3>Pick the output</h3><p>Choose a format. Defaults are tuned for quality; every tool page lets you fine-tune.</p><code>Engine → your CPU</code></li>' +
      '<li><span class="proc-n">3</span><h3>Download</h3><p>Preview, download one by one or as a ZIP, or send it to your phone.</p><code>Result → your disk</code></li></ol>' +
      '<div class="pipe" aria-hidden="true"><span class="node">report.pdf</span><span class="wire"></span><span class="node eng">Browser engine<small>pdf.js · pdf-lib · canvas · tesseract</small></span><span class="wire"></span><span class="node">report.docx</span></div>' +
      '</div></section>' +

      '<section class="sec dark"><div class="wrap pv-grid"><div><span class="eyebrow">03 / Privacy</span><h2 class="h-lg">Converting uploads<br><em>0 bytes of your files.</em></h2>' +
      '<p class="lead">Your browser downloads the conversion engines as code. Your files are read, converted and saved inside the tab, then forgotten when you close it. Files only leave your device when you choose to send them with MFV Transfer.</p>' +
      '<p style="margin-top:28px"><a class="link" href="#/privacy">Read the privacy policy' + icon('arrow') + '</a></p></div>' +
      '<div class="netlog" aria-label="Example of network activity during a conversion"><header><span>Network log · PDF to Word</span><span>Illustration</span></header><ol>' +
      '<li><span class="v">GET</span><span class="u">cdn.jsdelivr.net/npm/pdfjs-dist</span><span class="s">code</span></li>' +
      '<li><span class="v">GET</span><span class="u">cdn.jsdelivr.net/npm/jszip</span><span class="s">code</span></li>' +
      '<li class="no"><span class="v">POST</span><span class="u">contract-final.pdf → any server</span><span class="s">never</span></li>' +
      '<li><span class="v">LOCAL</span><span class="u">contract-final.docx → Downloads</span><span class="s">saved</span></li>' +
      '</ol><footer>Engines are open-source code delivered by a public CDN. Converting never sends your file.</footer></div></div></section>' +

      '<section class="sec"><div class="wrap creator">' + S.portrait() +
      '<div><span class="eyebrow">04 / The maker</span><h2 class="h-lg">Built by one person who was tired of uploading files to strangers.</h2>' +
      '<p class="lead">MFV started with a simple idea: converting a file should be fast, free and private. So every conversion runs on your own device, with no account needed.</p>' +
      '<a class="link" href="#/about">Read the story' + icon('arrow') + '</a></div></div></section>' +

      '<section class="cta-big"><div class="wrap"><h2 class="display">Drop a file.<br><em>Get it back.</em></h2><a class="btn btn-primary btn-lg" href="#/" data-start>' + icon('upload') + 'Start converting</a></div></section>';

    S.workspace($('#start', root));
    $('[data-start]', root).addEventListener('click', e => {
      e.preventDefault(); $('#start').scrollIntoView({ behavior: 'smooth', block: 'center' });
      const dz = $('.hero-dz', root); setTimeout(() => dz && !dz.hidden && dz.focus({ preventScroll: true }), 450);
    });
  };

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
    const imgTools = ['image-compressor', 'compress-jpg', 'compress-png', 'compress-webp'].map(S.toolById).filter(t => !t.off);
    root.innerHTML =
      '<section class="page-head"><div class="wrap"><nav class="crumbs" aria-label="Breadcrumb"><a href="#/">Home</a>' + icon('arrow') + '<a href="#/tools">All tools</a>' + icon('arrow') + '<span aria-current="page">Compression centre</span></nav>' +
      '<h1>Compression centre</h1><p class="lead">Make images and PDFs smaller without guesswork. Every result shows the exact before and after size, and if a file can’t be made meaningfully smaller, we tell you and keep your original.</p></div></section>' +
      '<section class="wrap"><h2 class="h-md"><span class="tile-icon sm c-image">' + icon('image') + '</span>Image compression</h2><div class="tool-grid">' + imgTools.map(S.toolCard).join('') + '</div>' +
      '<div class="explain"><div><h3>JPG and WEBP</h3><p class="muted">Lossy compression with a quality slider. Around 70% usually looks identical on screen and is often 50–80% smaller.</p></div>' +
      '<div><h3>PNG</h3><p class="muted">Reduces the number of colours (quantisation). Excellent for screenshots, logos and graphics; photos are better saved as JPG or WEBP.</p></div>' +
      '<div><h3>Resize while compressing</h3><p class="muted">Limiting the longest side, for example to 1920 px, is the single biggest saving for phone photos.</p></div></div></section>' +
      '<section class="wrap" style="margin-top:56px"><h2 class="h-md"><span class="tile-icon sm c-pdf">' + icon('pdf') + '</span>PDF compression</h2><div class="tool-grid">' + [S.toolById('compress-pdf')].filter(t => !t.off).map(S.toolCard).join('') + '</div>' +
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
    '<div class="about-creator">' + S.portrait('sm') + '<p>Hi, I’m the creator of MFV. I built it because converting a file shouldn’t mean handing it to someone else’s server. Conversions stay on your device.</p></div>' +
    '<div class="stat-row"><div><b>' + S.tools.length + '</b><span>tools</span></div><div><b>0</b><span>uploads to convert</span></div><div><b>0</b><span>accounts needed</span></div><div><b>100%</b><span>free</span></div></div>' +
    '<h2>Why we built it</h2><p>Converting a file shouldn’t mean handing it to a stranger’s server, creating an account, or waiting in a queue behind a paywall. Modern browsers are powerful enough to do this work themselves, so MFV lets them.</p>' +
    '<h2>How it works</h2><p>When you open a tool, your browser loads the small pieces of open-source code it needs, such as a PDF engine or an image encoder. Your files are then read and processed in memory on your own device. The results are created on your device and downloaded straight from it.</p>' +
    '<h2>What we believe</h2><ul><li><b>Honesty over hype.</b> When a conversion has limits, for example PDF to Word with complex layouts, we say so on the tool.</li><li><b>Privacy by architecture.</b> Converting happens on your device, so no server receives those files. When you share a cloud link, files are stored only until it expires.</li><li><b>Free, without a catch.</b> No premium tier, no watermarks, no daily limits.</li></ul>' +
    '<h2>Open-source credits</h2><p>MFV stands on excellent open-source projects: pdf-lib, PDF.js, JSZip, Mammoth, docx-preview, html2canvas, heic-to (libheif), UPNG.js, pako and Tesseract.js. Thank you to their authors and contributors.</p>');

  S.pages.help = function (root) {
    const faqs = [
      ['Are my files uploaded anywhere?', 'Not when you convert. Every conversion tool runs inside your browser: files are read from your device, processed in memory and downloaded back to it. Files are uploaded only if you choose “Shareable link” in MFV Transfer.'],
      ['How does MFV Transfer work?', 'Pick your files and choose one of two methods. “Direct to a device” sends them straight to the other device over an encrypted WebRTC connection; both pages must stay open and nothing is stored. “Shareable link” uploads them to temporary cloud storage and gives you a link, a QR code and a code that work until they expire, even if you close the page.'],
      ['Which method should I pick?', 'Use direct when the other device is online now, or when files are large. Use a link when the other person will download later, or when the devices won’t connect directly.'],
      ['How do I delete a link early?', 'Open MFV Transfer → My links in the browser you created it with, and press Delete. The link stops working and the files are deleted straight away.'],
      ['Is MFV Transfer end-to-end encrypted?', 'Direct transfers are encrypted between the two devices by WebRTC. Shareable links are encrypted while uploading and downloading (HTTPS), but they are not end-to-end encrypted: the storage provider holds the files until they expire. Don’t use links for highly sensitive files.'],
      ['My transfer won’t connect.', 'Make sure the sending page is still open and the code has not expired (codes last ' + S.config.transfer.sessionMinutes + ' minutes). Some networks, such as office, school or hotel Wi-Fi and some mobile data plans, block direct connections. Put both devices on the same Wi-Fi, or press “Send as a link instead” on the sending device.'],
      ['Is MFV really free?', 'Yes. There are no paid plans or watermarks, and you don’t need an account. Cloud links have size and hourly limits so the service can stay free.'],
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

  /* The policy and terms describe accounts only while accounts are switched on, so they are always true of the site being read. */
  const accountsOn = () => !!(S.platform.supabaseUrl && S.platform.supabaseKey);

  S.pages.privacy = root => {
    const on = accountsOn(), P = S.platform;
    page(root, 'Privacy policy', 'The short version: converting never uploads your files. Transfers send them only where you choose, and cloud links are deleted when they expire.' + (on ? ' An account is optional, and never holds your files.' : ''),
      '<p class="muted sm">Last updated: 22 December 2026</p>' +
      '<h2>MFV Convert</h2><p>All file conversion on MFV happens locally in your web browser. Files you select are read into your device’s memory, converted there, and offered back to you as downloads. We never receive them, and they are discarded when you close or leave the page. One thing to know: if a web page or document you convert links to pictures on other websites, your browser fetches those pictures from there, as it would when opening the file.</p>' +
      '<h2>MFV Transfer: shareable links</h2><p>If you choose “Shareable link”, your files are uploaded over HTTPS to temporary storage run by Cloudflare (R2). The file names, sizes, expiry time and a scrambled form of the transfer code are kept in a database run by Supabase. The link stops working at the time you chose, and a cleanup that runs every few minutes then deletes the files and forgets their names' + (on ? ', unless you are signed in and chose to save file names' : '') + '. A record of the size and dates is kept for 90 days. You can delete the files sooner from My links. Files are not end-to-end encrypted, so the storage provider technically holds readable copies until deletion. Anyone with the link or code can download the files while it is active. Your browser remembers the links you created' + (on ? '. If you were signed in, they are also listed in your account' : ', on your device only') + '.</p>' +
      '<h2>MFV Transfer: direct</h2><p>If you choose “Direct to a device”, your files are sent directly from your device to the device that opens your transfer link or code, over an encrypted WebRTC connection. They are not uploaded to or stored on any server. To let the two devices find each other, both browsers briefly connect to a connection (signalling) service, currently the free public PeerJS server, and to public STUN servers run by Google and Cloudflare. These services see the random transfer code, your IP address and technical connection details, but never your file names or contents. If a direct connection is impossible and a relay (TURN) server is configured, the encrypted data passes through it without being readable or stored. Transfer codes expire after ' + S.config.transfer.sessionMinutes + ' minutes, work for one transfer at a time, and the connection is closed as soon as the transfer finishes. Received files stay only in the receiving browser’s memory until you download them or leave the page. Anyone who has your code can receive the files while it is active, so share it only with people you trust.</p>' +
      (on ?
        '<h2>Accounts</h2><p>You can use every tool without an account. If you create one, we keep:</p><ul>' +
        '<li><b>Your details:</b> name, email address, a small profile picture if you add one, settings, when you accepted the terms, and a protected form of your password that nobody can read back.' + (P.google ? ' If you continue with Google, Google gives us your name, email address and the address of your profile picture instead of a password.' : '') + '</li>' +
        '<li><b>Conversion history:</b> the tool used, the number and size of files, and the date. It never holds your files. File names are left out unless you turn them on.</li>' +
        '<li><b>Transfers:</b> the method, size, dates, status and number of downloads.</li>' +
        '<li><b>Account activity:</b> when you signed in and changed your password, email or other security settings. Our sign-in provider also records the IP address and browser used to sign in, and we show you the browser in your list of signed-in devices.</li>' +
        '<li><b>Messages:</b> notifications, and anything you write to support.</li></ul>' +
        '<p>We use this to run your account, keep it secure, answer you and prevent abuse. We don’t sell it or use it for advertising. MFV has no payment features, so we never ask for card details.</p>' +
        '<h2>Your choices</h2><p>Under <a href="#/account/privacy">Privacy</a> in your account you can turn history off, choose whether file names are saved, and download your data. You can clear your history on the Conversions page. Announcement emails are off unless you turn them on, and each one has an unsubscribe link. You can delete your account under <a href="#/account/security">Security</a>.</p>' +
        '<h2>What our staff can see</h2><p>Support staff and administrators can see your email address, display name, account status, joining and sign-in dates, whether two-step sign-in is on, recent account activity, how many conversions, transfers and support requests you have, the size and status of transfers, and what you write to support. The staff app never shows them your profile picture, files, file names, passwords or which tools you used. Opening an account’s record is logged, and so is every change they make. Staff with the analyst role see totals only. If staff suspend or close your account, we email you the reason.</p>' +
        '<h2>How long we keep it</h2><ul><li>Account activity, notifications and records of ended transfers: 90 days.</li><li>Conversion history and security records: 12 months.</li><li>Records of emails we sent or tried to send: 30 days.</li><li>Your details and support messages: until you delete your account.</li><li>The log of staff actions: 24 months.</li></ul>' +
        '<p>Deleting your account removes your details, history, transfers and support requests straight away. Your profile picture and any files still shared are deleted soon after. The staff log keeps its entries, which can include your account’s ID number and the reason for an action. Security records are kept without a link to you. Our providers may hold backup copies for a short time.</p>'
        : '<h2>No accounts, no personal data</h2><p>MFV has no accounts, sign-up forms or payment features, so we do not collect names, email addresses or payment details.</p>') +
      '<h2>Services we rely on</h2><ul><li><b>Vercel</b> hosts the site and keeps standard technical logs.</li><li><b>jsDelivr</b> delivers the open-source processing engines, including the text recognition (OCR) language model, the first time a tool needs them.</li><li><b>Google Fonts</b> delivers the typefaces.</li><li><b>Supabase</b> runs the database' + (on ? ' and sign-in' : ' for cloud links') + ', and <b>Cloudflare</b> stores files shared by link.' + (on && P.turnstileKey ? ' Cloudflare Turnstile also checks that sign-ups come from people.' : '') + '</li>' + (on ? '<li><b>Resend</b> delivers our emails, so it handles your email address and the text of the email.</li>' : '') + (on && P.google ? '<li><b>Google</b> handles sign-in, if you choose it.</li>' : '') + '</ul>' +
      '<p>Like any website you visit, these services receive your IP address and browser type when your browser contacts them. None of them receives the files you convert. They may process data in other countries.</p>' +
      '<h2>Limits and abuse prevention</h2><p>To stop misuse of cloud links and usage counters, the server turns your IP address into a scrambled value and counts requests against it. That value is deleted automatically, within about a day.</p>' +
      '<h2>Cookies and storage</h2><p>MFV does not set tracking cookies. Your browser stores the list of links you created' + (on ? ' and, if you sign in, what keeps you signed in. Signing out removes the sign-in. It also remembers which features are switched on' : '') + '. It may also cache the processing engines to make later visits faster.</p>' +
      '<h2>Analytics</h2><p>MFV has no advertising or third-party analytics scripts. It keeps simple totals, such as how many times each tool was used and how much data was transferred. These totals contain no file names, no file contents and nothing that identifies you.</p>' +
      '<h2>Children</h2><p>' + (on ? 'Accounts are for people aged 13 or over, or older where local law requires it. If you think a younger child has made one, tell us and we will delete it.' : 'MFV does not knowingly collect any information from anyone, including children.') + '</p>' +
      '<h2>Questions and changes</h2><p>To ask about your data' + (on ? ', or to have it corrected or deleted,' : '') + ' use the <a href="#/contact">contact page</a>. We may update this policy. The date at the top shows when it last changed.</p>', 'Privacy policy');
  };

  S.pages.terms = root => page(root, 'Terms of use', 'Simple terms for a simple, free service.',
    '<p class="muted sm">Last updated: 22 December 2026</p>' +
    '<h2>Using MFV</h2><p>MFV is free to use for personal and commercial purposes. You may use it to convert, compress and edit files that you own or have the right to process.</p>' +
    '<h2>Your responsibility</h2><p>You are responsible for the files you process and for complying with copyright and other laws. Do not use MFV to remove protection from documents you are not authorised to open. Do not use MFV Transfer to share illegal content, malware, or files you have no right to share. Do not try to break, overload or get around the limits of the service. Cloud links may be removed at any time, and are not a backup.</p>' +
    (accountsOn() ? '<h2>Accounts</h2><p>An account is optional. To have one you must be at least 13, or older where local law requires it, and use an email address that belongs to you. Keep your password private, and tell us if you think someone else has used your account. We may suspend or close an account that breaks these terms or puts the service or other people at risk. We will email you the reason, and you can ask us to look again through the <a href="#/contact">contact page</a>. You can delete your account at any time. The <a href="#/privacy">privacy policy</a> explains what an account stores.</p>' : '') +
    '<h2>No warranty</h2><p>MFV is provided “as is”. Conversions are performed by your browser and may not be perfect, particularly for complex documents. Always keep your original files and check results before relying on them. To the extent permitted by law, we are not liable for any loss arising from use of the service.</p>' +
    '<h2>Availability</h2><p>We may change, add or remove tools at any time. Because processing happens in your browser, tool behaviour can vary between browsers and devices.</p>' +
    '<h2>Changes</h2><p>We may update these terms. The date at the top shows when they last changed.</p>' +
    '<h2>Open-source software</h2><p>MFV uses open-source libraries that are subject to their own licences, including MIT, Apache 2.0, BSD and LGPL licences.</p>');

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
    ].filter(r => !r[0].toLowerCase().split(' / ').every(S.controls.typeOff));
    page(root, 'Supported formats', 'Every format MFV can read, and what it can turn each one into.',
      '<div class="card table-card"><table class="stack"><thead><tr><th>Input format</th><th>Convert to / actions</th></tr></thead><tbody>' + rows.map(r => '<tr><td><b>' + r[0] + '</b></td><td>' + r[1] + '</td></tr>').join('') + '</tbody></table></div>' +
      '<h2>Not supported</h2><p>Legacy Microsoft Office formats (.doc, .xls, .ppt), spreadsheets to PDF (.xlsx), audio and video are not supported, because they cannot be converted reliably in the browser. Save Word documents as .docx and spreadsheets as .csv to use MFV.</p>', 'Supported formats');
  };

  S.pages.contact = function (root) {
    const email = S.config.contactEmail;
    page(root, 'Contact', 'Questions, ideas or a conversion that didn’t work? We’d like to hear from you.',
      (email ? '<div class="contact-card card">' + icon('mail') + '<div><h2 class="h-sm">Email us</h2><p><a href="mailto:' + esc(email) + '">' + esc(email) + '</a></p><p class="muted sm">We read every message and reply as soon as we can.</p></div></div>'
        : '<div class="note">' + icon('info') + '<p>A contact address hasn’t been set up for this copy of MFV yet. The site owner can add one in <code>js/core.js</code> (<code>contactEmail</code>).</p></div>') +
      '<h2>Before you write</h2><p>Many common questions are answered in the <a href="#/help">Help centre</a>. If a file fails to convert, please tell us the tool, your browser and device, and the error message. <b>Please don’t send us your files.</b></p>');
  };

  /* Opened from the link in an announcement email. Needs a click, because mail scanners open links by themselves. */
  S.pages.unsubscribe = function (root, user, token) {
    const P = S.platform;
    if (!P.supabaseUrl || !P.supabaseKey || !user || !token) return S.pages.notFound(root);
    page(root, 'Unsubscribe', 'Stop getting emails about new MFV features. You will still get emails about your account and security.', '<p><button class="btn btn-primary" data-unsub>Unsubscribe</button></p><p class="lead" role="status" data-out></p>');
    const b = root.querySelector('[data-unsub]'), out = root.querySelector('[data-out]');
    b.onclick = async () => {
      b.disabled = true; out.textContent = '';
      try {
        const r = await fetch(P.supabaseUrl + '/functions/v1/unsubscribe?' + new URLSearchParams({ u: user, t: token }), { method: 'POST', headers: { apikey: P.supabaseKey } }), j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
        b.remove(); out.textContent = 'Done. You won’t get announcement emails any more.';
      } catch (e) { b.disabled = false; out.textContent = e instanceof TypeError ? 'Could not reach MFV. Check your connection and try again.' : e.message; }
    };
  };

  S.pages.notFound = root => page(root, 'Page not found', 'That page doesn’t exist. It may have moved.', '<p><a class="btn btn-primary" href="#/tools">Browse all tools</a></p>', 'Not found');
})(window.MFV);
