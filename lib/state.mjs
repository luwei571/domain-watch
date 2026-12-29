import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { normalizeDomain } from './domain.mjs';
import { expiryInfo } from './expiry.mjs';

export const HISTORY_LIMIT = 200;

const STATUS_ORDER = { available: 0, unknown: 1, error: 2, registered: 3 };

export function nowIso(now = Date.now()) {
  return new Date(now).toISOString();
}

export function loadJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

export function loadConfig(filePath) {
  return loadJson(filePath);
}

export function newState(config = {}, now = Date.now()) {
  return {
    version: 2,
    createdAt: nowIso(now),
    updatedAt: nowIso(now),
    domains: [],
    history: [],
    lastRunAt: null,
    lastRunStats: null,
    lastRunUrl: null,
    settings: {
      notificationChannel: config.notifications && config.notifications.channel
        ? config.notifications.channel
        : 'github-issues'
    }
  };
}

export function loadState(filePath, config = {}) {
  let state;
  try {
    state = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    if (fs.existsSync(filePath)) {
      try {
        fs.copyFileSync(filePath, `${filePath}.broken.${Date.now()}`);
      } catch (_) { /* ignore */ }
      console.error(`[domain-watch] State unreadable, starting fresh: ${err.message}`);
    }
    state = newState(config);
  }
  if (!Array.isArray(state.domains)) state.domains = [];
  if (!Array.isArray(state.history)) state.history = [];
  if (!state.settings || typeof state.settings !== 'object') state.settings = {};
  if (!state.settings.notificationChannel) state.settings.notificationChannel = 'github-issues';
  state.version = 2;
  return state;
}

export function saveState(filePath, state) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  state.updatedAt = nowIso();
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, filePath);
}

export function statusLabel(status) {
  return ({
    available: '可注册',
    registered: '已注册',
    unknown: '待确认',
    error: '查询失败'
  })[status] || '待检查';
}

export function computeCounts(domains) {
  return (domains || []).reduce((acc, d) => {
    acc.total += 1;
    if (Object.prototype.hasOwnProperty.call(acc, d.status)) acc[d.status] += 1;
    return acc;
  }, { total: 0, available: 0, registered: 0, unknown: 0, error: 0 });
}

export function sortDomainsForList(domains, now = Date.now()) {
  return [...domains].sort((a, b) => {
    const ao = STATUS_ORDER[a.status] == null ? 9 : STATUS_ORDER[a.status];
    const bo = STATUS_ORDER[b.status] == null ? 9 : STATUS_ORDER[b.status];
    if (ao !== bo) return ao - bo;
    if (a.active === false && b.active !== false) return 1;
    if (a.active !== false && b.active === false) return -1;
    return String(b.checkedAt || '').localeCompare(String(a.checkedAt || ''));
  });
}

export function pushHistory(state, entry, limit = HISTORY_LIMIT) {
  state.history.unshift({
    id: crypto.randomBytes(5).toString('hex'),
    at: nowIso(),
    ...entry
  });
  if (state.history.length > limit) state.history.length = limit;
}

export function findRecords(state, inputs) {
  const list = Array.isArray(inputs) ? inputs : String(inputs || '').split(/[\s,，;；]+/);
  const found = [];
  const seen = new Set();
  for (const item of list) {
    const raw = String(item == null ? '' : item).trim();
    if (!raw) continue;
    const norm = normalizeDomain(raw);
    const key = norm.ascii || raw.toLowerCase();
    const record = state.domains.find(d => d.id === raw || d.domain === key || d.display === raw);
    if (record && !seen.has(record.id)) {
      seen.add(record.id);
      found.push(record);
    }
  }
  return found;
}

export function addDomains(state, inputs, config, source = 'issue') {
  const list = Array.isArray(inputs) ? inputs : String(inputs || '').split(/[\s,，;；]+/);
  const added = [];
  const skipped = [];
  const invalid = [];
  const seenInInput = new Set();
  const limit = Number(config.maxDomains) || 500;

  for (const item of list.slice(0, 1000)) {
    const raw = String(item == null ? '' : item).trim();
    if (!raw) continue;
    const norm = normalizeDomain(raw);
    if (norm.error) {
      invalid.push({ input: raw, error: norm.error });
      continue;
    }
    if (seenInInput.has(norm.ascii)) {
      skipped.push({ domain: norm.display, reason: '本次重复输入' });
      continue;
    }
    seenInInput.add(norm.ascii);

    if (state.domains.some(d => d.domain === norm.ascii)) {
      skipped.push({ domain: norm.display, reason: '已在监控列表' });
      continue;
    }
    if (state.domains.length >= limit) {
      skipped.push({ domain: norm.display, reason: `达到上限 ${limit}` });
      continue;
    }
    const record = {
      id: crypto.randomBytes(6).toString('hex'),
      domain: norm.ascii,
      display: norm.display,
      tld: norm.tld,
      status: 'unknown',
      detail: '等待首次检查',
      source,
      sourceType: '',
      registrar: '',
      registeredAt: '',
      expiresAt: '',
      nameservers: '',
      checkedAt: null,
      notifiedAt: null,
      notificationIssue: null,
      notificationError: null,
      expiryAlert: null,
      lastError: null,
      active: true,
      createdAt: nowIso()
    };
    state.domains.push(record);
    added.push(record);
  }

  if (added.length) {
    pushHistory(state, {
      domain: added.map(d => d.domain).join(', '),
      status: 'unknown',
      source: 'add',
      message: `新增 ${added.length} 个域名`,
      notified: false
    });
  }
  return { added, skipped, invalid };
}

export function removeDomains(state, inputs) {
  const records = findRecords(state, inputs);
  const removed = [];
  for (const record of records) {
    const index = state.domains.findIndex(d => d.id === record.id);
    if (index === -1) continue;
    state.domains.splice(index, 1);
    removed.push(record);
    pushHistory(state, {
      domainId: record.id,
      domain: record.domain,
      status: record.status,
      source: 'delete',
      message: '已从监控列表移除',
      notified: false
    });
  }
  return removed;
}

export function setDomainsActive(state, inputs, active) {
  const records = findRecords(state, inputs);
  for (const record of records) {
    record.active = Boolean(active);
    pushHistory(state, {
      domainId: record.id,
      domain: record.domain,
      status: record.status,
      source: active ? 'resume' : 'pause',
      message: active ? '已恢复监控' : '已暂停监控',
      notified: false
    });
  }
  return records;
}

export function publicSummary(state, now = Date.now()) {
  const domains = sortDomainsForList(state.domains || [], now).map(d => {
    const info = expiryInfo(d.expiresAt, now);
    return {
      ...d,
      statusLabel: statusLabel(d.status),
      expiryDaysLeft: info ? info.daysLeft : null
    };
  });
  return {
    ...state,
    domains,
    counts: computeCounts(state.domains || []),
    history: (state.history || []).slice(0, 80).map(h => ({
      ...h,
      statusLabel: statusLabel(h.status)
    }))
  };
}