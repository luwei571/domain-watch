'use strict';

const $ = (id) => document.getElementById(id);

const DEFAULT_REPO = 'luwei571/domain-watch';
const DEFAULT_META = {
  repo: DEFAULT_REPO,
  repoUrl: `https://github.com/${DEFAULT_REPO}`,
  actionsUrl: `https://github.com/${DEFAULT_REPO}/actions`,
  issuesUrl: `https://github.com/${DEFAULT_REPO}/issues`,
  addIssueUrl: `https://github.com/${DEFAULT_REPO}/issues/new?template=add-domain.yml`,
  commandIssueUrl: `https://github.com/${DEFAULT_REPO}/issues/new?template=command.yml`,
  intervalMinutes: 30,
  maxDomains: 500,
  maxChecksPerRun: 80,
  scheduleText: 'GitHub Actions 定时 · 约每 30 分钟（可能延迟）'
};

const STATUS = {
  available: { label: '可注册', cls: 'available' },
  registered: { label: '已注册', cls: 'registered' },
  unknown: { label: '待确认', cls: 'unknown' },
  error: { label: '查询失败', cls: 'error' }
};

const STATUS_ORDER = { available: 0, unknown: 1, error: 2, registered: 3 };

const UI = {
  state: null,
  meta: { ...DEFAULT_META },
  filter: 'all',
  search: '',
  sort: 'priority',
  openId: null,
  lastLoadedAt: null,
  loadError: null,
  loading: false
};

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(iso, withYear = true) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('zh-CN', {
    ...(withYear ? { year: 'numeric' } : {}),
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

function timeAgo(iso) {
  if (!iso) return '未检查';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '—';
  const diff = Date.now() - then;
  if (diff < 0) return '即将';
  if (diff < 45 * 1000) return '刚刚';
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / 3600000)} 小时前`;
  if (diff < 7 * 24 * 60 * 60 * 1000) return `${Math.floor(diff / 86400000)} 天前`;
  return formatDate(iso, true);
}

function formatInterval(minutes) {
  const n = Number(minutes) || 0;
  if (n % 60 === 0) return `${n / 60} 小时`;
  return `${n} 分钟`;
}

function showToast(message, type = '') {
  const el = $('toast');
  el.textContent = message;
  el.className = `toast show ${type}`.trim();
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => { el.className = 'toast'; }, 3600);
}

function countsOf(domains) {
  return (domains || []).reduce((acc, d) => {
    acc.total += 1;
    if (d.status === 'available') acc.available += 1;
    else if (d.status === 'registered') acc.registered += 1;
    else acc.unknown += 1;
    return acc;
  }, { total: 0, available: 0, registered: 0, unknown: 0 });
}

function expiryDays(expiresAt) {
  if (!expiresAt) return null;
  const ts = Date.parse(expiresAt);
  if (!Number.isFinite(ts)) return null;
  return Math.ceil((ts - Date.now()) / 86400000);
}

function sortedFilteredDomains() {
  const state = UI.state || { domains: [] };
  const term = UI.search.trim().toLowerCase();
  const list = (state.domains || []).filter(d => {
    const matchFilter = UI.filter === 'all'
      || (UI.filter === 'unknown' ? (d.status === 'unknown' || d.status === 'error') : d.status === UI.filter);
    if (!matchFilter) return false;
    if (!term) return true;
    return [d.domain, d.display, d.registrar, d.detail]
      .some(v => String(v || '').toLowerCase().includes(term));
  });
  return list.sort((a, b) => {
    if (UI.sort === 'name') return String(a.display || a.domain).localeCompare(String(b.display || b.domain));
    if (UI.sort === 'checked') return String(b.checkedAt || '').localeCompare(String(a.checkedAt || ''));
    if (UI.sort === 'expiry') {
      const ae = a.expiresAt ? Date.parse(a.expiresAt) : NaN;
      const be = b.expiresAt ? Date.parse(b.expiresAt) : NaN;
      const av = Number.isFinite(ae) ? ae : Infinity;
      const bv = Number.isFinite(be) ? be : Infinity;
      if (av !== bv) return av - bv;
      return String(a.display || a.domain).localeCompare(String(b.display || b.domain));
    }
    const ao = STATUS_ORDER[a.status] == null ? 9 : STATUS_ORDER[a.status];
    const bo = STATUS_ORDER[b.status] == null ? 9 : STATUS_ORDER[b.status];
    if (ao !== bo) return ao - bo;
    if (a.active === false && b.active !== false) return 1;
    if (a.active !== false && b.active === false) return -1;
    return String(b.checkedAt || '').localeCompare(String(a.checkedAt || ''));
  });
}

function notificationLine(d) {
  if (d.status === 'available') {
    if (d.notificationError) return `<span class="detail-flag bad">通知失败：${escapeHtml(d.notificationError)}</span>`;
    if (d.notifiedAt) {
      const issue = d.notificationIssue
        ? ` · <a href="${escapeHtml(UI.meta.repoUrl)}/issues/${encodeURIComponent(d.notificationIssue)}" target="_blank" rel="noopener">#${escapeHtml(d.notificationIssue)}</a>`
        : '';
      return `<span class="detail-flag mono-small">已通知 ${escapeHtml(timeAgo(d.notifiedAt))}${issue}</span>`;
    }
    return '<span class="detail-flag mono-small">等待 Actions 通知</span>';
  }
  if (d.status === 'registered') {
    const alert = d.expiryAlert;
    if (alert && alert.error) return `<span class="detail-flag warn">到期提醒失败：${escapeHtml(alert.error)}</span>`;
    if (alert && alert.stages && alert.stages.length) {
      const issue = alert.issueNumber
        ? ` · <a href="${escapeHtml(UI.meta.repoUrl)}/issues/${encodeURIComponent(alert.issueNumber)}" target="_blank" rel="noopener">#${escapeHtml(alert.issueNumber)}</a>`
        : '';
      return `<span class="detail-flag mono-small">已提醒 ${escapeHtml(alert.stages.join(' / '))} 天档${issue}</span>`;
    }
  }
  return '';
}

function detailHtml(d) {
  if (d.status === 'available') {
    return `<strong>可注册</strong><span class="mono-small"> · ${escapeHtml(d.sourceType || d.source || 'RDAP')}</span>
      <div class="domain-sub">${escapeHtml(d.detail || '')}</div>${notificationLine(d)}`;
  }
  if (d.status === 'registered') {
    const registrar = d.registrar ? `<strong>${escapeHtml(d.registrar)}</strong>` : '<strong>已注册</strong>';
    const days = expiryDays(d.expiresAt);
    const expiryText = d.expiresAt
      ? `到期 ${escapeHtml(formatDate(d.expiresAt).slice(0, 10))}${days == null ? '' : ` · 剩余 ${days} 天`}`
      : escapeHtml(d.detail || '');
    const cls = days != null && days <= 7 ? ' style="color:var(--red)"' : (days != null && days <= 30 ? ' style="color:var(--amber)"' : '');
    return `${registrar}<div class="domain-sub"${cls}>${expiryText}</div>${notificationLine(d)}`;
  }
  if (d.status === 'error') {
    return `<span style="color:var(--red)">${escapeHtml(d.detail || d.lastError || '查询失败')}</span>`;
  }
  return `<span>${escapeHtml(d.detail || '等待首次检查')}</span>`;
}

function rowHtml(d) {
  const meta = STATUS[d.status] || STATUS.unknown;
  const tld = d.tld ? `.${d.tld}` : '';
  const open = UI.openId === d.id;
  return `<tr class="data-row${open ? ' is-open' : ''}" data-id="${escapeHtml(d.id)}">
    <td class="domain-cell" data-label="域名">
      <div class="domain-main"><span class="domain-name">${escapeHtml(d.display || d.domain)}</span><span class="tld-badge">${escapeHtml(tld)}</span></div>
      <div class="domain-sub">来源 ${escapeHtml(d.source || 'issue')}${d.createdAt ? ` · 加入 ${escapeHtml(timeAgo(d.createdAt))}` : ''}</div>
    </td>
    <td data-label="状态">
      <span class="status-pill status-${meta.cls}">${meta.label}</span>
      ${d.active === false ? '<div class="paused-pill">已暂停</div>' : ''}
    </td>
    <td data-label="最近检查">
      <div class="mono-small">${escapeHtml(timeAgo(d.checkedAt))}</div>
      <div class="domain-sub">${escapeHtml(formatDate(d.checkedAt))}</div>
    </td>
    <td data-label="说明">
      <div class="detail-cell">${detailHtml(d)}</div>
    </td>
    <td data-label="操作">
      <div class="row-actions">
        <button class="btn btn-outline btn-small" type="button" data-action="detail" aria-expanded="${open ? 'true' : 'false'}" aria-label="${open ? '收起' : '查看'} ${escapeHtml(d.domain)} 详情">${open ? '收起' : '详情'}</button>
        <button class="icon-btn" type="button" data-action="copy" title="复制域名" aria-label="复制 ${escapeHtml(d.domain)}">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>
        </button>
      </div>
    </td>
  </tr>${open ? detailRowHtml(d) : ''}`;
}

function detailItem(label, value) {
  return `<div class="detail-item"><div class="k">${escapeHtml(label)}</div><div class="v">${value == null || value === '' ? '—' : value}</div></div>`;
}

function detailRowHtml(d) {
  const meta = STATUS[d.status] || STATUS.unknown;
  const days = expiryDays(d.expiresAt);
  const issueLink = d.notificationIssue
    ? `<a href="${escapeHtml(UI.meta.repoUrl)}/issues/${encodeURIComponent(d.notificationIssue)}" target="_blank" rel="noopener">#${escapeHtml(d.notificationIssue)}</a>`
    : '—';
  const alert = d.expiryAlert || {};
  const stages = alert.stages && alert.stages.length ? `${alert.stages.join(' / ')} 天档` : '尚未触发';
  const history = ((UI.state && UI.state.history) || [])
    .filter(h => (h.domainId && h.domainId === d.id) || h.domain === d.domain)
    .slice(0, 8);
  const historyHtml = history.length
    ? `<div class="detail-history"><h4>该域名最近记录</h4><ul>${history.map(h => {
      const flags = [h.notified ? '已通知' : '', h.expiryAlertSent ? '到期提醒' : '', (h.notificationError || h.expiryAlertError) ? '通知失败' : ''].filter(Boolean).join(' · ');
      return `<li><time>${escapeHtml(formatDate(h.at))}</time>${escapeHtml(h.statusLabel || STATUS[h.status]?.label || h.status || '')} · ${escapeHtml(h.message || '')}${flags ? ` · ${escapeHtml(flags)}` : ''}</li>`;
    }).join('')}</ul></div>`
    : '<div class="detail-history"><h4>该域名最近记录</h4><ul><li>暂无状态变化记录。</li></ul></div>';

  return `<tr class="detail-row">
    <td colspan="5">
      <div class="detail-box">
        <div class="detail-head">
          <strong>${escapeHtml(d.display || d.domain)}</strong>
          <div class="detail-actions">
            <button class="btn btn-outline btn-small" type="button" data-action="copy-row" data-domain="${escapeHtml(d.domain)}">复制域名</button>
            <a class="btn btn-outline btn-small" href="${escapeHtml(UI.meta.commandIssueUrl)}" target="_blank" rel="noopener">GitHub 命令表单</a>
          </div>
        </div>
        <div class="detail-grid">
          ${detailItem('状态', `${escapeHtml(meta.label)}${d.active === false ? '（已暂停）' : ''}`)}
          ${detailItem('检测来源', escapeHtml(d.sourceType || d.source || '—'))}
          ${detailItem('最近检查', escapeHtml(formatDate(d.checkedAt)))}
          ${detailItem('加入时间', escapeHtml(formatDate(d.createdAt)))}
          ${detailItem('注册商', escapeHtml(d.registrar || '—'))}
          ${detailItem('注册时间', escapeHtml(formatDate(d.registeredAt)))}
          ${detailItem('到期时间', d.expiresAt ? `${escapeHtml(formatDate(d.expiresAt))}${days == null ? '' : `（剩余 ${days} 天）`}` : '—')}
          ${detailItem('Nameservers', escapeHtml(d.nameservers || '—'))}
          ${detailItem('可注册通知', d.notifiedAt ? `已通知 ${escapeHtml(formatDate(d.notifiedAt))} · ${issueLink}` : issueLink)}
          ${detailItem('到期提醒', alert.expiresAt ? `${escapeHtml(stages)}${alert.sentAt ? ` · 最近 ${escapeHtml(formatDate(alert.sentAt))}` : ''}` : '—')}
          ${detailItem('通知错误', escapeHtml(d.notificationError || alert.error || '—'))}
          ${detailItem('记录 ID', `<span class="mono-small">${escapeHtml(d.id)}</span>`)}
        </div>
        <div class="detail-message">${escapeHtml(d.detail || d.lastError || '暂无判定说明')}</div>
        ${historyHtml}
      </div>
    </td>
  </tr>`;
}

function setLink(id, url) {
  const el = $(id);
  if (!el) return;
  if (url) el.href = url;
}

function setText(id, value) {
  const el = $(id);
  if (el) el.textContent = value;
}

function render() {
  const meta = { ...DEFAULT_META, ...(UI.meta || {}) };
  const state = UI.state || { domains: [], history: [], lastRunStats: null };
  const domains = state.domains || [];
  const counts = countsOf(domains);
  const filtered = sortedFilteredDomains();

  setText('statTotal', counts.total);
  setText('statAvailable', counts.available);
  setText('statRegistered', counts.registered);
  setText('statUnknown', counts.unknown);
  setText('fcAll', counts.total);
  setText('fcAvailable', counts.available);
  setText('fcRegistered', counts.registered);
  setText('fcUnknown', counts.unknown);
  setText('footInterval', formatInterval(meta.intervalMinutes));
  setText('footLastRun', state.lastRunAt ? timeAgo(state.lastRunAt) : '尚未运行');
  setText('watchSub', `${counts.total} 个域名 · 可注册 ${counts.available} · 已注册 ${counts.registered} · 待确认 ${counts.unknown}`);
  setText('tableFoot', `显示 ${filtered.length} / ${counts.total} 个域名`);
  setText('jobState', UI.lastLoadedAt ? `页面刷新 ${formatDate(UI.lastLoadedAt, false)}` : '—');

  setLink('heroAddLink', meta.addIssueUrl);
  setLink('heroCommandLink', meta.commandIssueUrl);
  setLink('addIssueLink', meta.addIssueUrl);
  setLink('commandIssueLink', meta.commandIssueUrl);
  setLink('actionsLink', meta.actionsUrl);
  setLink('repoLink', meta.repoUrl);
  setLink('sideAddLink', meta.addIssueUrl);
  setLink('sideCommandLink', meta.commandIssueUrl);
  setLink('sideRepoLink', meta.repoUrl);
  setLink('lastRunLink', state.lastRunUrl || meta.actionsUrl);
  if ($('sideRepoLink')) $('sideRepoLink').textContent = meta.repo;
  setText('sideSchedule', meta.scheduleText || `约每 ${formatInterval(meta.intervalMinutes)}`);
  setText('sideMaxChecks', `${meta.maxChecksPerRun} 个 / 次`);
  setText('sideMaxDomains', `${meta.maxDomains} 个`);

  setText('runSchedule', meta.scheduleText || `约每 ${formatInterval(meta.intervalMinutes)}`);
  setText('runLast', formatDate(state.lastRunAt));
  const lrs = state.lastRunStats;
  setText('runStats', lrs
    ? `检查 ${lrs.checked}/${lrs.total} · 可注册 ${lrs.available} · 错误 ${lrs.errors}`
    : '—');
  setText('runNotify', lrs ? `新通知 ${lrs.notified || 0} · 到期 ${lrs.expiryNotified || 0}` : '—');

  document.querySelectorAll('.filter-btn').forEach(btn => {
    const active = btn.dataset.filter === UI.filter;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });

  const body = $('watchBody');
  if (!UI.state) {
    body.innerHTML = `<tr class="empty-row"><td colspan="5"><div class="empty"><strong>${UI.loadError ? '数据加载失败' : '加载中'}</strong><p>${escapeHtml(UI.loadError || '正在读取 data/state.json…')}</p></div></td></tr>`;
  } else if (!filtered.length) {
    const empty = counts.total
      ? '<strong>没有匹配的域名</strong><p>换个筛选条件或搜索词。</p>'
      : '<strong>还没有监控域名</strong><p>打开 <a href="' + escapeHtml(meta.addIssueUrl) + '" target="_blank" rel="noopener">添加域名 Issue 表单</a> 提交第一个域名，GitHub Actions 处理后会显示在这里。</p>';
    body.innerHTML = `<tr class="empty-row"><td colspan="5"><div class="empty">${empty}</div></td></tr>`;
  } else {
    body.innerHTML = filtered.map(rowHtml).join('');
  }

  const items = (state.history || []).slice(0, 8);
  $('activityList').innerHTML = items.length
    ? items.map(item => {
      const dot = item.status === 'available' ? 'available' : item.status === 'registered' ? 'registered' : item.status === 'error' ? 'error' : 'unknown';
      const flags = [
        item.notified ? '已通知' : '',
        item.expiryAlertSent ? '到期提醒' : '',
        (item.notificationError || item.expiryAlertError) ? '通知失败' : ''
      ].filter(Boolean).join(' · ');
      return `<div class="activity-item"><span class="activity-dot ${dot}"></span><div class="activity-text"><strong>${escapeHtml(item.domain || '—')}</strong> ${escapeHtml(item.statusLabel || STATUS[item.status]?.label || '')}${flags ? ` · ${escapeHtml(flags)}` : ''}<br><time>${escapeHtml(timeAgo(item.at))}</time></div></div>`;
    }).join('')
    : '<div class="activity-item"><span class="activity-dot"></span><div class="activity-text">暂无运行记录</div></div>';
}

async function loadState({ manual = false } = {}) {
  if (UI.loading) return;
  UI.loading = true;
  const btn = $('btnRefresh');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch(`./data/state.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    UI.state = data;
    UI.meta = { ...DEFAULT_META, ...(data.meta || {}) };
    UI.lastLoadedAt = Date.now();
    UI.loadError = null;
    if (UI.openId && !(data.domains || []).some(d => d.id === UI.openId)) UI.openId = null;
    render();
    if (manual) showToast('已重新读取 data/state.json', 'success');
  } catch (err) {
    UI.loadError = err.message || String(err);
    if (!UI.state) render();
    if (manual) showToast(`刷新失败：${UI.loadError}`, 'error');
  } finally {
    UI.loading = false;
    if (btn) btn.disabled = false;
  }
}

function csvCell(value) {
  let text = String(value == null ? '' : value);
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function exportCsv() {
  if (!UI.state) return showToast('数据尚未加载', 'error');
  const list = sortedFilteredDomains();
  if (!list.length) return showToast('当前筛选结果为空', 'error');
  const header = ['domain', 'status', 'source', 'registrar', 'expires_at', 'checked_at', 'notified_at', 'notification_error', 'detail'];
  const rows = [header.map(csvCell).join(',')];
  for (const d of list) {
    rows.push([
      d.domain,
      (STATUS[d.status] || STATUS.unknown).label,
      d.sourceType || d.source || '',
      d.registrar || '',
      d.expiresAt || '',
      d.checkedAt || '',
      d.notifiedAt || '',
      d.notificationError || (d.expiryAlert && d.expiryAlert.error) || '',
      d.detail || ''
    ].map(csvCell).join(','));
  }
  const blob = new Blob([`\ufeff${rows.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `domain-watch-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  showToast(`已导出 ${list.length} 个域名`, 'success');
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast(`已复制 ${text}`, 'success');
  } catch (_) {
    showToast('复制失败，请手动选择文本', 'error');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  $('btnRefresh').addEventListener('click', () => loadState({ manual: true }));
  $('btnExport').addEventListener('click', exportCsv);
  $('sortSelect').addEventListener('change', event => {
    UI.sort = event.target.value;
    render();
  });
  $('searchInput').addEventListener('input', event => {
    UI.search = event.target.value;
    render();
  });
  document.querySelectorAll('.filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      UI.filter = btn.dataset.filter;
      render();
    });
  });
  $('watchBody').addEventListener('click', event => {
    const copyRow = event.target.closest('[data-action="copy-row"]');
    if (copyRow) {
      copyText(copyRow.dataset.domain || '');
      return;
    }
    const actionEl = event.target.closest('[data-action]');
    const row = event.target.closest('tr.data-row');
    if (!actionEl || !row) return;
    const id = row.dataset.id;
    const action = actionEl.dataset.action;
    const record = (UI.state && UI.state.domains || []).find(d => d.id === id);
    if (!record) return;
    if (action === 'detail') {
      UI.openId = UI.openId === id ? null : id;
      render();
    } else if (action === 'copy') {
      copyText(record.domain);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') loadState();
  });
  render();
  loadState();
  setInterval(() => {
    if (document.visibilityState === 'visible') loadState();
  }, 60000);
});