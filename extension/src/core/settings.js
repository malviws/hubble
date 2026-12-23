// settings.js: what Hubble stores, and who gets to see which part of it.

const DEFAULTS = {
  hubspotToken: '', portalId: '', appHost: '', ownerId: '', ownerName: '',
  apolloApiKey: '', lushaApiKey: '', autoEnrich: false, personalEmails: false,
  anthropicApiKey: '', icpDescription: '',
  messageSync: false,
  domainAliases: '',
};
const SECRETS = ['hubspotToken', 'apolloApiKey', 'lushaApiKey', 'anthropicApiKey'];

async function load(area) {
  const { settings } = await area.get('settings');
  return { ...DEFAULTS, ...(settings || {}) };
}
async function save(area, patch) {
  const next = await load(area);
  for (const k of Object.keys(DEFAULTS)) {
    if (!Object.prototype.hasOwnProperty.call(patch || {}, k)) continue;
    next[k] = typeof DEFAULTS[k] === 'boolean' ? !!patch[k] : String(patch[k] == null ? '' : patch[k]).trim();
  }
  await area.set({ settings: next });
  return next;
}

// For the settings page: a saved key is shown by its last four characters only.
function masked(s) {
  const out = { ...s };
  for (const k of SECRETS) out[k] = s[k] ? '…' + s[k].slice(-4) : '';
  return out;
}
// For the panel on LinkedIn: no keys at all.
function forPanel(s) {
  return {
    connected: !!s.hubspotToken,
    portalId: s.portalId,
    appHost: s.appHost || 'app.hubspot.com',
    finders: [s.apolloApiKey && 'Apollo', s.lushaApiKey && 'Lusha'].filter(Boolean),
    fit: !!(s.anthropicApiKey && s.icpDescription.trim()),
    messageSync: !!(s.hubspotToken && s.messageSync),
  };
}

export { DEFAULTS, SECRETS, load, save, masked, forPanel };
