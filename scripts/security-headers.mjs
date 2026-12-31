// Writes dist/_headers, the response headers Cloudflare sends with every file.
// The policy names the inline scripts in index.html by hash, so it is made from
// the finished build and never needs editing when one of them changes.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export function securityHeaders(html) {
  const hashes = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map(([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`);
  const policy = [
    "default-src 'self'",
    // Cloudflare Web Analytics, which Cloudflare adds to pages as it serves them.
    ["script-src 'self' https://static.cloudflareinsights.com", ...hashes].join(' '),
    "style-src 'self' 'unsafe-inline'", // React and the globe set styles inline.
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' data: blob: https://cloudflareinsights.com",
    "worker-src 'self' blob:",
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'self'"
  ].join('; ');
  return `/*
  Content-Security-Policy: ${policy}
  Strict-Transport-Security: max-age=31536000
  X-Content-Type-Options: nosniff
  X-Frame-Options: SAMEORIGIN
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), geolocation=(), microphone=(), payment=(), usb=()

# Read by the page an AI assistant shows, from an address of its own: worker/mapView.js in Terra Cognita.
/viewer-shell*
  Access-Control-Allow-Origin: *
  X-Robots-Tag: noindex

/data/*
  Access-Control-Allow-Origin: *
`;
}

export function securityHeadersPlugin() {
  let outDir;
  return {
    name: 'security-headers',
    apply: 'build',
    configResolved(config) { outDir = resolve(config.root, config.build.outDir); },
    async closeBundle() { await writeFile(join(outDir, '_headers'), securityHeaders(await readFile(join(outDir, 'index.html'), 'utf8'))); }
  };
}
