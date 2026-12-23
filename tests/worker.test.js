import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryArea } from '../extension/src/core/cache.js';
import { createFake } from '../extension/src/demo/fake.js';
import { world } from '../extension/src/demo/sample_data.js';

// The service worker itself, with stand-ins for the few parts of the browser it uses.
const id = 'hubble';
const home = 'chrome-extension://' + id + '/';
let listener;
globalThis.chrome = {
  storage: { local: memoryArea(), session: memoryArea() },
  runtime: { id, getURL: (path) => home + path, onMessage: { addListener: (f) => { listener = f; } }, onInstalled: { addListener() {} } },
};
globalThis.fetch = createFake(world, { delay: 20 }).fetch;
await import('../extension/src/background/service_worker.js');

const ask = (type, extra) => new Promise((resolve, reject) => {
  listener({ type, ...extra }, { id, url: home + 'src/settings/settings.html' }, (r) => (r.error ? reject(new Error(r.error)) : resolve(r.data)));
});

test('a HubSpot key removed while it is being tested does not come back', async () => {
  assert.equal((await ask('CONNECT_HUBSPOT', { token: 'test-key-1234' })).settings.hubspotToken, '…1234');
  assert.equal((await ask('CONNECT_HUBSPOT', { token: '' })).settings.hubspotToken, '…1234'); // the settings page tests the saved key each time it opens
  const testing = ask('CONNECT_HUBSPOT', { token: '' });
  await ask('SAVE_SETTINGS', { patch: { hubspotToken: '', portalId: '' } });
  assert.equal(await testing, null);
  const now = await ask('GET_SETTINGS');
  assert.deepEqual([now.hubspotToken, now.portalId], ['', '']);
});

test('a new key is not saved when everything is removed while it is being tested', async () => {
  const testing = ask('CONNECT_HUBSPOT', { token: 'test-key-5678' });
  await ask('FORGET_EVERYTHING');
  assert.equal(await testing, null);
  assert.equal((await ask('GET_SETTINGS')).hubspotToken, '');
});
