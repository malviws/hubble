// messaging.js: copy an open LinkedIn conversation to the contact in HubSpot.
//
// Off unless it is switched on in the settings. It reads the conversation you have
// open on the page, shows which contact it would go to, and writes only after you
// confirm. It never creates a contact.

(function () {
  'use strict';
  const HC = window.HC;
  const BOX = 'hubble-messages';
  const open = () => /^\/messaging\/thread\/[^/]+/.test(location.pathname);

  // ---- reading the page ----------------------------------------------------------
  const pubIdOf = (el) => {
    const a = el && el.querySelector && el.querySelector('a[href*="/in/"]');
    const m = a && (a.getAttribute('href') || '').match(/\/in\/([^/?#]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  };
  // LinkedIn's date headings: "Today", "Yesterday", a weekday, "Jun 19" or "Jun 19, 2025",
  // in the language LinkedIn is set to.
  function resolveDate(text) {
    const lang = document.documentElement.lang || 'en';
    const plain = (x) => String(x || '').toLowerCase().replace(/[.,]/g, '').trim();
    const named = (date, options) => plain(new Intl.DateTimeFormat(lang, options).format(date));
    const t = plain(text);
    if (!t) return null;
    const now = new Date();
    const ago = (days) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
    const relative = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
    for (let days = 0; days < 7; days++) {
      if (days < 2 && t === plain(relative.format(-days, 'day'))) return ago(days);
      if (['long', 'short'].some((weekday) => t === named(ago(days), { weekday }))) return ago(days);
    }
    const months = [...Array(12).keys()].map((m) => new Date(2026, m, 1));
    const has = (word) => word && t.includes(word);
    let month = months.findIndex((d) => has(named(d, { month: 'long' })) || has(named(d, { month: 'short' })));
    if (month < 0) month = months.findIndex((d) => has(named(d, { month: 'long' }).slice(0, 3)));
    const day = (t.match(/\b\d{1,2}\b/) || [])[0];
    const year = (t.match(/\b\d{4}\b/) || [])[0];
    if (month < 0 || !day) return null;
    const d = new Date(Number(year) || now.getFullYear(), month, Number(day));
    if (!year && d > now) d.setFullYear(d.getFullYear() - 1); // "Dec 30", read in January
    return d;
  }
  function parseClock(text) {
    const m = (text || '').match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
    if (!m) return null;
    let h = parseInt(m[1], 10); const min = parseInt(m[2], 10);
    if (m[3]) { const pm = /PM/i.test(m[3]); if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
    return { h, min };
  }
  function combineDateTime(dateText, timeText) {
    const d = resolveDate(dateText);
    if (!d) return null;
    const c = parseClock(timeText);
    if (c) d.setHours(c.h, c.min, 0, 0);
    return d.getTime();
  }
  // Older messages only appear when you scroll up, so scroll to the top first.
  async function loadFullThread() {
    const pane = document.querySelector('.msg-s-message-list-container, .msg-s-message-list');
    if (!pane) return;
    let count = -1;
    for (let i = 0, same = 0; i < 40 && same < 3; i++) {
      pane.scrollTop = 0;
      await new Promise((r) => setTimeout(r, 350));
      const n = document.querySelectorAll('.msg-s-message-list__event').length;
      same = n === count ? same + 1 : 0;
      count = n;
    }
  }
  // Keeps the line breaks inside a message.
  const wordsOf = (el) => String((el && (el.innerText || el.textContent)) || '').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  async function readConversation() {
    // This takes a while, so it comes first. The rest is read in one go, and names and
    // messages belong together even if you open another conversation in the meantime.
    await loadFullThread();
    // Your name comes with your photo in LinkedIn's top bar, the other person's with the
    // heading of the conversation. That tells your messages from theirs.
    const photo = [...document.querySelectorAll('header img[alt], nav img[alt]')].find((i) => HC.clean(i.alt));
    const me = HC.clean(photo && photo.alt);
    const bar = document.querySelector('.msg-title-bar, .msg-thread');
    const them = HC.clean(((bar && bar.querySelector('.msg-thread__link-to-profile .msg-entity-lockup__entity-title')) || {}).textContent);
    const theirId = pubIdOf(bar);

    let sender = '';
    let senderId = '';
    let date = '';  // the last date heading
    let clock = ''; // LinkedIn shows the time once for several messages in a row
    const messages = [];
    const others = new Map(); // name -> profile, for everyone who isn't you
    document.querySelectorAll('.msg-s-message-list__event').forEach((item) => {
      const heading = item.querySelector('.msg-s-message-list__time-heading');
      if (heading && HC.clean(heading.textContent)) date = HC.clean(heading.textContent);
      const time = item.querySelector('.msg-s-message-group__timestamp');
      if (time && parseClock(time.textContent)) clock = HC.clean(time.textContent);
      const name = HC.clean((item.querySelector('.msg-s-message-group__name') || {}).textContent);
      if (name) { sender = name; senderId = pubIdOf(item); }
      const text = wordsOf(item.querySelector('.msg-s-event-listitem__body'));
      if (!text) return;
      const mine = me ? sender === me : !!them && sender !== them;
      if (!mine && !others.has(sender)) others.set(sender, senderId);
      messages.push({ text, senderName: sender, direction: mine ? 'out' : 'in', timestamp: combineDateTime(date, clock) });
    });
    // If only you wrote so far, the heading still says to whom.
    const [name, publicId] = [...others][0] || [];
    const participant = them || name ? { name: them || name, publicId: theirId || publicId || '' } : null;
    return { messages, participant, me, group: others.size > 1, unclear: !me && !them };
  }

  // ---- the small box ---------------------------------------------------------------
  const BUTTON = 'margin:8px 6px 0 0;padding:7px 12px;font-size:13px;font-weight:600;line-height:1.2;font-family:inherit;border-radius:7px;cursor:pointer;border:1px solid ';
  const line = (text, color) => HC.el('div', { style: 'margin:4px 0;color:' + (color || '#5b636b'), text });
  const button = (label, onclick, main) => HC.el('button', { type: 'button', style: BUTTON + (main ? '#15181c;background:#15181c;color:#fff' : '#cfd4d9;background:#fff;color:#15181c'), onclick }, [label]);
  const card = (c, action) => HC.el('div', { style: 'border:1px solid #e3e6e9;border-radius:8px;padding:8px 10px;margin:8px 0' }, [
    HC.el('div', { style: 'font-weight:650;color:#15181c', text: c.name || 'No name' }),
    line([c.jobtitle, c.company].filter(Boolean).join(' · ')), c.email ? line(c.email) : null, action || null,
  ]);
  const { box, inside } = HC.closedBox({ id: BOX, style: 'position:fixed;left:20px;bottom:20px;z-index:99999;width:290px;max-height:70vh;overflow:auto;background:#fff;color:#15181c;border:1px solid #e3e6e9;border-radius:12px;box-shadow:0 10px 30px rgba(21,24,28,.16);padding:10px 14px 14px' });
  // Not on the box itself: the page can restyle that, and a font of its own with one file
  // per letter would tell it which letters are shown.
  inside.style.font = '13px/1.45 system-ui,sans-serif';
  const body = HC.el('div');
  inside.append(HC.el('div', { style: 'display:flex;align-items:center;gap:8px;font-weight:650' }, [HC.el('span', { style: 'width:20px;height:20px;line-height:0', html: HC.LOGO_SVG }), 'Hubble']), body);
  const show = (...nodes) => body.replaceChildren(...nodes.filter(Boolean));
  const idle = () => show(button('Copy this conversation to HubSpot', preview, true));
  const failed = (text, again) => show(line(text, '#8c1f16'), button('Try again', again || idle));

  async function preview() {
    const path = location.pathname; // changes when you open another conversation; this one is then dropped
    show(line('Reading the conversation…'));
    const talk = await readConversation().catch(() => null);
    if (location.pathname !== path) return;
    if (!talk || !talk.messages.length) return failed('No messages found. Open the conversation fully and try again.');
    if (talk.unclear) return failed('Hubble couldn’t tell your messages from theirs, so nothing was copied.');
    if (talk.group) return failed('This is a group conversation. Hubble only copies conversations with one person.');
    const who = talk.participant;
    if (!who || !(who.name || who.publicId)) return failed('Hubble couldn’t tell who this conversation is with.');
    const name = HC.clean(who.name).split(' ');
    const contact = { firstName: name[0] || '', lastName: name.slice(1).join(' ') };
    if (who.publicId) contact.linkedinUrl = 'https://www.linkedin.com/in/' + who.publicId;
    show(line('Checking HubSpot…'));
    let r;
    try { r = await HC.send('LOG_LINKEDIN', { payload: { preview: true, contact, messages: talk.messages } }); } catch (e) { return failed(e.message, preview); }
    if (location.pathname !== path) return;
    if (r.error) return failed(r.error);
    const count = talk.messages.length + (talk.messages.length === 1 ? ' message' : ' messages');
    if (r.status === 'none') return show(line((who.name || 'This person') + ' isn’t in HubSpot yet. Open the profile and add them first.'), button('Check again', preview));
    if (r.status === 'candidates') {
      return show(line('Which contact is this? ' + count + ' will be copied.'), ...r.candidates.map((c) => card(c, button('This one', () => write(c.id, talk), true))), button('None of these', idle));
    }
    return show(line('Copy ' + count + ' to this contact?'), card(r.contact),
      r.duplicateContacts ? line(r.duplicateContacts.length + ' contacts share this profile. The oldest one will be used.', '#6b4a00') : null,
      button('Copy to HubSpot', () => write(r.contact.id, talk), true), button('Cancel', idle));
  }
  async function write(contactId, talk) {
    show(line('Copying…'));
    try {
      const r = await HC.send('LOG_LINKEDIN', { payload: { contact: { contactId }, selfName: talk.me, messages: talk.messages } });
      if (r.error) return failed(r.error);
      const problem = r.problems && r.problems[0];
      show(line([r.logged && r.logged + ' copied', r.skipped && r.skipped + ' already there'].filter(Boolean).join(', ') || 'Nothing copied', '#12613b'), problem ? line(problem, '#8c1f16') : null, button('Done', idle));
    } catch (e) { failed(e.message, () => write(contactId, talk)); }
  }

  function place() {
    if (!open()) { box.remove(); return; }
    if (box.isConnected) return;
    document.body.appendChild(box);
    idle();
  }

  HC.send('PING').then((info) => {
    if (!info.messageSync) return;
    let path = location.pathname;
    setInterval(() => {
      if (location.pathname !== path) { path = location.pathname; box.remove(); }
      place();
    }, 800);
    place();
  }, () => {});
})();
