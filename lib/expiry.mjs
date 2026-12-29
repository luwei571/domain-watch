export const EXPIRY_THRESHOLDS = [30, 14, 7, 1];

/**
 * 解析域名到期时间，返回 ISO 与剩余天数（向上取整）。
 * @param {unknown} value
 * @param {number} [now]
 * @returns {{at: string, daysLeft: number} | null}
 */
export function expiryInfo(value, now = Date.now()) {
  if (!value) return null;
  const text = String(value);
  let ts = Date.parse(text);
  if (!Number.isFinite(ts)) {
    ts = Date.parse(text.replace(/\s+GMT$/i, ' UTC'));
  }
  if (!Number.isFinite(ts)) return null;
  return {
    at: new Date(ts).toISOString(),
    daysLeft: Math.ceil((ts - now) / 86400000)
  };
}

/**
 * 返回命中的最大阈值（30/14/7/1 中大于等于剩余天数的最小值）。
 * 例如剩余 22 天命中 30 天档，剩余 3 天命中 7 天档。
 * @param {number} daysLeft
 * @returns {number | null}
 */
export function expiryStageFor(daysLeft) {
  return [...EXPIRY_THRESHOLDS]
    .sort((a, b) => a - b)
    .find(threshold => daysLeft <= threshold) || null;
}

/**
 * 发送某档提醒后，把该档及更宽松的阈值都标记为已提醒，避免降档时重复。
 * @param {Iterable<number>} stages
 * @param {number} stage
 * @returns {number[]}
 */
export function markExpiryStages(stages, stage) {
  const set = new Set([...stages].map(Number));
  for (const threshold of EXPIRY_THRESHOLDS) {
    if (threshold >= stage) set.add(threshold);
  }
  return [...set].sort((a, b) => b - a);
}