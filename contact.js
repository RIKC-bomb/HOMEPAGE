// Contact form: sends {email, message, product:'web', lang} to key.bomb.co.jp/v1/contact and shows the answer.
// The contract: Command/Sales/FEEDBACK-API.md (keymail 2.12). Strings come from i18n.js (ct_* keys) through
// window.I18N.t; before i18n.js has run, the page's own text (ja on /, en on /en/) is used.
// Nothing here may throw out of a handler: every handler is wrapped, a failed send keeps the text and shows the address.
(function () {
  var form = document.getElementById('contact-form');
  if (!form) return;
  var email = document.getElementById('cf-email');
  var msg = document.getElementById('cf-message');
  var send = document.getElementById('cf-send');
  var status = document.getElementById('cf-status');
  var emailErr = document.getElementById('cf-email-err');
  var msgErr = document.getElementById('cf-message-err');
  if (!email || !msg || !send || !status || !emailErr || !msgErr) return;

  var ENDPOINT = 'https://key.bomb.co.jp/v1/contact';
  // 15 s: FEEDBACK-API.md "Never block the UI ... with a 15 s timeout (the same as _kit/src/Licence.cs:854)"
  var TIMEOUT_MS = 15000;
  // 254 characters and 4000 characters: the server's limits, FEEDBACK-API.md field table and keymail
  // src/news.js EMAIL_MAX = 254 / src/contact.js MESSAGE_MAX = 4000
  var EMAIL_MAX = 254, MESSAGE_MAX = 4000;
  var STORE_KEY = 'contactEmail';
  // the site's contact address, assembled the same way as the inline script in index.html (never plain in the HTML)
  var ADDR = atob('Y29udGFjdA==') + '@' + atob('Ym9tYi5jby5qcA==');

  // English and Japanese fallbacks, used only if i18n.js has not run (the same text as i18n.js DICT.en / DICT.ja)
  var FALLBACK = {
    en: { ct_send: 'Send', ct_sending: 'Sending…',
      ct_sent: 'Sent. A confirmation is on its way to {email}. If it does not arrive in a few minutes, please check the address.',
      ct_bad_email: 'Please check the email address.', ct_bad_message: 'Please write a message (up to 4000 characters).',
      ct_fail: 'It could not be sent. Your text is still here; please email it to:', ct_copy: 'Copy', ct_copied: 'Copied' },
    ja: { ct_send: '送る', ct_sending: '送っています…',
      ct_sent: '送りました。確認のメールを {email} にお送りしました。数分たっても届かないときは、アドレスをお確かめください。',
      ct_bad_email: 'メールアドレスを確かめてください。', ct_bad_message: 'メッセージを書いてください（4000字まで）。',
      ct_fail: '送れませんでした。書いた文はそのまま残っています。お手数ですが、こちらへメールでお送りください：',
      ct_copy: 'コピー', ct_copied: 'コピーしました' }
  };
  function t(k) {
    try { if (window.I18N && typeof window.I18N.t === 'function') { var v = window.I18N.t(k); if (v != null) return String(v); } } catch (e) {}
    var fb = (document.documentElement.lang || '').indexOf('ja') === 0 ? FALLBACK.ja : FALLBACK.en;
    return fb[k] || FALLBACK.en[k] || '';
  }
  function pageLang() { return (document.documentElement.lang || 'en').slice(0, 40); }

  // state: idle | sending | sent | fail | email | message ; sentTo = the address the confirmation goes to
  var state = 'idle', sentTo = '', copied = false, copyTimer = null, busy = false;

  function setError(field, box, on, key) {
    if (on) { box.textContent = t(key); box.hidden = false; field.setAttribute('aria-invalid', 'true'); }
    else { box.textContent = ''; box.hidden = true; field.removeAttribute('aria-invalid'); }
  }

  // the sent line with the address in its own isolated span; the placeholder is any {…} so that a transliterated
  // {email} (egy/phn/got/uga) is still found
  function sentLine(p) {
    var parts = t('ct_sent').split(/\{[^{}]*\}/);
    p.appendChild(document.createTextNode(parts[0] || ''));
    var b = document.createElement('bdi'); b.className = 'cf-addr'; b.textContent = sentTo; p.appendChild(b);
    p.appendChild(document.createTextNode(parts.slice(1).join(' ')));
  }

  function failBlock() {
    var frag = document.createDocumentFragment();
    var p = document.createElement('p'); p.className = 'cf-msg cf-msg-fail'; p.textContent = t('ct_fail');
    frag.appendChild(p);
    var row = document.createElement('p'); row.className = 'cf-fallback';
    var a = document.createElement('a'); a.className = 'cf-fallback-mail'; a.href = 'mailto:' + ADDR; a.textContent = ADDR;
    a.setAttribute('dir', 'ltr');
    var c = document.createElement('button'); c.type = 'button'; c.className = 'cf-copy';
    c.textContent = copied ? t('ct_copied') : t('ct_copy');
    c.addEventListener('click', onCopy);
    row.appendChild(a); row.appendChild(document.createTextNode(' ')); row.appendChild(c);
    frag.appendChild(row);
    return frag;
  }

  function render() {
    // aria-disabled rather than disabled: a disabled button drops keyboard focus to <body> mid-send; a second press
    // while sending is ignored by `busy` in submit()
    if (state === 'sending') send.setAttribute('aria-disabled', 'true'); else send.removeAttribute('aria-disabled');
    send.textContent = state === 'sending' ? t('ct_sending') : t('ct_send');
    form.setAttribute('aria-busy', state === 'sending' ? 'true' : 'false');
    setError(email, emailErr, state === 'email', 'ct_bad_email');
    setError(msg, msgErr, state === 'message', 'ct_bad_message');
    while (status.firstChild) status.removeChild(status.firstChild);
    status.className = 'cf-status' + (state === 'sent' ? ' is-sent' : state === 'fail' ? ' is-fail' : '');
    if (state === 'sent') { var p = document.createElement('p'); p.className = 'cf-msg'; sentLine(p); status.appendChild(p); }
    else if (state === 'fail') status.appendChild(failBlock());
  }
  function safeRender() { try { render(); } catch (e) {} }

  function onCopy() {
    try {
      var done = function () { copied = true; safeRender(); focusCopy();
        clearTimeout(copyTimer); copyTimer = setTimeout(function () { copied = false; safeRender(); }, 2000); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(ADDR).then(done, function () { if (legacyCopy()) done(); });
      } else if (legacyCopy()) done();
    } catch (e) {}
  }
  function focusCopy() { try { var c = status.querySelector('.cf-copy'); if (c) c.focus(); } catch (e) {} }
  function legacyCopy() {
    try {
      var ta = document.createElement('textarea');
      ta.value = ADDR; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) { return false; }
  }

  // the server's checks (src/news.js emailOk, src/contact.js ADDR_BAD), so an obvious slip is shown before sending
  function emailOk(v) {
    return v.length <= EMAIL_MAX && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && !/[,;<>"()[\]\\:\u0000-\u001f\u007f]/.test(v);
  }
  function messageOk(v) {
    var n = Array.from ? Array.from(v.trim()).length : v.trim().length;   // code points, as the server counts
    return n >= 1 && n <= MESSAGE_MAX;
  }

  function remember(v) { try { localStorage.setItem(STORE_KEY, v); } catch (e) {} }
  try { var saved = localStorage.getItem(STORE_KEY); if (saved && !email.value) email.value = saved; } catch (e) {}

  function finish(next, focusEl) {
    busy = false; state = next; safeRender();
    try { if (focusEl) focusEl.focus(); } catch (e) {}
  }

  function submit() {
    if (busy) return;
    var to = email.value.trim(), text = msg.value;
    if (!emailOk(to)) { state = 'email'; safeRender(); try { email.focus(); } catch (e) {} return; }
    if (!messageOk(text)) { state = 'message'; safeRender(); try { msg.focus(); } catch (e) {} return; }
    busy = true; state = 'sending'; copied = false; safeRender();
    remember(to);
    var ctl = null, timer = null;
    try { if (typeof AbortController === 'function') { ctl = new AbortController(); timer = setTimeout(function () { try { ctl.abort(); } catch (e) {} }, TIMEOUT_MS); } } catch (e) {}
    var opts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, mode: 'cors', credentials: 'omit',
      body: JSON.stringify({ email: to, message: text, product: 'web', lang: pageLang() }) };
    if (ctl) opts.signal = ctl.signal;
    var p;
    try { p = fetch(ENDPOINT, opts); } catch (e) { clearTimeout(timer); finish('fail'); return; }
    p.then(function (res) {
      return res.json().then(function (j) { return { s: res.status, j: j || {} }; }, function () { return { s: res.status, j: {} }; });
    }).then(function (r) {
      clearTimeout(timer);
      // only 202 means sent (FEEDBACK-API.md / keymail src/contact.js: a send answers 202 {ok: true}); any other status fails
      if (r.s === 202) {
        sentTo = to;
        if (msg.value === text) msg.value = '';   // clear what was sent, never what was typed while it was sending
        finish('sent');
      } else if (r.s === 400 && r.j.error === 'bad email') finish('email', email);
      else if (r.s === 400 && r.j.error === 'bad message') finish('message', msg);
      else finish('fail');
    }).catch(function () { clearTimeout(timer); finish('fail'); });
  }

  form.addEventListener('submit', function (e) {
    try { e.preventDefault(); } catch (_) {}
    try { submit(); } catch (err) { busy = false; state = 'fail'; safeRender(); }
  });
  // editing a field clears its own error line
  email.addEventListener('input', function () { try { if (state === 'email') { state = 'idle'; safeRender(); } } catch (e) {} });
  msg.addEventListener('input', function () { try { if (state === 'message') { state = 'idle'; safeRender(); } } catch (e) {} });
  // the language panel switched: say the same thing in the new language
  document.addEventListener('i18n:apply', safeRender);
  safeRender();
})();
