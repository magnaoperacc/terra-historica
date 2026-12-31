import { createRemoteJWKSet, jwtVerify } from 'jose';

// Cloudflare Access stands in front of /admin and signs a token for everyone its
// policy lets in. Checking it here too means that a gap in the dashboard's
// settings closes the admin pages instead of opening them.

const keySets = new Map();
function keysOf(team) {
  if (!keySets.has(team)) keySets.set(team, createRemoteJWKSet(new URL(`${team}/cdn-cgi/access/certs`)));
  return keySets.get(team);
}

/** Whether Access let this request in for this application. Without its settings, nobody gets in. */
export async function signedIn(request, env, keys) {
  const team = env.ACCESS_TEAM_DOMAIN, audience = env.ACCESS_AUD, token = request.headers.get('cf-access-jwt-assertion');
  if (!team || !audience || !token) return false;
  try { await jwtVerify(token, keys || keysOf(team), { issuer: team, audience, algorithms: ['RS256'] }); return true; }
  catch { return false; }
}
