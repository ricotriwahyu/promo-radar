// A small robots.txt parser and matcher that follows RFC 9309:
// - groups are selected by the most specific matching user-agent token, else "*"
// - the longest matching rule wins; on a tie, Allow wins
// - "*" matches any sequence, "$" anchors the end of the path
// - 4xx on robots.txt means "no restrictions", 5xx or a network error means "disallow everything"

function parseRobots(text) {
  const groups = [];
  let current = null;
  let lastWasAgent = false;

  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (field === 'user-agent') {
      if (!lastWasAgent || !current) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if (field === 'allow' || field === 'disallow') {
      lastWasAgent = false;
      if (!current) continue; // rules before any user-agent line are ignored
      if (field === 'disallow' && value === '') continue; // empty Disallow allows everything
      current.rules.push({ allow: field === 'allow', pattern: value });
    } else {
      lastWasAgent = false; // sitemap, crawl-delay, etc. end the agent list
    }
  }
  return { groups };
}

/** The product token used to match user-agent lines, e.g. "promo-radar" from "promo-radar/1.0 (...)". */
function productToken(userAgent) {
  return String(userAgent || '').split(/[\s/]/)[0].toLowerCase();
}

function selectRules(parsed, userAgent) {
  const token = productToken(userAgent);
  const specific = parsed.groups.filter((g) => g.agents.some((a) => a !== '*' && token && a === token));
  if (specific.length) return specific.flatMap((g) => g.rules);
  return parsed.groups.filter((g) => g.agents.includes('*')).flatMap((g) => g.rules);
}

function patternToRegExp(pattern) {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const escaped = body
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp('^' + escaped + (anchored ? '$' : ''));
}

function normalisePath(pathWithQuery) {
  let p = pathWithQuery || '/';
  try {
    // Decode safe percent-encodings so "/a%2Db" and "/a-b" compare the same.
    p = decodeURI(p);
  } catch {
    /* keep as-is */
  }
  return p.startsWith('/') ? p : '/' + p;
}

/**
 * Returns { allowed, rule } for a path ("/promo?page=2") under the given user agent.
 */
function isAllowed(parsed, userAgent, pathWithQuery) {
  const target = normalisePath(pathWithQuery);
  let best = null;
  for (const rule of selectRules(parsed, userAgent)) {
    if (!rule.pattern) continue;
    // A pattern that starts with "*" (e.g. "*/krakend-gateway-promo") already matches any prefix.
    const pattern = rule.pattern.startsWith('*') ? rule.pattern : normalisePath(rule.pattern);
    if (!patternToRegExp(pattern).test(target)) continue;
    const len = rule.pattern.length;
    if (!best || len > best.pattern.length || (len === best.pattern.length && rule.allow && !best.allow)) {
      best = rule;
    }
  }
  if (!best) return { allowed: true, rule: null };
  return { allowed: best.allow, rule: `${best.allow ? 'Allow' : 'Disallow'}: ${best.pattern}` };
}

/**
 * Caches robots.txt per origin. `fetchImpl` is injectable for tests.
 */
class RobotsCache {
  constructor({ userAgent, fetchImpl = fetch, ttlMs = 6 * 60 * 60 * 1000, now = () => Date.now() }) {
    this.userAgent = userAgent;
    this.fetchImpl = fetchImpl;
    this.ttlMs = ttlMs;
    this.now = now;
    this.cache = new Map();
  }

  async load(origin) {
    const hit = this.cache.get(origin);
    if (hit && this.now() - hit.at < this.ttlMs) return hit;
    let entry;
    try {
      const res = await this.fetchImpl(`${origin}/robots.txt`, {
        headers: { 'user-agent': this.userAgent },
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });
      if (res.status >= 200 && res.status < 300) {
        entry = { mode: 'rules', parsed: parseRobots(await res.text()), status: res.status };
      } else if (res.status >= 400 && res.status < 500) {
        entry = { mode: 'allow-all', status: res.status };
      } else {
        entry = { mode: 'deny-all', status: res.status };
      }
    } catch (error) {
      entry = { mode: 'deny-all', status: 0, error: error.message };
    }
    entry.at = this.now();
    this.cache.set(origin, entry);
    return entry;
  }

  async check(url) {
    const u = new URL(url);
    const entry = await this.load(u.origin);
    if (entry.mode === 'allow-all') return { allowed: true, rule: `robots.txt ${entry.status}: no restrictions` };
    if (entry.mode === 'deny-all') {
      return { allowed: false, rule: `robots.txt unreachable (${entry.status || entry.error}): treated as disallow` };
    }
    return isAllowed(entry.parsed, this.userAgent, u.pathname + u.search);
  }
}

module.exports = { parseRobots, isAllowed, productToken, RobotsCache };
