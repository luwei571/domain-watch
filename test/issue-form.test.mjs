import test from 'node:test';
import assert from 'node:assert/strict';
import { parseIssueForm, splitDomainInput, getField } from '../lib/issue-form.mjs';
import { availableIssueTitle, expiryIssueTitle, buildAvailableIssueBody } from '../lib/notify.mjs';

test('parseIssueForm extracts rendered fields', () => {
  const body = [
    '### 要监控的域名',
    '',
    'example.com',
    'example.org',
    '',
    '### 加入后是否立即检查',
    '',
    '是',
    '',
    '### 备注',
    '',
    '_No response_'
  ].join('\n');
  const fields = parseIssueForm(body);
  assert.equal(getField(fields, '要监控的域名'), 'example.com\nexample.org');
  assert.equal(getField(fields, '加入后是否立即检查'), '是');
  assert.equal(getField(fields, '备注'), '');
  assert.deepEqual(splitDomainInput(fields['要监控的域名']), ['example.com', 'example.org']);
});

test('issue titles and body are stable markdown', () => {
  const record = { display: 'example.com', domain: 'example.com' };
  assert.equal(availableIssueTitle(record), '[可注册] example.com');
  assert.match(expiryIssueTitle(record, 7, 7), /^\[到期提醒\] example\.com · 7 天档 · 剩余 7 天$/);
  const body = buildAvailableIssueBody(record, {
    sourceType: 'RDAP + WHOIS',
    message: 'RDAP 404 复核通过；WHOIS 也确认可注册'
  }, 'https://example.test/');
  assert.match(body, /example\.com/);
  assert.match(body, /RDAP \+ WHOIS/);
  assert.match(body, /https:\/\/example\.test\//);
});