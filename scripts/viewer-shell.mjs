// The viewer shell: the app as one HTML file with no geography in it, which
// src/htmlExport.js turns into an exported map.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { SHELL_MARKER } from '../src/htmlExport.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Public assets are not copied in offline mode; inline them so file:// never makes a second request. */
export function finishShell(html) {
  if (!html.includes('<head>')) throw new Error('No <head> found in the single-file build');
  const inlineAsset = (path, mime) => `data:${mime};base64,${readFileSync(resolve(root, path)).toString('base64')}`;
  return html
    .replace('<head>', `<head>${SHELL_MARKER}`)
    .replace(/\.?\/favicon\.svg/, inlineAsset('public/favicon.svg', 'image/svg+xml'))
    .replace(/\.?\/favicon\.ico/, inlineAsset('public/favicon.ico', 'image/x-icon'))
    .replace(/\.?\/favicon-32\.png/, inlineAsset('public/favicon-32.png', 'image/png'))
    .replace(/\.?\/favicon-16\.png/, inlineAsset('public/favicon-16.png', 'image/png'))
    .replace(/\.?\/apple-touch-icon\.png/, inlineAsset('public/apple-touch-icon.png', 'image/png'));
}

/** Built in its own process: a dev server's NODE_ENV would otherwise put development React in the file. */
async function buildViewerShell() {
  const outDir = await mkdtemp(join(tmpdir(), 'tc-viewer-'));
  try {
    const { NODE_ENV: _ignored, ...env } = process.env;
    await promisify(execFile)(process.execPath,
      [resolve(root, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'offline', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'],
      { cwd: root, env, maxBuffer: 1 << 26 });
    return finishShell(await readFile(join(outDir, 'index.html'), 'utf8'));
  } finally { await rm(outDir, { recursive: true, force: true }); }
}

/** Serves the shell in development, building it on first request, and ships it with the hosted build. */
export function viewerShell() {
  let outDir, building = null;
  return {
    name: 'viewer-shell',
    configResolved(config) { outDir = resolve(config.root, config.build.outDir); },
    configureServer(server) {
      server.watcher.on('change', () => { building = null; });
      server.middlewares.use('/viewer-shell.html', async (req, res) => {
        try {
          const html = await (building ||= buildViewerShell());
          res.setHeader('Content-Type', 'text/html');
          res.end(html);
        } catch (error) {
          building = null;
          server.config.logger.error(`viewer shell: ${error.message}`);
          res.statusCode = 500;
          res.end();
        }
      });
    },
    async closeBundle() {
      // `vite dev` closes a bundle too, without having written one.
      if (this.meta.watchMode) return;
      await writeFile(join(outDir, 'viewer-shell.html'), await buildViewerShell());
    }
  };
}
