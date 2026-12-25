/* MFV accounts: session handling. The Supabase library loads only for people who sign in. */
(function (S) {
  'use strict';
  const P = S.platform, KEY = 'mfv.auth';
  const A = S.auth = { on: !!(P.supabaseUrl && P.supabaseKey), user: null, needsCode: false, arrival: null };

  /* Email links and Google both return to the site root with details in the address. Take them, then clean the address.
     Supabase's own link pages can put an error or a message after the # instead. */
  if (A.on) {
    const q = new URLSearchParams(/^#(error|message)=/.test(location.hash) ? location.hash.slice(1) : location.search);
    if (q.get('token_hash') && q.get('type')) A.arrival = { hash: q.get('token_hash'), type: q.get('type') };
    else if (q.get('code')) A.arrival = { code: q.get('code') };
    else if (q.get('error_description')) A.arrival = { error: q.get('error_description').slice(0, 200), errorCode: q.get('error_code') };
    else if (q.get('message') && !location.hash.startsWith('#/')) A.arrival = { half: true }; // first of the two links that change an email
    if (A.arrival) history.replaceState(null, '', location.pathname + '#/confirm');
  }

  /* "Keep me signed in" decides where the session lives: this browser, or only this tab. */
  const box = n => { try { return window[n]; } catch (e) { return null; } }; // some browsers block storage
  const keep = { local: box('localStorage'), tab: box('sessionStorage') };
  A.remember = on => { try { if (on) keep.tab.removeItem(KEY + '.tab'); else keep.tab.setItem(KEY + '.tab', '1'); } catch (e) { /* storage blocked */ } };
  const store = {
    getItem: k => { try { return keep.tab.getItem(k) || keep.local.getItem(k); } catch (e) { return null; } },
    // The one-time proof for an email link always goes to this browser: the link opens in a new tab.
    setItem: (k, v) => { try { const t = !k.includes('code-verifier') && keep.tab.getItem(KEY + '.tab'); (t ? keep.tab : keep.local).setItem(k, v); (t ? keep.local : keep.tab).removeItem(k); } catch (e) { /* signed in until the page closes */ } },
    removeItem: k => { try { keep.tab.removeItem(k); keep.local.removeItem(k); } catch (e) { /* nothing was stored */ } }
  };

  let client = null;
  A.client = () => client || (client = S.lib('supabase').then(lib => {
    const c = lib.createClient(P.supabaseUrl, P.supabaseKey, { auth: { flowType: 'pkce', storageKey: KEY, storage: store, detectSessionInUrl: false } });
    c.auth.onAuthStateChange((ev, s) => { A.user = s ? s.user : null; if (!s) { A.needsCode = false; S.dash.forget(); } A.paint(); });
    return c;
  }).catch(e => { client = null; throw e; }));

  const OTHER = 'This link only works in the browser you started in. If you were confirming your email, that part is done and you can sign in.';
  const MSG = {
    invalid_credentials: 'That email and password don’t match.', email_not_confirmed: 'Confirm your email first. Check your inbox for our link.',
    weak_password: 'That password is too easy to guess. Try a longer one.', same_password: 'Choose a password you haven’t used here before.',
    over_email_send_rate_limit: 'Too many emails were sent. Wait a while, then try again.', over_request_rate_limit: 'Too many attempts. Wait a few minutes, then try again.',
    captcha_failed: 'The security check didn’t pass. Please try again.', signup_disabled: 'New accounts are paused at the moment.',
    otp_expired: 'This link has expired or was already used. Ask for a new one.', flow_state_not_found: 'That sign-in took too long. Please try again.', bad_code_verifier: OTHER, pkce_code_verifier_not_found: OTHER,
    mfa_verification_failed: 'That code isn’t right. Check your app and try the newest code.', mfa_challenge_expired: 'That code took too long. Try the newest one.',
    current_password_invalid: 'Your current password isn’t right.', current_password_mismatch: 'Your current password isn’t right.', email_exists: 'That email can’t be used.', session_not_found: 'Please sign in again.'
  };
  A.explain = e => MSG[e && e.code] || (e && e.name === 'AuthRetryableFetchError' ? 'Could not reach the account service. Check your connection and try again.' : (e && e.message) || 'Something went wrong. Please try again.');
  /* Supabase returns errors instead of throwing them. */
  A.do = async fn => { const c = await A.client(); const r = await fn(c.auth, c); if (r && r.error) throw r.error; return r ? r.data : null; };

  /* Loads the session, and works out whether a two-step code is still due. */
  A.refresh = async function () {
    const d = await A.do(a => a.getSession());
    A.user = d.session ? d.session.user : null; A.needsCode = false;
    if (A.user) { const l = await A.do(a => a.mfa.getAuthenticatorAssuranceLevel()); A.needsCode = l.nextLevel === 'aal2' && l.currentLevel !== 'aal2'; }
    A.paint();
    return A.user;
  };
  A.verifyCode = async function (code) {
    const f = await A.do(a => a.mfa.listFactors());
    if (!f.totp.length) throw new Error('No authenticator app is set up.');
    await A.do(a => a.mfa.challengeAndVerify({ factorId: f.totp[0].id, code: code.replace(/\D/g, '') }));
    await A.refresh();
  };
  /* Finishes an email or Google link. A failed request for another email drops the library's main proof but leaves the earlier link's own copy, so try those too. */
  A.exchange = async function (code) {
    let kept = []; try { kept = JSON.parse(store.getItem(KEY + '-flows-code-verifier')) || []; } catch (e) { /* nothing kept */ }
    let last;
    for (const flowId of [null].concat(kept.reverse())) {
      try { return await A.do(a => a.exchangeCodeForSession(code, flowId ? { flowId } : undefined)); }
      catch (e) { last = e; if (e.code !== 'pkce_code_verifier_not_found' && e.code !== 'bad_code_verifier') throw e; }
    }
    throw last;
  };
  A.signOut = async scope => { try { await A.do(a => a.signOut({ scope: scope || 'local' })); } finally { if (scope !== 'others') { A.user = null; A.needsCode = false; A.paint(); } } };
  /* The current session's token, renewed if needed. Null for guests and before the two-step code. */
  A.token = async () => { if (!A.on || !A.user || A.needsCode) return null; const d = await A.do(a => a.getSession()); return d.session ? d.session.access_token : null; };
  /* Calls our own account function with the current session. */
  A.server = async function (body) {
    const d = await A.do(a => a.getSession()); if (!d.session) throw new Error('Please sign in again.');
    let r; try { r = await fetch(P.supabaseUrl + '/functions/v1/account', { method: 'POST', headers: { 'content-type': 'application/json', apikey: P.supabaseKey, authorization: 'Bearer ' + d.session.access_token }, body: JSON.stringify(body) }); }
    catch (e) { throw new Error('Could not reach the account service. Check your connection and try again.'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'Something went wrong. Please try again.'), { code: j.code });
    return j;
  };

  A.paint = function () {
    S.$$('[data-acct]').forEach(l => {
      l.hidden = !A.on; const inn = A.user && !A.needsCode;
      l.href = inn ? '#/account' : '#/signin'; l.textContent = inn ? 'Account' + (A.unread ? ' (' + A.unread + ')' : '') : 'Sign in';
    });
  };
  A.start = function () {
    A.paint();
    const saved = store.getItem(KEY);
    if (A.on && saved && !A.arrival) A.refresh().then(() => S.dash.watch()).catch(() => { /* offline: pages ask again when opened */ });
  };
})(window.MFV);
