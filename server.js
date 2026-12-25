import { createServer } from 'node:http';
import { createBareServer } from '@tomphttp/bare-server-node';
import { uvPath } from '@titaniumnetwork-dev/ultraviolet';
import express from 'express';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { WebSocketServer } from 'ws';
import net from 'node:net';

const PORT = process.env.PORT || 3000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const bare = createBareServer('/bare/');

// ---- Ngrok URL endpoint ----
app.get('/ngrok-url', (req, res) => {
  var fpath = '/app/ngrok-url.txt';
  try {
    var data = fs.readFileSync(fpath, 'utf8').trim();
    res.json({ url: data, status: 'ok' });
  } catch(e) {
    res.json({ url: null, status: 'not_ready' });
  }
});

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
  res.end('self.__uv$config = {\n    prefix: "/service/",\n    bare: "/bare/",\n    encodeUrl: Ultraviolet.codec.xor.encode,\n    decodeUrl: Ultraviolet.codec.xor.decode,\n    handler: "/uv/uv.handler.js",\n    bundle: "/uv/uv.bundle.js",\n    config: "/uv/uv.config.js",\n    sw: "/uv/uv.sw.js",\n  };');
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

// ---- CSP + CORS for ALL responses ----
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Security-Policy', "default-src * 'unsafe-inline' 'unsafe-eval' data: blob:; script-src * 'unsafe-inline' 'unsafe-eval'; style-src * 'unsafe-inline'; img-src * data: blob:; font-src * data:; connect-src *; frame-src *; media-src *; worker-src * blob:");
  next();
});

// ---- OPTIONS handler for /e ----
app.options('/e', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.status(204).end();
});

// ---- Shared proxy handler for GET + POST ----
function handleProxy(req, res) {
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
      method: req.method,
      headers: {'User-Agent': 'Mozilla/5.0', 'Accept': '*/*', 'Content-Type': req.headers['content-type'] || 'application/x-www-form-urlencoded'},
      timeout: 30000
    };
    var proxyReq = mod.request(opts, function(proxyRes) {
      var headers = {'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': '*'};
      ['x-frame-options','content-security-policy','content-security-policy-report-only'].forEach(function(h) { delete headers[h]; });
      // Copy the upstream Content-Type so JS/WASM modules load correctly
      if (proxyRes.headers['content-type']) headers['content-type'] = proxyRes.headers['content-type'];
      var ct = (proxyRes.headers['content-type'] || '').toLowerCase();
      if (ct.includes('text/html')) {
        var html = '';
        proxyRes.on('data', function(c) { html += c.toString(); });
        proxyRes.on('end', function() {
          html = html.replace(/<meta[^>]+http-equiv=[\"']?(?:content-security-policy|x-frame-options)[\"']?[^>]*>/gi, '');
          html = html.replace(/x-frame-options/gi, 'x-frame-options-removed');
          var origin = u.origin;
          html = html.replace(/(<script[^>]+src=[\"'])(https?:\/\/[^\"']+)([\"'])/gi, function(m, pre, url, post) {
            if (url.indexOf(origin) !== 0 && url.indexOf('chrome-extension') === -1) {
              var host = req.headers.host || 'localhost:' + PORT; return pre + 'https://' + host + '/e?u=' + Buffer.from(url).toString('base64').replace(/=/g, '') + post;
            }
            return m;
          });
          html = html.replace(/(<link[^>]+href=[\"'])(https?:\/\/[^\"']+)([\"'])/gi, function(m, pre, url, post) {
            if (url.indexOf(origin) !== 0 && url.indexOf('chrome-extension') === -1) {
              var host = req.headers.host || 'localhost:' + PORT; return pre + 'https://' + host + '/e?u=' + Buffer.from(url).toString('base64').replace(/=/g, '') + post;
            }
            return m;
          });
          html = html.replace(/(<img[^>]+src=[\"'])(https?:\/\/[^\"']+)([\"'])/gi, function(m, pre, url, post) {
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
    if (req.method === 'POST') req.pipe(proxyReq);
    else proxyReq.end();
  } catch(e) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.status(400).end('Error: ' + e.message);
  }
}

app.get('/e', handleProxy);
app.post('/e', handleProxy);

// ---- Legacy /g redirect ----
app.get('/g', (req, res) => {
  const target = req.query.u || req.query.url;
  if (!target) return res.status(400).end('Missing url');
  res.redirect('/e?u=' + Buffer.from(target).toString('base64').replace(/=/g, ''));
});

// ---- Serve frontend ----
app.use(express.static(path.join(__dirname, 'public')));

// ---- EaglerX 26.3 Relay ----
const wss = new WebSocketServer({ noServer: true });

wss.on('connection', function(ws, req) {
  var url = new URL(req.url, 'http://x');
  var target = url.searchParams.get('target') || '';
  var parts = target.split(':');
  var host = parts[0] || 'localhost';
  var port = parseInt(parts[1]) || 25565;

  var tcp = net.connect(port, host, function() {
    ws.on('message', function(data) {
      if (Buffer.isBuffer(data)) tcp.write(data);
      else if (typeof data === 'string') tcp.write(data);
      else if (data instanceof ArrayBuffer) tcp.write(Buffer.from(data));
    });
    ws.on('close', function() { tcp.end(); });
    tcp.on('data', function(d) { try { ws.send(d); } catch(e) {} });
    tcp.on('end', function() { try { ws.close(); } catch(e) {} });
    tcp.on('error', function() { try { ws.close(); } catch(e) {} });
  });
  tcp.on('error', function() { try { ws.close(); } catch(e) {} });
  ws.on('error', function() { try { tcp.end(); } catch(e) {} });
});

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
  } else if (req.url && req.url.startsWith('/eagler/')) {
    wss.handleUpgrade(req, socket, head, function(ws) {
      wss.emit('connection', ws, req);
    });
  } else {
    socket.end();
  }
});
server.listen(PORT, '0.0.0.0', () => console.log('Hybrid proxy on ' + PORT));