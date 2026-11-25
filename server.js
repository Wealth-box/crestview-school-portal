const http = require('http'), fs = require('fs'), path = require('path');
const { handle } = require('./api');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml'
};

const PUB = path.join(__dirname, 'public');

function start(port = process.env.PORT === undefined ? 3000 : +process.env.PORT) {
  const srv = http.createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'");

    if (req.url.startsWith('/api/')) return handle(req, res);

    let p;
    try {
      p = decodeURIComponent(req.url.split('?')[0]);
    } catch {
      res.writeHead(400);
      return res.end();
    }

    if (p === '/') p = '/index.html';

    const f = path.normalize(path.join(PUB, p));
    if (!f.startsWith(PUB + path.sep)) {
      res.writeHead(403);
      return res.end();
    }

    fs.readFile(f, (e, d) => {
      if (e) {
        res.writeHead(404);
        return res.end('Not found');
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(f)] || 'application/octet-stream'
      });
      res.end(d);
    });
  });

  return new Promise(r => srv.listen(port, () => r(srv)));
}

if (require.main === module) {
  require('./seed').ensure();
  start().then(s => console.log(`Portal running at http://localhost:${s.address().port}`));
}

module.exports = { start };
