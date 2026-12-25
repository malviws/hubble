// match.js: is this company or person already in HubSpot?
//
// The order is always the same: exact domain, then exact LinkedIn URL, then a
// similar name. A similar name is only ever a suggestion for a human to confirm.
// It never links or creates anything by itself.

function lower(s) {
  return String(s == null ? '' : s).toLowerCase().trim();
}

// Diacritic strip (ä->a, é->e, ü->u ...).
function deburr(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// Multi-part public suffixes we must keep intact when reducing to eTLD+1.
const MULTI_TLD = new Set([
  'co.uk', 'org.uk', 'gov.uk', 'ac.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'sch.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'co.nz', 'net.nz', 'org.nz',
  'co.za', 'com.br', 'com.cn', 'com.mx', 'com.tr', 'co.in', 'co.jp', 'or.jp',
  'com.sg', 'com.hk', 'co.kr', 'com.tw', 'com.ua', 'com.pl',
]);

// Reduce a bare host to its registrable domain (eTLD+1). Strips subdomains so
// careers.example.com and de.example.com both collapse to example.com, while
// example.co.uk stays intact. Country domains stay distinct (example.de is not
// example.com); the name check handles those.
function registrableDomain(host) {
  host = lower(host);
  if (!host) return '';
  const labels = host.split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  const last2 = labels.slice(-2).join('.');
  if (MULTI_TLD.has(last2)) return labels.slice(-3).join('.');
  return last2;
}

// ---- company domain aliases -------------------------------------------------
// One company can own several domains: a subsidiary with its own site, or an old
// spelling on older records. The user lists those pairs in the settings. Folding
// them here makes both sides compare equal, because every domain passes through
// domainOf().
//
// A pair skips the usual "is this the same company?" question, so only pairs the
// user entered belong here.
let ALIASES = {};
let ALIAS_GROUPS = {};

// Settings text, one pair per line: "other-domain.com = main-domain.com".
function parseAliases(text) {
  const map = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const [from, to] = line.split('=').map((x) => bareDomain(x));
    if (from && to && from !== to) map[from] = to;
  }
  return map;
}
function setDomainAliases(map) {
  ALIASES = map || {};
  ALIAS_GROUPS = {};
  for (const other of Object.keys(ALIASES)) {
    const main = ALIASES[other];
    if (!ALIAS_GROUPS[main]) ALIAS_GROUPS[main] = [main];
    ALIAS_GROUPS[main].push(other);
  }
}

// Any website, email or messy string, reduced to its registrable domain.
function bareDomain(s) {
  s = lower(s);
  if (!s) return '';
  if (s.indexOf('@') !== -1) s = s.split('@')[1];
  s = s
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '')
    .replace(/[?#].*$/, '')
    .trim();
  return registrableDomain(s);
}
// The same, with the user's own domain pairs folded onto the main domain.
function domainOf(s) {
  const reg = bareDomain(s);
  return ALIASES[reg] || reg;
}

// Every stored spelling of `domain`, main one first. The search needs all of them:
// searching only the main domain would never fetch a record stored under another.
// HubSpot allows five filter groups, so five spellings at most.
function domainAliases(domain) {
  const d = domainOf(domain);
  if (!d) return [];
  const g = ALIAS_GROUPS[d];
  return g ? g.slice(0, 5) : [d];
}

// ---- email canonicalisation ----------------------------------------------
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function isValidEmail(e) {
  return EMAIL_RE.test(String(e || '').trim());
}
// Apollo/Lusha placeholders + obvious junk that must never be stored or used
// as a dedup key.
function isPlaceholderEmail(e) {
  const s = lower(e);
  if (!s) return true;
  return /not_unlocked|email_not_unlocked|notunlocked/.test(s)
    || /@(domain\.com|example\.(com|org|net)|test\.com|email\.com)$/.test(s)
    || /^(unknown|n\/?a|none|null)@/.test(s);
}
// Canonical form for dedup: lowercase, strip +tag, fold gmail/googlemail dots.
function canonicalEmail(email) {
  let e = lower(email);
  if (!e || e.indexOf('@') === -1) return '';
  const at = e.lastIndexOf('@');
  let local = e.slice(0, at);
  const domain = e.slice(at + 1);
  local = local.split('+')[0];
  if (/^(gmail|googlemail)\.com$/.test(domain)) local = local.replace(/\./g, '');
  return local + '@' + domain;
}

// ---- private mailboxes ------------------------------------------------------
// Never use one of these to work out somebody's company.
const FREE_MAIL = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'yahoo.de', 'yahoo.fr', 'yahoo.es',
  'yahoo.it', 'yahoo.co.in', 'yahoo.com.br', 'yahoo.ca', 'ymail.com', 'rocketmail.com',
  'hotmail.com', 'hotmail.co.uk', 'hotmail.de', 'hotmail.fr', 'hotmail.es', 'hotmail.it',
  'outlook.com', 'outlook.de', 'outlook.fr', 'outlook.es', 'live.com', 'live.co.uk', 'live.de',
  'live.nl', 'live.fr', 'msn.com', 'aol.com', 'aol.de', 'aol.co.uk', 'gmx.de', 'gmx.net',
  'gmx.at', 'gmx.ch', 'gmx.com', 'web.de', 't-online.de', 'freenet.de', 'icloud.com', 'me.com',
  'mac.com', 'proton.me', 'protonmail.com', 'pm.me', 'mail.com', 'mail.ru', 'yandex.com',
  'yandex.ru', 'qq.com', '163.com', 'orange.fr', 'wanadoo.fr', 'free.fr', 'laposte.net',
  'libero.it', 'virgilio.it',
]);
function isFreeMail(emailOrDomain) {
  return FREE_MAIL.has(bareDomain(emailOrDomain));
}

// ---- company name ----------------------------------------------------------
const LEGAL_SUFFIXES = [
  'gmbh & co kg', 'gmbh & co. kg', 'gmbh und co kg',
  'gmbh', 'mbh', 'ag', 'kg', 'kgaa', 'ohg', 'gbr', 'ug', 'se', 'e.v.', 'ev',
  'inc', 'incorporated', 'llc', 'l.l.c', 'ltd', 'limited', 'plc', 'corp',
  'corporation', 'co', 'company', 'group', 'holding', 'holdings',
  'sa', 's.a', 'sas', 'sarl', 'srl', 's.r.l', 'spa', 's.p.a', 'bv', 'b.v',
  'nv', 'n.v', 'oy', 'oyj', 'ab', 'as', 'a/s', 'aps', 'asa', 'sl', 's.l',
];
function normalizeCompanyName(name) {
  let s = deburr(lower(name));
  if (!s) return '';
  s = s.replace(/[.,/#!$%^&*;:{}=\-_`~()'"]/g, ' ').replace(/\s+/g, ' ').trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const suf of LEGAL_SUFFIXES) {
      if (s === suf) continue;
      if (s.endsWith(' ' + suf)) { s = s.slice(0, -(suf.length + 1)).trim(); changed = true; }
    }
  }
  return s;
}

// ---- person name -----------------------------------------------------------
const NAME_PREFIX_RE = /^(dr|prof|mr|mrs|ms|mx|miss|sir|dame|herr|frau|mag|ing|dipl)\.?\s+/;
const NAME_SUFFIX_RE = /\b(phd|mba|msc|bsc|ba|ba hons|md|do|jr|sr|ii|iii|iv|cfa|cpa|esq|emba|llm)\b/g;
// Strip honorifics, suffixes, diacritics, punctuation; lowercase; collapse.
function normalizePersonName(name) {
  // germanFold first (ü->ue, ö->oe, ä->ae, ß->ss) THEN deburr, so "Müller" and
  // "Mueller" both fold to "mueller" and score identical: fixes the
  // transliterated-surname miss (they were ~0.917 apart under deburr alone).
  let s = deburr(germanFold(name));
  if (!s) return '';
  let prev;
  do { prev = s; s = s.replace(NAME_PREFIX_RE, ''); } while (s !== prev);
  s = s.replace(/[.,()'"]/g, ' ');
  s = s.replace(NAME_SUFFIX_RE, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

// ---- LinkedIn URLs ---------------------------------------------------------
function canonicalLinkedInUrl(url) {
  let s = lower(url);
  if (!s) return '';
  // Percent-decode so an encoded slug (browser/scrape: /in/andr%C3%A9-sample) and a
  // stored decoded slug (/in/andré-sample) canonicalise to the SAME value and match.
  try { s = decodeURIComponent(s); } catch (_) { /* leave as-is on a malformed % */ }
  s = s.replace(/^https?:\/\//, '').replace(/^[a-z]{2,3}\.linkedin/, 'linkedin');
  s = s.replace(/^www\./, '');
  if (s.indexOf('linkedin.com/') === -1) return '';
  s = s.replace(/[?#].*$/, '');
  // Reduce to the entity itself, dropping trailing sub-paths like /posts,
  // /about, /people, /details/experience (LinkedIn links the top-card employer
  // to /company/<slug>/posts/, which must still match a stored /company/<slug>).
  const m = s.match(/^(linkedin\.com\/(?:in|company|pub|school)\/[^/]+)/);
  return m ? m[1] : s.replace(/\/+$/, '');
}
function linkedInSlug(url) {
  const c = canonicalLinkedInUrl(url);
  const m = c.match(/linkedin\.com\/(?:in|company|pub)\/([^/]+)/);
  return m ? m[1] : '';
}
// The textual forms a stored hs_linkedin_url might take, so an EQ search can be
// OR'd across all of them (HubSpot allows up to 5 filterGroups).
function linkedInUrlVariants(url) {
  const base = canonicalLinkedInUrl(url); // linkedin.com/in/slug
  if (!base) return [];
  return [
    'https://www.' + base,
    'https://www.' + base + '/',
    'https://' + base,
    base,
    'www.' + base,
  ];
}

// ---- Jaro-Winkler ----------------------------------------------------------
function jaroWinkler(a, b) {
  a = lower(a);
  b = lower(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const al = a.length, bl = b.length;
  const matchDist = Math.max(0, Math.floor(Math.max(al, bl) / 2) - 1);
  const aM = new Array(al).fill(false);
  const bM = new Array(bl).fill(false);
  let matches = 0;
  for (let i = 0; i < al; i++) {
    const lo = Math.max(0, i - matchDist);
    const hi = Math.min(bl - 1, i + matchDist);
    for (let j = lo; j <= hi; j++) {
      if (bM[j]) continue;
      if (a[i] !== b[j]) continue;
      aM[i] = true; bM[j] = true; matches++; break;
    }
  }
  if (matches === 0) return 0;
  let trans = 0, k = 0;
  for (let i = 0; i < al; i++) {
    if (!aM[i]) continue;
    while (!bM[k]) k++;
    if (a[i] !== b[k]) trans++;
    k++;
  }
  trans = trans / 2;
  const jaro = (matches / al + matches / bl + (matches - trans) / matches) / 3;
  let prefix = 0;
  for (let i = 0; i < Math.min(4, al, bl); i++) {
    if (a[i] === b[i]) prefix++; else break;
  }
  return jaro + prefix * 0.1 * (1 - jaro);
}

const NAME_MATCH_THRESHOLD = 0.85;
const PERSON_MATCH_THRESHOLD = 0.88; // full-name JW to flag "possible same person"

function scoreCompanyCandidate(scraped, candidateProps) {
  const sDom = domainOf(scraped.domain || scraped.website);
  const cDom = domainOf(candidateProps.domain || candidateProps.website);
  if (sDom && cDom && sDom === cDom) return { score: 1, basis: 'domain' };

  const sLi = canonicalLinkedInUrl(scraped.companyLinkedinUrl);
  const cLi = canonicalLinkedInUrl(candidateProps.linkedin_company_page);
  if (sLi && cLi && sLi === cLi) return { score: 0.98, basis: 'linkedin' };

  const sName = normalizeCompanyName(scraped.companyName || scraped.name);
  const cName = normalizeCompanyName(candidateProps.name);
  return { score: jaroWinkler(sName, cName), basis: 'name' };
}

// Could a lookup mean the company on the page? One word in common is enough ("RWE" and
// "RWE Renewables"), or a website made from the name. If a name is missing, nothing speaks against it.
function maybeSameCompany(name, otherName, otherDomain) {
  if (!name || !otherName) return true;
  const theirs = companyNameTokens(otherName);
  const site = domainOf(otherDomain).replace(/[^a-z0-9]/g, '');
  return companyNameTokens(name).some((w) => theirs.includes(w) || (w.length > 2 && site.includes(w)));
}

// Decide whether a HubSpot contact candidate is plausibly the same person.
// Full normalised-name Jaro-Winkler catches diacritics/honorifics/typos; a
// strong lastname match plus a matching email domain catches nicknames
// (Bob vs Robert) when we have a domain (post-enrichment).
function scorePersonCandidate(scraped, candidateProps, resolvedDomain) {
  const sFull = normalizePersonName(`${scraped.firstName || ''} ${scraped.lastName || ''}`);
  const cFull = normalizePersonName(`${candidateProps.firstname || ''} ${candidateProps.lastname || ''}`);
  // order-insensitive: compare both as-is and with tokens sorted, so a swapped
  // first/last (e.g. "Chen Wei" vs stored "Wei Chen") still matches.
  const sortTok = (s) => s.split(' ').filter(Boolean).sort().join(' ');
  const full = Math.max(jaroWinkler(sFull, cFull), jaroWinkler(sortTok(sFull), sortTok(cFull)));
  if (full >= PERSON_MATCH_THRESHOLD) return { score: full, basis: 'name' };

  const sLast = normalizePersonName(scraped.lastName || '');
  const cLast = normalizePersonName(candidateProps.lastname || '');
  const lastStrong = sLast && jaroWinkler(sLast, cLast) >= 0.92;
  if (lastStrong) {
    // nickname: same canonical first name + strong last name (Bob/Robert)
    const sf = canonicalFirstName(scraped.firstName);
    const cf = canonicalFirstName(candidateProps.firstname);
    if (sf && cf && sf === cf) return { score: 0.9, basis: 'nickname' };
    // abbreviation/diminutive not in the map: one first name is a prefix of the
    // other, or they share a 3+ char prefix (Jon/Jonathan, Kathy/Katherine,
    // Alex/Aleksandr). Surfaces a confirm rather than a silent create: even
    // false positives (Chris/Christine) just ask the human.
    if (sf && cf && sf !== cf) {
      const shorter = sf.length <= cf.length ? sf : cf;
      const longer = sf.length <= cf.length ? cf : sf;
      if (shorter.length >= 3 && (longer.startsWith(shorter) || sf.slice(0, 3) === cf.slice(0, 3))) {
        return { score: 0.88, basis: 'firstprefix' };
      }
    }
    // same last name + same company domain (works post-enrichment)
    if (resolvedDomain && candidateProps.email && domainOf(candidateProps.email) === resolvedDomain) {
      return { score: 0.9, basis: 'lastname+domain' };
    }
  }
  // Shortened surname on either side ("Nora K." on LinkedIn, "Nora Keller" in
  // HubSpot, or the other way round): the same first name plus a matching initial
  // is a strong hint, so ask. Never link on it.
  if (sLast && cLast && (sLast.length === 1 || cLast.length === 1) && sLast[0] === cLast[0]) {
    const sf = canonicalFirstName(scraped.firstName);
    const cf = canonicalFirstName(candidateProps.firstname);
    if (sf && cf && (sf === cf || jaroWinkler(sf, cf) >= 0.92)) return { score: 0.86, basis: 'lastinitial' };
  }
  return { score: full, basis: 'name' };
}

// Best CONTAINS_TOKEN term to retrieve a company by its domain even when the
// stored value is a subdomain, a full URL, or lives in the `website` property:
// the longest word in the domain name (north-harbor.example -> "harbor"). Broad on
// purpose: callers check the exact domain on every hit.
function domainSearchToken(domain) {
  const sld = registrableDomain(domainOf(domain)).split('.')[0] || '';
  const chunks = sld.split(/[^a-z0-9]/i).filter((x) => x.length >= 3).sort((a, b) => b.length - a.length);
  return chunks[0] || (sld.length >= 2 ? sld : '');
}

// German transliteration (ä->ae, ö->oe, ü->ue, ß->ss) so "Müller" can be
// retrieved against a stored "Mueller" and vice-versa. Applied BEFORE deburr.
function germanFold(s) {
  return lower(s).replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
}
// All search forms of a single word: raw, diacritic-stripped, German-folded.
// HubSpot CONTAINS_TOKEN is case-insensitive but NOT diacritic-insensitive, so
// we must search every form explicitly.
function tokenVariants(word) {
  // Keep ALL letters (incl. accented é/á/ñ/ç/…) + digits; drop only punctuation.
  // deburr then transliterates accents (é->e, ñ->n) and germanFold handles ä/ö/ü/ß,
  // so the diacritic-folded form HubSpot's index actually matches is produced.
  // Dropping accented letters here would turn "andré" into "andr", which finds nobody.
  const w = lower(word).replace(/[^\p{L}\p{N}]/gu, '');
  if (w.length < 2) return [];
  return [...new Set([w, deburr(w), germanFold(w)].filter((t) => t.length >= 2))];
}

const STOPWORDS = new Set(['the', 'a', 'an', 'of', 'and', 'for', 'to', 'der', 'die', 'das', 'und', 'le', 'la', 'les', 'el', 'los', 'group', 'holding', 'holdings']);
const NAME_PARTICLES = new Set(['de', 'la', 'le', 'van', 'von', 'der', 'den', 'di', 'da', 'del', 'dos', 'das', 'el', 'al', 'bin', 'ibn', 'of', 'ter', 'ten']);

// Distinctive search tokens for a company name (longest first, diacritic
// variants included). Used to OR several CONTAINS_TOKEN searches so a real
// duplicate is actually *retrieved* before scoring: a single first-token
// search misses stopword/abbreviation/punctuation/spacing variants.
function companyNameTokens(name) {
  const normTokens = normalizeCompanyName(name).split(' ').filter(Boolean);
  const rawTokens = lower(name).replace(/[.,/#!$%^&*;:{}=\-_`~()'"]/g, ' ').split(' ').filter(Boolean);
  const words = [...new Set([...normTokens, ...rawTokens])]
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w) && LEGAL_SUFFIXES.indexOf(w) === -1)
    .sort((a, b) => b.length - a.length);
  const out = [];
  for (const w of words) for (const v of tokenVariants(w)) if (out.indexOf(v) === -1) out.push(v);
  if (!out.length) { const f = (rawTokens[0] || lower(name)).slice(0, 30); if (f) out.push(f); }
  return out.slice(0, 5);
}

// Words for an AND company-name search (name CONTAINS w1 AND w2 ...). Unlike
// companyNameTokens this KEEPS common-but-meaningful words like "group"/"power"
// (only articles + pure legal-entity types are dropped), so a 2-word name whose
// words are each common ("Power Group") still narrows precisely to companies
// that contain BOTH: catching dupes the single-token search floods.
const AND_STOP = new Set(['the', 'a', 'an', 'of', 'and', 'for', 'to', 'le', 'la', 'les', 'der', 'die', 'das', 'und', 'el', 'los']);
const ENTITY_TYPES = new Set(['gmbh', 'mbh', 'ag', 'kg', 'kgaa', 'ohg', 'gbr', 'ug', 'se', 'ev', 'inc', 'incorporated', 'llc', 'ltd', 'limited', 'plc', 'corp', 'corporation', 'co', 'sa', 'sas', 'sarl', 'srl', 'spa', 'bv', 'nv', 'oy', 'oyj', 'ab', 'as', 'aps', 'asa', 'sl', 'pvt', 'pte']);
function companyAndWords(name) {
  const words = deburr(lower(name)).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
    .filter((w) => w.length >= 2 && !AND_STOP.has(w) && !ENTITY_TYPES.has(w));
  return [...new Set(words)].sort((a, b) => b.length - a.length).slice(0, 3);
}

// Distinctive search tokens for a surname (splits hyphens/punctuation so
// "Müller-Schmidt" → müller + schmidt, drops particles like "von"/"de").
function lastNameSearchTokens(lastName) {
  // split on hyphens/apostrophes/punctuation so "Müller-Schmidt" and "O'Brien"
  // tokenise the way HubSpot indexes them (müller+schmidt; o+brien).
  const clean = lower(lastName).replace(/[-‐-―.,/'’`]/g, ' ');
  const words = clean.split(/\s+/).filter((w) => w.length >= 2 && !NAME_PARTICLES.has(w));
  const base = (words.length ? words : clean.split(/\s+/).filter(Boolean)).sort((a, b) => b.length - a.length);
  const out = [];
  for (const w of base) for (const v of tokenVariants(w)) if (out.indexOf(v) === -1) out.push(v);
  return out.slice(0, 5);
}

// Common given-name nicknames → canonical, so "Bob Schönwald" matches a stored
// "Robert Schoenwald" even with no email/LinkedIn URL/domain to lean on.
const NICKNAMES = {
  bob: 'robert', rob: 'robert', robbie: 'robert', bert: 'robert',
  bill: 'william', billy: 'william', will: 'william', willy: 'william',
  dick: 'richard', rick: 'richard', rich: 'richard', ricky: 'richard',
  jim: 'james', jimmy: 'james', jamie: 'james',
  joe: 'joseph', joey: 'joseph',
  mike: 'michael', mikey: 'michael', mick: 'michael',
  tom: 'thomas', tommy: 'thomas',
  dave: 'david', davey: 'david',
  dan: 'daniel', danny: 'daniel',
  chris: 'christopher', matt: 'matthew', nick: 'nicholas', tony: 'anthony',
  greg: 'gregory', jeff: 'jeffrey', ken: 'kenneth', ron: 'ronald',
  steve: 'steven', andy: 'andrew', ben: 'benjamin', sam: 'samuel',
  alex: 'alexander', pat: 'patrick', ed: 'edward', eddie: 'edward',
  peggy: 'margaret', maggie: 'margaret', betty: 'elizabeth', liz: 'elizabeth',
  beth: 'elizabeth', kate: 'katherine', katie: 'katherine', sue: 'susan',
  jen: 'jennifer', jenny: 'jennifer', becky: 'rebecca', hank: 'henry',
  // German
  hans: 'johannes', fritz: 'friedrich', sepp: 'josef', heinz: 'heinrich',
};
function canonicalFirstName(first) {
  const f = deburr(lower(first)).replace(/[^a-z]/g, '');
  return NICKNAMES[f] || f;
}

export {
  lower,
  deburr,
  germanFold,
  tokenVariants,
  companyNameTokens,
  companyAndWords,
  lastNameSearchTokens,
  domainSearchToken,
  registrableDomain,
  domainOf,
  domainAliases,
  parseAliases,
  setDomainAliases,
  bareDomain,
  isFreeMail,
  isValidEmail,
  isPlaceholderEmail,
  canonicalEmail,
  normalizeCompanyName,
  normalizePersonName,
  canonicalLinkedInUrl,
  linkedInSlug,
  linkedInUrlVariants,
  jaroWinkler,
  scoreCompanyCandidate,
  scorePersonCandidate,
  NAME_MATCH_THRESHOLD,
  maybeSameCompany,
  PERSON_MATCH_THRESHOLD,
};
