// settings.js: Hubble's settings page. Keys go to the service worker and are never
// shown again in full.

import { SCOPES } from '../core/hubspot.js';

const $ = (id) => document.getElementById(id);
const HOST = { apolloApiKey: 'https://api.apollo.io/*', lushaApiKey: 'https://api.lusha.com/*', anthropicApiKey: 'https://api.anthropic.com/*' };

async function send(type, extra) {
  const r = await chrome.runtime.sendMessage({ type, ...(extra || {}) });
  if (!r || r.error) throw new Error((r && r.error) || 'Hubble did not answer. Reload this page and try again.');
  return r.data;
}
function say(where, text, kind) {
  $(where + '-say').textContent = text || '';
  $(where + '-say').className = 'say ' + (kind || '');
}
// "Connected" and "Saved" no longer hold once a key is removed.
const quiet = () => { for (const p of document.querySelectorAll('.say')) p.textContent = ''; };
async function run(where, button, fn) {
  button.disabled = true;
  say(where, 'One moment…');
  try { say(where, await fn(), 'good'); } catch (e) { say(where, e.message, 'bad'); }
  button.disabled = false;
}

// ---- key fields: "Saved, ends in 1234" and a way to remove the key ----------------
const keyBoxes = [...document.querySelectorAll('[data-key]')];
const typed = (key) => keyBoxes.find((b) => b.dataset.key === key).querySelector('input').value.trim();
function showKeys(s) {
  for (const box of keyBoxes) {
    const key = box.dataset.key;
    box.querySelector('input').value = '';
    const old = box.querySelector('.saved');
    if (old) old.remove();
    if (!s[key]) continue;
    const row = document.createElement('span');
    row.className = 'saved';
    row.textContent = 'Saved, ends in ' + s[key].slice(1);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'text';
    remove.textContent = 'Remove';
    remove.onclick = async () => {
      const patch = key === 'hubspotToken' ? { hubspotToken: '', portalId: '', appHost: '', ownerId: '', ownerName: '', messageSync: false } : { [key]: '' };
      show(await send('SAVE_SETTINGS', { patch }));
      quiet();
    };
    row.append(remove);
    box.append(row);
  }
}
function show(s) {
  showKeys(s);
  const on = !!(s.hubspotToken && s.portalId);
  $('hubspot-state').textContent = on ? 'Connected to account ' + s.portalId : 'Needed';
  $('hubspot-state').className = 'state' + (on ? ' on' : '');
  if (!on) $('owner').hidden = true;
  $('autoEnrich').checked = s.autoEnrich;
  $('personalEmails').checked = s.personalEmails;
  $('icpDescription').value = s.icpDescription;
  $('domainAliases').value = s.domainAliases;
  $('messages').textContent = s.messageSync ? 'Turn off' : 'Turn on';
  $('messages-state').textContent = s.messageSync ? 'On' : 'Optional';
  $('messages-state').className = 'state' + (s.messageSync ? ' on' : '');
}

// ---- HubSpot -----------------------------------------------------------------------
for (const scope of [...SCOPES.required, ...SCOPES.deals]) {
  const code = document.createElement('code');
  code.textContent = scope;
  $('scopes').append(code, ' ');
}
async function connect(token) {
  const r = await send('CONNECT_HUBSPOT', { token });
  if (!r) return ''; // the key was removed or replaced while it was being tested
  show(r.settings);
  const select = $('owner').querySelector('select');
  select.replaceChildren(new Option('Nobody', ''), ...r.owners.map((o) => new Option(o.name + (o.email && o.email !== o.name ? ' (' + o.email + ')' : ''), o.id)));
  select.value = r.settings.ownerId;
  $('owner').hidden = false;
  if (r.missing && r.missing.length) throw new Error('Connected, but the key is missing: ' + r.missing.join(', ') + '. Add this in HubSpot, then connect again.');
  return 'Connected. Choose who new records belong to, then open a LinkedIn profile. Reload LinkedIn pages that are already open.';
}
$('hubspot').onsubmit = (e) => {
  e.preventDefault();
  run('hubspot', e.submitter, () => {
    if (!typed('hubspotToken')) throw new Error('Paste the key first.');
    return connect(typed('hubspotToken'));
  });
};
$('owner').querySelector('select').onchange = async (e) => {
  const o = e.target.selectedOptions[0];
  await send('SAVE_SETTINGS', { patch: { ownerId: o.value, ownerName: o.value ? o.textContent : '' } });
  say('hubspot', o.value ? 'New records will belong to ' + o.textContent + '.' : 'New records will have no owner.', 'good');
};

// ---- the optional parts --------------------------------------------------------------
// The browser asks the user before Hubble may talk to another service. It only does
// that directly after a click, so this has to come first.
async function allow(keys) {
  const origins = keys.filter(typed).map((k) => HOST[k]);
  if (origins.length && !(await chrome.permissions.request({ origins }))) throw new Error('Without your permission Hubble can’t use this service, so nothing was saved.');
}
$('lookup').onsubmit = (e) => {
  e.preventDefault();
  run('lookup', e.submitter, async () => {
    const keys = ['apolloApiKey', 'lushaApiKey'];
    await allow(keys);
    const patch = { autoEnrich: $('autoEnrich').checked, personalEmails: $('personalEmails').checked };
    for (const k of keys) if (typed(k)) patch[k] = typed(k);
    const s = await send('SAVE_SETTINGS', { patch });
    show(s);
    return s.apolloApiKey || s.lushaApiKey ? 'Saved. The key is tested the first time you look someone up.' : 'Saved. Add an Apollo or Lusha key to switch the lookup on.';
  });
};
$('fit').onsubmit = (e) => {
  e.preventDefault();
  run('fit', e.submitter, async () => {
    const key = typed('anthropicApiKey');
    const text = $('icpDescription').value;
    await allow(['anthropicApiKey']);
    if (key) await send('CHECK_CLAUDE', { key });
    const s = await send('SAVE_SETTINGS', { patch: { icpDescription: text, ...(key ? { anthropicApiKey: key } : {}) } });
    show(s);
    if (!s.anthropicApiKey) return 'Saved. Add a Claude API key to switch the fit check on.';
    return text.trim() ? 'Saved. The fit check is on.' : 'Saved. Describe a good customer to switch the fit check on.';
  });
};
$('messages').onclick = (e) => run('messages', e.target, async () => {
  const s = await send('GET_SETTINGS');
  if (s.messageSync) { show(await send('SAVE_SETTINGS', { patch: { messageSync: false } })); return 'Off. Reload open LinkedIn pages.'; }
  if (!s.hubspotToken) throw new Error('Connect HubSpot first.');
  await send('TURN_ON_MESSAGES');
  show(await send('GET_SETTINGS'));
  return 'On. Reload LinkedIn, open a conversation and press the Hubble button.';
});
$('domains').onsubmit = (e) => {
  e.preventDefault();
  run('domains', e.submitter, async () => {
    show(await send('SAVE_SETTINGS', { patch: { domainAliases: $('domainAliases').value } }));
    return 'Saved.';
  });
};

// ---- remove everything: press twice -----------------------------------------------------
let sure = null;
$('forget').onclick = (e) => {
  if (!sure) {
    e.target.textContent = 'Press again to remove everything';
    sure = setTimeout(() => { sure = null; e.target.textContent = 'Remove all keys and settings'; }, 5000);
    return;
  }
  clearTimeout(sure);
  sure = null;
  e.target.textContent = 'Remove all keys and settings';
  run('forget', e.target, async () => {
    await send('FORGET_EVERYTHING');
    show(await send('GET_SETTINGS'));
    quiet();
    return 'Removed. If you no longer use Hubble, delete the key in HubSpot too.';
  });
};

const first = await send('GET_SETTINGS');
show(first);
if (first.hubspotToken) connect('').then(() => say('hubspot', ''), (e) => say('hubspot', e.message, 'bad'));
