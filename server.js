const http = require('http');
const https = require('https');
const urlLib = require('url');

const PORT = process.env.PORT || 3000;

// Service Worker
const SW_SCRIPT = `self.addEventListener('fetch',function(e){
  var url=e.request.url;
  if(url.includes('/g?u=')||url===self.location.origin+'/')return;if(url.includes('youtube.com')||url.includes('ytimg.com')||url.includes('googleapis.com')||url.includes('gstatic.com')||url.includes('ggpht.com')||url.includes('googlevideo.com')||url.includes('doubleclick.net')||url.includes('google.com'))return;
  e.respondWith(fetch(self.location.origin+'/g?u='+encodeURIComponent(url),{
    headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'}
  }));
});`;

http.createServer((req, res) => {
  if (req.url === '/sw.js' || req.url === '/g/sw.js') {
    res.writeHead(200, {'Content-Type':'application/javascript','Service-Worker-Allowed':'/'});
    res.end(SW_SCRIPT);
    return;
  }

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const isG = req.url.startsWith('/g');
  const parsed = urlLib.parse(req.url, true);
  const targetUrl = decodeURIComponent(isG ? (parsed.query.u || '') : (parsed.query.url || ''));
  if (!targetUrl) { res.writeHead(400); res.end('Missing url'); return; }

  let u;
  try { u = new URL(targetUrl); } catch (e) { res.writeHead(400); res.end('Invalid URL'); return; }

  const mod = u.protocol === 'https:' ? https : http;
  const proxyBase = 'https://' + req.headers.host + '/g?u=';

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
    // Aggressively strip all framing/CSP headers
    const stripHeaders = ['x-frame-options','content-security-policy','content-security-policy-report-only','x-content-type-options'];
    Object.entries(proxyRes.headers).forEach(([k, v]) => {
      if (!stripHeaders.includes(k.toLowerCase())) headers[k] = v;
    });

    const ct = (proxyRes.headers['content-type'] || '').toLowerCase();

    if (ct.includes('text/html')) {
      let html = '';
      proxyRes.on('data', c => html += c.toString());
      proxyRes.on('end', () => {
        html = html.replace(/<meta[^>]+http-equiv=["']?content-security-policy["']?[^>]*>/gi, '');
        html = html.replace(/<meta[^>]+http-equiv=["']?x-frame-options["']?[^>]*>/gi, '');
        
        // Inject base tag + SW reg + anti-frame + history.replaceState patch
        html = html.replace('<head>', '<head><base href="' + u.origin + '/">' +
          '<script>navigator.serviceWorker.register("/g/sw.js").catch(function(){})<\/script>' +
          '<script>try{Object.defineProperty(Window.prototype,"top",{get:function(){return this}})}catch(e){}' +
          'try{Object.defineProperty(Window.prototype,"parent",{get:function(){return this}})}catch(e){}' +
          'try{var _r=history.replaceState;history.replaceState=function(){try{return _r.apply(this,arguments)}catch(e){}}}catch(e){}' +
          'try{var _p=history.pushState;history.pushState=function(){try{return _p.apply(this,arguments)}catch(e){}}}catch(e){}' +
          '<\/script>');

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