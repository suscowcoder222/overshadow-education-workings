import { createServer } from 'node:http';
import { createBareServer } from '@tomphttp/bare-server-node';
import { uvPath } from '@titaniumnetwork-dev/ultraviolet';
import express from 'express';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';

const PORT = process.env.PORT || 3000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const bare = createBareServer('/bare/');

// ---- SW file ----
app.get('/sw.js', (req, res) => {
  var swCode = [
    'self.addEventListener("install",function(){self.skipWaiting()});',
    'self.addEventListener("activate",function(e){e.waitUntil(clients.claim())});',
    'self.addEventListener("fetch",function(e){',
    'try{',
    'var u=e.request.url;',
    'if(u===self.location.origin+"/"||u.indexOf("chrome-extension://")===0||u.indexOf("data:")===0)return;',
    'if(u.indexOf(self.location.origin+"/e?u=")===0)return;',
    'try{',
    'var b=btoa(u).replace(/=/g,"").replace(/\\+/g,"-").replace(/\\//g,"_");',
    'e.respondWith(fetch(self.location.origin+"/e?u="+b,{headers:{"User-Agent":"Mozilla/5.0"}}));',
    '}catch(e2){console.log("SW btoa error",u.slice(0,50))}',
    '}catch(e3){console.log("SW error",e3.message)}',
    '});'
  ].join('');
  res.setHeader('Service-Worker-Allowed', '/');
  res.setHeader('Cache-Control', 'no-cache');
  res.type('application/javascript');
  res.end(swCode);
});

// ---- UV Setup ----
app.get('/uv/uv.config.js', (req, res) => {
  res.type('application/javascript');
  res.end(`self.__uv$config = {
    prefix: '/service/',
    bare: '/bare/',
    encodeUrl: Ultraviolet.codec.xor.encode,
    decodeUrl: Ultraviolet.codec.xor.decode,
    handler: '/uv/uv.handler.js',
    bundle: '/uv/uv.bundle.js',
    config: '/uv/uv.config.js',
    sw: '/uv/uv.sw.js',
  };`);
});

app.get('/uv/uv.sw.js', (req, res) => {
  try {
    const uvDir = typeof uvPath === 'string' ? uvPath : (uvPath.href ? new URL(uvPath).pathname : uvPath);
    const content = fs.readFileSync(path.join(uvDir, 'uv.sw.js'), 'utf8');
    res.setHeader('Service-Worker-Allowed', '/');
    res.setHeader('Cache-Control', 'no-cache');
    res.type('application/javascript');
    res.end('importScripts("/uv/uv.bundle.js");\nimportScripts("/uv/uv.config.js");\n' + content);
  } catch(e) {
    res.setHeader('Service-Worker-Allowed', '/');
    res.type('application/javascript');
    res.end('importScripts("/uv/uv.bundle.js");importScripts("/uv/uv.config.js");');
  }
});
app.use('/uv/', express.static(uvPath));

// ---- CSP override for ALL responses ----
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Security-Policy', "default-src * 'unsafe-inline' 'unsafe-eval' data: blob:; script-src * 'unsafe-inline' 'unsafe-eval'; style-src * 'unsafe-inline'; img-src * data: blob:; font-src * data:; connect-src *; frame-src *; media-src *; worker-src * blob:");
  next();
});

// ---- Simple proxy for /e?u=BASE64 (iframe content) ----
app.options('/e', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.status(204).end();
});

app.get('/e', (req, res) => {
  const b64 = req.query.u || '';
  if (!b64) return res.status(400).end('Missing u');
  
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
      ['x-frame-options','content-security-policy','content-security-policy-report-only'].forEach(function(h) { delete headers[h]; });
      
      var ct = (proxyRes.headers['content-type'] || '').toLowerCase();
      
      if (ct.includes('text/html')) {
        var html = '';
        proxyRes.on('data', function(c) { html += c.toString(); });
        proxyRes.on('end', function() {
          html = html.replace(/<meta[^>]+http-equiv=["']?(?:content-security-policy|x-frame-options)["']?[^>]*>/gi, '');
          html = html.replace(/x-frame-options/gi, 'x-frame-options-removed');
          
          // Rewrite ALL external resource URLs to go through proxy
          // This ensures JS gets the same-origin->cors rewrite even without SW
          var origin = u.origin;
          html = html.replace(/(<script[^>]+src=["'])(https?:\/\/[^"']+)(["'])/gi, function(m, pre, url, post) {
            if (url.indexOf(origin) !== 0 && url.indexOf('chrome-extension') === -1) {
              var host = req.headers.host || 'localhost:' + PORT; return pre + 'https://' + host + '/e?u=' + Buffer.from(url).toString('base64').replace(/=/g, '') + post;
            }
            return m;
          });
          html = html.replace(/(<link[^>]+href=["'])(https?:\/\/[^"']+)(["'])/gi, function(m, pre, url, post) {
            if (url.indexOf(origin) !== 0 && url.indexOf('chrome-extension') === -1) {
              var host = req.headers.host || 'localhost:' + PORT; return pre + 'https://' + host + '/e?u=' + Buffer.from(url).toString('base64').replace(/=/g, '') + post;
            }
            return m;
          });
          html = html.replace(/(<img[^>]+src=["'])(https?:\/\/[^"']+)(["'])/gi, function(m, pre, url, post) {
            if (url.indexOf(origin) !== 0 && url.indexOf('data:') === -1) {
              var host = req.headers.host || 'localhost:' + PORT; return pre + 'https://' + host + '/e?u=' + Buffer.from(url).toString('base64').replace(/=/g, '') + post;
            }
            return m;
          });
          
          var swOrigin = 'https://' + (req.headers.host || 'localhost:' + PORT);
          html = html.replace('<head>', '<head>'
            + '<script>navigator.serviceWorker.register("' + swOrigin + '/sw.js",{scope:"' + swOrigin + '/"}).then(function(){if(!sessionStorage.getItem("swr")){sessionStorage.setItem("swr","1");setTimeout(function(){location.reload()},500)}}).catch(function(){})</script>'
            + '<base href="' + origin + '/">'
            + '<script>try{Object.defineProperty(Window.prototype,"top",{get:function(){return this}})}catch(e){}try{Object.defineProperty(Window.prototype,"parent",{get:function(){return this}})}catch(e){}try{var _r=history.replaceState;history.replaceState=function(){try{return _r.apply(this,arguments)}catch(e){}}}catch(e){}try{var _p=history.pushState;history.pushState=function(){try{return _p.apply(this,arguments)}catch(e){}}}catch(e){}</script>');
          headers['content-length'] = Buffer.byteLength(html);
          res.writeHead(proxyRes.statusCode || 200, headers);
          res.end(html);
        });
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
    proxyReq.on('error', function(e) { res.setHeader('Access-Control-Allow-Origin', '*'); res.writeHead(502).end('Proxy error'); });
    proxyReq.end();
  } catch(e) {
    res.status(400).end('Error: ' + e.message);
  }
});

// ---- Legacy /g redirect ----
app.get('/g', (req, res) => {
  const target = req.query.u || req.query.url;
  if (!target) return res.status(400).end('Missing url');
  res.redirect('/e?u=' + Buffer.from(target).toString('base64').replace(/=/g, ''));
});

// ---- Serve frontend ----
app.use(express.static(path.join(__dirname, 'public')));

// ---- Bare server + HTTP server ----
const server = createServer();
server.on('request', (req, res) => {
  if (bare.shouldRoute(req)) {
    bare.routeRequest(req, res);
  } else {
    app(req, res);
  }
});
server.on('upgrade', (req, socket, head) => {
  if (bare.shouldRoute(req)) {
    bare.routeUpgrade(req, socket, head);
  } else {
    socket.end();
  }
});
server.listen(PORT, '0.0.0.0', () => console.log('Hybrid proxy on ' + PORT));
