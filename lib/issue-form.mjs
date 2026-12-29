/**
 * 解析 GitHub Issue Form 渲染后的 Markdown：
 * ### 字段名
 *
 * 字段值
 * @param {string} body
 * @returns {Record<string, string>}
 */
export function parseIssueForm(body) {
  const fields = {};
  let current = null;
  for (const line of String(body || '').split(/\r?\n/)) {
    const match = line.match(/^###\s+(.+?)\s*$/);
    if (match) {
      current = match[1].trim();
      fields[current] = [];
      continue;
    }
    if (current) fields[current].push(line);
  }
  const result = {};
  for (const [key, lines] of Object.entries(fields)) {
    const value = lines.join('\n').trim();
    result[key] = value === '_No response_' ? '' : value;
  }
  return result;
}

export function splitDomainInput(value) {
  return String(value || '')
    .split(/[\s,，;；]+/)
    .map(x => x.trim())
    .filter(Boolean);
}

export function getField(fields, ...names) {
  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(fields, name)) return fields[name];
  }
  return '';
}