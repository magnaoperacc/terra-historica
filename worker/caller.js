// Who a request counts against. Cloudflare sets cf-connecting-ip itself, so a caller cannot choose it.

const ipv4 = (text) => text.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);

// Where Claude's requests to MCP servers come from, for every person using it:
// https://platform.claude.com/docs/en/api/ip-addresses (outbound).
const CLAUDE = [['160.79.104.0', 21], ['153.61.208.0', 20]].map(([start, bits]) => ({ start: ipv4(start), size: 2 ** (32 - bits) }));

export function isClaude(request) {
  const ip = request.headers.get('cf-connecting-ip') || '';
  return /^\d+(\.\d+){3}$/.test(ip) && CLAUDE.some(({ start, size }) => ipv4(ip) >= start && ipv4(ip) < start + size);
}

/** The caller's address. One connection owns a whole IPv6 /64, so its addresses count as one. */
export function callerKey(request) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.toLowerCase().split('::').map((part) => part.split(':').filter(Boolean));
  const groups = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

/** Whether the caller is within a rate limit from wrangler.jsonc. */
export async function within(limiter, key, delta = 1) {
  return !limiter || (await limiter.limit({ key, delta })).success;
}
