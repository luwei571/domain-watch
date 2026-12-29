import net from 'node:net';
import { normalizeDomain } from './domain.mjs';

export const RDAP_STATIC = {
  com: 'https://rdap.verisign.com/com/v1/',
  net: 'https://rdap.verisign.com/net/v1/',
  org: 'https://rdap.publicinterestregistry.org/rdap/',
  info: 'https://rdap.identitydigital.services/rdap/',
  de: 'https://rdap.denic.de/',
  io: 'https://rdap.identitydigital.services/rdap/',
  me: 'https://rdap.identitydigital.services/rdap/',
  ai: 'https://rdap.identitydigital.services/rdap/',
  app: 'https://pubapi.registry.google/rdap/',
  dev: 'https://pubapi.registry.google/rdap/',
  xyz: 'https://rdap.centralnic.com/xyz/',
  top: 'https://rdap.zdnsgtld.com/top/'
};

export const WHOIS_MAP = {
  com: { host: 'whois.verisign-grs.com', query: d => d },
  net: { host: 'whois.verisign-grs.com', query: d => d },
  org: { host: 'whois.pir.org', query: d => d },
  de: { host: 'whois.denic.de', query: d => `-T dn,ace ${d}` },
  cn: { host: 'whois.cnnic.cn', query: d => d },
  tv: { host: 'whois.nic.tv', query: d => d },
  cc: { host: 'whois.nic.cc', query: d => d },
  eu: { host: 'whois.eu', query: d => d },
  uk: { host: 'whois.nic.uk', query: d => d },
  us: { host: 'whois.nic.us', query: d => d },
  io: { host: 'whois.nic.io', query: d => d },
  me: { host: 'whois.nic.me', query: d => d },
  app: { host: 'whois.nic.google', query: d => d },
  dev: { host: 'whois.nic.google', query: d => d },
  xyz: { host: 'whois.nic.xyz', query: d => d },
  top: { host: 'whois.nic.top', query: d => d }
};

export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export function findVcardName(entity) {
  if (!entity) return '';
  const vcard = entity.vcardArray;
  if (Array.isArray(vcard) && Array.isArray(vcard[1])) {
    const fn = vcard[1].find(item => Array.isArray(item) && item[0] === 'fn');
    if (fn && typeof fn[3] === 'string') return fn[3];
  }
  return '';
}

export function findRegistrar(entities) {
  for (const entity of entities || []) {
    const roles = (entity.roles || []).map(r => String(r).toLowerCase());
    if (roles.includes('registrar')) {
      const name = findVcardName(entity);
      if (name) return name;
    }
    if (Array.isArray(entity.entities)) {
      const nested = findRegistrar(entity.entities);
      if (nested) return nested;
    }
  }
  return '';
}

export function parseRdap(data) {
  const events = {};
  for (const event of data.events || []) {
    if (event && event.eventAction) events[event.eventAction] = event.eventDate || '';
  }
  const nameservers = (data.nameservers || [])
    .map(ns => ns.ldhName || ns.unicodeName || '')
    .filter(Boolean)
    .slice(0, 4)
    .join(', ');
  return {
    status: 'registered',
    source: 'rdap',
    message: 'RDAP 已找到注册记录',
    registrar: findRegistrar(data.entities) || '',
    registeredAt: events.registration || '',
    expiresAt: events.expiration || '',
    nameservers
  };
}

export function parseWhois(text) {
  const low = String(text || '').toLowerCase();
  if (!low.trim()) {
    return { status: 'unknown', source: 'whois', message: 'WHOIS 返回空内容' };
  }
  if (/(whois limit exceeded|quota exceeded|too many requests|try again later|malformed request|access denied)/i.test(low)
      && !/(no match for|not found|domain name:|domain:|status:\s*(free|connect))/i.test(low)) {
    return { status: 'error', source: 'whois', message: 'WHOIS 被限流或请求格式被拒绝' };
  }
  if (/status:\s*free\b/i.test(low) || /status:\s*available\b/i.test(low)) {
    return { status: 'available', source: 'whois', message: 'WHOIS 状态为可注册' };
  }
  if (/status:\s*connect\b/i.test(low)) {
    return { status: 'registered', source: 'whois', message: 'WHOIS 状态为 connect（DENIC 已注册）' };
  }
  if (/(no match for|not found|no data found|no entries found|no matching record|domain .* not found|is available for registration|no information available|the queried object does not exist|object does not exist)/i.test(low)) {
    return { status: 'available', source: 'whois', message: 'WHOIS 未找到记录——通常表示可注册' };
  }
  if (/(^|\n)\s*domain:\s*\S+/i.test(text) || /(domain name:|registry domain id:|registrar:|name server:|status:\s*(active|ok|clienttransferprohibited))/i.test(low)) {
    const registrar = (text.match(/Registrar:\s*(.+)/i) || [])[1];
    const expires = (text.match(/(?:Registry Expiry Date|Expiry Date|Expiration Date):\s*(.+)/i) || [])[1];
    return {
      status: 'registered',
      source: 'whois',
      message: 'WHOIS 已找到注册记录',
      registrar: registrar ? registrar.trim() : '',
      expiresAt: expires ? expires.trim() : ''
    };
  }
  return { status: 'unknown', source: 'whois', message: 'WHOIS 返回内容无法判定，需人工确认' };
}

export function whoisLookup(host, query, timeout) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port: 43 });
    let data = '';
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve(data);
    };
    socket.setTimeout(timeout || 12000);
    socket.on('connect', () => socket.write(query.endsWith('\r\n') ? query : `${query}\r\n`));
    socket.on('data', chunk => {
      data += chunk.toString('utf8');
      if (data.length > 300000) finish();
    });
    socket.on('end', () => finish());
    socket.on('timeout', () => finish(new Error('WHOIS timeout')));
    socket.on('error', finish);
  });
}

export function createChecker(config) {
  const userAgent = `DomainWatch/2.0 (+https://github.com/${config.repo || 'domain-watch'})`;
  const verification = {
    rdapRecheck: true,
    rdapRecheckDelayMs: 700,
    whoisTimeoutMs: 10000,
    ...(config.verification || {})
  };
  let bootstrap = { at: 0, map: null, failureAt: 0 };
  let bootstrapInFlight = null;
  const whoisConfigCache = new Map();

  async function fetchWithTimeout(url, options = {}) {
    const timeoutMs = options.timeoutMs || config.requestTimeoutMs || 15000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, {
        method: options.method || 'GET',
        headers: {
          'User-Agent': userAgent,
          ...(options.headers || {})
        },
        body: options.body,
        signal: controller.signal,
        redirect: 'follow'
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async function getRdapMap() {
    if (bootstrap.map && Date.now() - bootstrap.at < 12 * 60 * 60 * 1000) return bootstrap.map;
    if (bootstrapInFlight) return bootstrapInFlight;
    if (bootstrap.failureAt && Date.now() - bootstrap.failureAt < 10 * 60 * 1000) {
      return bootstrap.map || { ...RDAP_STATIC };
    }
    bootstrapInFlight = (async () => {
      try {
        const res = await fetchWithTimeout('https://data.iana.org/rdap/dns.json', {
          timeoutMs: 12000,
          headers: { Accept: 'application/json' }
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const map = { ...RDAP_STATIC };
        for (const service of data.services || []) {
          if (!Array.isArray(service) || service.length < 2) continue;
          const tlds = service[0] || [];
          const urls = service[1] || [];
          const httpsUrl = urls.find(url => /^https:\/\//i.test(url));
          if (!httpsUrl) continue;
          for (const tld of tlds) map[String(tld).toLowerCase()] = httpsUrl;
        }
        bootstrap = { at: Date.now(), map, failureAt: 0 };
        console.error(`[domain-watch] RDAP bootstrap loaded: ${Object.keys(map).length} TLDs`);
        return map;
      } catch (err) {
        bootstrap.failureAt = Date.now();
        console.error(`[domain-watch] RDAP bootstrap failed: ${err.message}`);
        return bootstrap.map || { ...RDAP_STATIC };
      } finally {
        bootstrapInFlight = null;
      }
    })();
    return bootstrapInFlight;
  }

  async function checkRdap(domain, base) {
    const url = `${base.replace(/\/+$/, '')}/domain/${encodeURIComponent(domain)}`;
    const res = await fetchWithTimeout(url, { headers: { Accept: 'application/rdap+json' } });
    if (res.status === 404) {
      return {
        status: 'available',
        source: 'rdap',
        message: 'RDAP 未找到记录（HTTP 404）——通常表示可注册',
        registrar: '',
        expiresAt: ''
      };
    }
    if (res.status === 429) {
      return { status: 'unknown', source: 'rdap', message: 'RDAP 限流（HTTP 429），稍后重试' };
    }
    if (!res.ok) throw new Error(`RDAP HTTP ${res.status}`);
    let data;
    try {
      data = await res.json();
    } catch (err) {
      throw new Error('RDAP 返回内容不是 JSON');
    }
    return parseRdap(data);
  }

  async function checkWhois(domain, tld, cfg) {
    const text = await whoisLookup(cfg.host, cfg.query(domain), verification.whoisTimeoutMs);
    const parsed = parseWhois(text);
    parsed.host = cfg.host;
    return parsed;
  }

  async function resolveWhoisConfig(tld) {
    if (WHOIS_MAP[tld]) return WHOIS_MAP[tld];
    const cached = whoisConfigCache.get(tld);
    if (cached && Date.now() - cached.at < 24 * 60 * 60 * 1000) return cached.cfg;
    try {
      const text = await whoisLookup('whois.iana.org', tld, 8000);
      const match = String(text || '').match(/(?:^|\n)whois:\s*([^\s]+)/i);
      if (!match) {
        whoisConfigCache.set(tld, { cfg: null, at: Date.now() });
        return null;
      }
      const cfg = { host: match[1].trim(), query: d => d };
      whoisConfigCache.set(tld, { cfg, at: Date.now() });
      return cfg;
    } catch (err) {
      whoisConfigCache.set(tld, { cfg: null, at: Date.now() });
      console.error(`[domain-watch] WHOIS discovery failed for .${tld}: ${err.message}`);
      return null;
    }
  }

  function unknownResult(base, message, source = 'cross-check') {
    return { ...base, status: 'unknown', source, sourceType: '二次确认', message };
  }

  async function verifyAvailable(domain, normalized, rdapResult, rdapBase) {
    const base = { domain, display: normalized.display, tld: normalized.tld };

    if (verification.rdapRecheck && rdapBase) {
      await sleep(verification.rdapRecheckDelayMs);
      let second;
      try {
        second = await checkRdap(domain, rdapBase);
      } catch (err) {
        return unknownResult(base, `RDAP 首次返回 404，但复核请求失败：${err.message}，已标记待确认`);
      }
      if (second.status === 'registered') {
        return unknownResult(base, 'RDAP 首次返回 404，复核却找到注册记录，结果冲突，已标记待确认');
      }
      if (second.status !== 'available') {
        return unknownResult(base, `RDAP 复核未确认可注册：${second.message || second.status}，已标记待确认`);
      }
    }

    let whoisCfg;
    try {
      whoisCfg = await resolveWhoisConfig(normalized.tld);
    } catch (err) {
      return unknownResult(base, `WHOIS 二次确认源解析失败：${err.message}，已标记待确认`);
    }
    if (!whoisCfg) {
      return unknownResult(base, `RDAP 显示可注册，但 .${normalized.tld} 没有可用的 WHOIS 二次确认源，已标记待确认`);
    }

    let whois;
    try {
      whois = await checkWhois(domain, normalized.tld, whoisCfg);
    } catch (err) {
      return unknownResult(base, `RDAP 显示可注册，但 WHOIS 二次确认失败：${err.message}，已标记待确认`);
    }
    if (whois.status === 'registered') {
      return unknownResult(base, 'RDAP 显示可注册，但 WHOIS 显示已注册，结果冲突，已标记待确认');
    }
    if (whois.status !== 'available') {
      return unknownResult(base, `RDAP 显示可注册，但 WHOIS 二次确认未通过：${whois.message || whois.status}，已标记待确认`);
    }

    return {
      ...rdapResult,
      ...base,
      status: 'available',
      source: 'rdap+whois',
      sourceType: 'RDAP + WHOIS',
      message: `RDAP 404 复核通过；WHOIS（${whoisCfg.host}）也确认可注册`,
      whoisHost: whoisCfg.host
    };
  }

  async function checkDomain(input) {
    const normalized = normalizeDomain(input);
    if (normalized.error) {
      return { status: 'error', source: 'validation', message: normalized.error, domain: String(input ?? '') };
    }
    const domain = normalized.ascii;
    const map = await getRdapMap();
    const rdapBase = map[normalized.tld] || RDAP_STATIC[normalized.tld] || '';
    if (rdapBase) {
      try {
        const result = await checkRdap(domain, rdapBase);
        if (result.status === 'available') {
          return verifyAvailable(domain, normalized, result, rdapBase);
        }
        return { ...result, domain, display: normalized.display, tld: normalized.tld };
      } catch (err) {
        console.error(`[domain-watch] RDAP failed ${domain}: ${err.message}`);
      }
    }

    // RDAP 不可用时，WHOIS 只能确认“已注册”，不能单独确认“可注册”。
    let whoisCfg = null;
    try {
      whoisCfg = await resolveWhoisConfig(normalized.tld);
    } catch (err) {
      console.error(`[domain-watch] WHOIS config failed ${domain}: ${err.message}`);
    }
    if (whoisCfg) {
      try {
        const result = await checkWhois(domain, normalized.tld, whoisCfg);
        if (result.status === 'registered') {
          return { ...result, domain, display: normalized.display, tld: normalized.tld, sourceType: 'WHOIS' };
        }
        if (result.status === 'available') {
          if (rdapBase) {
            await sleep(verification.rdapRecheckDelayMs);
            try {
              const second = await checkRdap(domain, rdapBase);
              if (second.status === 'available') {
                return {
                  ...result,
                  status: 'available',
                  source: 'rdap+whois',
                  sourceType: 'RDAP + WHOIS',
                  message: `WHOIS（${whoisCfg.host}）显示可注册；RDAP 重试也返回 404，二次确认通过`,
                  domain,
                  display: normalized.display,
                  tld: normalized.tld,
                  whoisHost: whoisCfg.host
                };
              }
              if (second.status === 'registered') {
                return unknownResult({ domain, display: normalized.display, tld: normalized.tld },
                  'WHOIS 显示可注册，但 RDAP 重试找到注册记录，结果冲突，已标记待确认');
              }
            } catch (err) {
              return unknownResult({ domain, display: normalized.display, tld: normalized.tld },
                `WHOIS 显示可注册，但 RDAP 重试失败：${err.message}，已标记待确认`);
            }
          }
          return unknownResult({ domain, display: normalized.display, tld: normalized.tld, source: 'whois' },
            'WHOIS 显示可注册，但 RDAP 未能完成复核，已标记待确认（不发送提醒）');
        }
        return { ...result, status: 'unknown', domain, display: normalized.display, tld: normalized.tld, sourceType: '二次确认' };
      } catch (err) {
        console.error(`[domain-watch] WHOIS failed ${domain}: ${err.message}`);
        return unknownResult({ domain, display: normalized.display, tld: normalized.tld, source: 'whois' },
          `WHOIS 查询失败：${err.message}，已标记待确认`);
      }
    }
    return {
      status: 'unknown',
      source: 'none',
      sourceType: '待确认',
      message: `该后缀（.${normalized.tld}）暂未配置自动查询源，或无法完成 RDAP + WHOIS 二次确认`,
      domain,
      display: normalized.display,
      tld: normalized.tld
    };
  }

  return { checkDomain, getRdapMap };
}