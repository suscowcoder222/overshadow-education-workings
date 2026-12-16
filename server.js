const http = require('http');
const https = require('https');
const urlLib = require('url');

const PORT = process.env.PORT || 3000;

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const target = urlLib.parse(req.url, true).query.url;
  if (!target) { res.writeHead(400); res.end('Missing url'); return; }

  const targetUrl = decodeURIComponent(target);
  const u = new URL(targetUrl);
  const mod = u.protocol === 'https:' ? https : http;
  const proxyBase = `https://${req.headers.host}/proxy?url=`;

  mod.get(targetUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Accept': '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    timeout: 30000
  }, (proxyRes) => {
    const headers = { 'access-control-allow-origin': '*' };
    const blockHeaders = ['x-frame-options', 'content-security-policy'];
    Object.entries(proxyRes.headers).forEach(([k, v]) => {
      if (!blockHeaders.includes(k.toLowerCase())) headers[k] = v;
    });

    if ((proxyRes.headers['content-type'] || '').includes('text/html')) {
      let html = '';
      proxyRes.on('data', c => html += c.toString());
      proxyRes.on('end', () => {
        html = html.replace(/<base[^>]*>/gi, '');
        html = html.replace(/<head[^>]*>/i, '<head><base href="' + u.origin + '/">');
        html = html.replace(/(href|src|action)=["'](https?:\/\/[^"']*?)["']/gi, (_, a, url) => a + '="' + proxyBase + encodeURIComponent(url) + '"');
        html = html.replace(/(href|src|action)=["'](\/\/[^"']*?)["']/gi, (_, a, url) => a + '="' + proxyBase + encodeURIComponent('https:' + url) + '"');
        html = html.replace(/url\(["']?(https?:\/\/[^"')\s]+)["']?\)/gi, (_, url) => 'url("' + proxyBase + encodeURIComponent(url) + '")');
        html = html.replace('</head>', '<style>body{filter:invert(0.9)hue-rotate(180deg)}img,video,canvas{filter:invert(1)hue-rotate(180deg)}</style></head>');
        headers['content-length'] = Buffer.byteLength(html);
        res.writeHead(proxyRes.statusCode, headers);
        res.end(html);
      });
    } else {
      res.writeHead(proxyRes.statusCode, headers);
      proxyRes.pipe(res);
    }
  }).on('error', (e) => {
    res.writeHead(502, { 'Access-Control-Allow-Origin': '*' });
    res.end('Proxy error: ' + e.message);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('Overshadowed proxy (URL rewriting) running on port ' + PORT);
});