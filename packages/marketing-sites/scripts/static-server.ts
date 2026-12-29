import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import { MIME_TYPES } from '../src/mime-types.ts';

/** A running loopback server for one built site. */
export interface StaticServer {
  readonly url: string;
  close(): Promise<void>;
}

/** Extract the CSP from `_headers` when present, so checks run under the deployed policy. */
function readCspHeader(root: string): string | undefined {
  const headersPath = join(root, '_headers');
  if (!existsSync(headersPath)) return undefined;
  const content = readFileSync(headersPath, 'utf8');
  return /Content-Security-Policy:\s*([^\n\r]+)/i.exec(content)?.[1]?.trim();
}

/** Map a request path to a built file, using a directory's `index.html`. */
function findFile(root: string, pathname: string): string | null {
  const candidate = join(root, pathname);
  if (!existsSync(candidate)) return null;
  if (!statSync(candidate).isDirectory()) return candidate;
  const index = join(candidate, 'index.html');
  return existsSync(index) ? index : null;
}

/** Answer with the site's own 404 page when it has one. */
function sendNotFound(root: string, res: ServerResponse): void {
  res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
  const fallback = join(root, '404.html');
  if (existsSync(fallback)) createReadStream(fallback).pipe(res);
  else res.end('Not found');
}

/**
 * Serve a built site on loopback with directory indexes and its real CSP header.
 *
 * @param root - Directory that holds the built site.
 * @param port - Port to listen on, or `0` for any free port.
 */
export function startStaticServer(root: string, port = 0): Promise<StaticServer> {
  const csp = readCspHeader(root);
  const server = createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
    if (pathname.includes('..')) {
      res.writeHead(400);
      res.end('Bad request');
      return;
    }
    const filePath = findFile(root, pathname);
    if (!filePath) {
      sendNotFound(root, res);
      return;
    }
    const headers: Record<string, string> = {
      'Content-Type': MIME_TYPES[extname(filePath)] ?? 'application/octet-stream',
    };
    if (csp && filePath.endsWith('.html')) headers['Content-Security-Policy'] = csp;
    res.writeHead(200, headers);
    createReadStream(filePath).pipe(res);
  });

  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Expected a TCP port'));
        return;
      }
      resolvePromise({
        url: `http://127.0.0.1:${address.port}`,
        close: () =>
          new Promise<void>((closeResolve, closeReject) => {
            // Destroy keep-alive sockets so server.close() cannot deadlock before browser.close().
            server.closeAllConnections();
            server.close((error) => {
              if (error) closeReject(error);
              else closeResolve();
            });
          }),
      });
    });
  });
}
