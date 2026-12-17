const http = require('http');
const https = require('https');
const urlLib = require('url');

const PORT = process.env.PORT || 3000;

// Service Worker script — intercepts all requests and proxies them
const SW_SCRIPT = `self.addEventListener('fetch',function(e){
  var url=e.request.url;
  if(url.includes('/proxy?url=')||url===self.location.origin+'/')return;
  e.respondWith(fetch(self.location.origin+'/proxy?url='+encodeURIComponent(url),{
    headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'}
  }));
});`;

http.createServer((req, res) => {
  // Serve Service Worker at /sw.js
  if (req.url === '/sw.js') {
    res.writeHead(200, {'Content-Type':'application/javascript','Service-Worker-Allowed':'/'});
    res.end(SW_SCRIPT);
    return;
  }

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
  const proxyBase = 'https://' + req.headers.host + '/proxy?url=';

  const options = {
    hostname: u.hostname,
    port: u.port || (u.protocol === 'https:' ? 443 : 80),
    path: u.pathname + u.search,
    method: req.method,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': req.headers['accept'] || '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    timeout: 300000
  };

  const proxyReq = mod.request(options, (proxyRes) => {
    const headers = { 'access-control-allow-origin': '*' };
    const blockHeaders = ['x-frame-options', 'content-security-policy', 'x-content-type-options'];
    Object.entries(proxyRes.headers).forEach(([k, v]) => {
      if (!blockHeaders.includes(k.toLowerCase())) headers[k] = v;
    });

    const ct = (proxyRes.headers['content-type'] || '').toLowerCase();

    if (ct.includes('text/html')) {
      let html = '';
      proxyRes.on('data', c => html += c.toString());
      proxyRes.on('end', () => {
        html = html.replace(/<base[^>]*>/gi, '');
        html = html.replace(/<meta[^>]+http-equiv=["']?content-security-policy["']?[^>]*>/gi, '');
        
        // Inject SW registration + base tag + anti-frame
        var swReg = '<script>navigator.serviceWorker.register("/sw.js").catch(function(){})<\/script>';
        html = html.replace('<head>', '<head><base href="' + u.origin + '/">' + swReg +
          '<script>try{Object.defineProperty(Window.prototype,"top",{get:function(){return this}})}catch(e){}' +
          'try{Object.defineProperty(Window.prototype,"parent",{get:function(){return this}})}catch(e){}' +
          '<\/script>');
        
        // Decode HTML entities
        function decodeEntities(s) { return s.replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'"); }
        
        // Rewrite URLs through proxy
        // Rewrite ALL external URLs through proxy
        html = html.replace(/(href|src|action)=["'](https?:\/\/[^"']*?)["']/gi,
          (_, attr, url) => attr + '="' + proxyBase + encodeURIComponent(decodeEntities(url)) + '"');
        html = html.replace(/(href|src|action)=["'](\/\/[^"']*?)["']/gi,
          (_, attr, url) => attr + '="' + proxyBase + encodeURIComponent('https:' + url) + '"');
        html = html.replace(/url\(["']?(https?:\/\/[^"'\)\s]+)["']?\)/gi,
          (_, url) => 'url("' + proxyBase + encodeURIComponent(url) + '")');
        html = html.replace('</head>',
          '<style>html{filter:invert(0.9)hue-rotate(180deg)}img,video,canvas{filter:invert(1)hue-rotate(180deg)}</style></head>');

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
    res.writeHead(502, { 'Access-Control-Allow-Origin': '*' });
    res.end('Proxy error: ' + e.message);
  });
  proxyReq.end();

}).listen(PORT, '0.0.0.0', () => console.log('Overshadowed proxy on port ' + PORT));