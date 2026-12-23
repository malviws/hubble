import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../extension/src/core/match.js';

test('domains', () => {
  assert.equal(M.domainOf('https://www.Example.com/about?x=1'), 'example.com');
  assert.equal(M.domainOf('nora@mail.example.co.uk'), 'example.co.uk');
  M.setDomainAliases(M.parseAliases('example.net = example.com\nnot a pair\n'));
  assert.equal(M.domainOf('shop.example.net'), 'example.com');
  M.setDomainAliases({});
  assert.equal(M.domainOf('shop.example.net'), 'example.net');
});
test('private mail providers', () => {
  // Real providers, but two dots in a row are not allowed in an address, so nobody owns these.
  for (const d of ['gmail.com', 'web.de', 'me.com', 'pm.me', 'mail.com']) assert.equal(M.isFreeMail('no..one@' + d), true, d);
  for (const e of ['a@northharbor.example', 'a@proton.example']) assert.equal(M.isFreeMail(e), false, e);
});
test('LinkedIn addresses', () => {
  assert.equal(M.canonicalLinkedInUrl('http://de.linkedin.com/in/Nora-Keller-Sample/?trk=x'), M.canonicalLinkedInUrl('https://www.linkedin.com/in/nora-keller-sample'));
});
test('similar names', () => {
  const score = (a, b) => M.scorePersonCandidate(a, b, '').score;
  assert.ok(score({ firstName: 'Bob', lastName: 'Schönwald' }, { firstname: 'Robert', lastname: 'Schoenwald' }) >= M.PERSON_MATCH_THRESHOLD);
  assert.ok(score({ firstName: 'Nora', lastName: 'Keller' }, { firstname: 'Theo', lastname: 'Brandt' }) < M.PERSON_MATCH_THRESHOLD);
});
test('placeholder emails are not emails', () => {
  assert.equal(M.isPlaceholderEmail('email_not_unlocked@domain.com'), true);
});
