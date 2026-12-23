// serve.js: shows the sample page without installing the extension: npm run demo

import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';

const root = path.resolve(import.meta.dirname, '../extension');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.json': 'application/json' };

http.createServer(async (req, res) => {
  try {
    const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (name === '/') return res.writeHead(302, { Location: '/src/demo/demo.html' }).end();
    const file = path.join(root, name);
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }).end(body);
  } catch (_) {
    res.writeHead(404).end('Not found');
  }
}).listen(4310, '127.0.0.1', () => console.log('Sample page: http://127.0.0.1:4310/src/demo/demo.html'));
