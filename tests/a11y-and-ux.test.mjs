import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import test from 'node:test';

const execFileAsync = promisify(execFile);

const ROOT = path.resolve(import.meta.dirname, '..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function startStaticServer() {
  const server = http.createServer((req, res) => {
    const cleanPath = decodeURIComponent((req.url || '/').split('?')[0]);
    const rel = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
    const full = path.resolve(ROOT, rel);
    if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(full).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/` });
    });
  });
}

test('public site passes Playwright a11y, heading, focus, contrast, ARIA tabpanel, and border checks at 393x852 and 1440x900', async () => {
  const { server, url } = await startStaticServer();
  try {
    const scriptPath = path.join(ROOT, 'scripts', 'verify-a11y-dom.py');
    let stdout = '';
    try {
      const res = await execFileAsync('python3', [scriptPath, url], {
        encoding: 'utf8',
        timeout: 60000,
      });
      stdout = res.stdout;
    } catch (err) {
      const detail = err.stdout || err.stderr || err.message;
      assert.fail(`Playwright DOM & style audit failed:\n${detail}`);
    }
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.ok, true);
  } finally {
    server.close();
  }
});
