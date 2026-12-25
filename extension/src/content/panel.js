// panel.js: draws the card on the page from a `state` object and calls back into
// state.handlers. main.js owns the state.

(function () {
  'use strict';
  const HC = window.HC;
  const el = HC.el;
  const HOST_ID = 'hubble-panel';

  const STYLE = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .card {
      --ink: #15181c; --soft: #5b636b; --line: #e3e6e9; --amber: #f4af1b;
      position: fixed; left: 20px; bottom: 20px; width: 348px; max-height: calc(100vh - 40px); overflow: auto;
      background: #fff; color: var(--ink); border: 1px solid var(--line); border-radius: 12px;
      box-shadow: 0 10px 30px rgba(21,24,28,.16); z-index: 2147483000;
      font: 13px/1.45 system-ui, sans-serif; /* no named fonts: the page could define them itself and learn which letters are shown */
    }
    .hdr { display: flex; align-items: center; gap: 8px; padding: 9px 8px 9px 14px; border-bottom: 1px solid var(--line); position: sticky; top: 0; background: #fff; z-index: 1; }
    .logo { width: 22px; height: 22px; flex: none; line-height: 0; }
    .title { font-weight: 650; font-size: 14px; }
    .tag { font-size: 11px; color: #6b4a00; background: #fdf1d8; border-radius: 4px; padding: 1px 6px; }
    .gap { flex: 1; }
    button { font: inherit; color: inherit; cursor: pointer; }
    .ico { border: 0; background: none; width: 28px; height: 28px; border-radius: 6px; display: grid; place-items: center; color: var(--soft); padding: 0; }
    .ico:hover { background: #f1f3f5; color: var(--ink); }
    section { padding: 12px 14px 14px; }
    section + section { border-top: 1px solid var(--line); }
    .top { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
    h3 { margin: 0; font-size: 13px; font-weight: 500; color: var(--soft); }
    .chip { font-size: 12px; font-weight: 600; border-radius: 999px; padding: 2px 9px; white-space: nowrap; }
    .chip.yes { background: #e3f4ea; color: #12613b; }
    .chip.ask { background: #fdf1d8; color: #6b4a00; }
    .chip.no { background: #eef0f2; color: #454e58; }
    .name { font-size: 15px; font-weight: 650; overflow-wrap: anywhere; }
    .meta { color: var(--soft); overflow-wrap: anywhere; }
    a, .link { color: #14508f; text-decoration: none; font-weight: 550; border: 0; background: none; padding: 0; display: inline-flex; align-items: center; gap: 3px; }
    a:hover, .link:hover { text-decoration: underline; }
    .links { display: flex; gap: 14px; margin-top: 4px; }
    .fit { display: flex; gap: 8px; margin-top: 8px; }
    .dot { width: 9px; height: 9px; border-radius: 50%; flex: none; margin-top: 5px; background: #aab1b8; }
    .dot.green { background: #1e8a52; } .dot.amber { background: #e39a00; } .dot.red { background: #c0392b; }
    .fit b { font-weight: 600; }
    .deals { margin-top: 8px; border-top: 1px solid var(--line); }
    .deal { display: flex; justify-content: space-between; gap: 10px; padding: 5px 0; border-bottom: 1px solid #f0f2f4; }
    .deal span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .deal span:last-child { color: var(--soft); white-space: nowrap; }
    .deal.lost span:first-child { color: var(--soft); }
    .cand { border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; margin-top: 8px; }
    .cand .name { font-size: 13px; }
    .fields { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 8px; margin-top: 8px; }
    label { display: block; color: var(--soft); font-size: 12px; }
    label.wide { grid-column: 1 / -1; }
    input { font-size: 13px; line-height: 1.3; font-family: inherit; color: var(--ink); width: 100%; margin-top: 2px; padding: 6px 8px; border: 1px solid #cfd4d9; border-radius: 6px; background: #fff; }
    input:focus-visible, button:focus-visible, a:focus-visible { outline: 2px solid var(--amber); outline-offset: 1px; }
    .btns { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
    .btn { border: 1px solid #cfd4d9; background: #fff; border-radius: 7px; padding: 7px 12px; font-weight: 600; }
    .btn:hover { background: #f5f6f8; }
    .btn.main { background: var(--ink); border-color: var(--ink); color: #fff; }
    .btn.main:hover { background: #2c3238; }
    .btn:disabled { opacity: .45; cursor: not-allowed; }
    .note { margin-top: 10px; border-radius: 8px; padding: 9px 11px; background: #f3f5f7; }
    .note.good { background: #e3f4ea; } .note.ask { background: #fdf1d8; } .note.bad { background: #fdeceb; color: #8c1f16; }
    .hint { color: var(--soft); margin-top: 6px; }
    .wait { display: flex; align-items: center; gap: 8px; color: var(--soft); }
    .spin { width: 13px; height: 13px; border: 2px solid #dfe3e7; border-top-color: var(--amber); border-radius: 50%; animation: turn .8s linear infinite; flex: none; }
    @keyframes turn { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .spin { animation-duration: 3s; } }
    .small section { display: none; }
    .small .hdr { border-bottom: 0; }
  `;

  const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '').trim());
  const fullName = (c) => HC.clean((c.firstname || '') + ' ' + (c.lastname || ''));
  const btn = (label, onclick, main, disabled) => {
    const b = el('button', { class: 'btn' + (main ? ' main' : ''), type: 'button', onclick }, [label]);
    b.disabled = !!disabled;
    return b;
  };
  const note = (kind, children) => el('div', { class: 'note ' + kind }, children);
  const hint = (t) => el('div', { class: 'hint', text: t });
  const wait = (t) => el('div', { class: 'wait' }, [el('span', { class: 'spin' }), el('span', { text: t })]);

  function chip(status) {
    const [kind, label] = { matched: ['yes', 'In HubSpot'], candidates: ['ask', 'Which one is it?'], possible: ['ask', 'Same person?'] }[status] || ['no', 'Not in HubSpot'];
    return el('span', { class: 'chip ' + kind, text: label });
  }
  function hubspotLink(state, kind, id, label) {
    const i = state.info || {};
    if (!i.portalId || !id) return null;
    return el('a', { href: 'https://' + i.appHost + '/contacts/' + i.portalId + '/record/' + (kind === 'company' ? '0-2' : '0-1') + '/' + id, target: '_blank', rel: 'noopener' },
      [label || 'Open in HubSpot', el('span', { style: 'line-height:0', html: HC.icon('out') })]);
  }
  function field(label, value, onInput, attrs, wide) {
    const input = el('input', { value: value || '', ...(attrs || {}) });
    input.addEventListener('input', (e) => onInput(e.target.value));
    return el('label', { class: wide ? 'wide' : '' }, [label, input]);
  }
  function money(d) {
    const n = Number(d.amount);
    if (!d.amount || !Number.isFinite(n)) return '';
    try { return new Intl.NumberFormat('en', d.currency ? { style: 'currency', currency: d.currency, maximumFractionDigits: 0 } : { maximumFractionDigits: 0 }).format(n); } catch (_) { return String(d.amount); }
  }

  // How a match was made, in words.
  const HOW = { chosen: 'Chosen by you', linked: 'Linked by you', created: 'Created just now', added: 'Added just now', 'added a moment ago': 'Added a moment ago', contact: 'From the contact’s record', 'contact email': 'From the contact’s email', company: 'Works there' };
  const how = (basis) => HOW[basis] || 'Matched by ' + basis;

  // ---- company ----------------------------------------------------------------
  function fitLine(state) {
    const f = state.fit;
    if (!f || f.off) return null;
    if (f.loading) return el('div', { class: 'fit' }, [el('span', { class: 'dot' }), el('span', { class: 'meta', text: 'Checking the fit…' })]);
    const label = { ICP: 'Good fit', Review: 'Fit unclear', 'Non-ICP': 'Not a fit' }[f.verdict] || 'Fit not checked';
    return el('div', { class: 'fit' }, [el('span', { class: 'dot ' + (f.color || '') }), el('span', {}, [el('b', { text: label + '. ' }), el('span', { class: 'meta', text: f.reason || '' })])]);
  }
  function dealList(deals) {
    if (!deals) return null;
    if (!deals.length) return hint('No deals with this company yet.');
    const rows = deals.slice(0, 4).map((d) => el('div', { class: 'deal' + (d.closed && !d.won ? ' lost' : '') }, [
      el('span', { text: d.name, title: d.name }),
      el('span', { text: [money(d), d.stage].filter(Boolean).join(' · ') }),
    ]));
    if (deals.length > 4) rows.push(hint('and ' + (deals.length - 4) + ' more in HubSpot'));
    return el('div', { class: 'deals' }, rows);
  }
  function companyChoices(state, list, label, onPick) {
    return (list || []).map((c) => el('div', { class: 'cand' }, [
      el('div', { class: 'name', text: c.name || 'No name' }),
      el('div', { class: 'meta', text: [c.domain, typeof c.score === 'number' && c.score < 1 ? Math.round(c.score * 100) + '% similar' : ''].filter(Boolean).join(' · ') || 'No domain stored' }),
      el('div', { class: 'links' }, [el('button', { class: 'link', type: 'button', onclick: () => onPick(c.id) }, [label]), hubspotLink(state, 'company', c.id, 'Open')]),
    ]));
  }

  function company(state) {
    const h = state.handlers;
    const m = state.match && state.match.company;
    const e = state.edits;
    const out = [el('div', { class: 'top' }, [el('h3', { text: 'Company' }), m ? chip(m.status) : null])];
    if (!m) return el('section', {}, [...out, wait('Checking HubSpot…')]);

    const known = m.status === 'matched' && m.match;
    if (known) {
      out.push(
        el('div', { class: 'name', text: m.match.name || e.companyName }),
        m.match.domain ? el('div', { class: 'meta', text: m.match.domain }) : null,
        el('div', { class: 'meta', text: how(m.basis) }),
        m.match.ownerName ? el('div', { class: 'meta', text: 'Owner: ' + m.match.ownerName }) : null,
        el('div', { class: 'links' }, [hubspotLink(state, 'company', m.match.id), el('button', { class: 'link', type: 'button', onclick: () => h.editCompany() }, [state.editCompany ? 'Done' : 'Wrong company?'])])
      );
    }
    if (m.status === 'candidates') {
      out.push(el('div', { class: 'meta', text: m.sharedDomain ? 'Several records in HubSpot use ' + m.sharedDomain + '.' : 'HubSpot has similar names.' }));
      out.push(...companyChoices(state, m.candidates, 'This one', (id) => h.linkCompany(id)));
    }
    out.push(fitLine(state));
    if (known) out.push(dealList(m.deals));

    if (known && state.editCompany && m.basis === 'contact') out.push(hint('This company is on the contact’s record. Change it in HubSpot, then press the round arrow at the top.'));
    else if (!known || state.editCompany) {
      if (!e.companyName && state.looking === 'now') out.push(wait('Looking under Experience…'));
      else if (!e.companyName) {
        const canLook = state.scrape.kind === 'person' && !state.looking;
        out.push(hint((canLook ? 'There is no employer at the top of this page.' : 'Hubble couldn’t read a company on this page.') + ' Type its name or website' + (canLook ? ', or:' : '.')));
        if (canLook) out.push(el('button', { class: 'link', type: 'button', onclick: () => h.findEmployer() }, ['Look under Experience']));
      }
      out.push(el('div', { class: 'fields' }, [
        field('Company name', e.companyName, (v) => { e.companyName = v; }, null, true),
        field('Website domain', e.companyDomain, (v) => { e.companyDomain = v; }, { placeholder: 'company.com' }, true),
      ]));
      const busy = state.add && state.add.running;
      const buttons = [btn('Check again', () => h.checkAgain(), false, busy)];
      if (state.scrape.kind === 'company' && !known) buttons.unshift(btn(busy ? state.add.stage : 'Add company to HubSpot', () => h.addCompany(), true, busy));
      out.push(el('div', { class: 'btns' }, buttons));
    }
    if (state.scrape.kind === 'company') out.push(...companyResult(state));
    return el('section', {}, out);
  }

  function companyResult(state) {
    const a = state.add;
    const h = state.handlers;
    if (!a || a.running) return [];
    if (a.error) return [note('bad', [a.error])];
    if (a.info) return [note('good', [a.info])];
    if (a.needsCompanyDecision) {
      return [note('ask', ['HubSpot already has a company with a similar name. Pick it, or create a new one.']),
        ...companyChoices(state, a.candidates, 'This one', (id) => h.linkCompany(id)),
        el('div', { class: 'btns' }, [btn('None of these, create new', () => h.addCompany({ createCompany: true }), true)])];
    }
    const r = a.result;
    if (!r) return [];
    if (r.companyInconclusive) return [note('ask', ['“' + state.edits.companyName + '” is too common a name to be sure it isn’t in HubSpot already. Add the website domain and check again.'])];
    if (r.companyUnverified) {
      return [note('ask', ['No website to compare, and no similar name in HubSpot. Adding the domain is safer.']),
        el('div', { class: 'btns' }, [btn('Create it anyway', () => h.addCompany({ createCompany: true }))])];
    }
    if (r.companyId) {
      return [note('good', [r.created.company ? 'Company added to HubSpot.' : 'This company was already in HubSpot, so nothing was created.']),
        r.companyDuplicates ? hint(r.companyDuplicates.length + ' records share this domain. You may want to merge them.') : null];
    }
    return [];
  }

  // ---- person -------------------------------------------------------------------
  function personChoices(state, list) {
    return (list || []).map((c) => el('div', { class: 'cand' }, [
      el('div', { class: 'name', text: fullName(c) || c.email || 'No name' }),
      ...([c.jobtitle, c.email].filter(Boolean).map((t) => el('div', { class: 'meta', text: t }))),
      c.jobtitle || c.email ? null : el('div', { class: 'meta', text: 'No title or email stored' }),
      el('div', { class: 'links' }, [el('button', { class: 'link', type: 'button', onclick: () => state.handlers.linkContact(c.id) }, ['Yes, link them']), hubspotLink(state, 'contact', c.id, 'Open')]),
    ]));
  }

  function person(state) {
    const h = state.handlers;
    const m = state.match && state.match.contact;
    const e = state.edits;
    const out = [el('div', { class: 'top' }, [el('h3', { text: 'Person' }), m ? chip(m.status) : null])];
    if (!m) return el('section', {}, [...out, wait('Checking HubSpot…')]);

    const rec = m.status === 'matched' && m.match ? m.match : null;
    if (rec) {
      out.push(
        el('div', { class: 'name', text: fullName(rec) }),
        el('div', { class: 'meta', text: how(m.basis) }),
        rec.ownerName ? el('div', { class: 'meta', text: 'Owner: ' + rec.ownerName }) : null,
        el('div', { class: 'links' }, [hubspotLink(state, 'contact', rec.id)])
      );
    }
    if (m.status === 'possible') {
      out.push(el('div', { class: 'meta', text: m.saturated ? 'HubSpot has too many people with this name to compare them all. Look there first.'
        : m.basis === 'company' ? 'Someone with this first name already works there.' : 'HubSpot has someone with this name.' }));
      out.push(...personChoices(state, m.candidates));
    }

    // Buttons switch on and off while typing, without redrawing the field in use.
    const needEmail = [];
    let save = null;
    const changed = () => !!rec && [[e.firstName, rec.firstname], [e.lastName, rec.lastname], [e.jobTitle, rec.jobtitle], [e.email, rec.email], [e.phone, rec.phone]]
      .some(([now, was]) => String(now || '').trim() && String(now).trim() !== String(was || '').trim());
    const refresh = () => {
      if (state.add && state.add.running) return;
      needEmail.forEach((b) => { b.disabled = !validEmail(e.email); });
      if (save) save.disabled = !changed();
    };
    const edit = (k) => (v) => { e[k] = v; refresh(); };
    out.push(el('div', { class: 'fields' }, [
      field('First name', e.firstName, edit('firstName')),
      field('Last name', e.lastName, edit('lastName')),
      field('Job title', e.jobTitle, edit('jobTitle'), null, true),
      field('Email', e.email, edit('email'), { placeholder: rec ? '' : 'needed to add', type: 'email' }, true),
      field('Phone', e.phone, edit('phone'), null, true),
    ]));
    if (state.source) out.push(hint('Filled in from ' + state.source + '.'));

    const look = state.enrich;
    if (look) {
      if (look.running) out.push(el('div', { style: 'margin-top:8px' }, [wait('Looking up email and phone…')]));
      else if (look.error) out.push(note('bad', [look.error]));
      else if (!look.found) out.push(hint('No email or phone found by ' + (look.asked || []).join(' or ') + '.'));
      else {
        const others = [...(look.emails || []).filter((x) => x !== e.email).map((x) => ['email', x]), ...(look.phones || []).filter((x) => x !== e.phone).map((x) => ['phone', x])];
        if (others.length) out.push(el('div', { class: 'hint' }, ['Also found: ', ...others.slice(0, 4).map(([k, v]) => el('button', { class: 'link', type: 'button', style: 'margin-right:10px', title: 'Use this ' + k, onclick: () => { e[k] = v; HC.renderPanel(state); } }, [v]))]));
      }
    }

    const busy = !!(state.add && state.add.running);
    const finders = (state.info && state.info.finders) || [];
    // Without an email, looking it up is the next step, so that button comes first.
    const findFirst = m.status !== 'matched' && !validEmail(e.email) && !(look && !look.running);
    const find = finders.length ? btn('Find email and phone', () => h.enrich(), findFirst, busy || (look && look.running)) : null;
    const decided = state.add && state.add.needsContactDecision;
    if (m.status === 'matched') {
      save = btn(busy ? state.add.stage : 'Save changes', () => h.updateContact(rec.id), true, busy || !changed());
      out.push(el('div', { class: 'btns' }, [save, find]));
    } else if (!decided && !(state.add && state.add.needsCompanyDecision)) {
      const possible = m.status === 'possible';
      const b = btn(busy ? state.add.stage : possible ? 'Someone else, add as new' : 'Add to HubSpot', () => h.add(possible ? { forceNew: true } : {}), !possible && !(findFirst && find), busy || !validEmail(e.email));
      needEmail.push(b);
      out.push(el('div', { class: 'btns' }, findFirst ? [find, b] : [b, find]));
      if (!validEmail(e.email) && !busy) out.push(hint('An email is needed: Hubble uses it to check whether the person is already there.'));
    }
    out.push(...personResult(state, needEmail));
    return el('section', {}, out);
  }

  function personResult(state, needEmail) {
    const a = state.add;
    const h = state.handlers;
    if (!a || a.running) return [];
    if (a.error) return [note('bad', [a.error])];
    if (a.info) return [hint(a.info)];
    if (a.updated) return [note('good', ['Saved to HubSpot.'])];
    if (a.alreadyExists) return [note('ask', ['Already in HubSpot (' + (a.basis === 'linked' ? 'linked now' : a.basis === 'added a moment ago' ? a.basis : 'found by ' + a.basis) + '). ' + (a.created && a.created.company ? 'Only the company was new and has been created.' : 'Nothing was created.')])];
    if (a.needsCompanyDecision) {
      return [note('ask', ['HubSpot already has a company with a similar name. Which one does this person work for?']),
        ...companyChoices(state, a.candidates, 'This one', (id) => h.add({ companyId: id, skipEnrich: true, forceNew: state.forceNew })),
        el('div', { class: 'btns' }, [btn('None of these, create the company', () => h.add({ createCompany: true, skipEnrich: true, forceNew: state.forceNew }), true)])];
    }
    if (a.needsContactDecision) {
      const add = btn('Someone else, add as new', () => h.add({ forceNew: true, skipEnrich: true }), true, !validEmail(state.edits.email));
      needEmail.push(add);
      return [note('ask', [a.saturated ? 'HubSpot has too many people with this name to compare them all. Look there first.' : 'HubSpot already has someone with this name. Is it the same person?']),
        ...personChoices(state, a.candidates), el('div', { class: 'btns' }, [add])];
    }
    const r = a.result;
    if (!r) return [];
    const done = r.created.company ? 'Contact and company added to HubSpot.' : r.companyId ? 'Contact added and linked to the company.' : 'Contact added to HubSpot.';
    return [note('good', [done]),
      !r.companyId && (r.companyInconclusive || r.companyUnverified) ? hint('The company wasn’t linked, because there was no website to identify it. You can add it to the contact in HubSpot.') : null,
      r.companyDuplicates ? hint(r.companyDuplicates.length + ' company records share this domain. You may want to merge them.') : null];
  }

  // ---- the card --------------------------------------------------------------------
  const { box, inside } = HC.closedBox({ id: HOST_ID });
  const icon = (name, label, onclick) => el('button', { class: 'ico', type: 'button', title: label, 'aria-label': label, onclick, html: HC.icon(name) });
  const header = (buttons) => el('div', { class: 'hdr' }, [
    el('span', { class: 'logo', html: HC.LOGO_SVG }), el('span', { class: 'title', text: 'Hubble' }),
    HC.SAMPLE ? el('span', { class: 'tag', text: 'Sample data' }) : null, el('span', { class: 'gap' }), ...buttons,
  ]);
  function draw(card) {
    if (!box.isConnected) document.documentElement.appendChild(box);
    const old = inside.querySelector('.card');
    const y = old ? old.scrollTop : 0;
    inside.replaceChildren(el('style', { text: STYLE }), card);
    card.scrollTop = y;
  }

  HC.renderPanel = function (state) {
    const h = state.handlers;
    const body = [];
    if (state.phase === 'setup') {
      body.push(el('section', {}, [el('div', { class: 'name', text: 'Connect your HubSpot' }), el('div', { class: 'meta', text: 'Hubble needs your own HubSpot key before it can check this page.' }),
        el('div', { class: 'btns' }, [btn('Open settings', () => h.openSettings(), true)])]));
    } else if (state.phase === 'error') {
      body.push(el('section', {}, [note('bad', [state.error]), el('div', { class: 'btns' }, [btn('Try again', () => h.recheck(), true), btn('Open settings', () => h.openSettings())])]));
    } else {
      body.push(company(state));
      if (state.scrape.kind === 'person') body.push(person(state));
    }
    draw(el('div', { class: 'card' + (state.collapsed ? ' small' : ''), role: 'complementary', 'aria-label': 'Hubble' }, [
      header([icon('refresh', 'Read the page again', () => h.recheck()), icon(state.collapsed ? 'plus' : 'minus', state.collapsed ? 'Open' : 'Fold', () => h.fold()), icon('close', 'Hide on this page', () => HC.hide())]),
      ...body,
    ]));
  };
  // Shown the moment the page changes, so the last person's details never stay up.
  HC.renderLoading = function () {
    draw(el('div', { class: 'card' }, [header([icon('close', 'Hide on this page', () => HC.hide())]), el('section', {}, [wait('One moment…')])]));
  };
  HC.removePanel = function () {
    box.remove();
    inside.replaceChildren();
  };
})();
