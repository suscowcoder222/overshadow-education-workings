const http = require('http');
const { WebSocketServer } = require('ws');
const https = require('https');
const urlLib = require('url');

const server = http.createServer((req, res) => {
  const query = urlLib.parse(req.url, true).query;
  const target = query.url;
  if (!target) { res.writeHead(400, { 'Access-Control-Allow-Origin': '*' }); res.end('Missing url'); return; }
  const u = new URL(target);
  const mod = u.protocol === 'https:' ? https : http;
  mod.get(target, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (proxyRes) => {
    const headers = { 'access-control-allow-origin': '*' };
    Object.entries(proxyRes.headers).forEach(([k, v]) => {
      if (!['x-frame-options', 'content-security-policy', 'x-content-type-options'].includes(k.toLowerCase())) headers[k] = v;
    });
    res.writeHead(proxyRes.statusCode, headers);
    proxyRes.pipe(res);
  }).on('error', () => { res.writeHead(502); res.end('Proxy error'); });
});

const wss = new WebSocketServer({ server });
wss.on('connection', (ws) => {
  ws.on('message', (data) => {
    try { const { id, url } = JSON.parse(data); const u = new URL(url); const mod = u.protocol === 'https:' ? https : http;
      mod.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (proxyRes) => {
        let body = ''; proxyRes.on('data', (c) => body += c);
        proxyRes.on('end', () => ws.send(JSON.stringify({ id, status: proxyRes.statusCode, body })));
      }).on('error', () => ws.send(JSON.stringify({ id, error: true })));
    } catch(e) {}
  });
});

server.listen(process.env.PORT || 3000);
