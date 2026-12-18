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

const UV_CONFIG = [
  "self.__uv$config = {",
  "  prefix: '/service/',",
  "  bare: '/bare/',",
  "  encodeUrl: Ultraviolet.codec.xor.encode,",
  "  decodeUrl: Ultraviolet.codec.xor.decode,",
  "  handler: '/uv/uv.handler.js',",
  "  bundle: '/uv/uv.bundle.js',",
  "  config: '/uv/uv.config.js',",
  "  sw: '/uv/uv.sw.js',",
  "};"
].join('\n');

app.get('/uv/uv.config.js', (req, res) => {
  res.type('application/javascript');
  res.end(UV_CONFIG);
});

// Custom SW - wraps UV SW with importScripts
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

// UV static files
app.use('/uv/', express.static(uvPath));

// Two-step loader: register SW then navigate to target
app.get('/service/*', (req, res) => {
  const encoded = req.path.replace('/service/', '');
  if (!encoded) return res.redirect('/');
  const host = req.headers.host || 'localhost:' + PORT;
  const origin = 'https://' + host;
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-inline'; worker-src 'self'; connect-src 'self'");
  res.type('html');
  res.end('<!DOCTYPE html><html><head><title>Loading...</title>'
    + '<script src="' + origin + '/uv/uv.bundle.js"></script>'
    + '<script src="' + origin + '/uv/uv.config.js"></script>'
    + '<script>navigator.serviceWorker.register("' + origin + '/uv/uv.sw.js",{scope:"' + origin + '/"})'
    + '.then(function(){window.location.href="' + origin + '/service/' + encoded + '";})'
    + '.catch(function(){window.location.href="' + origin + '/service/' + encoded + '";});</script>'
    + '</head><body><p>Loading...</p></body></html>');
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