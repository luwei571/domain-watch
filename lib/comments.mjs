/**
 * GitHub Issue 评论/关闭辅助，供 scripts/commands.mjs 使用。
 * 不依赖 @actions/github，零 npm 依赖。
 */
export class IssueClient {
  constructor({ token, repo, timeoutMs = 15000 }) {
    this.token = token || '';
    this.repo = repo || '';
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
        throw new Error(`GitHub API ${message}`);
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async comment(issueNumber, body) {
    if (!this.configured) return null;
    return this.api(`/repos/${this.repo}/issues/${issueNumber}/comments`, {
      method: 'POST',
      body: { body }
    });
  }

  async close(issueNumber) {
    if (!this.configured) return null;
    return this.api(`/repos/${this.repo}/issues/${issueNumber}`, {
      method: 'PATCH',
      body: { state: 'closed', state_reason: 'completed' }
    });
  }
}