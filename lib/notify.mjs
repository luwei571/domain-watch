import { expiryInfo, EXPIRY_THRESHOLDS } from './expiry.mjs';

function formatCst(date = new Date()) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(date);
}

function cleanInline(value) {
  return String(value == null ? '' : value)
    .replace(/[\r\n]+/g, ' ')
    .replace(/`/g, "'")
    .trim();
}

function mdCode(value) {
  return '`' + cleanInline(value).replace(/`/g, '') + '`';
}

export function availableIssueTitle(record) {
  return `[可注册] ${record.display || record.domain}`;
}

export function expiryIssueTitle(record, daysLeft, stage) {
  const stateText = daysLeft < 0 ? `已过期 ${Math.abs(daysLeft)} 天` : `剩余 ${daysLeft} 天`;
  return `[到期提醒] ${record.display || record.domain} · ${stage} 天档 · ${stateText}`;
}

export function buildAvailableIssueBody(record, result, publicUrl) {
  const link = publicUrl || '';
  return [
    '## 发现可注册域名',
    '',
    `- 域名：${mdCode(record.display || record.domain)}`,
    `- 当前状态：可注册（RDAP 404 + WHOIS 二次确认；请以注册局和注册商实时结果为准）`,
    `- 检测来源：${cleanInline(result.sourceType || result.source || 'RDAP + WHOIS')}`,
    `- 判定说明：${cleanInline(result.message || '')}`,
    `- 检测时间：${formatCst()} (CST)`,
    link ? `- 管理台：${link}` : null,
    '',
    '这是由 GitHub Actions 自动创建的告警 Issue，已分配给你，GitHub 会按你的通知设置发送邮件。',
    '域名重新变为已注册后会自动关闭此 Issue；再次变为可注册时会创建新的告警。'
  ].filter(Boolean).join('\n');
}

export function buildExpiryIssueBody(record, daysLeft, stage, expiresAt, publicUrl) {
  const expired = daysLeft < 0;
  const remaining = expired ? `已过期 ${Math.abs(daysLeft)} 天` : `剩余 ${daysLeft} 天`;
  const link = publicUrl || '';
  return [
    expired ? '## 域名已过期' : '## 域名即将到期',
    '',
    `- 域名：${mdCode(record.display || record.domain)}`,
    `- 状态：${remaining}`,
    `- 触发阈值：${stage} 天档（共 ${EXPIRY_THRESHOLDS.slice().sort((a, b) => b - a).join(' / ')} 天）`,
    `- 到期时间：${cleanInline(expiresAt)}`,
    `- 注册商：${cleanInline(record.registrar || '未读取')}`,
    `- 检测时间：${formatCst()} (CST)`,
    link ? `- 管理台：${link}` : null,
    '',
    '同一到期日只会在 30 / 14 / 7 / 1 天阈值各提醒一次；续费或到期日变化后会重新计算。'
  ].filter(Boolean).join('\n');
}

export class GitHubIssueNotifier {
  constructor({ token, repo, assignee, publicUrl, timeoutMs = 15000 }) {
    this.token = token || '';
    this.repo = repo || '';
    this.assignee = assignee || (this.repo.includes('/') ? this.repo.split('/')[0] : '');
    this.publicUrl = publicUrl || '';
    this.timeoutMs = timeoutMs;
  }

  get configured() {
    return Boolean(this.token && this.repo);
  }

  async api(path, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(`https://api.github.com${path}`, {
        method: options.method || 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${this.token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'DomainWatch/2.0',
          ...(options.body ? { 'Content-Type': 'application/json' } : {})
        },
        body: options.body ? JSON.stringify(options.body) : undefined,
        signal: controller.signal
      });
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (_) { data = null; }
      if (!res.ok) {
        const message = data && data.message ? data.message : `HTTP ${res.status}`;
        const err = new Error(`GitHub API ${message}`);
        err.status = res.status;
        throw err;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async findOpenIssue(title) {
    for (let page = 1; page <= 5; page += 1) {
      const items = await this.api(`/repos/${this.repo}/issues?state=open&labels=alert&per_page=100&page=${page}`);
      if (!Array.isArray(items) || !items.length) return null;
      const match = items.find(item => !item.pull_request && item.title === title);
      if (match) return match;
      if (items.length < 100) return null;
    }
    return null;
  }

  async createIssue({ title, body, labels }) {
    const issue = await this.api(`/repos/${this.repo}/issues`, {
      method: 'POST',
      body: {
        title,
        body,
        labels,
        assignees: this.assignee ? [this.assignee] : []
      }
    });
    return { number: issue.number, url: issue.html_url };
  }

  async ensureIssue({ title, body, labels }) {
    if (!this.configured) return { ok: false, skipped: true, error: null };
    try {
      const existing = await this.findOpenIssue(title);
      if (existing) {
        return { ok: true, number: existing.number, url: existing.html_url, existing: true };
      }
      const created = await this.createIssue({ title, body, labels });
      return { ok: true, ...created, existing: false };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async closeIssue(number) {
    if (!this.configured || !number) return { ok: false, skipped: true };
    try {
      await this.api(`/repos/${this.repo}/issues/${number}`, {
        method: 'PATCH',
        body: { state: 'closed', state_reason: 'completed' }
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async notifyAvailable(record, result) {
    return this.ensureIssue({
      title: availableIssueTitle(record),
      body: buildAvailableIssueBody(record, result, this.publicUrl),
      labels: ['alert', 'available']
    });
  }

  async notifyExpiry(record, daysLeft, stage, expiresAt) {
    return this.ensureIssue({
      title: expiryIssueTitle(record, daysLeft, stage),
      body: buildExpiryIssueBody(record, daysLeft, stage, expiresAt, this.publicUrl),
      labels: ['alert', 'expiry']
    });
  }
}

export function createNotifier(config, env = process.env) {
  const repo = env.GITHUB_REPOSITORY || (config && config.repo) || '';
  const notifier = new GitHubIssueNotifier({
    token: env.GITHUB_TOKEN || '',
    repo,
    assignee: (config && config.notifications && config.notifications.issueAssignee) || (repo.includes('/') ? repo.split('/')[0] : ''),
    publicUrl: env.PUBLIC_URL || (config && config.publicUrl) || '',
    timeoutMs: (config && config.requestTimeoutMs) || 15000
  });
  return notifier;
}

export { expiryInfo };