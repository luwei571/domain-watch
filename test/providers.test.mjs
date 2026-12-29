import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRdap, parseWhois } from '../lib/providers.mjs';

test('parseWhois detects available via no match', () => {
  const r = parseWhois('No match for DOMAIN "NOT-REGISTERED-123.COM".');
  assert.equal(r.status, 'available');
});

test('parseWhois detects DENIC connect as registered', () => {
  const r = parseWhois('Domain: example.de\nStatus: connect\n');
  assert.equal(r.status, 'registered');
});

test('parseWhois extracts registrar and expiry', () => {
  const text = [
    'Domain Name: EXAMPLE.COM',
    'Registrar: Example Registrar, LLC',
    'Registry Expiry Date: 2027-08-14T04:00:00Z'
  ].join('\n');
  const r = parseWhois(text);
  assert.equal(r.status, 'registered');
  assert.equal(r.registrar, 'Example Registrar, LLC');
  assert.equal(r.expiresAt, '2027-08-14T04:00:00Z');
});

test('parseWhois detects rate-limit error before registered heuristics', () => {
  const r = parseWhois('WHOIS LIMIT EXCEEDED - try again later');
  assert.equal(r.status, 'error');
});

test('parseRdap extracts events, registrar and nameservers', () => {
  const data = {
    events: [
      { eventAction: 'registration', eventDate: '2020-01-01T00:00:00Z' },
      { eventAction: 'expiration', eventDate: '2027-01-01T00:00:00Z' }
    ],
    entities: [
      { roles: ['registrar'], vcardArray: ['vcard', [['fn', {}, 'text', 'Example Registrar']]] }
    ],
    nameservers: [
      { ldhName: 'NS1.EXAMPLE.NET' },
      { ldhName: 'NS2.EXAMPLE.NET' }
    ]
  };
  const r = parseRdap(data);
  assert.equal(r.status, 'registered');
  assert.equal(r.registrar, 'Example Registrar');
  assert.equal(r.registeredAt, '2020-01-01T00:00:00Z');
  assert.equal(r.expiresAt, '2027-01-01T00:00:00Z');
  assert.equal(r.nameservers, 'NS1.EXAMPLE.NET, NS2.EXAMPLE.NET');
});