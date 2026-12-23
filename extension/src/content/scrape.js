// scrape.js: read the name, job and company from the LinkedIn page that is open.
//
// LinkedIn changes its pages often and gives most elements names that mean nothing, so
// this goes by what stays: the headings, the order of the lines below them, the names of
// the icons, and the links. It knows the layout of December 2026, where the name is an
// h2, and the one before it with an h1. If Hubble stops recognising pages, start here.
// The panel shows what was read in fields the user can correct.

(function () {
  'use strict';
  const HC = window.HC;
  const clean = HC.clean;
  const main = () => document.querySelector('main') || document.body;
  const textOf = (n) => clean(n && n.textContent);

  const BEFORE = /^(dr|prof|mr|mrs|ms|mx|miss|sir|dame|herr|frau|mag|ing|dipl|er\.|ca\.)\.?$/i;
  const AFTER = /^(phd|mba|msc|bsc|md|do|jr|sr|ii|iii|iv|cfa|cpa|esq|emba|llm)$/i;

  // First and last name without titles, which would spoil the search in HubSpot:
  // "Dr. Nora Keller (she/her), MBA" is Nora Keller.
  function splitName(fullName) {
    const words = clean(clean(fullName).replace(/\([^)]*\)/g, ' ').replace(/^(\S+\s+[^,]+),.*$/, '$1')).split(' ').filter(Boolean);
    while (words.length > 1 && BEFORE.test(words[0])) words.shift();
    while (words.length > 1 && AFTER.test(words[words.length - 1].replace(/[.,]/g, ''))) words.pop();
    return { firstName: (words[0] || '').replace(/,$/, ''), lastName: words.slice(1).join(' ') };
  }

  // ---- the address -----------------------------------------------------------------
  // "/in/unavailable" and "/company/unavailable" are LinkedIn's error pages.
  function pathParts() {
    const m = location.pathname.match(/^\/(in|company)\/([^/]+)/);
    return m && m[2] !== 'unavailable' ? { kind: m[1], id: m[2] } : null;
  }
  const pageType = () => { const p = pathParts(); return p && (p.kind === 'in' ? 'person' : 'company'); };
  const pageAddress = () => { const p = pathParts(); return p ? 'https://www.linkedin.com/' + p.kind + '/' + p.id : location.href.split('?')[0]; };

  // ---- links -----------------------------------------------------------------------
  // LinkedIn sends outside links through its own address, /safety/go/?url=… or
  // /redir/redirect?url=…. This gives back the real one.
  function realLink(a) {
    try {
      const u = new URL(a.getAttribute('href'), location.href);
      const wrapped = /(^|\.)linkedin\.com$/.test(u.hostname) && /^\/(safety\/go|redir)/.test(u.pathname) && u.searchParams.get('url');
      return wrapped || u.href;
    } catch (_) { return ''; }
  }
  const hostOf = (href) => { try { return new URL(href).hostname.replace(/^www\./, ''); } catch (_) { return ''; } };
  const NO_WEBSITE = ['linkedin.com', 'lnkd.in', 'facebook.com', 'twitter.com', 'x.com', 'instagram.com', 'youtube.com', 'youtu.be', 'tiktok.com', 't.me', 'wa.me'];
  const leadsOutside = (href) => { const h = hostOf(href); return !!h && /^https?:/i.test(href) && !NO_WEBSITE.some((d) => h === d || h.endsWith('.' + d)); };

  // ---- finding things on the page --------------------------------------------------
  // The page title: "(3) Nora Keller | LinkedIn", "Northharbor Foods: About | LinkedIn".
  const pageTitle = () => clean((document.title || '').replace(/^\(\d+\+?\)\s*/, '').replace(/\|?\s*LinkedIn\s*$/i, ''));
  const headings = () => [...main().querySelectorAll('h1, h2')].filter(textOf);
  // The heading with the name: an h1, or the h2 that the page title begins with.
  function nameHeading() {
    const all = headings();
    const title = pageTitle();
    return all.find((h) => h.tagName === 'H1') || (title && all.find((h) => title.startsWith(textOf(h)) || textOf(h).startsWith(title))) || null;
  }
  // Everything between a heading and the next one, in reading order.
  function below(heading) {
    const out = [];
    if (!heading) return out;
    const walk = document.createTreeWalker(main(), NodeFilter.SHOW_ELEMENT);
    walk.currentNode = heading;
    for (let n = walk.nextNode(); n && !/^H[12]$/.test(n.tagName); n = walk.nextNode()) out.push(n);
    return out;
  }
  const linesOf = (nodes) => nodes.filter((n) => n.tagName === 'P').map(textOf).filter(Boolean);
  const first = (nodes, selector) => textOf(nodes.find((n) => n.matches(selector)));

  // ---- a person --------------------------------------------------------------------
  const DEGREE = /^(.{0,24}\s)?[·•]\s?\d\s?(st|nd|rd|th|er|e|º|°|\.)?\s?\+?$/i; // "· 2nd", "He/Him · 1st"
  const PRONOUNS = /^\(?(he|she|they|xe|ze|er|sie|il|elle|ella|él)\s?\//i;
  // The headline is the first line after the name and what stands beside it.
  function headlineIn(card) {
    const old = first(card, '.text-body-medium');
    if (old) return old;
    const lines = linesOf(card);
    const badge = lines.slice(0, 4).findIndex((t) => DEGREE.test(t));
    const line = badge < 0 ? lines.find((t) => !PRONOUNS.test(t)) : lines[badge + 1];
    if (line) return line;
    const t = pageTitle().split(' - '); // "Nora Keller - Head of Operations"
    return t.length > 1 ? clean(t.slice(1).join(' - ')) : '';
  }
  const companyName = (s) => clean(s)
    .replace(/^current company:?\s*/i, '')
    .replace(/\.?\s*click to skip.*$/i, '') // LinkedIn's hint for screen readers
    .replace(/\s*\+\s*\d+\s+\S+$/, '')      // "Northharbor Foods + 3 more"
    .replace(/^(.{3,}?)\1$/, '$1');         // the name twice: once as the picture's text
  const companyPage = (a) => (a && /\/company\/(?!unavailable)[^/?#]+/.test(a.getAttribute('href') || '') ? new URL(a.getAttribute('href'), location.href).href : '');

  // The employer LinkedIn shows next to the name.
  function employerIn(card) {
    const old = card.find((n) => /^(A|BUTTON)$/.test(n.tagName) && /current company/i.test(n.getAttribute('aria-label') || ''));
    if (old) return { name: companyName(old.getAttribute('aria-label')), url: companyPage(old) };
    // Employers carry a company icon, schools a school icon.
    const icon = card.find((n) => /^company-accent/.test(n.id || ''));
    const row = icon && icon.closest('a, button, [role="button"]');
    return row ? { name: companyName((row.querySelector('strong') || row).textContent), url: companyPage(row.closest('a')) } : null;
  }
  // The current job under Experience.
  const experience = () => {
    const h = document.getElementById('experience') || headings().find((x) => /^(experience|berufserfahrung)$/i.test(textOf(x)));
    return h && h.closest('section');
  };
  function employerInExperience() {
    const box = experience();
    const jobs = box ? [...box.querySelectorAll('a[href*="/company/"]')].filter(textOf) : [];
    const job = jobs.find((a) => /\b(present|heute)\b/i.test(textOf(a.closest('li') || a))) || jobs[0];
    if (!job) return null;
    // Title, "Company · Full-time", dates. Several jobs at one company start with the company.
    const parts = [...job.querySelectorAll('p, span[aria-hidden="true"]')].map(textOf).filter(Boolean);
    const dated = parts.some((t) => /\d{4}\s*[-–]/.test(t));
    return { name: companyName(parts.length ? (dated ? parts[1] : parts[0]).split(' · ')[0] : textOf(job)), url: companyPage(job) };
  }

  function readPerson() {
    const heading = nameHeading();
    const card = below(heading);
    const fullName = textOf(heading) || clean(pageTitle().split(' - ')[0]);
    const headline = headlineIn(card);
    const said = headline.match(/(?:\bat\b|\bbei\b|@)\s*(.+?)(?:\s*[|•·]|\.\s|$)/i); // "Title at Company"
    const job = [employerIn(card), employerInExperience(), said && { name: clean(said[1]), url: '' }].find((x) => x && x.name) || { name: '', url: '' };
    return {
      kind: 'person',
      fullName,
      ...splitName(fullName),
      headline,
      jobTitle: clean(headline.split(/\bat\b|\bbei\b|[@|•·]/i)[0]),
      companyName: job.name,
      companyLinkedinUrl: job.url,
      personLinkedinUrl: pageAddress(),
    };
  }

  // ---- a company -------------------------------------------------------------------
  const OVERVIEW = /^(overview|about|übersicht|über uns|info|présentation|à propos|información|acerca de|informazioni|overzicht|over ons|visão geral|sobre)/i;
  function readCompany() {
    const heading = nameHeading();
    const card = below(heading);
    const lines = linesOf(card);
    const onAbout = /\/about\/?$/.test(location.pathname);
    const all = headings();
    const about = below(onAbout ? all[all.indexOf(heading) + 1] : all.find((h) => h !== heading && OVERVIEW.test(textOf(h))));

    // "Software · Berlin · 2K followers": the industry stands before the first dot, and
    // if a line comes before that, it is the tagline.
    const dot = lines.findIndex((t) => /^[·•]$/.test(t));
    const industry = first(card, '.org-top-card-summary-info-list__info-item') || (dot > 0 ? lines[dot - 1] : '');
    const tagline = first(card, '.org-top-card-summary__tagline') || (dot > 1 ? lines[0] : '');

    // The About text prints the address. Without it, the button below the name leads
    // there. Links further down belong to posts and ads.
    const links = [...card, ...about].filter((n) => n.tagName === 'A').map((a) => ({ said: textOf(a).toLowerCase(), href: realLink(a) })).filter((l) => leadsOutside(l.href));
    const website = (links.find((l) => l.said.includes(hostOf(l.href))) || links[0] || { href: '' }).href;

    // Without the "… more" button at the end of a shortened text.
    const box = about.find((n) => n.matches('[data-testid="expandable-text-box"]')) || about.find((n) => n.matches('p, .break-words') && textOf(n).length > 40);
    const copy = box && box.cloneNode(true);
    if (copy) copy.querySelectorAll('button').forEach((b) => b.remove());

    const name = textOf(heading) || pageTitle().replace(/\s*:[^:]*$/, '');
    return {
      kind: 'company',
      companyName: name,
      name,
      website,
      companyDomain: hostOf(website),
      companyLinkedinUrl: pageAddress(),
      industry,
      tagline,
      description: textOf(copy).slice(0, 1200),
    };
  }

  // The page Hubble works on. The sample page brings its own version of this.
  HC.page = {
    type: pageType,
    key() { const p = pathParts(); return p ? p.kind + ':' + p.id : ''; },
    read() { const t = pageType(); return t === 'person' ? readPerson() : t === 'company' ? readCompany() : null; },
    ready: () => HC.waitFor(nameHeading, 8000),
    // Someone can hide the employer next to the name. It is still under Experience, which
    // LinkedIn only loads when you scroll there. Go down until it shows up, then back. Only
    // runs when the user asks for it: Hubble never moves a page by itself.
    async loadMore() {
      if (pageType() !== 'person' || experience()) return false;
      const page = [document.querySelector('main'), document.scrollingElement].find((e) => e && e.scrollHeight > e.clientHeight + 200);
      if (!page) return false;
      const start = page.scrollTop;
      for (let i = 0; i < 12 && !experience(); i++) {
        page.scrollTop += Math.round((window.innerHeight || 800) * 0.85);
        await new Promise((r) => setTimeout(r, 300));
      }
      page.scrollTop = start;
      return true;
    },
  };
})();
