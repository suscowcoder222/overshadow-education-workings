import { createServer } from 'node:http';
import { createBareServer } from '@tomphttp/bare-server-node';
import { uvPath } from '@titaniumnetwork-dev/ultraviolet';
import express from 'express';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';

const PORT = process.env.PORT || 3000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const bare = createBareServer('/bare/');

const UV_CONFIG = [
  'self.__uv$config = {',
  "  prefix: '/service/',",
  "  bare: '/bare/',",
  '  encodeUrl: Ultraviolet.codec.xor.encode,',
  '  decodeUrl: Ultraviolet.codec.xor.decode,',
  "  handler: '/uv/uv.handler.js',",
  "  bundle: '/uv/uv.bundle.js',",
  "  config: '/uv/uv.config.js',",
  "  sw: '/uv/uv.sw.js',",
  '};'
].join('\n');

app.get('/uv/uv.config.js', (req, res) => {
  res.type('application/javascript');
  res.end(UV_CONFIG);
});

// Custom SW - wraps UV SW with importScripts
app.get('/uv/uv.sw.js', (req, res) => {
  const fs = await import('node:fs');
  try {
    const swPath = path.join(typeof uvPath === 'string' ? uvPath : uvPath.href ? new URL(uvPath).pathname : uvPath, 'uv.sw.js');
    const content = fs.readFileSync(swPath, 'utf8');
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

// UV static files (other than sw.js which we handle above)
app.use('/uv/', express.static(uvPath));

// Handle /service/ paths directly (for first load before SW registers)
app.get('/service/*', (req, res) => {
  const encoded = req.path.replace('/service/', '');
  if (!encoded) return res.redirect('/');

  let target;
  try { target = Buffer.from(encoded, 'base64').toString(); } catch(e) { return res.status(400).end('Invalid encoding'); }
  if (!target.startsWith('http://') && !target.startsWith('https://')) target = 'https://' + target;

  try { new URL(target); } catch(e) { return res.status(400).end('Invalid URL'); }

  const u = new URL(target);
  const mod = u.protocol === 'https:' ? https : http;
  const host = req.headers.host || 'localhost:' + PORT;
  const origin = 'https://' + host;

  // UV scripts with absolute URLs (before base tag)
  const injectScript = '<script src="' + origin + '/uv/uv.bundle.js"></script>' +
    '<script src="' + origin + '/uv/uv.config.js"></script>' +
    '<script>navigator.serviceWorker.register("' + origin + '/uv/uv.sw.js",{scope:"' + origin + '/"})</script>';

  // Anti-frame + history.replaceState patch
  const antiFrame = '<script>try{Object.defineProperty(Window.prototype,"top",{get:function(){return this}})}catch(e){}' +
    'try{var _r=history.replaceState;history.replaceState=function(){try{return _r.apply(this,arguments)}catch(e){}}}catch(e){}' +
    'try{var _p=history.pushState;history.pushState=function(){try{return _p.apply(this,arguments)}catch(e){}}}catch(e){}</script>';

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

    const ct = (proxyRes.headers['content-type'] || '').toLowerCase();
    if (ct.includes('text/html')) {
      let html = '';
      proxyRes.on('data', c => html += c.toString());
      proxyRes.on('end', () => {
        html = html.replace(/<meta[^>]+http-equiv=["']?content-security-policy["']?[^>]*>/gi, '');
        html = html.replace(/<meta[^>]+http-equiv=["']?x-frame-options["']?[^>]*>/gi, '');
        // Inject scripts BEFORE base tag so SW scope works
        html = html.replace('<head>', '<head>' + injectScript + antiFrame + '<base href="' + u.origin + '/">');
        headers['content-length'] = Buffer.byteLength(html);
        res.writeHead(proxyRes.statusCode || 200, headers);
        res.end(html);
      });
    } else {
      res.writeHead(proxyRes.statusCode || 200, headers);
      proxyRes.pipe(res);
    }
  });
  proxyReq.on('error', (e) => { res.writeHead(502).end('Proxy error'); });
  proxyReq.end();
});

// Serve frontend from public/
app.use(express.static(path.join(__dirname, 'public')));

// Legacy /g redirect
app.get('/g', (req, res) => {
  const target = req.query.u || req.query.url;
  if (!target) return res.status(400).end('Missing url');
  res.redirect('/service/' + Buffer.from(target).toString('base64').replace(/=/g, ''));
});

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
server.listen(PORT, '0.0.0.0', () => console.log('UV proxy on port ' + PORT));
