// service_worker.js: the only part of Hubble that holds the keys and talks to
// HubSpot, Apollo, Lusha and Claude. The panel on LinkedIn asks it by message and
// gets results back, never a key.

import { createCore } from '../core/core.js';
import { makeClient, SCOPES } from '../core/hubspot.js';
import { checkClaudeKey } from '../core/fit.js';
import { makeCache } from '../core/cache.js';
import { parseAliases, setDomainAliases } from '../core/match.js';
import * as store from '../core/settings.js';

const local = chrome.storage.local;
// Keep web pages' scripts, and our own panel, away from the stored keys.
const locked = local.setAccessLevel ? local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {}) : Promise.resolve();

const web = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(25000) });

let current = null;
let removals = 0; // goes up when everything is removed
async function core() {
  await locked;
  const settings = await store.load(local);
  const version = JSON.stringify(settings);
  if (!current || current.version !== version) {
    setDomainAliases(parseAliases(settings.domainAliases));
    const hs = makeClient({ token: settings.hubspotToken, fetch: web });
    current = { version, core: createCore({ settings, hs, fetch: web, cache: (name, ttl) => makeCache(chrome.storage.session, name, ttl) }) };
  }
  return current.core;
}

// What a LinkedIn tab may ask for.
const PANEL = {
  PING: async () => store.forPanel(await store.load(local)),
  MATCH: async ({ context, again }) => (await core()).match(context || {}, !!again),
  ENRICH: async ({ query }) => (await core()).enrich(query || {}),
  ADD: async ({ payload }) => (await core()).add(payload || {}),
  LINK_CONTACT: async ({ payload }) => (await core()).linkContact(payload || {}),
  LINK_COMPANY: async ({ payload }) => (await core()).linkCompany(payload || {}),
  UPDATE_CONTACT: async ({ payload }) => (await core()).updateContact(payload || {}),
  LOG_LINKEDIN: async ({ payload }) => (await core()).logMessages(payload || {}),
  ICP: async ({ subject }) => (await core()).fit(subject || {}),
  OPEN_SETTINGS: async () => { await chrome.runtime.openOptionsPage(); return true; },
};

// What only Hubble's own pages may ask for.
const OWN_PAGES = {
  GET_SETTINGS: async () => store.masked(await store.load(local)),
  SAVE_SETTINGS: async ({ patch }) => store.masked(await store.save(local, patch)),

  // Tests a HubSpot key and, if it works, saves it with the account it belongs to.
  async CONNECT_HUBSPOT({ token }) {
    const before = removals;
    const saved = await store.load(local);
    const typed = String(token || '').trim();
    const key = typed || saved.hubspotToken;
    const hs = makeClient({ token: key, fetch: web });
    const account = await hs.account();
    const [owners, granted] = await Promise.all([hs.owners(), hs.scopes()]);
    // If the saved key was removed or replaced during the test, it must not come back.
    // Once everything was removed, a new key isn't saved either.
    if (removals !== before || (!typed && (await store.load(local)).hubspotToken !== key)) return null;
    const patch = { hubspotToken: key, ...account };
    if (account.portalId !== saved.portalId) Object.assign(patch, { ownerId: '', ownerName: '' });
    const settings = await store.save(local, patch);
    const missing = granted ? [...SCOPES.required, ...SCOPES.deals].filter((s) => !granted.includes(s)) : null;
    return { ...account, owners, missing, settings: store.masked(settings) };
  },
  async CHECK_CLAUDE({ key }) {
    return checkClaudeKey(web, String(key || '').trim() || (await store.load(local)).anthropicApiKey);
  },
  // Adds the one custom field that message sync needs to the user's HubSpot.
  async TURN_ON_MESSAGES() {
    const s = await store.load(local);
    const already = await makeClient({ token: s.hubspotToken, fetch: web }).ensureMessageField();
    await store.save(local, { messageSync: true });
    return { already };
  },
  async FORGET_EVERYTHING() {
    removals++;
    await Promise.all([local.clear(), chrome.storage.session.clear()]);
    current = null;
    return true;
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const ownPage = sender.id === chrome.runtime.id && String(sender.url || '').startsWith(chrome.runtime.getURL(''));
  const type = msg && msg.type;
  const handler = Object.hasOwn(PANEL, type) ? PANEL[type] : ownPage && Object.hasOwn(OWN_PAGES, type) ? OWN_PAGES[type] : null;
  if (!handler) { sendResponse({ error: 'Hubble does not know this request.' }); return false; }
  handler(msg).then((data) => sendResponse({ data }), (e) => sendResponse({ error: e.message }));
  return true; // the answer comes later
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
