import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadConfig,
  loadState,
  saveState,
  addDomains,
  removeDomains,
  setDomainsActive,
  findRecords
} from '../lib/state.mjs';
import { parseIssueForm, splitDomainInput, getField } from '../lib/issue-form.mjs';
import { IssueClient } from '../lib/comments.mjs';
import { createChecker } from '../lib/providers.mjs';
import { createNotifier } from '../lib/notify.mjs';
import { runChecks } from '../lib/run.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = path.join(ROOT, 'config.json');
const STATE_PATH = process.env.DOMAINWATCH_STATE || path.join(ROOT, 'data', 'state.json');

const PHASE_LABEL = {
  available: '可注册',
  registered: '已注册',
  unknown: '待确认',
  error: '查询失败'
};

function setOutput(key, value) {
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`, 'utf8');
  }
}

function appendSummary(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`, 'utf8');
  }
}

function statsLine(stats) {
  if (!stats) return '';
  return `本次检查 ${stats.checked}/${stats.total} 个：可注册 ${stats.available} · 已注册 ${stats.registered} · 待确认 ${stats.unknown} · 失败 ${stats.errors}；新通知 ${stats.notified} · 到期提醒 ${stats.expiryNotified}`;
}

function safeDetail(value, max = 120) {
  return String(value || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').slice(0, max);
}

async function main() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) throw new Error('缺少 GITHUB_EVENT_PATH');
  const event = JSON.parse(fs.readFileSync(eventPath, 'utf8'));
  const issue = event.issue;
  if (!issue || issue.pull_request) return;
  const labels = (issue.labels || []).map(l => typeof l === 'string' ? l : l.name);
  if (!labels.includes('command')) return;

  const config = loadConfig(CONFIG_PATH);
  const repo = process.env.GITHUB_REPOSITORY || config.repo;
  const owner = repo.includes('/') ? repo.split('/')[0] : '';
  const actor = issue.user && issue.user.login;
  const association = issue.author_association || '';
  const allowed = actor === owner || ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(association);
  const dryRun = process.env.COMMAND_DRY_RUN === '1';
  const client = new IssueClient({ token: process.env.GITHUB_TOKEN || '', repo });

  const comment = async (body) => {
    if (dryRun || !client.configured) {
      console.log(`--- COMMENT issue #${issue.number} ---\n${body}\n--- END ---`);
      return null;
    }
    return client.comment(issue.number, body);
  };
  const close = async () => {
    if (dryRun || !client.configured) return null;
    return client.close(issue.number);
  };

  if (!allowed) {
    await comment('仅仓库所有者或协作者可以执行此命令。');
    await close();
    setOutput('changed', 'false');
    return;
  }

  const fields = parseIssueForm(issue.body || '');
  const state = loadState(STATE_PATH, config);
  const checkDomain = createChecker(config).checkDomain;
  const notifier = createNotifier(config, process.env);
  let changed = false;
  let resultMarkdown = '';

  const isAddForm = labels.includes('add-domain');
  const action = isAddForm ? '添加监控域名' : getField(fields, '操作', 'Action');

  if (isAddForm || action === '添加监控域名') {
    const rawDomains = splitDomainInput(getField(fields, '要监控的域名', '域名列表', 'Domains'));
    if (!rawDomains.length) {
      resultMarkdown = '没有填写域名，未做任何修改。';
    } else {
      const res = addDomains(state, rawDomains, config, 'issue');
      changed = res.added.length > 0;
      let checkMd = '';
      const checkAfter = getField(fields, '加入后是否立即检查', 'Check after adding');
      if (res.added.length && checkAfter === '是') {
        const max = Number(config.maxChecksPerRun) || 80;
        const targets = res.added.slice(0, max);
        const { stats, results } = await runChecks({
          state,
          targets,
          source: 'issue-add',
          notifier,
          checkDomain
        });
        checkMd = [
          '',
          statsLine(stats),
          '',
          '| 域名 | 状态 | 说明 |',
          '| --- | --- | --- |',
          ...results.map(r => `| ${r.domain} | ${PHASE_LABEL[r.status] || r.status} | ${safeDetail(r.detail)} |`)
        ].join('\n');
        if (res.added.length > max) {
          checkMd += `\n\n其余 ${res.added.length - max} 个已加入，将在后续定时巡检中检查。`;
        }
      } else if (res.added.length) {
        checkMd = '\n\n未立即检查，将在下一次定时巡检中检查。';
      }
      const lines = [
        '### 域名加入结果',
        '',
        `- 新增：${res.added.length}`,
        `- 跳过：${res.skipped.length}`,
        `- 无效：${res.invalid.length}`
      ];
      if (res.added.length) lines.push(`- 已加入：${res.added.map(d => '`' + d.domain + '`').join('、')}`);
      if (res.skipped.length) lines.push(`- 跳过明细：${res.skipped.slice(0, 20).map(x => `\`${x.domain}\`（${x.reason}）`).join('；')}`);
      if (res.invalid.length) lines.push(`- 无效明细：${res.invalid.slice(0, 20).map(x => `\`${x.input}\`（${x.error}）`).join('；')}`);
      resultMarkdown = lines.join('\n') + checkMd;
    }
  } else if (action === '立即检查全部') {
    const targets = state.domains
      .filter(d => d.active !== false)
      .sort((a, b) => (Date.parse(a.checkedAt || 0) || 0) - (Date.parse(b.checkedAt || 0) || 0))
      .slice(0, Number(config.maxChecksPerRun) || 80);
    if (!targets.length) {
      resultMarkdown = '当前没有可检查的监控域名。';
    } else {
      const { stats } = await runChecks({ state, targets, source: 'issue-check-all', notifier, checkDomain });
      changed = true;
      resultMarkdown = `已检查全部（本次上限 ${config.maxChecksPerRun || 80} 个）。\n\n${statsLine(stats)}`;
    }
  } else if (action === '立即检查指定域名') {
    const inputs = splitDomainInput(getField(fields, '域名', 'Domains'));
    const records = findRecords(state, inputs);
    if (!inputs.length) {
      resultMarkdown = '没有填写要检查的域名。';
    } else if (!records.length) {
      resultMarkdown = '没有在监控列表中找到这些域名，请确认已先加入监控。';
    } else {
      const targets = records.slice(0, Number(config.maxChecksPerRun) || 80);
      const { stats, results } = await runChecks({ state, targets, source: 'issue-check', notifier, checkDomain });
      changed = true;
      resultMarkdown = [
        statsLine(stats),
        '',
        '| 域名 | 状态 | 说明 |',
        '| --- | --- | --- |',
        ...results.map(r => `| ${r.domain} | ${PHASE_LABEL[r.status] || r.status} | ${safeDetail(r.detail)} |`)
      ].join('\n');
    }
  } else if (action === '移除域名') {
    const inputs = splitDomainInput(getField(fields, '域名', 'Domains'));
    const removed = removeDomains(state, inputs);
    changed = removed.length > 0;
    resultMarkdown = removed.length
      ? `已移除 ${removed.length} 个域名：${removed.map(d => '`' + d.domain + '`').join('、')}`
      : '没有在监控列表中找到要移除的域名。';
  } else if (action === '暂停监控' || action === '恢复监控') {
    const inputs = splitDomainInput(getField(fields, '域名', 'Domains'));
    const active = action === '恢复监控';
    const records = setDomainsActive(state, inputs, active);
    changed = records.length > 0;
    resultMarkdown = records.length
      ? `${active ? '已恢复' : '已暂停'} ${records.length} 个域名：${records.map(d => '`' + d.domain + '`').join('、')}`
      : '没有在监控列表中找到这些域名。';
  } else if (action === '试查域名（不加入）') {
    const inputs = splitDomainInput(getField(fields, '域名', 'Domains')).slice(0, 5);
    if (!inputs.length) {
      resultMarkdown = '没有填写要试查的域名。';
    } else {
      const rows = [];
      for (const input of inputs) {
        let result;
        try {
          result = await checkDomain(input);
        } catch (err) {
          result = { status: 'error', source: 'internal', message: err.message || String(err) };
        }
        rows.push(`| ${result.display || result.domain || input} | ${PHASE_LABEL[result.status] || result.status} | ${safeDetail(result.sourceType || result.source || '')} | ${safeDetail(result.message)} |`);
      }
      resultMarkdown = [
        '### 试查结果（未加入监控列表）',
        '',
        '| 域名 | 状态 | 来源 | 说明 |',
        '| --- | --- | --- | --- |',
        ...rows
      ].join('\n');
    }
  } else {
    resultMarkdown = `未识别的操作：${action || '（空）'}`;
  }

  if (changed) saveState(STATE_PATH, state);

  const pageLink = process.env.PUBLIC_URL || config.publicUrl;
  const footer = pageLink ? `\n\n管理台：${pageLink}` : '';
  await comment(`${resultMarkdown || '已处理。'}${footer}`.trim());
  appendSummary(resultMarkdown || '已处理。');
  await close();
  setOutput('changed', changed ? 'true' : 'false');
}

main().catch(async (err) => {
  console.error(`[domain-watch] command failed: ${err && err.stack ? err.stack : err}`);
  setOutput('changed', 'false');
  process.exitCode = 1;
});