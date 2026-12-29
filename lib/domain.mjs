import { domainToASCII, domainToUnicode } from 'node:url';

// 常见多级公共后缀，用于避免把 www.co.uk 误削成 co.uk。
const MULTI_LABEL_PUBLIC_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk',
  'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'ac.cn',
  'com.hk', 'com.tw', 'com.sg', 'com.au', 'net.au', 'org.au',
  'co.jp', 'ne.jp', 'or.jp', 'co.kr', 'or.kr',
  'com.br', 'com.mx', 'com.tr', 'co.nz', 'co.za', 'co.in', 'co.id', 'co.th'
]);

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * 规范化用户输入的域名。
 * 规则：去协议/路径/空格/末尾点；去掉常见 www. 前缀；IDN 转 Punycode。
 * @param {unknown} input
 * @returns {{ascii: string, display: string, tld: string} | {error: string}}
 */
export function normalizeDomain(input) {
  let raw = String(input == null ? '' : input).trim().toLowerCase();
  if (!raw) return { error: '空域名' };
  raw = raw.replace(/^https?:\/\//i, '').replace(/^\/+/, '');
  raw = raw.split(/[\/?#]/)[0];

  if (raw.startsWith('www.') && raw.split('.').length >= 3) {
    const rest = raw.slice(4);
    if (MULTI_LABEL_PUBLIC_SUFFIXES.has(rest)) {
      return { error: '这是公共后缀，请填写完整域名' };
    }
    raw = rest;
  }
  raw = raw.replace(/\.+$/, '');

  let ascii;
  try {
    ascii = domainToASCII(raw);
  } catch (err) {
    return { error: '无法转换为 ASCII 域名' };
  }
  if (!ascii || ascii.length > 253) return { error: '域名长度不合法' };
  ascii = ascii.toLowerCase();

  if (MULTI_LABEL_PUBLIC_SUFFIXES.has(ascii)) {
    return { error: '这是公共后缀，请填写完整域名' };
  }

  const labels = ascii.split('.');
  if (labels.length < 2) return { error: '需要完整域名（含后缀）' };
  if (!labels.every(label => LABEL_RE.test(label))) return { error: '域名格式不合法' };

  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,63}$/.test(tld) && !/^xn--[a-z0-9-]+$/.test(tld)) {
    return { error: '后缀不合法' };
  }

  let display = ascii;
  try {
    display = domainToUnicode(ascii) || ascii;
  } catch (_) {
    display = ascii;
  }
  return { ascii, display, tld };
}

export { MULTI_LABEL_PUBLIC_SUFFIXES };