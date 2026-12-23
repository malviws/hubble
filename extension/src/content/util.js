// util.js: small helpers shared by the scripts on the page. Loaded first; everything
// else hangs off window.HC.

(function () {
  'use strict';
  const HC = (window.HC = window.HC || {});

  // The Hubble mark: a telescope on a tripod. It fills its container. The PNG icons
  // show the same drawing.
  HC.LOGO_SVG = [
    '<svg viewBox="0 0 512 512" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">',
    '<g fill="none" stroke="#454E58" stroke-linecap="round">',
    '<line x1="256" y1="300" x2="188" y2="478" stroke-width="30"/>',
    '<line x1="256" y1="300" x2="324" y2="478" stroke-width="30"/>',
    '<line x1="214" y1="408" x2="298" y2="408" stroke-width="26"/>',
    '</g>',
    '<g transform="rotate(-28 256 262)">',
    '<rect x="70" y="232" width="44" height="60" rx="7" fill="#454E58"/>',
    '<polygon points="398,206 460,188 460,336 398,318" fill="#454E58"/>',
    '<rect x="104" y="216" width="300" height="46" fill="#FFD54F"/>',
    '<rect x="104" y="262" width="300" height="46" fill="#F4AF1B"/>',
    '</g>',
    '<circle cx="256" cy="262" r="34" fill="#454E58"/>',
    '<circle cx="256" cy="262" r="12" fill="#FFCE3A"/>',
    '</svg>',
  ].join('');

  // Promise wrapper around chrome.runtime.sendMessage. Resolves with the
  // handler's data, rejects with its error.
  HC.send = function (type, extra) {
    return new Promise((resolve, reject) => {
      // After an update, a tab that was already open still runs the old script, which
      // has lost its connection. Say what to do instead of showing Chrome's message.
      const stale = () => reject(new Error('Hubble was updated. Reload this page (F5) and try again.'));
      if (!chrome.runtime || !chrome.runtime.id) return stale();
      try {
        chrome.runtime.sendMessage({ type, ...(extra || {}) }, (resp) => {
          const le = chrome.runtime.lastError;
          if (le) {
            if (/context invalidated|receiving end does not exist|message port closed/i.test(le.message || '')) return stale();
            return reject(new Error(le.message));
          }
          if (!resp) return reject(new Error('Hubble did not answer. Try again.'));
          if (resp.error) return reject(new Error(resp.error));
          resolve(resp.data);
        });
      } catch (e) {
        if (/context invalidated|Extension context/i.test(e.message || '')) return stale();
        reject(e);
      }
    });
  };

  // Small line icons for the panel's buttons.
  const ICONS = {
    refresh: '<path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.6h-2.6"/>',
    minus: '<path d="M4 8h8"/>',
    plus: '<path d="M4 8h8M8 4v8"/>',
    close: '<path d="m4.5 4.5 7 7m0-7-7 7"/>',
    out: '<path d="M6.5 4H4v8h8V9.5M9 4h3v3M12 4 7.5 8.5"/>',
  };
  HC.icon = (name) => '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[name] + '</svg>';

  // Tiny DOM builder. HC.el('div', {class:'x'}, ['hi', HC.el('b', {}, ['!')]])
  // Its buttons answer to a real click or key press only, never to one made by a script.
  HC.el = function (tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.startsWith('on') && typeof attrs[k] === 'function') node.addEventListener(k.slice(2), (e) => { if (e.isTrusted) attrs[k](e); });
        else if (attrs[k] != null) node.setAttribute(k, attrs[k]);
      }
    }
    (children || []).forEach((c) => {
      if (c == null) return;
      node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return node;
  };

  // A box of Hubble's own on the page that LinkedIn's scripts can't look into: its shadow
  // root is closed, a text selection can't be led into it (user-select), and the browser's
  // text search (window.find) skips an <object>. Only the caller gets the inside.
  // A script could also draw the box on a <canvas> and read the picture. So the <object> is
  // hidden there, and everywhere without this style sheet: the browser drops the sheet when
  // the box is moved into another document, such as a frame on a canvas.
  HC.closedBox = function (attrs) {
    const box = HC.el('div', attrs);
    const root = box.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('object { display: block; user-select: none; } :host-context(canvas) object { display: none; }');
    root.adoptedStyleSheets = [sheet];
    // Browsers tell screen readers that everything inside an <object> is switched off.
    // aria-disabled takes that back.
    const inside = HC.el('div', { 'aria-disabled': 'false' });
    root.append(HC.el('object', { role: 'group', hidden: '' }, [inside]));
    return { box, inside };
  };

  HC.clean = function (s) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  };

  // LinkedIn fills its pages bit by bit. Resolves with what find() returns as soon as
  // that is something, or with null when the time is up.
  HC.waitFor = function (find, timeoutMs) {
    return new Promise((resolve) => {
      const end = Date.now() + timeoutMs;
      (function look() {
        const found = find();
        if (found || Date.now() > end) return resolve(found || null);
        setTimeout(look, 150);
      })();
    });
  };
})();
