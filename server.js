import { createServer } from 'node:http';
import { createBareServer } from '@tomphttp/bare-server-node';
import { uvPath } from '@titaniumnetwork-dev/ultraviolet';
import express from 'express';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const PORT = process.env.PORT || 3000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const bare = createBareServer('/bare/');

// Custom UV config with overridden CSP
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

// Wrap UV SW with importScripts
app.get('/uv/uv.sw.js', (req, res) => {
  try {
    const uvDir = typeof uvPath === 'string' ? uvPath : (uvPath.href ? new URL(uvPath).pathname : uvPath);
    const content = fs.readFileSync(path.join(uvDir, 'uv.sw.js'), 'utf8');
    res.setHeader('Service-Worker-Allowed', '/');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Content-Security-Policy', "default-src * 'unsafe-inline' 'unsafe-eval' data: blob:; script-src * 'unsafe-inline' 'unsafe-eval'; style-src * 'unsafe-inline'; img-src * data: blob:; font-src * data:; connect-src *; frame-src *; media-src *; worker-src * blob:");
    res.type('application/javascript');
    res.end('importScripts("/uv/uv.bundle.js");\nimportScripts("/uv/uv.config.js");\n' + content);
  } catch(e) {
    res.setHeader('Service-Worker-Allowed', '/');
    res.type('application/javascript');
    res.end('importScripts("/uv/uv.bundle.js");importScripts("/uv/uv.config.js");');
  }
});

// UV static files
app.use('/uv/', express.static(uvPath));

// Override CSP on ALL responses from this server
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', "default-src * 'unsafe-inline' 'unsafe-eval' data: blob:; script-src * 'unsafe-inline' 'unsafe-eval'; style-src * 'unsafe-inline'; img-src * data: blob:; font-src * data:; connect-src *; frame-src *; media-src *; worker-src * blob:");
  next();
});

// Handle /e?u=BASE64 (backward compatibility with frontend)
app.get('/e', (req, res) => {
  const target = req.query.u;
  if (!target) return res.status(400).end('Missing u');
  try {
    var b = target.replace(/-/g, '+').replace(/_/g, '/');
    while (b.length % 4) b += '=';
    var decoded = Buffer.from(b, 'base64').toString();
    // XOR encode for UV (dynamic key: char position + 1)
    var xored = '';
    for (var i = 0; i < decoded.length; i++) xored += String.fromCharCode(decoded.charCodeAt(i) ^ ((i + 1) % 256));
    var uvPath = Buffer.from(xored).toString('base64').replace(/=/g, '');
    res.redirect('/service/' + uvPath);
  } catch(e) {
    res.status(400).end('Invalid encoding');
  }
});

// Legacy /g redirect to UV
app.get('/g', (req, res) => {
  const target = req.query.u || req.query.url;
  if (!target) return res.status(400).end('Missing url');
  const encoded = Buffer.from(target).toString('base64').replace(/=/g, '');
  res.redirect('/service/' + encoded);
});

// Serve frontend
app.use(express.static(path.join(__dirname, 'public')));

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
server.listen(PORT, '0.0.0.0', () => console.log('UV on ' + PORT));
