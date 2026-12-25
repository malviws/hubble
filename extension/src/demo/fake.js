// fake.js: made-up HubSpot, Apollo, Lusha and Claude, kept in memory.
//
// The sample page and the tests run Hubble's real code against this, so they need
// no keys and never touch the network. Search works like HubSpot's: "contains"
// compares whole words, and new records take a moment to show up.

const words = (s) => String(s || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
const pickProps = (o, names) => Object.fromEntries((names || Object.keys(o)).map((n) => [n, o[n] == null ? null : o[n]]));

function createFake(data = {}, { delay = 0, indexDelay = 0 } = {}) {
  const db = {
    companies: (data.companies || []).map((x) => ({ id: String(x.id), at: 0, properties: { ...x.properties } })),
    contacts: (data.contacts || []).map((x) => ({ id: String(x.id), at: 0, properties: { ...x.properties } })),
    deals: (data.deals || []).map((x) => ({ id: String(x.id), at: 0, properties: { ...x.properties } })),
    communications: [],
  };
  const links = new Set((data.links || []).map(([contact, company]) => 'contacts:' + contact + '>companies:' + company));
  for (const d of data.deals || []) links.add('deals:' + d.id + '>companies:' + d.company);
  // Everyone's main company. The last one named in the sample data, or the first one linked.
  const main = new Map((data.links || []).map(([contact, company]) => [String(contact), String(company)]));
  let nextId = 100001;
  let messageField = false;
  const calls = [];
  const failures = [];

  const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
  const refuse = (status, message, extra) => json({ status: 'error', message, ...extra }, status);

  function hit(record, f) {
    const v = record.properties[f.propertyName];
    if (v == null || v === '') return false;
    if (f.operator === 'EQ') return same(v, f.value);
    if (String(f.value).includes('@')) return String(v).toLowerCase().split(/[;,\s]+/).includes(String(f.value).toLowerCase());
    const have = words(v);
    return words(f.value).every((w) => have.includes(w));
  }
  const linked = (from, id, to) => [...links].map((l) => l.split('>').map((x) => x.split(':')))
    .flatMap(([a, b]) => (a[0] === from && a[1] === id && b[0] === to ? [b[1]] : b[0] === from && b[1] === id && a[0] === to ? [a[1]] : []));

  function hubspot(method, path, query, body) {
    let m;
    if (path === '/account-info/v3/details') return json({ portalId: 1234567, uiDomain: 'app.hubspot.com' });
    if (path === '/oauth/v2/private-apps/get/access-token-info') return data.scopes ? json({ scopes: data.scopes }) : refuse(400, 'Not a private app token');
    if (path === '/crm/v3/owners') return json({ results: data.owners || [] });
    if ((m = path.match(/^\/crm\/v3\/owners\/(\d+)$/))) { const o = (data.owners || []).find((x) => x.id === m[1]); return o ? json(o) : refuse(404, 'No such owner'); }
    if (path === '/crm/v3/pipelines/deals') return json({ results: [{ stages: Object.entries(data.stages || {}).map(([id, label]) => ({ id, label })) }] });

    if (path === '/crm/v3/properties/communications/groups') return json({ results: [{ name: 'communication_information' }] });
    if (path.startsWith('/crm/v3/properties/communications')) {
      if (method === 'POST') { messageField = true; return json(body, 201); }
      return messageField ? json({ name: 'hc_linkedin_message_id' }) : refuse(404, 'Property does not exist');
    }

    if ((m = path.match(/^\/crm\/v3\/objects\/(\w+)\/search$/))) {
      const visible = db[m[1]].filter((r) => Date.now() - r.at >= indexDelay);
      const found = visible.filter((r) => body.filterGroups.some((g) => g.filters.every((f) => hit(r, f))));
      return json({ total: found.length, results: found.slice(0, body.limit || 10).map((r) => ({ id: r.id, properties: pickProps(r.properties, body.properties) })) });
    }
    if ((m = path.match(/^\/crm\/v3\/objects\/(\w+)\/batch\/read$/))) {
      const ids = body.inputs.map((x) => String(x.id));
      return json({ results: db[m[1]].filter((r) => ids.includes(r.id)).map((r) => ({ id: r.id, properties: pickProps(r.properties, body.properties) })) });
    }
    if ((m = path.match(/^\/crm\/v3\/objects\/(\w+)$/)) && method === 'POST') {
      const type = m[1];
      const p = body.properties;
      if (type === 'contacts' && p.email && db.contacts.some((c) => same(c.properties.email, p.email))) return refuse(409, 'Contact already exists.');
      if (type === 'communications' && !messageField) return refuse(400, 'Property "hc_linkedin_message_id" does not exist');
      if (type === 'communications' && db.communications.some((c) => c.properties.hc_linkedin_message_id === p.hc_linkedin_message_id)) return refuse(409, 'Value is not unique');
      const record = { id: String(nextId++), at: Date.now(), properties: { ...p } };
      db[type].push(record);
      for (const a of body.associations || []) {
        links.add(type + ':' + record.id + '>' + (type === 'contacts' ? 'companies' : 'contacts') + ':' + a.to.id);
        if (type === 'contacts') main.set(record.id, String(a.to.id));
      }
      return json({ id: record.id, properties: record.properties }, 201);
    }
    if ((m = path.match(/^\/crm\/v3\/objects\/(\w+)\/([^/]+)$/))) {
      const key = decodeURIComponent(m[2]);
      const r = db[m[1]].find((x) => (query.get('idProperty') ? same(x.properties[query.get('idProperty')], key) : x.id === key));
      if (!r) return refuse(404, 'Object not found');
      if (method === 'PATCH') {
        if (m[1] === 'contacts' && body.properties.email && db.contacts.some((c) => c !== r && same(c.properties.email, body.properties.email))) return refuse(409, 'A contact with this email already exists.');
        Object.assign(r.properties, body.properties);
      }
      return json({ id: r.id, properties: pickProps(r.properties, query.get('properties') ? query.get('properties').split(',') : null) });
    }
    if ((m = path.match(/^\/crm\/v4\/objects\/(\w+)\/(\d+)\/associations\/(\w+)$/))) return json({ results: linked(m[1], m[2], m[3]).map((id) => ({ toObjectId: Number(id), associationTypes: [...(m[1] === 'contacts' && main.get(m[2]) === id ? [{ category: 'HUBSPOT_DEFINED', typeId: 1, label: 'Primary' }] : []), { category: 'HUBSPOT_DEFINED', typeId: 279, label: null }] })) });
    if ((m = path.match(/^\/crm\/v4\/objects\/(\w+)\/(\d+)\/associations\/(\w+)\/(\d+)$/)) && method === 'PUT') {
      links.add(m[1] + ':' + m[2] + '>' + m[3] + ':' + m[4]);
      if (m[1] === 'contacts' && body.some((t) => t.associationTypeId === 1)) main.set(m[2], m[4]); // "main" moves, as in HubSpot
      return json({});
    }
    return refuse(404, 'The fake does not know ' + method + ' ' + path);
  }

  const person = (first, last) => (data.people || []).find((p) => same(p.first, first) && same(p.last, last));
  function apollo(body) {
    const p = person(body.first_name, body.last_name);
    if (!p || !p.apollo) return json({ person: null });
    return json({ person: { email: p.apollo.email || null, personal_emails: body.reveal_personal_emails ? p.apollo.personal || [] : [], phone_numbers: (p.apollo.phones || []).map((n) => ({ sanitized_number: n })), title: p.title, organization: { name: p.company, primary_domain: p.domain } } });
  }
  function lusha(body) {
    const p = person(body.contacts[0].firstName, body.contacts[0].lastName);
    if (!p || !p.lusha) return json({ results: [{ error: { code: 'NOT_FOUND', message: 'Contact not found' } }] });
    return json({ results: [{ emails: (p.lusha.emails || []).map((email) => ({ email })), phones: (p.lusha.phones || []).map((number) => ({ number })), jobTitle: { title: p.title }, company: { name: p.company, domain: p.domain } }] });
  }
  function claude(body) {
    const name = (body.messages[0].content.match(/^Name: (.+)$/m) || [])[1];
    const fit = (data.fits || {})[name] || { verdict: 'Review', reason: 'The page says too little about this company.' };
    return json({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: JSON.stringify(fit) }] });
  }

  async function fetch(url, init = {}) {
    const u = new URL(url);
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, host: u.host, path: u.pathname, body, headers: init.headers || {} });
    if (delay) await new Promise((r) => setTimeout(r, delay));
    const i = failures.findIndex((f) => f.method === method && u.pathname.includes(f.path));
    if (i >= 0) {
      const f = failures[i];
      if (--f.times <= 0) failures.splice(i, 1);
      if (f.status === 0) throw new TypeError('Failed to fetch');
      return refuse(f.status, f.message || 'Something went wrong', f.extra);
    }
    if (u.host === 'api.hubapi.com') return hubspot(method, u.pathname, u.searchParams, body);
    if (u.host === 'api.apollo.io') return apollo(body);
    if (u.host === 'api.lusha.com') return lusha(body);
    if (u.host === 'api.anthropic.com') return u.pathname === '/v1/models' ? json({ data: [] }) : claude(body);
    return refuse(404, 'Unknown host ' + u.host);
  }

  return {
    fetch, db, calls, main,
    fail: (method, path, status, more = {}) => failures.push({ method, path, status, times: 1, ...more }),
    count: (method, path) => calls.filter((c) => c.method === method && (c.host + c.path).endsWith(path)).length,
  };
}

export { createFake };
