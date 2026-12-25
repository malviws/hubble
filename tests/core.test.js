import test from 'node:test';
import assert from 'node:assert/strict';
import { createCore } from '../extension/src/core/core.js';
import { makeClient } from '../extension/src/core/hubspot.js';
import { makeCache, memoryArea } from '../extension/src/core/cache.js';
import { DEFAULTS } from '../extension/src/core/settings.js';
import { createFake } from '../extension/src/demo/fake.js';
import { world, icpDescription } from '../extension/src/demo/sample_data.js';

function setup(settings = {}, { data = {}, wrap = (f) => f, perSecond = 1000, ...options } = {}) {
  const fake = createFake({ ...world, ...data }, options);
  const through = wrap(fake.fetch, fake);
  const all = { ...DEFAULTS, hubspotToken: 'test', apolloApiKey: 'test', lushaApiKey: 'test', ownerId: '501', ...settings };
  const area = memoryArea();
  const core = createCore({ settings: all, fetch: through, hs: makeClient({ token: 'test', fetch: through, perSecond }), cache: (n, ttl) => makeCache(area, n, ttl) });
  return { fake, core };
}
const searches = (fake, type) => fake.count('POST', '/crm/v3/objects/' + type + '/search');
const li = 'https://www.linkedin.com/';
const ines = { firstName: 'Ines', lastName: 'Carvalho', jobTitle: 'Supply Chain Manager', linkedinUrl: li + 'in/ines-carvalho-sample' };
const alder = { name: 'Alder & Finch Logistics', domain: 'alderfinch.example' };
const NEW_CONTACT = '/crm/v3/objects/contacts';
const NEW_COMPANY = '/crm/v3/objects/companies';

test('recognises a known person by LinkedIn URL and shows company, owner and deals', async () => {
  const { core } = setup();
  const m = await core.match({ firstName: 'Nora', lastName: 'Keller', companyName: 'Something Else', personLinkedinUrl: li + 'in/nora-keller-sample/?miniProfile=1' });
  assert.equal(m.contact.status, 'matched');
  assert.equal(m.contact.basis, 'LinkedIn URL');
  assert.equal(m.contact.match.ownerName, 'Mara Lindqvist');
  assert.equal(m.company.match.name, 'Northharbor Foods');
  assert.deepEqual(m.company.deals.map((d) => [d.name, d.stage, d.closed]), [['Planning for three sites', 'Proposal sent', false], ['Pilot in Rostock', 'Won', true]]);
});

test('opening a page never spends lookup credits unless that is switched on', async () => {
  const ctx = { firstName: 'Ines', lastName: 'Carvalho', companyName: alder.name, personLinkedinUrl: ines.linkedinUrl };
  const off = setup();
  assert.equal((await off.core.match(ctx)).contact.status, 'none');
  assert.equal(off.fake.calls.filter((c) => c.host !== 'api.hubapi.com').length, 0);
  const on = setup({ autoEnrich: true });
  assert.equal((await on.core.match(ctx)).contactEnrich.primary, 'ines.carvalho@alderfinch.example');
});

test('adds a new person with email, phone, owner and company', async () => {
  const { core, fake } = setup();
  const r = await core.add({ contact: ines, company: alder });
  assert.equal(r.created.contact, true);
  assert.equal(r.created.company, false);
  assert.equal(r.companyId, '9002');
  const c = fake.db.contacts.at(-1).properties;
  assert.equal(c.email, 'ines.carvalho@alderfinch.example');
  assert.equal(c.phone, '+49 30 23125 042');
  assert.equal(c.hubspot_owner_id, '501');
  assert.equal(c.hs_linkedin_url, 'https://www.linkedin.com/in/ines-carvalho-sample');
});

test('a second click adds nobody, even while HubSpot has not indexed the first', async () => {
  const { core, fake } = setup({}, { indexDelay: 60000 });
  await core.add({ contact: ines, company: alder });
  const again = await core.add({ contact: ines, company: alder });
  assert.equal(again.alreadyExists, true);
  assert.equal(fake.count('POST', NEW_CONTACT), 1);
});

test('two clicks at the same time add one person', async () => {
  const { core, fake } = setup({}, { indexDelay: 60000, delay: 5 });
  const both = await Promise.all([core.add({ contact: ines, company: alder }), core.add({ contact: ines, company: alder })]);
  assert.equal(fake.count('POST', NEW_CONTACT), 1);
  assert.equal(both.filter((r) => r.alreadyExists).length, 1);
});

test('finds an existing person by a second email address, also after "add as new"', async () => {
  const contacts = [...world.contacts, { id: 7003, properties: { firstname: 'I.', lastname: 'C.', email: 'office@alderfinch.example', hs_additional_emails: 'info@alderfinch.example;ines.carvalho@alderfinch.example' } }];
  for (const extra of [{}, { forceNew: true }]) {
    const { core, fake } = setup({}, { data: { contacts } });
    const r = await core.add({ contact: ines, company: alder, ...extra });
    assert.equal(r.alreadyExists, true);
    assert.equal(r.contact.id, '7003');
    assert.equal(fake.count('POST', NEW_CONTACT), 0);
  }
});

test('asks when someone with a similar name works there', async () => {
  const { core, fake } = setup({ apolloApiKey: '', lushaApiKey: '' });
  const bob = { firstName: 'Bob', lastName: 'Schönwald', email: 'bob@alderfinch.example' };
  const r = await core.add({ contact: bob, company: alder });
  assert.equal(r.needsContactDecision, true);
  assert.equal(r.candidates[0].id, '7002');
  assert.equal(fake.count('POST', NEW_CONTACT), 0);
  assert.equal((await core.add({ contact: bob, company: alder, forceNew: true })).created.contact, true);
});

test('without an email nothing is created, not even the company', async () => {
  const { core, fake } = setup({ apolloApiKey: '', lushaApiKey: '' });
  const r = await core.add({ contact: { firstName: 'Una', lastName: 'Sorel' }, company: { name: 'Fernmoor Mills', domain: 'fernmoor.example' } });
  assert.equal(r.emailRequired, true);
  assert.equal(fake.count('POST', NEW_COMPANY) + fake.count('POST', NEW_CONTACT), 0);
});

test('a failed search stops the add', async () => {
  const { core, fake } = setup();
  fake.fail('POST', '/contacts/search', 403, { times: 99, extra: { errors: [{ context: { requiredGranularScopes: ['crm.objects.contacts.read'] } }] } });
  await assert.rejects(core.add({ contact: ines, company: alder }), /Missing scope: crm\.objects\.contacts\.read/);
  assert.equal(fake.count('POST', NEW_CONTACT), 0);
});

test('a create that fails is never sent twice, a read is', async () => {
  const { fake } = setup();
  fake.fail('POST', '/contacts/search', 503);
  fake.db.contacts.length = 0;
  // The first search fails once and is repeated. The create loses its connection.
  const post = fake.fetch;
  const core = createCore({
    settings: { ...DEFAULTS, hubspotToken: 'test', apolloApiKey: 'test' },
    hs: makeClient({ token: 'test', fetch: (u, i) => (i && i.method === 'POST' && u.endsWith(NEW_CONTACT) ? (post(u, i), Promise.reject(new TypeError('Failed to fetch'))) : post(u, i)) }),
    fetch: fake.fetch, cache: (n, ttl) => makeCache(memoryArea(), n, ttl),
  });
  await assert.rejects(core.add({ contact: ines, company: alder }), /could not be reached/);
  assert.equal(fake.count('POST', NEW_CONTACT), 1);
});

test('a failed lookup does not pass for "has no email"', async () => {
  const { core, fake } = setup({ lushaApiKey: '' });
  fake.fail('POST', '/people/match', 401, { times: 99 });
  const r = await core.add({ contact: { firstName: 'Ines', lastName: 'Carvalho' }, company: alder });
  assert.equal(r.failed, true);
  assert.match(r.message, /Apollo did not accept the key/);
  assert.equal(fake.count('POST', NEW_CONTACT), 0);
});

test('creates a new company once and links the person to it', async () => {
  const { core, fake } = setup();
  const r = await core.add({ contact: { firstName: 'Tomas', lastName: 'Vrba' }, company: { name: 'Quillstone Dairy', linkedinUrl: li + 'company/quillstone-dairy-sample' } });
  assert.deepEqual(r.created, { company: true, contact: true });
  const c = fake.db.companies.at(-1);
  assert.equal(c.properties.domain, 'quillstone.example');
  assert.equal(r.companyId, c.id);
});

test('asks when a company with a similar name exists', async () => {
  const { core, fake } = setup();
  const r = await core.add({ companyOnly: true, company: { name: 'Brightkettle Tea' } });
  assert.equal(r.needsCompanyDecision, true);
  assert.equal(r.candidates[0].id, '9003');
  assert.equal(fake.count('POST', NEW_COMPANY), 0);
});

test('never creates a company from one common word without a website', async () => {
  const { core, fake } = setup();
  const r = await core.add({ companyOnly: true, createCompany: true, company: { name: 'Harbour' } });
  assert.equal(r.companyInconclusive, true);
  assert.equal(fake.count('POST', NEW_COMPANY), 0);
});

test('several records with one domain: asks instead of picking', async () => {
  const companies = [...world.companies, { id: 9009, properties: { name: 'Alder & Finch Austria', domain: 'alderfinch.example' } }];
  const { core } = setup({}, { data: { companies } });
  const m = await core.match({ companyName: alder.name, companyDomain: alder.domain });
  assert.equal(m.company.status, 'candidates');
  assert.equal(m.company.candidates.length, 2);
});

test('private email addresses stay hidden unless wanted', async () => {
  const q = { firstName: 'Ines', lastName: 'Carvalho' };
  assert.deepEqual((await setup().core.enrich(q)).emails, ['ines.carvalho@alderfinch.example']);
  assert.ok((await setup({ personalEmails: true }).core.enrich(q)).emails.includes('ines.private@mail.example'));
});

test('Lusha: one request with everything known about the person, and only what may be used comes back', async () => {
  // The answer has the shape of the example in Lusha's documentation.
  const answer = {
    requestId: '6e4b1192-9440-42c4-9a3e-793ddef6d73c', billing: { creditsCharged: 3, resultsReturned: 1 },
    results: [{
      id: '4389064654', firstName: 'Ines', lastName: 'Carvalho', fullName: 'Ines Carvalho',
      jobTitle: { title: 'Supply Chain Manager', departments: ['Operations'], seniority: 'Manager' },
      emails: [{ email: 'ines@her-own-domain.example', type: 'private', confidence: 'A' }, { email: 'ines.carvalho@alderfinch.example', type: 'work', confidence: 'A+' }],
      phones: [{ number: '+351210000001', type: 'mobile', doNotCall: true }, { number: '+351210000002', type: 'direct', doNotCall: false }],
      company: { id: '16303253', name: 'Alder & Finch Logistics', domain: 'www.alderfinch.example', industry: 'Logistics' },
    }],
  };
  const sent = [];
  const wrap = (f) => async (url, init) => {
    if (!url.startsWith('https://api.lusha.com/')) return f(url, init);
    sent.push({ url, ...init, body: JSON.parse(init.body) });
    return new Response(JSON.stringify(answer), { status: 200 });
  };
  const q = { firstName: 'Ines', lastName: 'Carvalho', companyName: alder.name, domain: alder.domain, linkedinUrl: ines.linkedinUrl };
  const r = await setup({ apolloApiKey: '' }, { wrap }).core.enrich(q);
  assert.deepEqual([sent[0].url, sent[0].method, sent[0].headers.api_key], ['https://api.lusha.com/v3/contacts/search-and-enrich', 'POST', 'test']);
  assert.deepEqual(sent[0].body, { contacts: [{ firstName: 'Ines', lastName: 'Carvalho', companyName: alder.name, companyDomain: alder.domain, linkedinUrl: ines.linkedinUrl }], reveal: ['emails', 'phones'] });
  assert.deepEqual([r.emails, r.phones, r.title, r.domain], [['ines.carvalho@alderfinch.example'], ['+351210000002'], 'Supply Chain Manager', 'alderfinch.example']);
  assert.ok((await setup({ apolloApiKey: '', personalEmails: true }, { wrap }).core.enrich(q)).emails.includes('ines@her-own-domain.example'));

  // Someone Lusha doesn't know is an answer, a failure is not.
  answer.results = [{ error: { code: 'NOT_FOUND', message: 'Contact not found' } }];
  assert.deepEqual((({ found, errored, problems }) => [found, errored, problems.length])(await setup({ apolloApiKey: '' }, { wrap }).core.enrich(q)), [false, false, 0]);
  answer.results = [{ error: { code: 'ENRICH_FAILED', message: 'Reveal failed' } }];
  const failed = await setup({ apolloApiKey: '' }, { wrap }).core.enrich(q);
  assert.equal(failed.errored, true);
  assert.match(failed.problems[0], /Lusha could not look this person up/);
});

test('linking never replaces another person’s profile', async () => {
  const { core, fake } = setup();
  assert.equal((await core.linkContact({ contactId: '7001', linkedinUrl: li + 'in/someone-else-sample' })).linkConflict, 'different-url');
  assert.equal((await core.linkContact({ contactId: '7002', linkedinUrl: li + 'in/nora-keller-sample' })).linkConflict, 'other-contact');
  assert.equal(fake.calls.filter((c) => c.method === 'PATCH').length, 0);
  assert.equal((await core.linkContact({ contactId: '7002', linkedinUrl: li + 'in/bob-schoenwald-sample' })).linked, true);
  assert.equal(fake.db.contacts[1].properties.hs_linkedin_url, 'https://www.linkedin.com/in/bob-schoenwald-sample');
});

test('saving changes writes only filled fields and refuses a taken email', async () => {
  const { core, fake } = setup();
  const r = await core.updateContact({ contactId: '7001', props: { jobtitle: 'COO', phone: '' } });
  assert.deepEqual(r.fields, ['jobtitle']);
  assert.equal(fake.db.contacts[0].properties.phone, '+49 30 23125 017');
  assert.match((await core.updateContact({ contactId: '7001', props: { email: 'r.schoenwald@alderfinch.example' } })).error, /already has this email/);
  assert.match((await core.updateContact({ contactId: '7001', props: { email: 'nonsense' } })).error, /looks wrong/);
});

test('fit check: sends the company and never a person, and asks once per company', async () => {
  const { core, fake } = setup({ anthropicApiKey: 'test', icpDescription });
  const subject = { name: 'Northharbor Foods', domain: 'northharbor.example', description: 'Frozen fish' };
  assert.deepEqual(await core.fit(subject), { verdict: 'ICP', reason: world.fits['Northharbor Foods'].reason, color: 'green' });
  await core.fit(subject);
  const asked = fake.calls.filter((c) => c.host === 'api.anthropic.com');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].body.output_config.format.type, 'json_schema');
  assert.doesNotMatch(JSON.stringify(asked[0].body), /Keller/);
  // A person's page has no text about the company. The answer from the company's own page counts there too, not the other way round.
  assert.equal((await core.fit({ name: subject.name, domain: subject.domain })).verdict, 'ICP');
  assert.equal(fake.calls.filter((c) => c.host === 'api.anthropic.com').length, 1);
  await core.fit({ name: 'Lumen & Larch Studio', domain: 'lumenlarch.example' });
  await core.fit({ name: 'Lumen & Larch Studio', domain: 'lumenlarch.example', description: 'Packaging and shops' });
  assert.equal(fake.calls.filter((c) => c.host === 'api.anthropic.com').length, 3);
  assert.deepEqual(await setup().core.fit(subject), { off: true });
});

test('messages: a preview writes nothing, and a second sync copies nothing twice', async () => {
  const messages = [
    { text: 'Hello Nora', direction: 'out', timestamp: 1000 }, { text: 'Hi <b>there</b>', direction: 'in', timestamp: 2000 }, { text: '  ', direction: 'in' },
  ];
  const contact = { firstName: 'Nora', lastName: 'Keller', linkedinUrl: li + 'in/nora-keller-sample' };
  const off = setup();
  assert.match((await off.core.logMessages({ contact, messages })).error, /switched off/);

  const { core, fake } = setup({ messageSync: true });
  const client = makeClient({ token: 'test', fetch: fake.fetch });
  assert.equal(await client.ensureMessageField(), false);
  assert.equal(await client.ensureMessageField(), true);
  const p = await core.logMessages({ contact, messages, preview: true });
  assert.equal(p.contact.company, 'Northharbor Foods');
  assert.equal(fake.db.communications.length, 0);
  assert.deepEqual(await core.logMessages({ contact: { contactId: '7001' }, messages, selfName: 'Mara' }), { contactId: '7001', logged: 2, skipped: 1, problems: [] });
  assert.equal((await core.logMessages({ contact: { contactId: '7001' }, messages, selfName: 'Mara' })).logged, 0);
  assert.equal(fake.db.communications[1].properties.hs_communication_body, '<b>Them:</b> Hi &lt;b&gt;there&lt;/b&gt;');
});

// ---- found by reading the code before the first public version ----

const nora = { firstName: 'Nora', lastName: 'Keller', companyName: 'Northharbor Foods', companyDomain: 'northharbor.example', personLinkedinUrl: li + 'in/nora-keller-sample' };

test('a known person needs one search and none for the company', async () => {
  const { core, fake } = setup();
  const m = await core.match(nora);
  assert.equal(m.company.basis, 'contact');
  assert.equal(m.company.resolvedDomain, 'northharbor.example');
  assert.equal(searches(fake, 'contacts'), 1);
  assert.equal(searches(fake, 'companies'), 0);
});

test('going back to a profile asks HubSpot nothing, "read again" and every change do', async () => {
  const { core, fake } = setup();
  const first = await core.match(nora);
  const after = fake.calls.length;
  assert.deepEqual(await core.match(nora), first);
  assert.equal(fake.calls.length, after);
  await core.match(nora, true);
  assert.ok(fake.calls.length > after);

  await core.updateContact({ contactId: '7001', props: { jobtitle: 'COO' } });
  assert.equal((await core.match(nora)).contact.match.jobtitle, 'COO');
});

test('an answer with a gap is not kept', async () => {
  const { core, fake } = setup();
  fake.fail('GET', '/associations/deals', 403, { times: 1 });
  assert.equal((await core.match(nora)).company.deals, null);
  assert.equal((await core.match(nora)).company.deals.length, 2);
});

test('finds someone a colleague added a moment ago, and leaves no company behind', async () => {
  const { core, fake } = setup({}, { indexDelay: 60000 });
  await fake.fetch('https://api.hubapi.com' + NEW_CONTACT, { method: 'POST', body: JSON.stringify({ properties: { email: 'tomas.vrba@quillstone.example', firstname: 'Tomas', lastname: 'Vrba' } }) });
  const r = await core.add({ contact: { firstName: 'Tomas', lastName: 'Vrba', email: 'Tomas.Vrba@quillstone.example' }, company: { name: 'Quillstone Dairy', domain: 'quillstone.example' } });
  assert.equal(r.alreadyExists, true);
  assert.equal(r.basis, 'email');
  assert.equal(fake.count('POST', NEW_COMPANY), 0);
});

test('someone else adds the same person in the same second: shown as already there', async () => {
  let done = false;
  const { core, fake } = setup({}, { indexDelay: 60000, wrap: (fetch) => async (url, init) => {
    if (!done && init && init.method === 'POST' && String(url).endsWith(NEW_CONTACT)) { done = true; await fetch(url, init); }
    return fetch(url, init);
  } });
  const r = await core.add({ contact: ines, company: alder });
  assert.equal(r.alreadyExists, true);
  assert.equal(r.contact.email, 'ines.carvalho@alderfinch.example');
  assert.equal(fake.db.contacts.filter((c) => c.properties.email === 'ines.carvalho@alderfinch.example').length, 1);
});

test('never more than four searches a second', async () => {
  const at = [];
  const fake = createFake(world);
  const hs = makeClient({ token: 'test', fetch: (url, init) => { if (String(url).endsWith('/search')) at.push(Date.now()); return fake.fetch(url, init); } });
  const core = createCore({ settings: { ...DEFAULTS, hubspotToken: 'test' }, fetch: fake.fetch, hs, cache: (n, ttl) => makeCache(memoryArea(), n, ttl) });
  await Promise.all(['Alder', 'Brightkettle', 'Northharbor'].map((n) => core.match({ firstName: 'Tomas', lastName: 'Vrba', companyName: n + ' Works', personLinkedinUrl: li + 'in/' + n + '-sample' })));
  assert.ok(at.length > 5, 'only ' + at.length + ' searches');
  for (let i = 4; i < at.length; i++) assert.ok(at[i] - at[i - 4] >= 995, 'five searches within ' + (at[i] - at[i - 4]) + ' ms');
});

test('messages with the same words are all kept, on every day and within one', async () => {
  const day = 86400000;
  const contact = { contactId: '7001' };
  const messages = [{ text: 'Thanks!', direction: 'in', timestamp: 10 * day }, { text: 'Thanks!', direction: 'in', timestamp: 10 * day + 60000 }, { text: 'Thanks!', direction: 'in', timestamp: 12 * day }, { text: 'Thanks!', direction: 'out', timestamp: 12 * day }];
  const { core, fake } = setup({ messageSync: true });
  await makeClient({ token: 'test', fetch: fake.fetch }).ensureMessageField();
  await makeClient({ token: 'test', fetch: fake.fetch }).ensureMessageField();
  assert.equal((await core.logMessages({ contact, messages })).logged, 4);
  assert.equal((await core.logMessages({ contact, messages })).logged, 0);
  assert.equal(new Set(fake.db.communications.map((c) => c.properties.hc_linkedin_message_id)).size, 4);
});

test('shows the main company of someone with several, and linking never changes it', async () => {
  const data = { links: [['7001', '9003'], ...world.links] }; // 7001 also belongs to 9003, listed first
  const { core, fake } = setup({}, { data });
  assert.equal((await core.match(nora)).company.match.name, 'Northharbor Foods');
  const main = fake.main.get('7001');
  await core.add({ contact: { ...nora, linkedinUrl: nora.personLinkedinUrl }, company: { id: '9002', name: alder.name } });
  await makeClient({ token: 'test', fetch: fake.fetch }).associateContactCompany('7001', '9002');
  assert.equal(fake.main.get('7001'), main);
  assert.equal((await core.match(nora, true)).company.match.name, 'Northharbor Foods');
});

test('a similar company name is a question, the same name is a match', async () => {
  const companies = [...world.companies, { id: 9009, properties: { name: 'Stadtwerke Köln' } }];
  const { core } = setup({}, { data: { companies } });
  assert.equal((await core.match({ companyName: 'Stadtwerke Kiel' })).company.status, 'candidates');
  assert.equal((await core.match({ companyName: 'Stadtwerke Koln GmbH' })).company.status, 'matched');
  const twice = setup({}, { data: { companies: [...companies, { id: 9010, properties: { name: 'Stadtwerke Köln AG' } }] } });
  assert.equal((await twice.core.match({ companyName: 'Stadtwerke Köln' })).company.status, 'candidates');
});

test('someone who only has the same name says nothing about the company', async () => {
  const { core } = setup();
  const other = { firstName: 'Nora', lastName: 'Keller', personLinkedinUrl: li + 'in/another-nora-keller-sample' };
  for (const companyName of ['Lumen & Larch Studio', '']) {
    const m = await core.match({ ...other, companyName });
    assert.equal(m.contact.status, 'possible');
    assert.equal(m.company.status, 'none');
    assert.equal(m.company.resolvedDomain, '');
  }
});

test('the work email names the company of a known contact, if nothing else does', async () => {
  const links = world.links.filter(([contact]) => String(contact) !== '7001');
  const { core } = setup({}, { data: { links } });
  const m = await core.match({ ...nora, companyName: '', companyDomain: '' });
  assert.deepEqual([m.company.basis, m.company.match.name], ['contact email', 'Northharbor Foods']);
  assert.equal((await core.match({ ...nora, companyName: 'Lumen & Larch Studio', companyDomain: '' })).company.status, 'none');
});

test('a lookup that still knows the former employer does not choose the company', async () => {
  const people = [{ first: 'Tilda', last: 'Brandt', title: 'Buyer', company: 'Northharbor Foods', domain: 'northharbor.example', apollo: { email: 'tilda.brandt@northharbor.example' } }];
  const contact = { firstName: 'Tilda', lastName: 'Brandt', email: 'tilda@lumenlarch.example', linkedinUrl: li + 'in/tilda-brandt-sample' };
  const { core, fake } = setup({ autoEnrich: true }, { data: { people } });
  const seen = await core.match({ firstName: 'Tilda', lastName: 'Brandt', companyName: 'Lumen & Larch Studio', personLinkedinUrl: contact.linkedinUrl });
  assert.equal(seen.company.status, 'none');
  assert.deepEqual([seen.contactEnrich.primary, seen.contactEnrich.title, seen.contactEnrich.domain], ['tilda.brandt@northharbor.example', '', '']);
  const r = await core.add({ contact, company: { name: 'Lumen & Larch Studio' } });
  assert.deepEqual(r.created, { company: false, contact: true });
  assert.equal(r.companyId, null);
  assert.equal(r.companyUnverified, true);
  assert.equal(fake.db.contacts.at(-1).properties.jobtitle, undefined);
  // The same answer counts once the page names that company, also with a longer name, or none at all.
  for (const name of ['Northharbor Foods Germany', '']) assert.equal((await core.enrich({ ...contact, companyName: name })).domain, 'northharbor.example');
});

test('a key without access to the lookup is not called a wrong key', async () => {
  const { core, fake } = setup();
  fake.fail('POST', '/people/match', 403);
  fake.fail('POST', '/search-and-enrich', 403);
  const r = await core.enrich({ firstName: 'Ines', lastName: 'Carvalho' });
  assert.match(r.problems[0], /^Apollo refused the lookup\. .*people\/match/);
  assert.match(r.problems[1], /^Lusha refused the lookup\. .*plan allows it\.$/);
});
