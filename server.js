const http = require('http');
const https = require('https');
const urlLib = require('url');

const PORT = process.env.PORT || 3000;

http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  
  if (req.url === '/sw.js') {
    res.writeHead(200, {'Content-Type': 'application/javascript', 'Service-Worker-Allowed': '/'});
    var swCode = [
      'self.addEventListener("install",function(){self.skipWaiting()});',
      'self.addEventListener("activate",function(e){e.waitUntil(clients.claim())});',
      'self.addEventListener("fetch",function(e){',
      'try{',
      'var u=e.request.url;',
      'if(u.indexOf("/e?u=")>=0||u===self.location.origin+"/"||u.indexOf("chrome-extension://")===0||u.indexOf("data:")===0)return;',
      'var b=btoa(u).replace(/=/g,"").replace(/\\+/g,"-").replace(/\\//g,"_");',
      'e.respondWith(fetch("/e?u="+b,{headers:{"User-Agent":"Mozilla/5.0"}}))',
      '}catch(er){console.log(\"SW:\",u.slice(0,60),er.message)}',
      '});'
    ].join('');
    res.end(swCode);
    return;
  }

  const parsed = urlLib.parse(req.url, true);
  const b64 = parsed.query.u || '';
  if (!b64) { res.writeHead(400).end('Missing u'); return; }

  try {
    var b = b64.replace(/-/g, '+').replace(/_/g, '/');
    while (b.length % 4) b += '=';
    var target = Buffer.from(b, 'base64').toString();
    if (!target.startsWith('http')) target = 'https://' + target;
    var u = new URL(target);
    
    var mod = u.protocol === 'https:' ? https : http;
    var opts = {
      hostname: u.hostname, port: u.port || 443,
      path: u.pathname + u.search,
      headers: {'User-Agent': 'Mozilla/5.0', 'Accept': '*/*'},
      timeout: 30000
    };

    var proxyReq = mod.request(opts, function(proxyRes) {
      var headers = {'access-control-allow-origin': '*'};
      headers['content-security-policy'] = "default-src * 'unsafe-inline' 'unsafe-eval' data: blob:; script-src * 'unsafe-inline' 'unsafe-eval'; style-src * 'unsafe-inline'; img-src * data: blob:; font-src * data:; connect-src *; frame-src *; media-src *";
      ['x-frame-options','content-security-policy','content-security-policy-report-only'].forEach(function(h) { delete headers[h]; });
      
      var ct = (proxyRes.headers['content-type'] || '').toLowerCase();
      
      // For HTML: inject SW, base tag, anti-frame, history patch
      if (ct.includes('text/html')) {
        var html = '';
        proxyRes.on('data', function(c) { html += c.toString(); });
        proxyRes.on('end', function() {
          html = html.replace(/<meta[^>]+http-equiv=["']?(?:content-security-policy|x-frame-options)["']?[^>]*>/gi, '');
          html = html.replace(/x-frame-options/gi, 'x-frame-options-removed');
          var swOrigin = 'https://' + (req.headers.host || 'localhost:' + PORT);
          html = html.replace('<head>', '<head>'
            + '<script>navigator.serviceWorker.register("' + swOrigin + '/sw.js",{scope:"' + swOrigin + '/"}).then(function(){if(!sessionStorage.getItem("swr")){sessionStorage.setItem("swr","1");setTimeout(function(){location.reload()},500)}}).catch(function(){})</script>'
            + '<base href="' + u.origin + '/">'
            + '<script>try{Object.defineProperty(Window.prototype,"top",{get:function(){return this}})}catch(e){}try{Object.defineProperty(Window.prototype,"parent",{get:function(){return this}})}catch(e){}try{var _r=history.replaceState;history.replaceState=function(){try{return _r.apply(this,arguments)}catch(e){}}}catch(e){}try{var _p=history.pushState;history.pushState=function(){try{return _p.apply(this,arguments)}catch(e){}}}catch(e){}</script>');
          headers['content-length'] = Buffer.byteLength(html);
          res.writeHead(proxyRes.statusCode || 200, headers);
          res.end(html);
        });
      // For JavaScript: rewrite "same-origin" to "cors" so SW can intercept
      } else if (ct.includes('javascript')) {
        var js = '';
        proxyRes.on('data', function(c) { js += c.toString(); });
        proxyRes.on('end', function() {
          js = js.replace(/mode:\s*"same-origin"/g, 'mode:"cors"').replace(/mode:\s*'same-origin'/g, "mode:'cors'");
          headers['content-length'] = Buffer.byteLength(js);
          res.writeHead(proxyRes.statusCode || 200, headers);
          res.end(js);
        });
      } else {
        res.writeHead(proxyRes.statusCode || 200, headers);
        proxyRes.pipe(res);
      }
    });
    proxyReq.on('error', function(e) { res.writeHead(502).end('Proxy error'); });
    proxyReq.end();
  } catch(e) {
    res.writeHead(400).end('Error: ' + e.message);
  }
}).listen(PORT, '0.0.0.0', function() { console.log('OK on ' + PORT); });