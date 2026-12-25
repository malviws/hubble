// main.js: owns what the panel shows, and follows LinkedIn from page to page.
// LinkedIn almost never reloads, so Hubble watches the address instead.

(function () {
  'use strict';
  const HC = window.HC;

  let state = null;
  let shown = '';   // the page the panel is about
  let visit = 0;    // goes up on every page change; answers for an older page are dropped
  let last = { key: '', name: '' };

  function fresh(scrape) {
    return {
      phase: 'loading', error: '', collapsed: state ? state.collapsed : false, scrape,
      info: null, match: null, enrich: null, add: null, fit: null, source: '', editCompany: false, forceNew: false,
      edits: {
        companyName: scrape.companyName || scrape.name || '', companyDomain: scrape.companyDomain || '', website: scrape.website || '',
        companyLinkedinUrl: scrape.companyLinkedinUrl || '', firstName: scrape.firstName || '', lastName: scrape.lastName || '',
        jobTitle: scrape.jobTitle || '', email: '', phone: '', personLinkedinUrl: scrape.personLinkedinUrl || '',
      },
      handlers,
    };
  }
  const draw = () => { if (state) HC.renderPanel(state); };
  const companyOf = (e) => ({ name: e.companyName, domain: e.companyDomain, website: e.website, linkedinUrl: e.companyLinkedinUrl });
  const matchedId = (kind) => { const m = state.match && state.match[kind]; return m && m.status === 'matched' && m.match ? m.match.id : null; };

  // Runs one request and shows the result, unless the page changed meanwhile.
  async function ask(stage, type, extra, done) {
    const mine = visit;
    if (stage) { state.add = { running: true, stage }; draw(); }
    let res = null;
    let error = '';
    try { res = await HC.send(type, extra); } catch (e) { error = e.message; }
    if (mine !== visit || !state) return;
    if (error) state.add = { error };
    else if (res && res.error) state.add = { error: res.error };
    else { state.add = null; done(res || {}); }
    draw();
  }

  // Fill gaps only. What the user typed stays.
  function fillFrom(found) {
    const e = state.edits;
    if (!e.email) e.email = found.primary || (found.emails && found.emails[0]) || '';
    if (!e.phone) e.phone = (found.phones && found.phones[0]) || '';
    if (!e.jobTitle && found.title) e.jobTitle = found.title;
    if (!e.companyName && found.companyName) e.companyName = found.companyName;
    if (!e.companyDomain && found.domain) e.companyDomain = found.domain;
    if (found.sources && found.sources.length) state.source = found.sources.join(' and ');
  }
  function applyMatch(m) {
    state.match = m;
    const e = state.edits;
    if (m.company.match) {
      if (!e.companyName) e.companyName = m.company.match.name;
      // The contact's record can still name a former employer. Its website doesn't belong to the name on the page.
      const other = m.company.basis === 'contact' && e.companyName !== m.company.match.name;
      if (!e.companyDomain && !other) e.companyDomain = m.company.match.domain;
    }
    const c = m.contact.status === 'matched' && m.contact.match;
    if (c) {
      e.firstName = c.firstname || e.firstName; e.lastName = c.lastname || e.lastName;
      e.jobTitle = c.jobtitle || e.jobTitle; e.email = c.email || e.email; e.phone = c.phone || e.phone;
    } else if (m.contactEnrich && m.contactEnrich.found) fillFrom(m.contactEnrich);
  }

  async function check(again) {
    const mine = visit;
    const e = state.edits;
    state.phase = 'loading'; state.match = null; state.add = null; state.fit = null;
    draw();
    try {
      const info = await HC.send('PING');
      if (mine !== visit) return;
      state.info = info;
      if (!info.connected) { state.phase = 'setup'; draw(); return; }
      state.phase = 'ready';
      draw();
      const m = await HC.send('MATCH', { context: {
        companyName: e.companyName, companyDomain: e.companyDomain, companyWebsite: e.website, companyLinkedinUrl: e.companyLinkedinUrl,
        personLinkedinUrl: e.personLinkedinUrl, firstName: e.firstName, lastName: e.lastName,
      }, again });
      if (mine !== visit) return;
      applyMatch(m);
    } catch (err) {
      if (mine !== visit) return;
      state.phase = 'error'; state.error = err.message;
    }
    draw();
    if (state.phase === 'ready') checkFit(mine);
  }
  async function checkFit(mine) {
    const e = state.edits;
    if (!state.info.fit || !(e.companyName || e.companyDomain)) return;
    const s = state.scrape;
    // The answer stands below the company that is shown, also if the contact's record names another one than the page.
    const c = state.match.company;
    const who = c.basis === 'contact' ? { name: c.match.name, domain: c.match.domain || c.match.website }
      : { name: e.companyName, domain: e.companyDomain || (c.match || {}).domain || c.resolvedDomain || '' };
    state.fit = { loading: true };
    draw();
    const r = await HC.send('ICP', { subject: {
      ...who, website: e.website, industry: s.industry || '', tagline: s.tagline || '', description: s.description || '',
    } }).catch((err) => ({ verdict: '', reason: err.message }));
    if (mine !== visit || !state) return;
    state.fit = r;
    draw();
  }

  const handlers = {
    openSettings: () => HC.send('OPEN_SETTINGS').catch(() => {}),
    fold() { state.collapsed = !state.collapsed; draw(); },
    editCompany() { state.editCompany = !state.editCompany; draw(); },
    checkAgain() { state.editCompany = false; check(true); },
    // LinkedIn loads the Experience section only once someone scrolls there.
    async findEmployer() {
      const mine = visit;
      state.looking = 'now';
      draw();
      await HC.page.loadMore();
      if (mine !== visit || !state) return;
      const found = HC.page.read();
      state.looking = 'done';
      if (found && found.companyName && !state.edits.companyName) { // what the user typed stays
        state.scrape = found;
        Object.assign(state.edits, { companyName: found.companyName, companyLinkedinUrl: found.companyLinkedinUrl || '' });
        check();
      } else draw();
    },
    recheck() {
      if (state.phase === 'setup' || !state.scrape.kind) { start(); return; }
      const { email, phone } = state.edits;
      const again = HC.page.read();
      if (again) state = fresh(again);
      state.edits.email = email; state.edits.phone = phone;
      check(true);
    },

    enrich() {
      const mine = visit;
      const e = state.edits;
      state.enrich = { running: true };
      draw();
      HC.send('ENRICH', { query: { firstName: e.firstName, lastName: e.lastName, companyName: e.companyName, domain: e.companyDomain, linkedinUrl: e.personLinkedinUrl } })
        .then((r) => {
          if (mine !== visit) return;
          state.enrich = r;
          if (!r.found && r.problems && r.problems.length) state.enrich = { error: r.problems.join(' ') };
          else fillFrom(r);
        }, (err) => { if (mine === visit) state.enrich = { error: err.message }; })
        .then(() => { if (mine === visit) draw(); });
    },

    linkCompany(id) {
      const pool = [...((state.match.company && state.match.company.candidates) || []), ...((state.add && state.add.candidates) || [])];
      const picked = pool.find((c) => c.id === id);
      ask('Linking…', 'LINK_COMPANY', { payload: { companyId: id, companyLinkedinUrl: state.edits.companyLinkedinUrl, contactId: matchedId('contact') } }, (r) => {
        if (r.linkConflict) { state.add = { error: 'This company already has a different LinkedIn page in HubSpot. Nothing was changed.' }; return; }
        state.match.company = { status: 'matched', basis: 'chosen', match: r.company || picked };
        if (r.remembered) state.add = { info: 'Linked. Hubble will recognise this page from now on.' };
      });
    },
    linkContact(id) {
      ask('Linking…', 'LINK_CONTACT', { payload: { contactId: id, linkedinUrl: state.edits.personLinkedinUrl, companyId: matchedId('company') } }, (r) => {
        if (r.linkConflict === 'different-url') { state.add = { error: 'This contact is already linked to another LinkedIn profile. Nothing was changed.' }; return; }
        const c = r.linkConflict ? r.otherContact : r.contact;
        applyMatch({ ...state.match, contact: { status: 'matched', basis: r.linkConflict ? 'LinkedIn URL' : 'linked', match: c } });
        state.add = { alreadyExists: true, basis: r.linkConflict ? 'LinkedIn URL' : 'linked' };
      });
    },

    addCompany(opts) {
      ask('Checking…', 'ADD', { payload: { companyOnly: true, company: companyOf(state.edits), ...(opts || {}) } }, (r) => {
        if (r.needsCompanyDecision) { state.add = r; return; }
        state.add = { result: r };
        if (r.companyId) state.match.company = { status: 'matched', basis: r.created.company ? 'created' : 'domain', match: { id: r.companyId, name: state.edits.companyName, domain: state.edits.companyDomain } };
      });
    },
    add(opts) {
      const e = state.edits;
      state.forceNew = !!(opts && opts.forceNew);
      const known = matchedId('company');
      const payload = {
        contact: { firstName: e.firstName, lastName: e.lastName, email: e.email, jobTitle: e.jobTitle, phone: e.phone, linkedinUrl: e.personLinkedinUrl },
        company: companyOf(e), ...(known ? { companyId: known } : {}), ...(opts || {}),
      };
      ask('Checking and adding…', 'ADD', { payload }, (r) => {
        if (r.enriched) fillFrom(r.enriched);
        if (r.failed) { state.add = { error: r.message }; return; }
        if (r.emailRequired) { state.add = { error: 'An email is needed to add someone.' }; return; }
        if (r.needsContactDecision || r.needsCompanyDecision) { state.add = r; return; }
        if (r.alreadyExists) {
          applyMatch({ ...state.match, contact: { status: 'matched', basis: r.basis, match: r.contact } });
          state.add = r;
          return;
        }
        state.match.contact = { status: 'matched', basis: 'added', match: { id: r.contactId, firstname: e.firstName, lastname: e.lastName, jobtitle: e.jobTitle, email: r.usedEmail, phone: r.usedPhone } };
        if (r.companyId && !known) state.match.company = { status: 'matched', basis: r.created.company ? 'created' : 'domain', match: { id: r.companyId, name: e.companyName, domain: e.companyDomain } };
        state.add = { result: r };
      });
    },

    updateContact(id) {
      const e = state.edits;
      const was = state.match.contact.match;
      const now = { firstname: e.firstName, lastname: e.lastName, jobtitle: e.jobTitle, email: e.email, phone: e.phone };
      const props = {};
      for (const k of Object.keys(now)) { const v = String(now[k] || '').trim(); if (v && v !== String(was[k] || '').trim()) props[k] = v; }
      ask('Saving…', 'UPDATE_CONTACT', { payload: { contactId: id, props } }, (r) => {
        if (r.noChanges) { state.add = { info: 'Nothing to save.' }; return; }
        state.match.contact.match = { ...was, ...r.contact };
        state.add = { updated: true };
      });
    },
  };

  // ---- following the page -----------------------------------------------------------
  async function start() {
    const mine = ++visit;
    const key = HC.page.key();
    const gone = () => mine !== visit || HC.page.key() !== key;
    // Nothing is read before the user has agreed in the settings and connected HubSpot.
    let info = {};
    let error = '';
    try { info = await HC.send('PING'); } catch (e) { error = e.message; }
    if (gone()) return;
    if (!info.connected) {
      last = { key, name: null };
      state = Object.assign(fresh({}), { phase: error ? 'error' : 'setup', error });
      draw();
      return;
    }
    await HC.page.ready();
    // LinkedIn changes the address before it changes the page. Wait until the name is
    // no longer the one from the page before, and give the employer a moment to appear.
    let scrape = HC.page.read();
    // The page before was not read, so the first name found may still be its name.
    if (last.name === null && scrape) last.name = scrape.fullName || scrape.name || '';
    for (let i = 0; i < 8; i++) {
      if (gone()) return;
      const name = scrape && (scrape.fullName || scrape.name);
      const old = last.key && last.key !== key && name === last.name;
      if (name && !old && (scrape.companyName || i > 2)) break;
      await new Promise((r) => setTimeout(r, 400));
      scrape = HC.page.read();
    }
    if (gone()) return;
    if (!scrape) { HC.removePanel(); return; }
    last = { key, name: scrape.fullName || scrape.name || '' };
    state = fresh(scrape);
    check();
  }

  let timer = null;
  function follow() {
    if (document.hidden) return; // a tab in the background can't load the rest of the page; start when it is looked at
    const key = HC.page.key();
    if (key === shown) return;
    shown = key;
    visit++;
    clearTimeout(timer);
    if (!key) { state = null; HC.removePanel(); return; }
    HC.renderLoading();
    timer = setTimeout(start, HC.SAMPLE ? 0 : 600);
  }
  // "Hide on this page". An answer that is still on its way must not bring the panel back.
  HC.hide = function () {
    visit++;
    clearTimeout(timer);
    state = null;
    HC.removePanel();
  };
  setInterval(follow, 400);
  window.addEventListener('popstate', follow);
  follow();
})();
