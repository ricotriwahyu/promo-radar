const { RobotsCache } = require('./robots');

class BlockedError extends Error {
  constructor(message, { url, status, reason }) {
    super(message);
    this.name = 'BlockedError';
    this.url = url;
    this.status = status;
    this.reason = reason;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * fetch() wrapper for the promo watcher:
 * - checks robots.txt before every request, including every redirect hop
 * - sends an honest User-Agent that names the project
 * - waits at least `hostDelayMs` between two requests to the same host
 * - never retries a refusal: 401/403/406/429 and bot-challenge pages raise BlockedError
 */
function createPoliteFetch({ userAgent, hostDelayMs = 5000, fetchImpl = fetch, robots, sleepImpl = sleep, now = () => Date.now() }) {
  const robotsCache = robots || new RobotsCache({ userAgent, fetchImpl });
  const lastHit = new Map();

  async function waitTurn(host) {
    const last = lastHit.get(host);
    if (last !== undefined) {
      const wait = last + hostDelayMs - now();
      if (wait > 0) await sleepImpl(wait);
    }
    lastHit.set(host, now());
  }

  async function politeFetch(url, { maxRedirects = 5 } = {}) {
    let current = url;
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const verdict = await robotsCache.check(current);
      if (!verdict.allowed) {
        throw new BlockedError(`robots.txt disallows ${current} (${verdict.rule})`, { url: current, reason: 'robots' });
      }
      const host = new URL(current).host;
      await waitTurn(host);
      const res = await fetchImpl(current, {
        headers: { 'user-agent': userAgent, accept: 'text/html,application/xhtml+xml', 'accept-language': 'id-ID,id;q=0.9,en;q=0.8' },
        redirect: 'manual',
        signal: AbortSignal.timeout(20000),
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        current = new URL(res.headers.get('location'), current).toString();
        continue;
      }
      if ([401, 403, 406, 429, 503].includes(res.status)) {
        throw new BlockedError(`${current} answered ${res.status}; not retrying`, { url: current, status: res.status, reason: 'refused' });
      }
      if (!res.ok) throw new Error(`${current} answered ${res.status}`);
      const body = await res.text();
      if (/<title[^>]*>\s*(Attention Required|Just a moment|Robot atau manusia)/i.test(body)) {
        throw new BlockedError(`${current} served a bot challenge; not working around it`, { url: current, status: res.status, reason: 'challenge' });
      }
      return { url: current, status: res.status, body };
    }
    throw new Error(`Too many redirects for ${url}`);
  }

  politeFetch.robots = robotsCache;
  return politeFetch;
}

module.exports = { createPoliteFetch, BlockedError };
