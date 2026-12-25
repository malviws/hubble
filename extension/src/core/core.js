// core.js: what happens when the panel asks for something.
//
// No browser APIs in here, so exactly the same code runs in the extension, on the
// sample page and in the tests.
//
// The rule behind all of it: never create a record that might already exist. If
// something can't be checked, stop and say so.

import * as M from './match.js';
import { FUZZY_CAP, MESSAGE_ID_FIELD } from './hubspot.js';
import { enrichPerson } from './enrich.js';
import { checkFit } from './fit.js';

const MINUTE = 60 * 1000;

const pick = (o, ...keys) => { const out = {}; for (const k of keys) out[k] = o[k] || ''; return out; };
const slimCompany = (c) => {
  const p = c.properties || {};
  return { id: String(c.id), ...pick(p, 'name', 'domain', 'website'), linkedin: p.linkedin_company_page || '', owner: p.hubspot_owner_id || '' };
};
const slimContact = (c) => {
  const p = c.properties || {};
  return { id: String(c.id), ...pick(p, 'firstname', 'lastname', 'email', 'jobtitle', 'phone'), linkedin: p.hs_linkedin_url || '', owner: p.hubspot_owner_id || '' };
};
const round = (n) => Math.round(n * 100) / 100;
const uniqueById = (list) => { const seen = new Set(); return list.filter((x) => !seen.has(x.id) && seen.add(x.id)); };
const storedDomain = (c) => M.domainOf((c.properties && (c.properties.domain || c.properties.website)) || '');
const text = (v) => (v == null ? '' : typeof v === 'object' ? String(v.name || v.title || '') : String(v));

// Lowercase, no duplicates, no placeholders such as email_not_unlocked@domain.com.
function cleanEmails(list) {
  return [...new Set((list || []).map((e) => String(e || '').trim().toLowerCase()).filter((e) => M.isValidEmail(e) && !M.isPlaceholderEmail(e)))];
}
const bestEmail = (emails) => (emails || []).find((e) => !M.isFreeMail(e)) || (emails || [])[0] || '';

// FNV-1a, twice. Turns a message into a short, stable ID.
function hash(s) {
  const once = (h) => { for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36); };
  return once(0x811c9dc5) + '-' + once(0x9747b28c) + '-' + s.length.toString(36);
}
const escapeHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * @param settings  the user's settings (keys, owner, fit description, ...)
 * @param hs        a HubSpot client from hubspot.js
 * @param fetch     used for Apollo, Lusha and Claude
 * @param cache     cache(name, ttlMs) -> { get, set }
 */
function createCore({ settings, hs, fetch, cache }) {
  const recent = cache('created' + settings.portalId, 2 * MINUTE);
  const pages = cache('page' + settings.portalId, 3 * MINUTE);
  const people = cache('people', 10 * MINUTE);
  const fits = cache('fit', 24 * 60 * MINUTE);
  const canEnrich = !!(settings.apolloApiKey || settings.lushaApiKey);
  const owner = () => (settings.ownerId ? { hubspot_owner_id: settings.ownerId } : {});

  // HubSpot's search takes some seconds to see a new record. Without this memory,
  // a second click would miss the record just created and make another one.
  const remember = async (keys, id, type) => { for (const k of keys.filter(Boolean)) await recent.set(k, { id: String(id), type }); };
  const recall = async (keys, type) => {
    for (const k of keys.filter(Boolean)) {
      const v = await recent.get(k);
      if (v && v.type === type) return v;
    }
    return null;
  };

  // One at a time per person and per company, so two clicks can't both find
  // nothing and both create.
  const running = new Map();
  function oneAtATime(key, fn) {
    const before = running.get(key) || Promise.resolve();
    const run = before.then(fn, fn);
    const settled = run.then(() => {}, () => {});
    running.set(key, settled);
    settled.then(() => { if (running.get(key) === settled) running.delete(key); });
    return run;
  }

  // ---- looking people up -------------------------------------------------------
  function personKey(c, co) {
    return 'p:' + (M.canonicalLinkedInUrl(c.linkedinUrl) || M.canonicalEmail(c.email)
      || M.normalizePersonName((c.firstName || '') + ' ' + (c.lastName || '')) + '@' + M.domainOf(co.domain || co.website));
  }
  // Remembered for ten minutes, so opening a profile and then adding the person
  // costs one lookup, not two. Failed lookups are not remembered.
  async function lookUp(key, c, co) {
    const hit = await people.get(key);
    if (hit) return ofThisCompany(hit, co.name);
    const r = await enrichPerson(fetch, settings, {
      firstName: c.firstName, lastName: c.lastName, fullName: [c.firstName, c.lastName].filter(Boolean).join(' '),
      companyName: co.name, domain: M.domainOf(co.domain || co.website), linkedinUrl: c.linkedinUrl,
    });
    if (!r.errored) await people.set(key, r);
    return ofThisCompany(r, co.name);
  }
  // A lookup can still know the former employer. Then its website and job title don't
  // belong to the company on the page, and would file the person in the wrong place.
  function ofThisCompany(r, name) {
    const jobs = r.jobs.filter((j) => M.maybeSameCompany(name, j.companyName, j.domain));
    const first = (k) => jobs.map((j) => j[k]).find(Boolean) || '';
    return { ...r, title: first('title'), companyName: first('companyName'), domain: first('domain') };
  }

  // Last name first. If that finds nobody, try the first name: a surname stored as
  // an initial ("Nora K.") can never be found by the full surname.
  async function peopleByName(firstName, lastName) {
    const tokens = M.lastNameSearchTokens(lastName || firstName);
    let found = tokens.length ? await hs.contactByName(tokens) : [];
    if (!found.length && lastName && firstName) {
      const first = M.lastNameSearchTokens(firstName);
      if (first.length) found = await hs.contactByName(first);
    }
    return found;
  }
  const ASK = new Set(['lastname+domain', 'nickname', 'firstprefix', 'lastinitial']);
  function rankPeople(found, firstName, lastName, domain) {
    return found.map((x) => {
      const s = M.scorePersonCandidate({ firstName, lastName }, x.properties || {}, domain);
      return { ...slimContact(x), score: round(s.score), basis: s.basis };
    }).filter((x) => x.score >= M.PERSON_MATCH_THRESHOLD || ASK.has(x.basis)).sort((a, b) => b.score - a.score);
  }

  // ---- looking companies up ------------------------------------------------------
  async function companiesByDomain(domain) {
    const hits = await hs.companyByDomain(domain, M.domainSearchToken(domain), M.domainAliases(domain));
    return hits.filter((h) => storedDomain(h) === domain);
  }
  // Three searches, because each one alone misses real records: exact name, all
  // words together, and one search per word.
  async function rankCompaniesByName(name, linkedinUrl, domain) {
    const [exact, all, each] = await Promise.all([
      hs.companyByExactName(name),
      hs.companyByNameAnd(M.companyAndWords(name)),
      hs.companyByNameTokens(M.companyNameTokens(name)),
    ]);
    return uniqueById([...exact, ...all, ...each]).map((c) => {
      const s = M.scoreCompanyCandidate({ companyName: name, companyLinkedinUrl: linkedinUrl, domain }, c.properties || {});
      return { ...slimCompany(c), score: round(s.score), basis: s.basis };
    }).filter((c) => c.score >= M.NAME_MATCH_THRESHOLD).sort((a, b) => b.score - a.score);
  }

  // ==== the page was opened: who is this? ==========================================
  // The answer is kept for three minutes, so going back and forth between profiles asks
  // HubSpot only once. "Read the page again" and anything Hubble saves start afresh.
  async function match(ctx, again) {
    const key = JSON.stringify([ctx, canEnrich && settings.autoEnrich]);
    const kept = again ? null : await pages.get(key);
    if (kept && kept.at > (await pages.get('saved') || 0)) return kept.out;
    const at = Date.now();
    const { out, whole } = await look(ctx);
    if (whole) await pages.set(key, { at, out });
    return out;
  }
  const saving = (fn) => async (payload) => { try { return await fn(payload); } finally { await pages.set('saved', Date.now()); } };

  async function look(ctx) {
    const out = { company: { status: 'none' }, contact: { status: 'none' } };
    const domain = M.domainOf(ctx.companyDomain || ctx.companyWebsite);
    let settled = false;
    let whole = true; // false if something could not be read
    const orElse = (promise, instead) => promise.catch(() => { whole = false; return instead; });

    // --- person by LinkedIn URL. The company on a known contact's record beats anything
    // read off the page, so then nothing has to be searched for the company. ---
    const urls = M.linkedInUrlVariants(ctx.personLinkedinUrl);
    if (urls.length) {
      const hits = await hs.contactByLinkedIn(urls);
      if (hits.length) {
        out.contact = { status: 'matched', basis: 'LinkedIn URL', match: slimContact(hits[0]) };
        const co = await orElse(hs.companyForContact(hits[0].id), null);
        if (co && co.id) { out.company = { status: 'matched', basis: 'contact', match: slimCompany(co) }; settled = true; }
      }
    }

    // --- company: domain, then LinkedIn page, then name ---
    if (!settled && domain) {
      const exact = await companiesByDomain(domain);
      if (exact.length === 1) {
        out.company = { status: 'matched', basis: 'domain', match: slimCompany(exact[0]) };
        settled = true;
      } else if (exact.length > 1) {
        // Several records share the domain: one brand with a record per country, or
        // true duplicates. The LinkedIn page may tell them apart. If not, ask.
        const page = M.canonicalLinkedInUrl(ctx.companyLinkedinUrl);
        const same = page ? exact.filter((h) => M.canonicalLinkedInUrl((h.properties || {}).linkedin_company_page) === page) : [];
        out.company = same.length === 1
          ? { status: 'matched', basis: 'LinkedIn page', match: slimCompany(same[0]) }
          : { status: 'candidates', sharedDomain: domain, candidates: exact.map(slimCompany) };
        settled = true;
      }
    }
    if (!settled && ctx.companyLinkedinUrl) {
      const hits = await hs.companyByLinkedIn(M.linkedInUrlVariants(ctx.companyLinkedinUrl));
      if (hits.length) { out.company = { status: 'matched', basis: 'LinkedIn page', match: slimCompany(hits[0]) }; settled = true; }
    }
    if (!settled && ctx.companyName) {
      const ranked = await rankCompaniesByName(ctx.companyName, ctx.companyLinkedinUrl, domain);
      if (ranked.length) {
        // The same name with a different domain is usually another company. Ask.
        const theirs = M.domainOf(ranked[0].domain || ranked[0].website);
        const conflict = !!(domain && theirs && theirs !== domain);
        // Only the same name counts, apart from legal forms and accents, and only if there
        // is one such company. Anything else is a question.
        const wanted = M.normalizeCompanyName(ctx.companyName);
        const same = ranked.filter((c) => c.basis !== 'name' || M.normalizeCompanyName(c.name) === wanted);
        out.company = same.length === 1 && !conflict
          ? { status: 'matched', basis: 'name', match: same[0] }
          : { status: 'candidates', candidates: ranked.slice(0, 5) };
      }
    }
    out.company.resolvedDomain = (out.company.basis === 'contact' && M.domainOf(out.company.match.domain || out.company.match.website)) || domain || '';

    // --- person by name ---
    if (out.contact.status === 'none' && (ctx.firstName || ctx.lastName)) {
      const found = await peopleByName(ctx.firstName, ctx.lastName);
      const theirDomain = domain || (out.company.match && M.domainOf(out.company.match.domain)) || '';
      const ranked = rankPeople(found, ctx.firstName, ctx.lastName, theirDomain);
      if (ranked.length) out.contact = { status: 'possible', basis: 'name', candidates: ranked.slice(0, 5) };
      else if (found.length >= FUZZY_CAP) out.contact = { status: 'possible', basis: 'name', saturated: true, candidates: [] };
    }

    // --- optional: look the person up right away ---
    if (out.contact.status === 'none' && (ctx.firstName || ctx.lastName) && canEnrich && settings.autoEnrich) {
      const c = { firstName: ctx.firstName, lastName: ctx.lastName, linkedinUrl: ctx.personLinkedinUrl };
      const co = { name: ctx.companyName, domain: ctx.companyDomain, website: ctx.companyWebsite };
      const e = await orElse(lookUp(personKey(c, co), c, co), null);
      if (e) {
        const emails = cleanEmails(e.emails);
        out.contactEnrich = { found: e.found, emails, primary: bestEmail(emails), phones: e.phones, title: e.title, companyName: e.companyName, domain: e.domain, sources: e.sources };
      }
      const theirs = e && M.domainOf(e.domain);
      if (theirs && out.company.status !== 'matched') {
        const exact = await orElse(companiesByDomain(theirs), []);
        if (exact.length === 1) out.company = { status: 'matched', basis: 'domain', match: slimCompany(exact[0]), resolvedDomain: theirs };
        else if (exact.length > 1) out.company = { status: 'candidates', sharedDomain: theirs, candidates: exact.map(slimCompany), resolvedDomain: theirs };
        else out.company.resolvedDomain = theirs;
      }
    }

    // --- "Nora K." at a company we know: is one of its contacts called Nora? ---
    if (out.contact.status === 'none' && out.company.status === 'matched') {
      const last = String(ctx.lastName || '').trim();
      const letters = (s) => M.deburr(M.lower(s)).replace(/[^a-z]/g, '');
      const first = letters(ctx.firstName);
      if ((!last || /^\p{L}\.?$/u.test(last)) && first.length >= 2) {
        const team = await orElse(hs.contactsForCompany(out.company.match.id, 100), []);
        let same = team.filter((x) => letters(x.properties && x.properties.firstname) === first);
        const initial = letters(last);
        const closer = initial ? same.filter((x) => letters(x.properties && x.properties.lastname).startsWith(initial)) : [];
        if (closer.length) same = closer;
        if (same.length) out.contact = { status: 'possible', basis: 'company', candidates: same.slice(0, 5).map(slimContact) };
      }
    }

    // --- a known contact, and neither the record nor the page names a company: use the work
    // email. Someone who only has the same name says nothing about where this person works. ---
    if (out.company.status === 'none' && out.contact.match && !ctx.companyName && !domain) {
      const email = out.contact.match.email;
      const theirs = M.isFreeMail(email) ? '' : M.domainOf(email);
      if (theirs) {
        const exact = await orElse(companiesByDomain(theirs), []);
        if (exact.length === 1) out.company = { status: 'matched', basis: 'contact email', match: slimCompany(exact[0]) };
        else if (exact.length > 1) out.company = { status: 'candidates', sharedDomain: theirs, candidates: exact.map(slimCompany) };
        out.company.resolvedDomain = theirs;
      }
    }

    // --- extras for display: a failure here must not hide the match ---
    if (out.company.match) {
      const [deals, name] = await Promise.all([orElse(hs.dealsForCompany(out.company.match.id), null), hs.resolveOwner(out.company.match.owner)]);
      out.company.deals = deals;
      out.company.match.ownerName = name;
    }
    if (out.contact.match) out.contact.match.ownerName = await hs.resolveOwner(out.contact.match.owner);
    return { out, whole };
  }

  // ==== "Find email and phone" =======================================================
  async function enrich(q) {
    if (!canEnrich) return { found: false, configured: false, emails: [], phones: [] };
    const c = { firstName: q.firstName, lastName: q.lastName, linkedinUrl: q.linkedinUrl };
    const co = { name: q.companyName, domain: q.domain };
    const r = await lookUp(personKey(c, co), c, co);
    const emails = cleanEmails(r.emails);
    return { ...r, emails, primary: bestEmail(emails), configured: true };
  }

  // ==== "Add to HubSpot" ==============================================================
  // 1. Look the person up, because the email is the best proof of who they are.
  // 2. Search HubSpot by email, LinkedIn URL and name. An email or URL hit means the
  //    person exists. A similar name is shown to the user, who decides.
  // 3. Find the company the same way, or create it.
  // 4. Only then create the contact.
  // Searches never swallow errors: a failed search must stop the add, because it
  // would otherwise look like "not in HubSpot".
  function add(payload) {
    const c = payload.contact || {};
    const co = payload.company || {};
    const key = payload.companyOnly
      ? 'co:' + (M.canonicalLinkedInUrl(co.linkedinUrl) || M.domainOf(co.domain || co.website) || M.normalizeCompanyName(co.name))
      : personKey(c, co);
    return oneAtATime(key, () => addNow(payload, c, co, key));
  }

  async function addNow(payload, c, co, key) {
    const result = { created: { company: false, contact: false } };
    const url = M.canonicalLinkedInUrl(c.linkedinUrl);

    let looked = null;
    if (!payload.companyOnly && canEnrich) {
      // On a second click ("add as new") reuse the first answer. Its email still has
      // to be checked, or that click could create the duplicate.
      if (!payload.skipEnrich) looked = await lookUp(key, c, co).catch(() => null);
      else looked = c.email && !(await people.get(key)) ? null : await lookUp(key, c, co).catch(() => null);
    }
    const emails = cleanEmails([c.email, ...((looked && looked.emails) || [])]);
    const canonical = [...new Set(emails.map((e) => M.canonicalEmail(e)).filter(Boolean))];
    const phones = [...new Set([c.phone, ...((looked && looked.phones) || [])].map((p) => String(p || '').trim()).filter(Boolean))];
    const domain = M.domainOf(co.domain || co.website) || (looked && M.domainOf(looked.domain)) || '';
    // What the user typed wins. Lookups only fill the gaps.
    const primary = cleanEmails([c.email])[0] || bestEmail(emails);
    const enriched = { emails, phones, domain, primary, title: (looked && looked.title) || '', sources: (looked && looked.sources) || [] };

    if (!payload.companyOnly) {
      if (looked && looked.errored && !emails.length && (!url || payload.forceNew)) {
        return { failed: true, message: (looked.problems[0] || 'The email lookup failed.') + ' Nothing was added. Try again, or type the email.' };
      }
      const nameKey = 'name:' + M.normalizePersonName((c.firstName || '') + ' ' + (c.lastName || '')) + '@' + domain;
      const keys = [...canonical.map((e) => 'email:' + e), url && 'li:' + url, nameKey];
      const just = await recall(keys, 'contact');
      if (just) return { alreadyExists: true, basis: 'added a moment ago', contact: { id: just.id, firstname: c.firstName, lastname: c.lastName }, enriched };

      for (const e of [...new Set([...emails, ...canonical])]) {
        const hit = (await hs.contactByEmail(e))[0];
        if (hit) return { alreadyExists: true, basis: 'email', contact: slimContact(hit), enriched };
      }
      if (url) {
        const hit = (await hs.contactByLinkedIn(M.linkedInUrlVariants(c.linkedinUrl)))[0];
        if (hit) return { alreadyExists: true, basis: 'LinkedIn URL', contact: slimContact(hit), enriched };
      }
      const named = c.firstName || c.lastName ? await peopleByName(c.firstName, c.lastName) : [];
      // A second address of a contact counts too, also after "add as new".
      for (const x of named) {
        const p = x.properties || {};
        const theirs = [p.email, ...String(p.hs_additional_emails || '').split(/[;,\s]+/)].map((e) => M.canonicalEmail(e)).filter(Boolean);
        if (theirs.some((e) => canonical.includes(e))) return { alreadyExists: true, basis: 'email', contact: slimContact(x), enriched };
      }
      if (!payload.forceNew) {
        const ranked = rankPeople(named, c.firstName, c.lastName, domain);
        if (ranked.length) return { needsContactDecision: true, candidates: ranked.slice(0, 5), enriched };
        if (named.length >= FUZZY_CAP) return { needsContactDecision: true, saturated: true, candidates: [], enriched };
      }
      // Checked before the company, so a refused contact never leaves a new company behind.
      if (!primary) return { emailRequired: true, enriched };
    }

    // --- company ---
    let companyId = payload.companyId || null;
    if (!companyId && (co.name || domain || co.linkedinUrl)) {
      const page = M.canonicalLinkedInUrl(co.linkedinUrl);
      const keys = [domain && 'dom:' + domain, page && 'coli:' + page, co.name && 'coname:' + M.normalizeCompanyName(co.name) + '@' + domain];
      const r = await oneAtATime('company:' + (domain || page || M.normalizeCompanyName(co.name)), async () => {
        const just = await recall(keys, 'company');
        if (just) return { id: just.id };
        if (domain) {
          const exact = await companiesByDomain(domain);
          if (exact.length) return { id: String(exact[0].id), shared: exact.length > 1 ? exact.map(slimCompany) : null };
        }
        if (page) {
          const hits = await hs.companyByLinkedIn(M.linkedInUrlVariants(co.linkedinUrl));
          if (hits.length) return { id: String(hits[0].id) };
        }
        if (co.name && !payload.createCompany) {
          const ranked = await rankCompaniesByName(co.name, co.linkedinUrl, domain);
          if (ranked.length) return { decide: ranked.slice(0, 5) };
        }
        // One common word and no domain ("Power"): no search can prove that this
        // company is missing, so it is not created, not even on "create anyway".
        const tooVague = !domain && M.companyAndWords(co.name || '').length < 2;
        if (!co.name || tooVague || !(domain || payload.createCompany)) return { unverified: !!co.name, tooVague: tooVague && !!co.name };
        const props = { name: co.name, ...owner() };
        if (domain) props.domain = domain;
        if (co.website) props.website = co.website;
        if (page) props.linkedin_company_page = 'https://www.' + page;
        const id = await hs.createCompany(props);
        await remember(keys, id, 'company');
        return { id: String(id), created: true };
      });
      if (r.decide) return { needsCompanyDecision: true, candidates: r.decide, enriched };
      companyId = r.id || null;
      result.created.company = !!r.created;
      if (r.shared) result.companyDuplicates = r.shared;
      if (r.unverified) result.companyUnverified = true;
      if (r.tooVague) result.companyInconclusive = true;
    }
    result.companyId = companyId;
    if (payload.companyOnly) return result;

    // --- contact ---
    const props = { firstname: text(c.firstName), lastname: text(c.lastName), email: primary, ...owner() };
    const title = text(c.jobTitle) || text(enriched.title);
    if (title) props.jobtitle = title;
    if (phones[0]) props.phone = phones[0];
    if (url) props.hs_linkedin_url = 'https://www.' + url;
    let id;
    try {
      id = await hs.createContact(props, companyId);
    } catch (e) {
      // HubSpot refuses a second contact with the same email. Then the person is there already.
      const there = e.status === 409 && (await hs.contactByEmail(primary))[0];
      if (!there) throw e;
      return { ...result, alreadyExists: true, basis: 'email', contact: slimContact(there), enriched };
    }
    await remember([...canonical.map((e) => 'email:' + e), url && 'li:' + url,
      'name:' + M.normalizePersonName((c.firstName || '') + ' ' + (c.lastName || '')) + '@' + domain], id, 'contact');
    return { ...result, created: { ...result.created, contact: true }, contactId: String(id), usedEmail: primary, usedPhone: phones[0] || '', enriched };
  }

  // ==== "This is them" / "Link to this company" =========================================
  // Writes the LinkedIn URL onto the existing record, so the next visit matches at
  // once. Never creates a record and never replaces another person's profile.
  async function linkContact({ contactId, linkedinUrl, companyId }) {
    if (!/^\d+$/.test(String(contactId))) return { error: 'That contact could not be found.' };
    const url = M.canonicalLinkedInUrl(linkedinUrl);
    if (url) {
      const other = (await hs.contactByLinkedIn(M.linkedInUrlVariants(linkedinUrl))).find((x) => String(x.id) !== String(contactId));
      if (other) return { linkConflict: 'other-contact', otherContact: slimContact(other) };
      const now = M.canonicalLinkedInUrl(((await hs.getContact(contactId)).properties || {}).hs_linkedin_url);
      // A company page stored on a person is a mistake and may be replaced.
      if (/linkedin\.com\/(in|pub)\//.test(now) && now !== url) return { linkConflict: 'different-url' };
      if (now !== url) await hs.updateContact(contactId, { hs_linkedin_url: 'https://www.' + url });
      await remember(['li:' + url], contactId, 'contact');
    }
    if (companyId) await hs.associateContactCompany(contactId, companyId).catch(() => null);
    return { linked: true, contact: slimContact(await hs.getContact(contactId)) };
  }

  async function linkCompany({ companyId, companyLinkedinUrl, contactId }) {
    if (!/^\d+$/.test(String(companyId))) return { error: 'That company could not be found.' };
    const page = M.canonicalLinkedInUrl(companyLinkedinUrl);
    let remembered = false;
    if (page) {
      const holders = await hs.companyByLinkedIn(M.linkedInUrlVariants(companyLinkedinUrl));
      const here = holders.some((c) => String(c.id) === String(companyId));
      if (!here && !holders.length) {
        const stored = ((await hs.getCompany(companyId)).properties || {}).linkedin_company_page;
        const now = M.canonicalLinkedInUrl(stored);
        const shared = now && now !== page ? (await hs.companyByLinkedIn(M.linkedInUrlVariants(stored))).length > 1 : false;
        if (now && now !== page && !shared) return { linkConflict: 'different-url' };
        if (now !== page) { await hs.updateCompany(companyId, { linkedin_company_page: 'https://www.' + page }); remembered = true; }
      }
    }
    if (contactId) await hs.associateContactCompany(contactId, companyId).catch(() => null);
    return { linked: true, remembered, company: slimCompany(await hs.getCompany(companyId)) };
  }

  // ==== "Save to HubSpot" on a known contact ==============================================
  // Only the fields that changed, and never an empty value over a filled one.
  async function updateContact({ contactId, props }) {
    if (!/^\d+$/.test(String(contactId))) return { error: 'That contact could not be found.' };
    const out = {};
    for (const k of ['firstname', 'lastname', 'jobtitle', 'email', 'phone']) {
      const v = text((props || {})[k]).trim();
      if (!v) continue;
      if (k === 'email' && !cleanEmails([v]).length) return { error: 'That email address looks wrong, so nothing was saved.' };
      out[k] = v;
    }
    if (!Object.keys(out).length) return { noChanges: true };
    try {
      await hs.updateContact(contactId, out);
    } catch (e) {
      return { error: e.status === 409 ? 'Another contact already has this email address, so nothing was saved.' : e.message };
    }
    return { updated: true, fields: Object.keys(out), contact: slimContact(await hs.getContact(contactId)) };
  }

  // ==== LinkedIn messages ====================================================================
  async function contactCard(id) {
    const [c, co] = await Promise.all([hs.getContact(id).catch(() => null), hs.companyForContact(id).catch(() => null)]);
    const p = (c && c.properties) || {};
    return { id: String(id), name: [p.firstname, p.lastname].filter(Boolean).join(' '), email: p.email || '', jobtitle: p.jobtitle || '', company: (co && co.properties && co.properties.name) || '' };
  }
  async function whoIsThis(contact) {
    if (contact.contactId) return { id: String(contact.contactId) };
    const urls = M.linkedInUrlVariants(contact.linkedinUrl);
    const hits = urls.length ? await hs.contactByLinkedIn(urls) : [];
    if (!hits.length) return null;
    const oldest = hits.slice().sort((a, b) => Number(a.id) - Number(b.id)); // always the same one
    return { id: String(oldest[0].id), dups: oldest.length > 1 ? oldest.map(slimContact) : null };
  }
  // First call shows who the messages would go to. Nothing is written until the
  // user confirms that name.
  async function previewMessages(contact, count) {
    const known = await whoIsThis(contact);
    if (known) return { status: 'matched', contact: await contactCard(known.id), messageCount: count, duplicateContacts: known.dups || undefined };
    const ranked = rankPeople(await peopleByName(contact.firstName, contact.lastName), contact.firstName, contact.lastName, '').slice(0, 5);
    if (!ranked.length) return { status: 'none', messageCount: count };
    return { status: 'candidates', candidates: await Promise.all(ranked.map((c) => contactCard(c.id))), messageCount: count };
  }
  const when = (ts) => (typeof ts === 'number' ? ts : /^\d+$/.test(String(ts || '')) ? Number(ts) : Date.parse(ts) || Date.now());
  const dayOf = (ts) => { const d = ts ? new Date(when(ts)) : null; return d ? [d.getFullYear(), d.getMonth() + 1, d.getDate()].join('-') : ''; };

  async function logMessages({ contact = {}, messages = [], selfName, preview }) {
    if (!settings.messageSync) return { error: 'Message sync is switched off in Hubble’s settings.' };
    if (preview) return previewMessages(contact, messages.length);
    const known = await whoIsThis(contact);
    if (!known) return { status: 'none' };
    const out = { contactId: known.id, logged: 0, skipped: 0, problems: [] };
    const said = new Map();
    for (const m of messages.slice().sort((a, b) => when(a.timestamp) - when(b.timestamp))) {
      const body = String(m.text || '').trim();
      if (!body) { out.skipped++; continue; }
      const mine = m.direction === 'out';
      // Built only from the contact, the direction, the day and the words, so the same message
      // gets the same ID on every sync. A second "Thanks!" on the same day is counted.
      const what = [known.id, mine ? 'out' : 'in', dayOf(m.timestamp), body.replace(/\s+/g, ' ').toLowerCase()].join('|');
      const nth = (said.get(what) || 0) + 1;
      said.set(what, nth);
      const id = 'licm:' + hash(nth > 1 ? what + '|' + nth : what);
      try {
        if (await hs.messageById(id)) { out.skipped++; continue; }
        const sender = String(m.senderName || '').trim() || (mine ? selfName || 'Me' : contact.firstName || 'Them');
        await hs.createMessage({
          hs_communication_channel_type: 'LINKEDIN_MESSAGE',
          hs_communication_logged_from: 'CRM',
          hs_communication_body: '<b>' + escapeHtml(sender) + ':</b> ' + escapeHtml(body).replace(/\r?\n/g, '<br>'),
          hs_timestamp: when(m.timestamp),
          [MESSAGE_ID_FIELD]: id,
          ...owner(),
        }, known.id);
        out.logged++;
      } catch (e) {
        if (e.status === 409 || /unique|already has|conflict/i.test(e.message + JSON.stringify(e.body || ''))) { out.skipped++; continue; }
        out.problems.push(e.message);
        if (out.problems.length >= 3) break; // the rest would fail the same way
      }
    }
    return out;
  }

  // ==== does the company match the ideal customer? ===============================================
  const COLOR = { ICP: 'green', Review: 'amber', 'Non-ICP': 'red' };
  async function fit(subject) {
    if (!settings.anthropicApiKey || !String(settings.icpDescription || '').trim()) return { off: true };
    const s = { ...subject, name: String(subject.name || '').trim(), domain: M.domainOf(subject.domain || subject.website) };
    if (!s.name && !s.domain) return { off: true };
    // The description is part of the key, so changing it re-checks every company. The
    // company's own page has an About text, so its answer also counts on the pages of
    // people who work there. The other way round it is worth a second look.
    const key = [hash(settings.icpDescription), s.domain || M.normalizeCompanyName(s.name), ''].join('|');
    const hit = (await fits.get(key + 'about')) || (!s.description && (await fits.get(key)));
    if (hit) return hit;
    const r = await checkFit(fetch, settings, s);
    const out = { verdict: r.verdict, reason: r.reason, color: COLOR[r.verdict] || 'gray' };
    if (!r.unsure) await fits.set(key + (s.description ? 'about' : ''), out);
    return out;
  }

  return { match, enrich, add: saving(add), linkContact: saving(linkContact), linkCompany: saving(linkCompany), updateContact: saving(updateContact), logMessages, fit };
}

export { createCore };
