// enrich.js: work email and phone from Apollo and Lusha, with the user's own keys.
//
// Both answer in the same shape: { emails, phones, title, companyName, domain }.

import { isValidEmail, isPlaceholderEmail, isFreeMail } from './match.js';

const usable = (e) => isValidEmail(e) && !isPlaceholderEmail(e);
const uniq = (list) => [...new Set(list.filter(Boolean).map((s) => String(s).trim()).filter(Boolean))];

// Some fields arrive as objects ({ name: ... }). HubSpot only takes text.
function str(v) {
  if (v == null) return '';
  if (typeof v === 'object') return str(v.name || v.title || v.value || v.label || '');
  return String(v).trim();
}
async function readJson(res, provider) {
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* not JSON */ }
  if (res.ok) return json;
  if (res.status === 401) throw new Error(provider + ' did not accept the key.');
  // Not a wrong key: this key or this plan may not use the lookup.
  if (res.status === 403) throw new Error(provider + ' refused the lookup. Check that your ' + provider + ' plan allows it' + (provider === 'Apollo' ? ' and that the key may use “api/v1/people/match”.' : '.'));
  if (res.status === 402 || res.status === 429) throw new Error(provider + ' is out of credits or over its request limit.');
  throw new Error(provider + ' answered ' + res.status + (json && (json.error || json.message) ? ': ' + str(json.error || json.message).slice(0, 160) : '.'));
}

async function apollo(fetch, settings, q) {
  const res = await fetch('https://api.apollo.io/api/v1/people/match', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache', 'X-Api-Key': settings.apolloApiKey },
    body: JSON.stringify({
      first_name: q.firstName || undefined,
      last_name: q.lastName || undefined,
      name: q.fullName || undefined,
      organization_name: q.companyName || undefined,
      domain: q.domain || undefined,
      linkedin_url: q.linkedinUrl || undefined,
      reveal_personal_emails: !!settings.personalEmails,
    }),
  });
  const p = ((await readJson(res, 'Apollo')) || {}).person;
  if (!p) return { emails: [], phones: [] };
  const org = p.organization || {};
  return {
    emails: uniq([p.email, ...(p.personal_emails || []), ...(p.contact_emails || []).map((e) => e && e.email)]),
    phones: uniq([...(p.phone_numbers || []).map((x) => x && (x.sanitized_number || x.raw_number)), p.sanitized_phone]),
    title: str(p.title),
    companyName: str(org.name),
    domain: str(org.primary_domain || org.website_url),
  };
}

async function lusha(fetch, settings, q) {
  const who = {
    firstName: q.firstName || undefined, lastName: q.lastName || undefined, companyName: q.companyName || undefined,
    companyDomain: q.domain || undefined, linkedinUrl: q.linkedinUrl || undefined,
  };
  const res = await fetch('https://api.lusha.com/v3/contacts/search-and-enrich', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', api_key: settings.lushaApiKey },
    body: JSON.stringify({ contacts: [who], reveal: ['emails', 'phones'] }),
  });
  const p = (((await readJson(res, 'Lusha')) || {}).results || [])[0] || {};
  // "Not found" is an answer. A failed lookup must not pass for one.
  if (p.error && p.error.code === 'ENRICH_FAILED') throw new Error('Lusha could not look this person up. Try again later.');
  const company = p.company || {};
  return {
    emails: uniq((p.emails || []).filter((e) => e && (settings.personalEmails || e.type !== 'private')).map((e) => e.email)),
    phones: uniq((p.phones || []).filter((x) => x && !x.doNotCall).map((x) => x.number)),
    title: str(p.jobTitle),
    companyName: str(company.name),
    domain: str(company.domain).replace(/^www\./, ''),
  };
}

const PROVIDERS = [
  { name: 'Apollo', key: 'apolloApiKey', run: apollo },
  { name: 'Lusha', key: 'lushaApiKey', run: lusha },
];

// Ask every provider that has a key and merge the answers: one often has the
// phone number the other lacks. "jobs" keeps apart which title, company and website belong together.
async function enrichPerson(fetch, settings, q) {
  const out = { found: false, emails: [], phones: [], jobs: [], sources: [], asked: [], problems: [] };
  for (const p of PROVIDERS) {
    if (!settings[p.key]) continue;
    out.asked.push(p.name);
    try {
      const r = await p.run(fetch, settings, q);
      const emails = r.emails.map((e) => e.toLowerCase()).filter(usable).filter((e) => settings.personalEmails || !isFreeMail(e));
      if (emails.length || r.phones.length) out.sources.push(p.name);
      out.emails = uniq([...out.emails, ...emails]);
      out.phones = uniq([...out.phones, ...r.phones]);
      out.jobs.push({ title: r.title || '', companyName: r.companyName || '', domain: r.domain || '' });
    } catch (e) {
      out.problems.push(e.message);
    }
  }
  out.found = out.emails.length > 0 || out.phones.length > 0;
  // The email is what proves two records are the same person. If a provider failed
  // and no email came back, that is not the same as "this person has no email".
  out.errored = out.problems.length > 0 && out.emails.length === 0;
  return out;
}

export { enrichPerson };
