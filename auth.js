const crypto = require('crypto');
const { get, run } = require('./db');
const hash = pw => { const s = crypto.randomBytes(16); return s.toString('hex') + ':' + crypto.scryptSync(pw, s, 64).toString('hex'); };
const check = (pw, stored) => { const [s, h] = stored.split(':'); const a = crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64), b = Buffer.from(h, 'hex'); return crypto.timingSafeEqual(a, b); };
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const strong = pw => typeof pw === 'string' && pw.length >= 8 && pw.length <= 128 && /[A-Za-z]/.test(pw) && /\d/.test(pw);
const tempPassword = () => 'Tmp-' + crypto.randomBytes(4).toString('hex') + '9';
const TTL = 8 * 3600e3;
function createSession(uid, ip) {
  const token = crypto.randomBytes(32).toString('hex'), csrf = crypto.randomBytes(16).toString('hex');
  run('INSERT INTO sessions VALUES(?,?,?,?,?,?)', sha(token), uid, csrf, Date.now() + TTL, ip || null, Date.now());
  return { token, csrf };
}
function fromToken(token) {
  if (!token) return null;
  const s = get('SELECT s.csrf,s.expires_at,u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?', sha(token));
  if (!s || s.expires_at < Date.now() || !s.active) return null;
  return s;
}
const destroy = token => run('DELETE FROM sessions WHERE token_hash=?', sha(token));
const destroyAll = (uid, exceptToken) => run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', uid, exceptToken ? sha(exceptToken) : '');
module.exports = { hash, check, strong, tempPassword, createSession, fromToken, destroy, destroyAll, TTL };
