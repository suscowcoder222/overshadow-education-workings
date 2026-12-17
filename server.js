const http = require('http');
const https = require('https');
const urlLib = require('url');

const PORT = process.env.PORT || 3000;

http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const target = urlLib.parse(req.url, true).query.url;
  if (!target) { res.writeHead(400); res.end('Missing url'); return; }

  const targetUrl = decodeURIComponent(target);
  let u;
  try { u = new URL(targetUrl); } catch (e) { res.writeHead(400); res.end('Invalid URL'); return; }

  const mod = u.protocol === 'https:' ? https : http;
  const proxyBase = `https://${req.headers.host}/proxy?url=`;

  const options = {
    hostname: u.hostname,
    port: u.port || (u.protocol === 'https:' ? 443 : 80),
    path: u.pathname + u.search,
    method: req.method,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': req.headers['accept'] || '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Referer': proxyBase + encodeURIComponent(targetUrl),
    },
    timeout: 30000
  };

  // Preserve original Accept header for JS/CSS
  if (req.headers['accept']) options.headers['Accept'] = req.headers['accept'];

  const proxyReq = mod.request(options, (proxyRes) => {
    const headers = { 'access-control-allow-origin': '*' };
    const blockHeaders = ['x-frame-options', 'content-security-policy', 'x-content-type-options'];
    Object.entries(proxyRes.headers).forEach(([k, v]) => {
      if (!blockHeaders.includes(k.toLowerCase())) headers[k] = v;
    });

    const ct = (proxyRes.headers['content-type'] || '').toLowerCase();

    // HTML: rewrite URLs + inject anti-frame script
    if (ct.includes('text/html')) {
      let html = '';
      proxyRes.on('data', c => html += c.toString());
      proxyRes.on('end', () => {
        // Remove existing base tag
        html = html.replace(/<base[^>]*>/gi, '');
        // Inject anti-frame script + base tag right after <head>
        html = html.replace(/<head[^>]*>/i, (match) => {
          return match + '<base href="' + u.origin + '/">' +
            '<script>(function(){try{Object.defineProperty(window,"top",{value:window,configurable:false,writable:false});Object.defineProperty(window,"parent",{value:window,configurable:false,writable:false})}catch(e){}})();<\/script>';
        });
        // Rewrite absolute URLs in href, src, action
        html = html.replace(/(href|src|action)=["'](https?:\/\/[^"']*?)["']/gi,
          (_, attr, url) => attr + '="' + proxyBase + encodeURIComponent(url) + '"');
        // Rewrite protocol-relative URLs
        html = html.replace(/(href|src|action)=["'](\/\/[^"']*?)["']/gi,
          (_, attr, url) => attr + '="' + proxyBase + encodeURIComponent('https:' + url) + '"');
        // Rewrite CSS url() references
        html = html.replace(/url\(["']?(https?:\/\/[^"')\s]+)["']?\)/gi,
          (_, url) => 'url("' + proxyBase + encodeURIComponent(url) + '")');
        // Inject dark mode (only if not already dark)
        html = html.replace('</head>',
          '<style>html{filter:invert(0.9)hue-rotate(180deg)}img,video,canvas{filter:invert(1)hue-rotate(180deg)}</style></head>');

        headers['content-length'] = Buffer.byteLength(html);
        res.writeHead(proxyRes.statusCode || 200, headers);
        res.end(html);
      });
    } else {
      // Non-HTML: pass through as-is (no rewriting)
      res.writeHead(proxyRes.statusCode || 200, headers);
      proxyRes.pipe(res);
    }
  });

  proxyReq.on('error', (e) => {
    res.writeHead(502, { 'Access-Control-Allow-Origin': '*' });
    res.end('Proxy error: ' + e.message);
  });
  proxyReq.end();

}).listen(PORT, '0.0.0.0', () => console.log('Overshadowed proxy on port ' + PORT));