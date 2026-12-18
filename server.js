import { createServer } from 'node:http';
import { createBareServer } from '@tomphttp/bare-server-node';
import { uvPath } from '@titaniumnetwork-dev/ultraviolet';
import express from 'express';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const PORT = process.env.PORT || 3000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const bare = createBareServer('/bare/');

// UV config served as JS (BEFORE static files to override default)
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

// UV static files
app.use('/uv/', express.static(uvPath));

// Legacy /g endpoint for backward compatibility (game loaders)
app.get('/g', (req, res) => {
  const target = req.query.u || req.query.url;
  if (!target) return res.status(400).end('Missing url');
  const encoded = Buffer.from(target).toString('base64').replace(/=/g, '');
  res.redirect('/service/' + encoded);
});

// Serve static files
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
server.listen(PORT, '0.0.0.0', () => console.log('UV proxy on port ' + PORT));