import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const siteArg = process.argv[2];
const portArg = Number.parseInt(process.argv[3] ?? '', 10);
if ((siteArg !== 'athena' && siteArg !== 'docket') || !Number.isFinite(portArg)) {
  throw new Error('Usage: node scripts/serve-dist.ts <athena|docket> <port>');
}

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const root = resolve(repoRoot, `apps/${siteArg}-site/dist`);
const headersPath = join(root, '_headers');
const csp = existsSync(headersPath)
  ? /Content-Security-Policy:\s*([^\n\r]+)/i.exec(readFileSync(headersPath, 'utf8'))?.[1]?.trim()
  : undefined;

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
  if (pathname.includes('..')) {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }
  let filePath = join(root, pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, ''));
  if (existsSync(filePath) && statSync(filePath).isDirectory()) {
    filePath = join(filePath, 'index.html');
  }
  if (!existsSync(filePath) && existsSync(`${filePath}/index.html`)) {
    filePath = `${filePath}/index.html`;
  }
  if (!existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    const fallback = join(root, '404.html');
    if (existsSync(fallback)) createReadStream(fallback).pipe(res);
    else res.end('Not found');
    return;
  }
  const headers: Record<string, string> = {
    'Content-Type': MIME_TYPES[extname(filePath)] ?? 'application/octet-stream',
  };
  if (csp && filePath.endsWith('.html')) headers['Content-Security-Policy'] = csp;
  res.writeHead(200, headers);
  createReadStream(filePath).pipe(res);
});

server.listen(portArg, '127.0.0.1', () => {
  console.log(`Serving ${siteArg} dist from ${root} on http://127.0.0.1:${portArg}/`);
});
