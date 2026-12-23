// hubspot.js: the few HubSpot calls Hubble needs, and nothing else.

const BASE = 'https://api.hubapi.com';
const FUZZY_CAP = 100; // most records a name search returns
const PER_SECOND = 4;   // HubSpot allows five searches a second for the whole account

const MAIN_COMPANY = 1;  // HubSpot's own association types
const ALSO_AT_COMPANY = 279;
const MESSAGE_TO_CONTACT = 81;

const COMPANY_FIELDS = ['name', 'domain', 'website', 'linkedin_company_page', 'hubspot_owner_id'];
const CONTACT_FIELDS = ['firstname', 'lastname', 'email', 'hs_additional_emails', 'jobtitle', 'phone', 'hs_linkedin_url', 'hubspot_owner_id'];
const MESSAGE_ID_FIELD = 'hc_linkedin_message_id';

// Everything Hubble can use. The first group is required.
const SCOPES = {
  required: ['crm.objects.contacts.read', 'crm.objects.contacts.write', 'crm.objects.companies.read', 'crm.objects.companies.write', 'crm.objects.owners.read'],
  deals: ['crm.objects.deals.read'],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// HubSpot says which scopes a refused call was missing. Pass that on.
function missingScopes(json) {
  const found = new Set();
  for (const e of (json && json.errors) || []) {
    const c = e.context || {};
    for (const s of [...(c.requiredGranularScopes || []), ...(c.requiredScopes || [])]) found.add(s);
  }
  return [...found];
}
function explain(status, json, text) {
  if (status === 401) return 'HubSpot did not accept the key. Check it in Hubble’s settings.';
  if (status === 403) {
    const s = missingScopes(json);
    return 'The HubSpot key is not allowed to do this.' + (s.length ? ' Missing scope: ' + s.join(', ') + '.' : ' Check its scopes in HubSpot.');
  }
  if (status === 429) return 'HubSpot’s request limit is reached. Try again in a moment.';
  return (json && (json.message || json.error)) || String(text || '').slice(0, 200) || 'HubSpot answered ' + status + '.';
}

function makeClient({ token, fetch, perSecond = PER_SECOND }) {
  if (!token) throw new Error('No HubSpot key saved yet.');

  // Searches wait their turn, so opening several profiles at once stays within the limit.
  // A tenth of a second is added, because a search leaves a little later than its turn.
  const started = [], second = 1100;
  async function myTurn() {
    for (;;) {
      const now = Date.now();
      while (started.length && now - started[0] >= second) started.shift();
      if (started.length < perSecond) { started.push(now); return; }
      await sleep(started[0] + second - now);
    }
  }

  async function call(method, path, body) {
    const init = { method, headers: { Authorization: 'Bearer ' + token } };
    if (body !== undefined && body !== null) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    // Only reads are retried. A create that timed out may still have worked, and
    // sending it again would make the duplicate this tool exists to prevent.
    const searching = path.endsWith('/search');
    const tries = method === 'GET' || searching || path.includes('/batch/read') ? 4 : 1;
    let last = null;
    for (let i = 1; i <= tries; i++) {
      if (searching) await myTurn();
      let res;
      try {
        res = await fetch(BASE + path, init);
      } catch (e) {
        last = new Error('HubSpot could not be reached. Check your connection.');
        if (i < tries) { await sleep(400 * i); continue; }
        throw last;
      }
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch (_) { /* not JSON */ }
      if (res.ok) return json;
      if ([429, 502, 503, 504].includes(res.status) && i < tries) {
        const wait = parseInt(res.headers.get('retry-after') || '', 10);
        // Other tools use the same limit, so give them a full second.
        await sleep(Number.isFinite(wait) ? wait * 1000 : (res.status === 429 ? 1000 : 400) * i);
        continue;
      }
      const err = new Error(explain(res.status, json, text));
      err.status = res.status;
      err.body = json || text;
      throw err;
    }
    throw last || new Error('HubSpot did not answer.');
  }

  // ---- searches ------------------------------------------------------------
  // Newest first, so if a broad search hits its limit we still see the records
  // most likely to matter.
  const NEWEST = [{ propertyName: 'hs_lastmodifieddate', direction: 'DESCENDING' }];
  const is = (propertyName, operator, value) => ({ filters: [{ propertyName, operator, value }] }); // groups are OR'd

  async function search(type, filterGroups, properties, limit) {
    const j = await call('POST', '/crm/v3/objects/' + type + '/search', { filterGroups, sorts: NEWEST, properties, limit });
    return (j && j.results) || [];
  }
  const companies = (groups, limit) => search('companies', groups, COMPANY_FIELDS, limit);
  const contacts = (groups, limit) => search('contacts', groups, CONTACT_FIELDS, limit);
  const unique = (list) => { const seen = new Set(); return list.filter((x) => !seen.has(x.id) && seen.add(x.id)); };

  // Exact domain first and on its own, so a broad word search can never push the
  // right record out of the results. The caller still checks the domain of each hit.
  async function companyByDomain(domain, token, aliases) {
    const spellings = (aliases && aliases.length ? aliases : [domain]).filter(Boolean).slice(0, 5);
    const exact = await companies(spellings.map((d) => is('domain', 'EQ', d)), 10);
    if (!token) return exact;
    const broad = await companies([is('domain', 'CONTAINS_TOKEN', token), is('website', 'CONTAINS_TOKEN', token)], 25);
    return unique([...exact, ...broad]);
  }
  function companyByLinkedIn(urls) {
    const list = (urls || []).filter(Boolean).slice(0, 5);
    return list.length ? companies(list.map((u) => is('linkedin_company_page', 'EQ', u)), 5) : Promise.resolve([]);
  }
  // One search per word, rarest word first. Together in one search, a common word
  // ("power") would crowd out the one that identifies the company.
  async function companyByNameTokens(tokens) {
    const out = [];
    for (const t of (tokens || []).filter(Boolean).slice(0, 4)) {
      out.push(...await companies([is('name', 'CONTAINS_TOKEN', t)], 30));
      if (out.length >= 60) break;
    }
    return unique(out);
  }
  function companyByExactName(name) {
    return name ? companies([is('name', 'EQ', name)], 10) : Promise.resolve([]);
  }
  // All words at once. For names made only of common words ("Power Group"), this
  // is the only search that finds the few companies containing both.
  function companyByNameAnd(words) {
    const list = (words || []).filter(Boolean).slice(0, 4);
    if (list.length < 2) return Promise.resolve([]);
    return companies([{ filters: list.map((w) => ({ propertyName: 'name', operator: 'CONTAINS_TOKEN', value: w })) }], 25);
  }

  function contactByLinkedIn(urls) {
    const list = (urls || []).filter(Boolean).slice(0, 5);
    return list.length ? contacts(list.map((u) => is('hs_linkedin_url', 'EQ', u)), 5) : Promise.resolve([]);
  }
  // Reading by address comes first: HubSpot's search takes a while to see a contact that
  // someone has just created, this doesn't.
  async function contactByEmail(email) {
    const exact = await call('GET', '/crm/v3/objects/contacts/' + encodeURIComponent(email) + '?idProperty=email&properties=' + CONTACT_FIELDS.join(','))
      .catch((e) => { if (e.status === 404) return null; throw e; });
    return exact ? [exact] : contacts([is('email', 'EQ', email), is('hs_additional_emails', 'CONTAINS_TOKEN', email)], 5);
  }
  // Both name fields: list imports often put the full name into the first-name
  // field, and a last-name search alone would miss those people.
  async function contactByName(tokens) {
    const list = (Array.isArray(tokens) ? tokens : [tokens]).filter(Boolean).slice(0, 5);
    if (!list.length) return [];
    const [last, first] = await Promise.all([
      contacts(list.map((t) => is('lastname', 'CONTAINS_TOKEN', t)), FUZZY_CAP),
      contacts(list.map((t) => is('firstname', 'CONTAINS_TOKEN', t)), FUZZY_CAP),
    ]);
    return unique([...last, ...first]);
  }

  // ---- reads ---------------------------------------------------------------
  const getContact = (id) => call('GET', '/crm/v3/objects/contacts/' + id + '?properties=' + CONTACT_FIELDS.join(','));
  const getCompany = (id) => call('GET', '/crm/v3/objects/companies/' + id + '?properties=' + COMPANY_FIELDS.join(','));
  const linkedIds = (j) => ((j && j.results) || []).map((r) => r.toObjectId).filter(Boolean);

  const ownerNames = {};
  async function resolveOwner(id) {
    if (!id) return '';
    if (ownerNames[id] === undefined) {
      const o = await call('GET', '/crm/v3/owners/' + id).catch(() => null);
      ownerNames[id] = o ? ([o.firstName, o.lastName].filter(Boolean).join(' ') || o.email || '') : '';
    }
    return ownerNames[id];
  }
  async function owners() {
    const out = [];
    let after = '';
    for (let page = 0; page < 10; page++) {
      const j = await call('GET', '/crm/v3/owners?limit=100' + (after ? '&after=' + after : ''));
      for (const o of (j && j.results) || []) out.push({ id: String(o.id), name: [o.firstName, o.lastName].filter(Boolean).join(' ') || o.email || String(o.id), email: o.email || '' });
      after = j && j.paging && j.paging.next && j.paging.next.after;
      if (!after) break;
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  let stages = null;
  async function stageNames() {
    if (stages) return stages;
    const map = {};
    const j = await call('GET', '/crm/v3/pipelines/deals').catch(() => null);
    for (const p of (j && j.results) || []) for (const s of p.stages || []) map[s.id] = s.label;
    if (j) stages = map;
    return map;
  }
  // All deals of a company, open ones first.
  async function dealsForCompany(companyId) {
    const ids = linkedIds(await call('GET', '/crm/v4/objects/companies/' + companyId + '/associations/deals?limit=50'));
    if (!ids.length) return [];
    const [batch, names] = await Promise.all([
      call('POST', '/crm/v3/objects/deals/batch/read', {
        properties: ['dealname', 'amount', 'deal_currency_code', 'dealstage', 'hs_is_closed', 'hs_is_closed_won'],
        inputs: ids.map((id) => ({ id: String(id) })),
      }),
      stageNames(),
    ]);
    return ((batch && batch.results) || []).map((d) => {
      const p = d.properties || {};
      return {
        id: d.id,
        name: p.dealname || 'Unnamed deal',
        amount: p.amount || '',
        currency: p.deal_currency_code || '',
        stage: names[p.dealstage] || '',
        closed: p.hs_is_closed === 'true',
        won: p.hs_is_closed_won === 'true',
      };
    }).sort((a, b) => Number(a.closed) - Number(b.closed));
  }
  const companiesOf = async (contactId) => ((await call('GET', '/crm/v4/objects/contacts/' + contactId + '/associations/companies?limit=100')) || {}).results || [];
  // Someone can belong to several companies. HubSpot marks the main one.
  async function companyForContact(contactId) {
    const all = await companiesOf(contactId);
    const main = all.find((r) => (r.associationTypes || []).some((t) => t.typeId === MAIN_COMPANY)) || all[0];
    return main ? getCompany(main.toObjectId).catch(() => null) : null;
  }
  async function contactsForCompany(companyId, limit) {
    const ids = linkedIds(await call('GET', '/crm/v4/objects/companies/' + companyId + '/associations/contacts?limit=' + (limit || 100)));
    if (!ids.length) return [];
    const j = await call('POST', '/crm/v3/objects/contacts/batch/read', { properties: CONTACT_FIELDS, inputs: ids.map((id) => ({ id: String(id) })) });
    return (j && j.results) || [];
  }

  // ---- writes --------------------------------------------------------------
  const createCompany = async (properties) => (await call('POST', '/crm/v3/objects/companies', { properties })).id;
  const updateCompany = (id, properties) => call('PATCH', '/crm/v3/objects/companies/' + id, { properties });
  const updateContact = (id, properties) => call('PATCH', '/crm/v3/objects/contacts/' + id, { properties });
  async function createContact(properties, companyId) {
    const body = { properties };
    if (companyId) {
      body.associations = [{
        to: { id: String(companyId) },
        types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: MAIN_COMPANY }],
      }];
    }
    return (await call('POST', '/crm/v3/objects/contacts', body)).id;
  }
  // The first company becomes the main one. A second is added beside it, so linking never
  // changes someone's main company.
  async function associateContactCompany(contactId, companyId) {
    const all = await companiesOf(contactId);
    if (all.some((r) => String(r.toObjectId) === String(companyId))) return;
    await call('PUT', '/crm/v4/objects/contacts/' + contactId + '/associations/companies/' + companyId,
      [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: all.length ? ALSO_AT_COMPANY : MAIN_COMPANY }]);
  }

  // ---- LinkedIn messages on the contact's timeline ----------------------------
  // Each message carries its own ID in one custom field, so syncing the same
  // conversation again never logs a message twice.
  async function messageById(id) {
    const j = await call('POST', '/crm/v3/objects/communications/search', {
      filterGroups: [is(MESSAGE_ID_FIELD, 'EQ', String(id))], properties: [MESSAGE_ID_FIELD], limit: 1,
    });
    return (j && j.results && j.results[0]) || null;
  }
  const createMessage = async (properties, contactId) => (await call('POST', '/crm/v3/objects/communications', {
    properties,
    associations: [{
      to: { id: String(contactId) },
      types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: MESSAGE_TO_CONTACT }],
    }],
  })).id;
  // Creates that custom field once. Returns true if it was already there.
  async function ensureMessageField() {
    const there = await call('GET', '/crm/v3/properties/communications/' + MESSAGE_ID_FIELD).catch((e) => {
      if (e.status === 404) return null;
      throw e;
    });
    if (there) return true;
    const groups = await call('GET', '/crm/v3/properties/communications/groups');
    const names = ((groups && groups.results) || []).map((g) => g.name);
    const groupName = names.find((n) => /communication_?information/.test(n)) || names[0] || 'communicationinformation';
    await call('POST', '/crm/v3/properties/communications', {
      name: MESSAGE_ID_FIELD, label: 'LinkedIn message ID (Hubble)', type: 'string', fieldType: 'text', groupName, hasUniqueValue: true,
    });
    return false;
  }

  // ---- the key itself --------------------------------------------------------
  // Which account the key belongs to, and what it may do. The scope list only
  // comes back for some key types, so its absence is not an error.
  async function account() {
    const a = await call('GET', '/account-info/v3/details');
    return { portalId: String(a.portalId || ''), appHost: a.uiDomain || 'app.hubspot.com' };
  }
  async function scopes() {
    const j = await call('POST', '/oauth/v2/private-apps/get/access-token-info', { tokenKey: token }).catch(() => null);
    return j && Array.isArray(j.scopes) ? j.scopes : null;
  }

  return {
    companyByDomain, companyByLinkedIn, companyByNameTokens, companyByExactName, companyByNameAnd,
    contactByLinkedIn, contactByEmail, contactByName,
    getContact, getCompany, resolveOwner, owners, dealsForCompany, companyForContact, contactsForCompany,
    createCompany, createContact, updateContact, updateCompany, associateContactCompany,
    messageById, createMessage, ensureMessageField, account, scopes,
  };
}

export { makeClient, FUZZY_CAP, MESSAGE_ID_FIELD, SCOPES };
