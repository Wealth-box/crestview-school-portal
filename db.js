const { DatabaseSync } = require('node:sqlite');
const fs = require('fs'), path = require('path');
const file = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'school.db');
fs.mkdirSync(path.dirname(file), { recursive: true });
const db = new DatabaseSync(file);
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
const all = (s, ...p) => db.prepare(s).all(...p);
const get = (s, ...p) => db.prepare(s).get(...p);
const run = (s, ...p) => db.prepare(s).run(...p);
let depth = 0; // nested tx() calls join the outer transaction, so a failure anywhere rolls everything back
const tx = f => { if (depth) return f(); depth++; db.exec('BEGIN'); try { const r = f(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } finally { depth--; } };
const next = key => { run('INSERT INTO counters(key,n) VALUES(?,1) ON CONFLICT(key) DO UPDATE SET n=n+1', key); return get('SELECT n FROM counters WHERE key=?', key).n; };
module.exports = { db, all, get, run, tx, next };
