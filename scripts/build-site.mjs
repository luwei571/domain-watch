import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, loadState, publicSummary } from '../lib/state.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE_DIR = path.join(ROOT, '_site');
const PUBLIC_DIR = path.join(ROOT, 'public');
const CONFIG_PATH = path.join(ROOT, 'config.json');
const STATE_PATH = path.join(ROOT, 'data', 'state.json');

const config = loadConfig(CONFIG_PATH);
const state = loadState(STATE_PATH, config);

const repo = String(process.env.GITHUB_REPOSITORY || config.repo || 'luwei571/domain-watch');
const repoUrl = `https://github.com/${repo}`;
const publicUrl = process.env.PUBLIC_URL || config.publicUrl || '';
const intervalMinutes = Number(config.intervalMinutes) || 30;

const meta = {
  repo,
  repoUrl,
  actionsUrl: `${repoUrl}/actions`,
  issuesUrl: `${repoUrl}/issues`,
  addIssueUrl: `${repoUrl}/issues/new?template=add-domain.yml`,
  commandIssueUrl: `${repoUrl}/issues/new?template=command.yml`,
  publicUrl,
  intervalMinutes,
  maxDomains: Number(config.maxDomains) || 500,
  maxChecksPerRun: Number(config.maxChecksPerRun) || 80,
  scheduleText: `GitHub Actions 定时 · 约每 ${intervalMinutes} 分钟（可能延迟）`,
  notifications: 'GitHub Issues（分配给你，由 GitHub 发送通知邮件）',
  generatedAt: new Date().toISOString()
};

fs.rmSync(SITE_DIR, { recursive: true, force: true });
fs.mkdirSync(path.join(SITE_DIR, 'data'), { recursive: true });
fs.cpSync(PUBLIC_DIR, SITE_DIR, { recursive: true });
fs.writeFileSync(path.join(SITE_DIR, '.nojekyll'), '', 'utf8');

const published = {
  ...publicSummary(state),
  meta
};
fs.writeFileSync(path.join(SITE_DIR, 'data', 'state.json'), `${JSON.stringify(published, null, 2)}\n`, 'utf8');
console.log(`Built ${path.relative(ROOT, SITE_DIR)} with ${published.domains.length} domain(s).`);