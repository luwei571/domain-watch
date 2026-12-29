import { expiryInfo, expiryStageFor, markExpiryStages } from './expiry.mjs';
import { pushHistory, nowIso } from './state.mjs';
import { sleep } from './providers.mjs';

export async function maybeNotifyAvailable(record, result, notifier) {
  if (!notifier || !notifier.configured) return { sent: false, skipped: true };
  const mail = await notifier.notifyAvailable(record, result);
  if (mail.ok) {
    record.notifiedAt = nowIso();
    record.notificationIssue = mail.number || null;
    record.notificationError = null;
    return { sent: true, issueNumber: mail.number || null };
  }
  record.notificationError = mail.error || '创建 GitHub Issue 失败';
  return { sent: false, error: record.notificationError };
}

export async function maybeNotifyExpiry(record, notifier) {
  if (record.status !== 'registered') return { sent: false };
  const info = expiryInfo(record.expiresAt);
  if (!info) return { sent: false };

  if (record.expiryAlert && record.expiryAlert.expiresAt !== record.expiresAt) {
    record.expiryAlert = null;
  }
  const stage = expiryStageFor(info.daysLeft);
  if (stage == null) return { sent: false };
  if (!record.expiryAlert) {
    record.expiryAlert = {
      expiresAt: record.expiresAt,
      stages: [],
      stage: null,
      sentAt: null,
      issueNumber: null,
      error: null
    };
  }
  const sentStages = new Set((record.expiryAlert.stages || []).map(Number));
  if (sentStages.has(stage)) return { sent: false };
  if (!notifier || !notifier.configured) return { sent: false, skipped: true };

  const mail = await notifier.notifyExpiry(record, info.daysLeft, stage, info.at);
  if (mail.ok) {
    record.expiryAlert.stages = markExpiryStages(sentStages, stage);
    record.expiryAlert.stage = stage;
    record.expiryAlert.sentAt = nowIso();
    record.expiryAlert.issueNumber = mail.number || record.expiryAlert.issueNumber || null;
    record.expiryAlert.error = null;
    return { sent: true, issueNumber: mail.number || null, stage };
  }
  record.expiryAlert.error = mail.error || '创建到期提醒 Issue 失败';
  return { sent: false, error: record.expiryAlert.error };
}

export async function applyResult(record, result, notifier, state) {
  const previous = record.status;
  const oldExpiresAt = record.expiresAt || '';
  record.status = result.status;
  record.detail = result.message || '';
  record.registrar = result.registrar || '';
  if (result.expiresAt) {
    record.expiresAt = result.expiresAt;
  } else if (result.status === 'available') {
    record.expiresAt = '';
  }
  record.registeredAt = result.registeredAt || '';
  record.nameservers = result.nameservers || '';
  record.sourceType = result.sourceType || result.source || '';
  record.checkedAt = nowIso();
  record.lastError = result.status === 'error' ? result.message : null;

  const outcome = {
    statusChanged: previous !== result.status,
    notified: false,
    notificationError: null,
    expiryNotified: false,
    expiryError: null,
    notificationSkipped: !notifier || !notifier.configured
  };

  if (result.status === 'available') {
    if (previous !== 'available' || !record.notifiedAt) {
      const mail = await maybeNotifyAvailable(record, result, notifier);
      outcome.notified = Boolean(mail.sent);
      outcome.notificationError = mail.error || null;
      if (mail.skipped) outcome.notificationSkipped = true;
    }
  } else if (result.status === 'registered') {
    const oldIssue = record.notificationIssue;
    record.notifiedAt = null;
    record.notificationIssue = null;
    record.notificationError = null;
    if (previous === 'available' && oldIssue && notifier && notifier.configured) {
      await notifier.closeIssue(oldIssue);
    }
  }

  if (result.status === 'registered') {
    const expiry = await maybeNotifyExpiry(record, notifier);
    outcome.expiryNotified = Boolean(expiry.sent);
    outcome.expiryError = expiry.error || null;
    if (expiry.skipped) outcome.notificationSkipped = true;
  }

  const meaningful = outcome.statusChanged
    || outcome.notified
    || outcome.expiryNotified
    || oldExpiresAt !== (record.expiresAt || '')
    || Boolean(outcome.notificationError)
    || Boolean(outcome.expiryError);

  if (meaningful && state) {
    pushHistory(state, {
      domainId: record.id,
      domain: record.domain,
      status: result.status,
      source: result.source || '',
      message: result.message || '',
      notified: outcome.notified,
      notificationError: outcome.notificationError,
      expiryAlertSent: outcome.expiryNotified,
      expiryAlertError: outcome.expiryError,
      previous
    });
  }
  return outcome;
}

/**
 * 逐个检查目标域名并更新 state。
 * @param {{state: object, targets: object[], source: string, notifier?: object, checkDomain: Function, sleepMs?: number}} options
 */
export async function runChecks({ state, targets, source, notifier, checkDomain, sleepMs = 900 }) {
  const startedAt = nowIso();
  const stats = {
    source: source || 'manual',
    total: targets.length,
    checked: 0,
    available: 0,
    registered: 0,
    unknown: 0,
    errors: 0,
    notified: 0,
    expiryNotified: 0
  };
  const results = [];

  for (const record of targets) {
    // 运行期间可能被命令删除或暂停；再次确认。
    const current = state.domains.find(d => d.id === record.id);
    if (!current || current.active === false) continue;
    let result;
    try {
      result = await checkDomain(current.domain);
    } catch (err) {
      result = { status: 'error', source: 'internal', message: err.message || String(err) };
    }
    const outcome = await applyResult(current, result, notifier, state);
    stats.checked += 1;
    if (result.status === 'available') stats.available += 1;
    else if (result.status === 'registered') stats.registered += 1;
    else if (result.status === 'error') stats.errors += 1;
    else stats.unknown += 1;
    if (outcome.notified) stats.notified += 1;
    if (outcome.expiryNotified) stats.expiryNotified += 1;
    results.push({
      domain: current.domain,
      status: current.status,
      detail: current.detail,
      sourceType: current.sourceType,
      checkedAt: current.checkedAt
    });
    if (sleepMs > 0) await sleep(sleepMs + Math.floor(Math.random() * 400));
  }

  state.lastRunAt = nowIso();
  state.lastRunStats = stats;
  state.updatedAt = nowIso();
  return { stats, results, startedAt };
}