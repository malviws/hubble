// demo.js: runs the real panel and the real core against the made-up services.

import { createCore } from '../core/core.js';
import { makeClient } from '../core/hubspot.js';
import { makeCache, memoryArea } from '../core/cache.js';
import { DEFAULTS, forPanel } from '../core/settings.js';
import { createFake } from './fake.js';
import { world, profiles, icpDescription } from './sample_data.js';

const HC = window.HC;
const { el } = HC;
const settings = { ...DEFAULTS, hubspotToken: 'sample', ownerId: '501', apolloApiKey: 'sample', lushaApiKey: 'sample', anthropicApiKey: 'sample', icpDescription };
const fake = createFake(world, { delay: 90 });
const core = createCore({ settings, fetch: fake.fetch, hs: makeClient({ token: 'sample', fetch: fake.fetch }), cache: (name, ttl) => makeCache(memoryArea(), name, ttl) });

const ASK = {
  PING: () => forPanel(settings),
  MATCH: (m) => core.match(m.context, m.again),
  ENRICH: (m) => core.enrich(m.query),
  ADD: (m) => core.add(m.payload),
  LINK_CONTACT: (m) => core.linkContact(m.payload),
  LINK_COMPANY: (m) => core.linkCompany(m.payload),
  UPDATE_CONTACT: (m) => core.updateContact(m.payload),
  ICP: (m) => core.fit(m.subject),
  OPEN_SETTINGS: () => window.open('../settings/settings.html'),
};
HC.SAMPLE = true;
HC.send = async (type, extra) => ASK[type](extra || {});

const current = () => profiles.find((p) => '#' + p.id === location.hash) || profiles[0];
HC.page = {
  type: () => current().page.kind,
  key: () => current().id,
  read: () => ({ ...current().page }),
  ready: async () => true,
  loadMore: async () => false,
};

function draw() {
  const p = current();
  const { page } = p;
  const name = page.fullName || page.name;
  document.getElementById('tabs').replaceChildren(...profiles.map((x) => el('a', { href: '#' + x.id, 'aria-current': x === p ? 'page' : null }, [x.tab])));
  document.getElementById('profile').replaceChildren(
    el('div', { class: 'who' }, [
      el('div', { class: 'initials' + (page.kind === 'company' ? ' company' : ''), 'aria-hidden': 'true', text: name.split(/[\s&]+/).slice(0, 2).map((w) => w[0]).join('') }),
      el('div', {}, [el('h2', { text: name }), el('p', { text: page.kind === 'company' ? page.tagline : page.jobTitle + ' at ' + page.companyName }), el('p', { class: 'soft', text: page.kind === 'company' ? page.industry : 'Sample profile' })]),
    ]),
    el('h3', { text: 'About' }), el('p', { text: p.about }),
    ...(page.kind === 'person' ? [el('h3', { text: 'Experience' }), el('p', { text: page.jobTitle }), el('p', { class: 'soft', text: page.companyName + ', ' + p.since })] : [])
  );
}
window.addEventListener('hashchange', draw);
draw();
document.body.append(el('script', { src: '../content/main.js' }));
