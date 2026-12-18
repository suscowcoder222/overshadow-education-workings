const http = require('http');
const https = require('https');
const urlLib = require('url');

const PORT = process.env.PORT || 3000;

// Service Worker that proxies all requests through /e/BASE64
const SW_SCRIPT = `self.addEventListener('install', function(){self.skipWaiting()});
self.addEventListener('activate', function(e){e.waitUntil(clients.claim())});
self.addEventListener('fetch', function(e) {
  try {
    var url = e.request.url;
    // Skip our own proxy URLs and same-origin root
    if (url.includes('/e/') || url === self.location.origin + '/') return;
    // Skip chrome-extension and data URLs
    if (url.startsWith('chrome-extension://') || url.startsWith('data:')) return;
    // Proxy everything else through the same origin
    var b64 = '';
    try { b64 = btoa(url).replace(/=/g, '').replace(/\\+/g, '-').replace(/\\//g, '_'); } catch(ee) { return; }
    e.respondWith(fetch('/e/' + b64, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    }));
  } catch(er) { console.log('SW error:', er.message); }
});`;

http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  // Serve SW
  if (req.url === '/sw.js') {
    res.writeHead(200, {
      'Content-Type': 'application/javascript',
      'Service-Worker-Allowed': '/',
      'Cache-Control': 'no-cache'
    });
    res.end(SW_SCRIPT);
    return;
  }

  // Path-encoded proxy: /e/BASE64URL
  const pathMatch = req.url.match(/^\/e\/([A-Za-z0-9+/=_-]+)(\?.*)?$/);
  const parsed = urlLib.parse(req.url, true);
  const queryTarget = parsed.query.u || parsed.query.url || '';

  let targetUrl;
  if (pathMatch) {
    try {
      var b = pathMatch[1].replace(/-/g, '+').replace(/_/g, '/');
      while (b.length % 4) b += '=';
      targetUrl = Buffer.from(b, 'base64').toString();
    } catch(e) { targetUrl = ''; }
  } else if (queryTarget) {
    targetUrl = queryTarget;
  } else {
    res.writeHead(400).end('Missing url');
    return;
  }

  if (!targetUrl.startsWith('http://') && !targetUrl.startsWith('https://'))
    targetUrl = 'https://' + targetUrl;

  let u;
  try { u = new URL(targetUrl); } catch (e) { res.writeHead(400).end('Invalid URL'); return; }

  const mod = u.protocol === 'https:' ? https : http;

  const options = {
    hostname: u.hostname,
    port: u.port || (u.protocol === 'https:' ? 443 : 80),
    path: u.pathname + u.search,
    method: req.method,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Accept': req.headers['accept'] || '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    timeout: 300000
  };

  const proxyReq = mod.request(options, (proxyRes) => {
    const headers = { 'access-control-allow-origin': '*' };
    const stripHeaders = ['x-frame-options','content-security-policy','content-security-policy-report-only','x-content-type-options'];
    Object.entries(proxyRes.headers).forEach(([k, v]) => {
      if (!stripHeaders.includes(k.toLowerCase())) headers[k] = v;
    });
    // Override CSP to allow ALL resources (scripts/styles from any domain)
    headers['content-security-policy'] = "default-src * 'unsafe-inline' 'unsafe-eval' data: blob:; script-src * 'unsafe-inline' 'unsafe-eval'; style-src * 'unsafe-inline'; img-src * data: blob:; font-src * data:; connect-src *; frame-src *; media-src *; manifest-src *; worker-src * blob:;";

    const ct = (proxyRes.headers['content-type'] || '').toLowerCase();
    if (ct.includes('text/html')) {
      let html = '';
      proxyRes.on('data', c => html += c.toString());
      proxyRes.on('end', () => {
        html = html.replace(/<meta[^>]+http-equiv=["']?content-security-policy["']?[^>]*>/gi, '');
        html = html.replace(/<meta[^>]+http-equiv=["']?x-frame-options["']?[^>]*>/gi, '');
        html = html.replace(/<meta[^>]+http-equiv=["']?x-frame-options["']?[^>]*>/gi, '');
        html = html.replace(/x-frame-options/i, 'x-frame-options-removed');
        html = html.replace(/X-Frame-Options/i, 'X-Frame-Options-removed');
        // Use absolute URLs for SW (base tag affects ALL URL resolution in the document)
        var swOrigin = 'https://' + (req.headers.host || 'localhost:' + PORT);
        html = html.replace('<head>', '<head>'
          + '<script>navigator.serviceWorker.register("' + swOrigin + '/sw.js",{scope:"' + swOrigin + '/"}).then(function(reg){if(!sessionStorage.getItem("swr_'+encoded+'")){sessionStorage.setItem("swr_'+encoded+'","1");setTimeout(function(){location.reload()},500)}}).catch(function(){})<\/script>'
          + '<base href="' + u.origin + '/">'
          + '<script>try{Object.defineProperty(Window.prototype,"top",{get:function(){return this}})}catch(e){}'
          + 'try{Object.defineProperty(Window.prototype,"parent",{get:function(){return this}})}catch(e){}'
          + 'try{var _r=history.replaceState;history.replaceState=function(){try{return _r.apply(this,arguments)}catch(e){}}}catch(e){}'
          + 'try{var _p=history.pushState;history.pushState=function(){try{return _p.apply(this,arguments)}catch(e){}}}catch(e){}</script>');
        headers['content-length'] = Buffer.byteLength(html);
        res.writeHead(proxyRes.statusCode || 200, headers);
        res.end(html);
      });
    } else {
      res.writeHead(proxyRes.statusCode || 200, headers);
      proxyRes.pipe(res);
    }
  });

  proxyReq.on('error', (e) => {
    res.writeHead(502, { 'Access-Control-Allow-Origin': '*', 'Content-Security-Policy': "default-src 'none'" });
    res.end('Proxy error: ' + e.message);
  });
  proxyReq.end();

}).listen(PORT, '0.0.0.0', () => console.log('SW proxy on port ' + PORT));