const http = require('http');
const fs = require('fs');
const path = require('path');
const { handle } = require('./api');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8'
};

const PUBLIC_FILES = ['index.html', 'app.js', 'style.css'];

function start(port = process.env.PORT || 3000) {
  const srv = http.createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');

    if (req.url.startsWith('/api/')) {
      return handle(req, res);
    }

    let p;
    try {
      p = decodeURIComponent(req.url.split('?')[0]);
    } catch {
      res.writeHead(400);
      return res.end();
    }

    if (p === '/') p = '/index.html';

    const file = p.slice(1);

    if (!PUBLIC_FILES.includes(file)) {
      res.writeHead(404);
      return res.end('Not found');
    }

    fs.readFile(path.join(__dirname, file), (err, data) => {
      if (err) {
        res.writeHead(404);
        return res.end('Not found');
      }

      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)]
      });
      res.end(data);
    });
  });

  return new Promise(resolve =>
    srv.listen(port, () => resolve(srv))
  );
}

if (require.main === module) {
  require('./seed').ensure();
  start().then(s =>
    console.log(`Portal running on port ${s.address().port}`)
  );
}

module.exports = { start };
