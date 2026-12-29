import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, loadState, saveState, computeCounts } from '../lib/state.mjs';
import { createChecker } from '../lib/providers.mjs';
import { createNotifier, GitHubIssueNotifier } from '../lib/notify.mjs';
import { runChecks } from '../lib/run.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = path.join(ROOT, 'config.json');
const STATE_PATH = path.join(ROOT, 'data', 'state.json');

function parseArgs(argv) {
  const args = { source: 'scheduled', notify: true, ids: [], limit: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--source') args.source = argv[++i] || 'manual';
    else if (arg === '--ids') args.ids = String(argv[++i] || '').split(',').map(x => x.trim()).filter(Boolean);
    else if (arg === '--limit') args.limit = Math.max(1, Number(argv[++i]) || 0);
    else if (arg === '--no-notify' || arg === '--notify=false') args.notify = false;
  }
  return args;
}

function appendSummary(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`, 'utf8');
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = loadConfig(CONFIG_PATH);
  const state = loadState(STATE_PATH, config);
  const checkDomain = createChecker(config).checkDomain;
  const notifier = args.notify
    ? createNotifier(config, process.env)
    : new GitHubIssueNotifier({ token: '', repo: '', publicUrl: config.publicUrl });

  let targets = state.domains.filter(d => d.active !== false);
  if (args.ids.length) {
    const idSet = new Set(args.ids);
    targets = state.domains.filter(d => idSet.has(d.id));
  }
  targets.sort((a, b) => {
    const at = a.checkedAt ? Date.parse(a.checkedAt) : 0;
    const bt = b.checkedAt ? Date.parse(b.checkedAt) : 0;
    return at - bt;
  });
  const limit = args.limit || Number(config.maxChecksPerRun) || 80;
  targets = targets.slice(0, limit);

  if (!targets.length) {
    console.log('No active domains to check.');
    appendSummary('## Domain Watch\n\n当前没有需要检查的域名。');
    return;
  }

  const { stats, results } = await runChecks({
    state,
    targets,
    source: args.source,
    notifier,
    checkDomain
  });

  const runUrl = process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
    ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : null;
  if (runUrl) state.lastRunUrl = runUrl;
  saveState(STATE_PATH, state);

  const counts = computeCounts(state.domains);
  const lines = [
    '## Domain Watch 检查完成',
    '',
    `- 来源：${stats.source}`,
    `- 本次检查：${stats.checked}/${stats.total}`,
    `- 可注册：${stats.available} · 已注册：${stats.registered} · 待确认：${stats.unknown} · 查询失败：${stats.errors}`,
    `- 新通知：${stats.notified} · 到期提醒：${stats.expiryNotified}`,
    `- 当前列表：${counts.total} 个域名（可注册 ${counts.available} · 已注册 ${counts.registered} · 待确认 ${counts.unknown} · 失败 ${counts.error}）`,
    config.publicUrl ? `- 管理台：${config.publicUrl}` : null,
    runUrl ? `- 本次运行：${runUrl}` : null,
    '',
    '| 域名 | 状态 | 来源 | 说明 |',
    '| --- | --- | --- | --- |'
  ];
  for (const r of results.slice(0, 30)) {
    const detail = String(r.detail || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').slice(0, 120);
    lines.push(`| ${r.domain} | ${r.status} | ${String(r.sourceType || '').replace(/\|/g, '\\|')} | ${detail} |`);
  }
  if (results.length > 30) lines.push(`| … | | | 其余 ${results.length - 30} 个省略 |`);
  appendSummary(lines.filter(Boolean).join('\n'));
  console.log(JSON.stringify({ stats, counts }, null, 2));
}

main().catch(err => {
  console.error(`[domain-watch] check failed: ${err && err.stack ? err.stack : err}`);
  process.exitCode = 1;
});