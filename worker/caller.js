// Who a request counts against. Cloudflare sets cf-connecting-ip itself, so a caller cannot choose it.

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
