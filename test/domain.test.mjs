import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDomain } from '../lib/domain.mjs';

test('normalizeDomain strips protocol, path and trailing dot', () => {
  const r = normalizeDomain('  HTTPS://Example.COM/path?x=1  ');
  assert.equal(r.ascii, 'example.com');
  assert.equal(r.tld, 'com');
});

test('normalizeDomain strips www prefix for normal domains', () => {
  assert.equal(normalizeDomain('www.example.com').ascii, 'example.com');
  assert.equal(normalizeDomain('www.bbc.co.uk').ascii, 'bbc.co.uk');
});

test('normalizeDomain rejects bare multi-label public suffix and www.co.uk', () => {
  assert.match(normalizeDomain('co.uk').error, /公共后缀/);
  assert.match(normalizeDomain('www.co.uk').error, /公共后缀/);
});

test('normalizeDomain handles IDN', () => {
  const r = normalizeDomain('例子.测试');
  assert.equal(r.error, undefined);
  assert.equal(r.tld, 'xn--0zwm56d');
  assert.equal(typeof r.display, 'string');
});

test('normalizeDomain rejects malformed values', () => {
  assert.ok(normalizeDomain('').error);
  assert.ok(normalizeDomain('localhost').error);
  assert.ok(normalizeDomain('1.2.3.4').error);
  assert.ok(normalizeDomain('bad..domain.com').error);
  assert.ok(normalizeDomain('example.c').error);
});