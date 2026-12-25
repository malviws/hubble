import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

// The part that runs on LinkedIn, with stand-ins for the page, the panel and the background part.
const code = readFileSync(new URL('../extension/src/content/main.js', import.meta.url), 'utf8');
const nora = { kind: 'person', fullName: 'Nora Keller', firstName: 'Nora', lastName: 'Keller', companyName: 'Northharbor Foods' };
function open(info) {
  const did = [];
  const seen = { state: null };
  const answers = { PING: () => ({ ...info }), MATCH: () => ({ company: { status: 'none' }, contact: { status: 'none' } }) };
  const HC = {
    SAMPLE: true,
    page: { key: () => 'in/nora', ready: async () => { did.push('wait for the page'); }, read: () => { did.push('read'); return { ...nora }; } },
    send: async (type) => { did.push(type); return answers[type](); },
    renderPanel: (s) => { seen.state = s; }, renderLoading() {}, removePanel() {},
  };
  const window = { HC, addEventListener() {} };
  vm.runInNewContext(code, { window, document: { hidden: false }, setInterval() {}, setTimeout, clearTimeout });
  return { did, seen };
}
const soon = () => new Promise((r) => setTimeout(r, 20));

test('reads nothing on LinkedIn before HubSpot is connected', async () => {
  const info = { connected: false };
  const { did, seen } = open(info);
  await soon();
  assert.deepEqual(did, ['PING']);
  assert.equal(seen.state.phase, 'setup');
  assert.ok(!JSON.stringify(seen.state).includes('Nora'));
  info.connected = true;
  seen.state.handlers.recheck(); // "Read the page again", after connecting in the other tab
  await soon();
  assert.equal(seen.state.phase, 'ready');
  assert.equal(seen.state.edits.lastName, 'Keller');
  assert.ok(did.includes('MATCH'));
});

test('once HubSpot is connected, the page is read and checked at once', async () => {
  const { did, seen } = open({ connected: true });
  await soon();
  assert.deepEqual(did, ['PING', 'wait for the page', 'read', 'PING', 'MATCH']);
  assert.equal(seen.state.phase, 'ready');
});

test('the first page change after connecting waits for the new person', async () => {
  const info = { connected: false };
  let key = 'in/ines', shows = { ...nora, fullName: 'Ines Carvalho', firstName: 'Ines', lastName: 'Carvalho' }, seen = null, look;
  const HC = {
    SAMPLE: true, page: { key: () => key, ready: async () => {}, read: () => ({ ...shows }) },
    send: async (type) => (type === 'PING' ? { ...info } : { company: { status: 'none' }, contact: { status: 'none' } }),
    renderPanel: (s) => { seen = s; }, renderLoading() {}, removePanel() {},
  };
  vm.runInNewContext(code, { window: { HC, addEventListener() {} }, document: { hidden: false }, setInterval: (f) => { look = f; }, setTimeout, clearTimeout });
  await soon();
  assert.equal(seen.phase, 'setup');
  info.connected = true; key = 'in/nora'; look(); await soon();
  shows = { ...nora };
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(seen.edits.lastName, 'Keller');
});

test('without an answer from the background part, the page is not read', async () => {
  const did = [];
  let seen = null;
  const HC = {
    SAMPLE: true, page: { key: () => 'in/nora', ready: async () => {}, read: () => { did.push('read'); return { ...nora }; } },
    send: async () => { throw new Error('Hubble was updated. Reload this page (F5) and try again.'); },
    renderPanel: (s) => { seen = s; }, renderLoading() {}, removePanel() {},
  };
  vm.runInNewContext(code, { window: { HC, addEventListener() {} }, document: { hidden: false }, setInterval() {}, setTimeout, clearTimeout });
  await soon();
  assert.equal(seen.phase, 'error');
  seen.handlers.recheck(); await soon();
  assert.equal(seen.phase, 'error');
  assert.deepEqual(did, []);
});

test('after a job change, the old and the new company stay apart', async () => {
  const asked = {};
  const run = async (companyName) => {
    let seen = null;
    const HC = {
      SAMPLE: true, page: { key: () => 'in/nora', ready: async () => {}, read: () => ({ ...nora, companyName }) },
      send: async (type, extra) => {
        asked[type] = extra;
        return type === 'PING' ? { connected: true, fit: true } : type !== 'MATCH' ? { verdict: 'ICP', found: false }
          : { company: { status: 'matched', basis: 'contact', match: { id: '1', name: 'Northharbor Foods', domain: 'northharbor.example' } }, contact: { status: 'matched', match: { id: '2' } } };
      },
      renderPanel: (s) => { seen = s; }, renderLoading() {}, removePanel() {},
    };
    vm.runInNewContext(code, { window: { HC, addEventListener() {} }, document: { hidden: false }, setInterval() {}, setTimeout, clearTimeout });
    await soon();
    seen.handlers.enrich();
    return [asked.ICP.subject.name, asked.ICP.subject.domain, asked.ENRICH.query.companyName, asked.ENRICH.query.domain];
  };
  assert.deepEqual(await run('Lumen & Larch Studio'), ['Northharbor Foods', 'northharbor.example', 'Lumen & Larch Studio', '']);
  assert.deepEqual(await run('Northharbor Foods'), ['Northharbor Foods', 'northharbor.example', 'Northharbor Foods', 'northharbor.example']);
});
