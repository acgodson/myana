// Static files of the web console, with the per-process token written into the page.
import { readdirSync, readFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'static');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function listed(dir: string, prefix = ''): string[] {
  return readdirSync(path.join(DIR, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? listed(path.join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`]);
}

export function serveFile(url: string, res: ServerResponse, token: string): boolean {
  const name = url === '/' ? 'landing.html' : url === '/app' || url === '/app/' ? 'index.html' : decodeURIComponent(url.slice(1));
  if (!listed('').includes(name)) return false;
  const type = TYPES[path.extname(name)] ?? 'application/octet-stream';
  let body: Buffer | string = readFileSync(path.join(DIR, name));
  if (name === 'index.html') body = body.toString('utf8').replace('{{token}}', token);
  res.writeHead(200, {
    'content-type': type,
    'cache-control': name === 'index.html' ? 'no-store' : 'max-age=300',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    ...(type.startsWith('text/html') ? { 'x-frame-options': 'DENY' } : {}),
    ...(name === 'index.html' ? { 'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'" } : {}),
  });
  res.end(body);
  return true;
}
