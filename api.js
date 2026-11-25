const crypto = require('crypto');
const { all, get, run, tx, next } = require('./db');
const A = require('./auth');
const { ROLES, ALL_PERMS, can, permsOf, reload } = require('./rbac');

class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const bad = (m, c = 400) => { throw new HttpError(c, m); };
const lab = k => k.replace(/_/g, ' ');
const S = (b, k, o = {}) => {
  let v = b[k];
  if (v == null || (typeof v === 'string' && v.trim() === '')) { if (o.opt) return null; bad(`Enter ${lab(k)}.`); }
  if (typeof v !== 'string') bad(`${lab(k)} is invalid.`);
  v = v.trim();
  if (v.length > (o.max || 120)) bad(`${lab(k)} is too long (max ${o.max || 120} characters).`);
  if (v.length < (o.min || 1)) bad(`${lab(k)} is too short.`);
  return v;
};
const D = (b, k, opt) => { const v = S(b, k, { opt }); if (v != null && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v)))) bad(`${lab(k)} must be a valid date.`); return v; };
const I = (b, k, min, max, opt) => { let v = b[k]; if (v == null || v === '') { if (opt) return null; bad(`Enter ${lab(k)}.`); } v = Number(v); if (!Number.isInteger(v) || v < min || v > max) bad(`${lab(k)} must be a whole number from ${min} to ${max}.`); return v; };
const E = (b, k, list, opt) => { const v = S(b, k, { opt }); if (v != null && !list.includes(v)) bad(`${lab(k)} must be one of: ${list.join(', ')}.`); return v; };
const EM = (b, k, opt) => { const v = S(b, k, { opt }); if (v != null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) bad('Enter a valid email address.'); return v && v.toLowerCase(); };
const audit = (u, action, entity, id, detail) => run('INSERT INTO audit_logs(user_id,user_name,action,entity,entity_id,detail,at) VALUES(?,?,?,?,?,?,?)', u?.id ?? null, u?.name ?? 'System', action, entity ?? null, id == null ? null : String(id), detail ?? null, Date.now());

// ---------- routing ----------
const routes = [];
const R = (m, p, perm, fn) => routes.push({ m, re: new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), perm, fn });
const hits = new Map();
function rate(ip, k, max, win) { const key = k + ip, now = Date.now(), a = (hits.get(key) || []).filter(t => now - t < win); if (a.length >= max) bad('Too many attempts. Wait a few minutes and try again.', 429); a.push(now); hits.set(key, a); }
const readBody = req => new Promise((ok, no) => {
  let d = '', n = 0;
  req.on('data', c => { n += c.length; if (n > 1e5) { no(new HttpError(413, 'Request too large.')); req.destroy(); } else d += c; });
  req.on('end', () => { req.rawBody = d; try { ok(d ? JSON.parse(d) : {}); } catch { no(new HttpError(400, 'Invalid JSON.')); } });
});
const cookie = (token, req, maxAge) => `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${process.env.NODE_ENV === 'production' || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;

async function handle(req, res) {
  const send = (c, o, h = {}) => { res.writeHead(c, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...h }); res.end(JSON.stringify(o)); };
  try {
    const u = new URL(req.url, 'http://x'), ip = req.socket.remoteAddress || '';
    const route = routes.find(r => r.m === req.method && r.re.test(u.pathname));
    if (!route) return send(404, { error: 'Not found.' });
    const sid = (req.headers.cookie || '').match(/(?:^|;\s*)sid=([a-f0-9]+)/)?.[1];
    const user = A.fromToken(sid);
    if (route.perm) {
      if (!user) return send(401, { error: 'Please sign in.' });
      if (user.must_change && !['/api/password', '/api/me', '/api/logout'].includes(u.pathname)) return send(403, { error: 'Change your temporary password first.' });
      if (route.perm !== 'auth' && !can(user.role, route.perm)) return send(403, { error: 'You do not have permission to do this.' });
      if (req.method !== 'GET' && req.headers['x-csrf-token'] !== user.csrf) return send(403, { error: 'Security token missing. Refresh the page and try again.' });
    }
    const body = req.method === 'GET' ? {} : await readBody(req);
    const out = await route.fn({ user, body, params: { ...u.pathname.match(route.re).groups }, query: Object.fromEntries(u.searchParams), ip, req, sid });
    const { _headers, _csv, _file, ...data } = out || {};
    if (_csv != null) { res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${_file}"`, 'Cache-Control': 'no-store' }); return res.end(_csv); }
    send(200, data, _headers);
  } catch (e) {
    if (e instanceof HttpError) return send(e.code, { error: e.message });
    const m = String(e.message || '');
    if (m.includes('UNIQUE')) return send(409, { error: 'That value is already in use.' });
    if (m.includes('FOREIGN KEY')) return send(409, { error: 'This record is linked to other records and cannot be changed this way.' });
    if (m.includes('CHECK')) return send(400, { error: 'One of the values is not allowed.' });
    console.error(e); send(500, { error: 'Something went wrong on the server.' });
  }
}

// ---------- settings ----------
const settings = () => Object.fromEntries(all('SELECT key,value FROM settings').map(r => [r.key, r.value]));
const SETTING_RULES = {
  school_name: { max: 120 }, motto: { max: 160, opt: 1 }, address: { max: 240, opt: 1 }, phone: { max: 40, opt: 1 }, email: { email: 1, opt: 1 }, website: { max: 120, opt: 1 },
  currency: { in: ['NGN', 'USD', 'GHS'] }, timezone: { max: 60 }, date_format: { in: ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'] },
  sibling_discount_percent: { pat: /^\d{1,2}$/, msg: 'Sibling discount must be a whole percentage from 0 to 99.' }, payment_methods: { pat: /^(cash|bank_transfer|pos|online)(,(cash|bank_transfer|pos|online))*$/, msg: 'Payment methods must be a comma-separated list of: cash, bank_transfer, pos, online.', max: 60 }, promotion_pass_mark: { pat: /^\d{1,3}$/, msg: 'Promotion pass mark must be a whole number from 0 to 100.' }, brand_color: { pat: /^#[0-9a-fA-F]{6}$/, msg: 'Brand colour must look like #c9a227.' }, id_prefix: { pat: /^[A-Z0-9]{2,8}$/, msg: 'ID prefix must be 2-8 capital letters or digits.' }
};
const pubSettings = () => { const s = settings(); return { school_name: s.school_name, motto: s.motto, currency: s.currency, date_format: s.date_format, brand_color: s.brand_color, timezone: s.timezone, demo_data: s.demo_data }; };
const pubUser = u => ({ id: u.id, name: u.name, email: u.email, role: u.role, role_label: ROLES[u.role], must_change: !!u.must_change, perms: permsOf(u.role) });
const stages = ['Kindergarten', 'Nursery', 'Primary', 'JSS', 'SS'];

R('GET', '/api/public', null, () => ({ settings: pubSettings(), levels: all('SELECT id,name FROM levels WHERE active=1 ORDER BY sort_order') }));
R('GET', '/api/settings', 'settings.view', () => ({ settings: settings() }));
R('PUT', '/api/settings', 'settings.manage', ({ user, body }) => {
  const cur = settings(), changes = {};
  for (const [k, r] of Object.entries(SETTING_RULES)) {
    if (!(k in body)) continue;
    let v = S(body, k, { max: r.max || 120, opt: r.opt }); v = v ?? '';
    if (r.in && !r.in.includes(v)) bad(`${lab(k)} must be one of: ${r.in.join(', ')}.`);
    if (r.pat && !r.pat.test(v)) bad(r.msg);
    if (r.email && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) bad('Enter a valid school email address.');
    if (cur[k] !== v) changes[k] = v;
  }
  tx(() => { for (const [k, v] of Object.entries(changes)) run('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, v); });
  if (Object.keys(changes).length) audit(user, 'update', 'settings', null, Object.keys(changes).join(', '));
  return { settings: settings() };
});

// ---------- auth ----------
let DUMMY; 
R('POST', '/api/login', null, ({ body, ip, req }) => {
  rate(ip, 'login', 30, 300e3);
  const email = String(body.email || '').trim().toLowerCase(), pw = String(body.password || '');
  const u = get('SELECT * FROM users WHERE email=?', email);
  if (u && u.locked_until > Date.now()) bad('This account is temporarily locked after repeated failed sign-ins. Try again in 15 minutes.', 423);
  const ok = u && u.active && A.check(pw, u.password_hash);
  if (!u) A.check(pw, (DUMMY ??= A.hash('dummy-password-1')));
  run('INSERT INTO login_history(email,user_id,ok,ip,at) VALUES(?,?,?,?,?)', email, u?.id ?? null, ok ? 1 : 0, ip, Date.now());
  if (!ok) {
    if (u) { const n = u.failed_attempts + 1; run('UPDATE users SET failed_attempts=?,locked_until=? WHERE id=?', n >= 5 ? 0 : n, n >= 5 ? Date.now() + 15 * 60e3 : 0, u.id); }
    bad('Incorrect email or password.', 401);
  }
  run('UPDATE users SET failed_attempts=0,locked_until=0,last_login=? WHERE id=?', Date.now(), u.id);
  const s = A.createSession(u.id, ip);
  audit(u, 'login', 'user', u.id);
  return { user: pubUser(u), csrf: s.csrf, _headers: { 'Set-Cookie': cookie(s.token, req, A.TTL / 1000) } };
});
R('POST', '/api/logout', 'auth', ({ user, sid, req }) => { A.destroy(sid); audit(user, 'logout', 'user', user.id); return { ok: true, _headers: { 'Set-Cookie': cookie('', req, 0) } }; });
R('GET', '/api/me', 'auth', ({ user }) => ({ user: pubUser(user), csrf: user.csrf, settings: pubSettings() }));
R('POST', '/api/password', 'auth', ({ user, body, sid }) => {
  if (!A.check(String(body.current || ''), user.password_hash)) bad('Your current password is not correct.');
  if (!A.strong(body.next)) bad('New password must be 8+ characters and include a letter and a number.');
  if (body.next === body.current) bad('Choose a password different from the current one.');
  run('UPDATE users SET password_hash=?,must_change=0 WHERE id=?', A.hash(body.next), user.id);
  A.destroyAll(user.id, sid); audit(user, 'change_password', 'user', user.id);
  return { ok: true };
});

// ---------- users & roles ----------
const userRows = () => all('SELECT id,name,email,role,active,must_change,last_login,created_at FROM users ORDER BY active DESC,name');
R('GET', '/api/users', 'users.view', () => ({ users: userRows().map(u => ({ ...u, role_label: ROLES[u.role] })), roles: ROLES }));
R('GET', '/api/teachers', 'classes.view', () => ({ teachers: all("SELECT id,name FROM users WHERE role='teacher' AND active=1 ORDER BY name") }));
R('POST', '/api/users', 'users.manage', ({ user, body }) => {
  const name = S(body, 'name', { min: 2 }), email = EM(body, 'email'), role = E(body, 'role', Object.keys(ROLES));
  if (get('SELECT 1 FROM users WHERE email=?', email)) bad('A user with that email already exists.', 409);
  const temp = body.password ? body.password : A.tempPassword();
  if (!A.strong(temp)) bad('Password must be 8+ characters and include a letter and a number.');
  const id = Number(run('INSERT INTO users(email,name,role,password_hash,must_change,created_at) VALUES(?,?,?,?,1,?)', email, name, role, A.hash(temp), Date.now()).lastInsertRowid);
  audit(user, 'create', 'user', id, `${email} (${role})`);
  return { id, temp_password: temp };
});
R('PUT', '/api/users/:id', 'users.manage', ({ user, params, body }) => {
  const id = +params.id, t = get('SELECT * FROM users WHERE id=?', id); if (!t) bad('User not found.', 404);
  const name = S(body, 'name', { min: 2 }), role = E(body, 'role', Object.keys(ROLES)), active = body.active ? 1 : 0;
  if (id === user.id && (role !== t.role || !active)) bad('You cannot change your own role or deactivate yourself.');
  if (t.role === 'super_admin' && (role !== 'super_admin' || !active) && get("SELECT COUNT(*) c FROM users WHERE role='super_admin' AND active=1 AND id<>?", id).c === 0) bad('The system needs at least one active Super Administrator.');
  run('UPDATE users SET name=?,role=?,active=? WHERE id=?', name, role, active, id);
  if (!active) A.destroyAll(id, null);
  audit(user, 'update', 'user', id, `role=${role} active=${active}`);
  return { ok: true };
});
R('POST', '/api/users/:id/reset-password', 'users.manage', ({ user, params }) => {
  const id = +params.id; if (!get('SELECT 1 FROM users WHERE id=?', id)) bad('User not found.', 404);
  const temp = A.tempPassword();
  run('UPDATE users SET password_hash=?,must_change=1,failed_attempts=0,locked_until=0 WHERE id=?', A.hash(temp), id);
  A.destroyAll(id, null); audit(user, 'reset_password', 'user', id);
  return { temp_password: temp };
});
R('GET', '/api/roles', 'roles.manage', () => ({ roles: Object.entries(ROLES).filter(([r]) => r !== 'super_admin').map(([role, label]) => ({ role, label, perms: permsOf(role) })), all: ALL_PERMS }));
R('PUT', '/api/roles/:role', 'roles.manage', ({ user, params, body }) => {
  if (!ROLES[params.role] || params.role === 'super_admin') bad('Unknown role.');
  if (!Array.isArray(body.perms) || body.perms.some(p => !(p in ALL_PERMS))) bad('Unknown permission in list.');
  tx(() => { run('DELETE FROM role_permissions WHERE role=?', params.role); for (const p of new Set(body.perms)) run('INSERT INTO role_permissions VALUES(?,?)', params.role, p); });
  reload(); audit(user, 'update_permissions', 'role', params.role, `${body.perms.length} permissions`);
  return { ok: true };
});
R('GET', '/api/audit', 'audit.view', ({ query }) => ({ logs: all('SELECT id,user_name,action,entity,entity_id,detail,at FROM audit_logs ORDER BY id DESC LIMIT ?', Math.min(+query.limit || 200, 500)), logins: all('SELECT email,ok,ip,at FROM login_history ORDER BY id DESC LIMIT 30') }));

// ---------- academic sessions & terms ----------
const sessionsWithTerms = () => all('SELECT * FROM academic_sessions ORDER BY start_date DESC').map(s => ({ ...s, terms: all('SELECT * FROM terms WHERE session_id=? ORDER BY start_date', s.id) }));
R('GET', '/api/sessions', 'sessions.view', () => ({ sessions: sessionsWithTerms() }));
R('POST', '/api/sessions', 'sessions.manage', ({ user, body }) => {
  const name = S(body, 'name'), m = name.match(/^(\d{4})\/(\d{4})$/);
  if (!m || +m[2] !== +m[1] + 1) bad('Session name must look like 2026/2027 (consecutive years).');
  const y = +m[1], start = D(body, 'start_date', true) || `${y}-09-01`, end = D(body, 'end_date', true) || `${y + 1}-08-31`;
  if (end <= start) bad('Session end date must be after the start date.');
  const T = [['First Term', `${y}-09-07`, `${y}-12-18`, `${y + 1}-01-11`], ['Second Term', `${y + 1}-01-11`, `${y + 1}-04-03`, `${y + 1}-04-19`], ['Third Term', `${y + 1}-04-19`, `${y + 1}-07-24`, `${y + 1}-09-06`]];
  const id = tx(() => { const id = Number(run("INSERT INTO academic_sessions(name,start_date,end_date,status) VALUES(?,?,?,'draft')", name, start, end).lastInsertRowid); for (const t of T) run('INSERT INTO terms(session_id,name,start_date,end_date,next_resumption) VALUES(?,?,?,?,?)', id, t[0], t[1], t[2], t[3]); return id; });
  audit(user, 'create', 'academic_session', id, name);
  return { id };
});
const sessionOr404 = id => get('SELECT * FROM academic_sessions WHERE id=?', +id) || bad('Session not found.', 404);
R('POST', '/api/sessions/:id/activate', 'sessions.manage', ({ user, params }) => {
  const s = sessionOr404(params.id); if (s.status !== 'draft') bad('Only a draft session can be activated.', 409);
  const a = get("SELECT name FROM academic_sessions WHERE status='active'"); if (a) bad(`Close the active session (${a.name}) before activating another.`, 409);
  run("UPDATE academic_sessions SET status='active' WHERE id=?", s.id); audit(user, 'activate', 'academic_session', s.id, s.name); return { ok: true };
});
R('POST', '/api/sessions/:id/close', 'sessions.manage', ({ user, params }) => {
  const s = sessionOr404(params.id); if (s.status !== 'active') bad('Only the active session can be closed.', 409);
  tx(() => { run("UPDATE academic_sessions SET status='closed' WHERE id=?", s.id); run("UPDATE terms SET status='closed' WHERE session_id=?", s.id); });
  audit(user, 'close', 'academic_session', s.id, s.name); return { ok: true };
});
R('POST', '/api/sessions/:id/archive', 'sessions.manage', ({ user, params }) => {
  const s = sessionOr404(params.id); if (s.status !== 'closed') bad('Only a closed session can be archived.', 409);
  run("UPDATE academic_sessions SET status='archived' WHERE id=?", s.id); audit(user, 'archive', 'academic_session', s.id, s.name); return { ok: true };
});
R('PUT', '/api/terms/:id', 'sessions.manage', ({ user, params, body }) => {
  const t = get('SELECT * FROM terms WHERE id=?', +params.id); if (!t) bad('Term not found.', 404);
  const s = sessionOr404(t.session_id); if (['closed', 'archived'].includes(s.status)) bad('Terms of a closed session cannot be edited.', 409);
  const start = D(body, 'start_date'), end = D(body, 'end_date'), res = D(body, 'next_resumption', true);
  if (end <= start) bad('Term end date must be after its start date.');
  if (start < s.start_date || end > s.end_date) bad(`Term dates must fall within the session (${s.start_date} to ${s.end_date}).`);
  for (const o of all('SELECT * FROM terms WHERE session_id=? AND id<>?', s.id, t.id)) if (start <= o.end_date && end >= o.start_date) bad(`These dates overlap ${o.name}.`);
  if (res && res <= end) bad('Next resumption date must be after the term ends.');
  run('UPDATE terms SET start_date=?,end_date=?,next_resumption=? WHERE id=?', start, end, res, t.id);
  audit(user, 'update', 'term', t.id, `${t.name} ${start}..${end}`); return { ok: true };
});
R('POST', '/api/terms/:id/activate', 'sessions.manage', ({ user, params }) => {
  const t = get('SELECT * FROM terms WHERE id=?', +params.id); if (!t) bad('Term not found.', 404);
  const s = sessionOr404(t.session_id); if (s.status !== 'active') bad('Activate the session first.', 409);
  if (t.status !== 'upcoming') bad('Only an upcoming term can be activated.', 409);
  tx(() => { run("UPDATE terms SET status='closed' WHERE session_id=? AND status='active'", s.id); run("UPDATE terms SET status='active' WHERE id=?", t.id); });
  audit(user, 'activate', 'term', t.id, `${s.name} ${t.name}`); return { ok: true };
});

// ---------- levels & arms ----------
const armScope = u => u.role === 'teacher' ? [' AND (a.class_teacher_id=? OR a.assistant_teacher_id=?)', [u.id, u.id]] : ['', []];
R('GET', '/api/levels', 'classes.view', ({ user }) => {
  const [w, p] = armScope(user);
  const arms = all(`SELECT a.*,t.name AS class_teacher,t2.name AS assistant_teacher,(SELECT COUNT(*) FROM students s WHERE s.class_arm_id=a.id AND s.status='Active') AS students FROM class_arms a LEFT JOIN users t ON t.id=a.class_teacher_id LEFT JOIN users t2 ON t2.id=a.assistant_teacher_id WHERE 1=1${w} ORDER BY a.name`, ...p);
  const levels = all('SELECT * FROM levels ORDER BY sort_order').map(l => ({ ...l, arms: arms.filter(a => a.level_id === l.id) }));
  return { levels: user.role === 'teacher' ? levels.filter(l => l.arms.length) : levels, stages };
});
R('POST', '/api/levels', 'classes.manage', ({ user, body }) => {
  const name = S(body, 'name', { max: 40 }), stage = E(body, 'stage', stages), sort = I(body, 'sort_order', 1, 999);
  if (get('SELECT 1 FROM levels WHERE name=?', name)) bad('A level with that name already exists.', 409);
  const id = Number(run('INSERT INTO levels(name,stage,sort_order) VALUES(?,?,?)', name, stage, sort).lastInsertRowid);
  audit(user, 'create', 'level', id, name); return { id };
});
R('PUT', '/api/levels/:id', 'classes.manage', ({ user, params, body }) => {
  const l = get('SELECT * FROM levels WHERE id=?', +params.id); if (!l) bad('Level not found.', 404);
  const name = S(body, 'name', { max: 40 }), stage = E(body, 'stage', stages), sort = I(body, 'sort_order', 1, 999), active = body.active ? 1 : 0;
  if (get('SELECT 1 FROM levels WHERE name=? AND id<>?', name, l.id)) bad('A level with that name already exists.', 409);
  if (!active && get("SELECT COUNT(*) c FROM students s JOIN class_arms a ON a.id=s.class_arm_id WHERE a.level_id=? AND s.status='Active'", l.id).c) bad('Move or archive the active students in this level before deactivating it.', 409);
  run('UPDATE levels SET name=?,stage=?,sort_order=?,active=? WHERE id=?', name, stage, sort, active, l.id); audit(user, 'update', 'level', l.id, name); return { ok: true };
});
function armFields(b) {
  const cap = I(b, 'capacity', 1, 200), ct = I(b, 'class_teacher_id', 1, 1e9, true), at = I(b, 'assistant_teacher_id', 1, 1e9, true);
  for (const t of [ct, at]) if (t && !get("SELECT 1 FROM users WHERE id=? AND role='teacher' AND active=1", t)) bad('Class teachers must be active users with the Teacher role.');
  if (ct && ct === at) bad('The class teacher and assistant must be different people.');
  return { cap, ct, at };
}
R('POST', '/api/arms', 'classes.manage', ({ user, body }) => {
  const lvl = I(body, 'level_id', 1, 1e9), name = S(body, 'name', { max: 20 }), f = armFields(body);
  if (!get('SELECT 1 FROM levels WHERE id=?', lvl)) bad('Level not found.', 404);
  if (get('SELECT 1 FROM class_arms WHERE level_id=? AND name=?', lvl, name)) bad(`Arm ${name} already exists in this level.`, 409);
  const id = Number(run('INSERT INTO class_arms(level_id,name,capacity,class_teacher_id,assistant_teacher_id) VALUES(?,?,?,?,?)', lvl, name, f.cap, f.ct, f.at).lastInsertRowid);
  audit(user, 'create', 'class_arm', id, name); return { id };
});
R('PUT', '/api/arms/:id', 'classes.manage', ({ user, params, body }) => {
  const a = get('SELECT * FROM class_arms WHERE id=?', +params.id); if (!a) bad('Class arm not found.', 404);
  const name = S(body, 'name', { max: 20 }), f = armFields(body);
  if (get('SELECT 1 FROM class_arms WHERE level_id=? AND name=? AND id<>?', a.level_id, name, a.id)) bad(`Arm ${name} already exists in this level.`, 409);
  const n = get("SELECT COUNT(*) c FROM students WHERE class_arm_id=? AND status='Active'", a.id).c;
  if (f.cap < n) bad(`Capacity cannot be below the ${n} students already in this class.`, 409);
  run('UPDATE class_arms SET name=?,capacity=?,class_teacher_id=?,assistant_teacher_id=? WHERE id=?', name, f.cap, f.ct, f.at, a.id); audit(user, 'update', 'class_arm', a.id, name); return { ok: true };
});
R('DELETE', '/api/arms/:id', 'classes.manage', ({ user, params }) => {
  const a = get('SELECT * FROM class_arms WHERE id=?', +params.id); if (!a) bad('Class arm not found.', 404);
  if (get('SELECT COUNT(*) c FROM students WHERE class_arm_id=?', a.id).c || get('SELECT COUNT(*) c FROM student_class_history WHERE class_arm_id=?', a.id).c) bad('This arm has student records, so it cannot be deleted. Set its capacity or reassign students instead.', 409);
  run('DELETE FROM class_arms WHERE id=?', a.id); audit(user, 'delete', 'class_arm', a.id, a.name); return { ok: true };
});

// ---------- dashboard ----------
R('GET', '/api/dashboard', 'dashboard.view', ({ user }) => {
  const c = (s, ...p) => get(s, ...p).c;
  const sess = get("SELECT * FROM academic_sessions WHERE status='active'"), term = sess && get("SELECT * FROM terms WHERE session_id=? AND status='active'", sess.id);
  return {
    session: sess || null, term: term || null,
    totals: { students: c("SELECT COUNT(*) c FROM students WHERE status='Active'"), staff: c("SELECT COUNT(*) c FROM users WHERE active=1 AND role NOT IN('parent','student')"), parents: c('SELECT COUNT(*) c FROM parents'), arms: c('SELECT COUNT(*) c FROM class_arms'), openAdmissions: c("SELECT COUNT(*) c FROM admissions WHERE status NOT IN('Rejected','Enrolled')"), unassigned: c("SELECT COUNT(*) c FROM students WHERE status='Active' AND class_arm_id IS NULL") },
    byStage: all("SELECT l.stage,COUNT(s.id) n FROM levels l LEFT JOIN class_arms a ON a.level_id=l.id LEFT JOIN students s ON s.class_arm_id=a.id AND s.status='Active' GROUP BY l.stage ORDER BY MIN(l.sort_order)"),
    gender: all("SELECT COALESCE(gender,'Unspecified') g,COUNT(*) n FROM students WHERE status='Active' GROUP BY 1"),
    pipeline: all('SELECT status,COUNT(*) n FROM admissions GROUP BY status'),
    capacity: all("SELECT l.name||' '||a.name AS arm,a.capacity,COUNT(s.id) n FROM class_arms a JOIN levels l ON l.id=a.level_id LEFT JOIN students s ON s.class_arm_id=a.id AND s.status='Active' GROUP BY a.id ORDER BY l.sort_order,a.name"),
    finance: can(user.role, 'finance.view') ? get("SELECT COALESCE(SUM(amount_kobo),0) AS collected FROM payments WHERE status='confirmed'") : null,
    recent: can(user.role, 'audit.view') ? all('SELECT user_name,action,entity,detail,at FROM audit_logs ORDER BY id DESC LIMIT 8') : []
  };
});

// ---------- students (Phase 2) ----------
function scope(u) {
  if (u.role === 'parent') return ['s.id IN (SELECT ps.student_id FROM parent_students ps JOIN parents p ON p.id=ps.parent_id WHERE p.user_id=?)', [u.id]];
  if (u.role === 'student') return ['s.user_id=?', [u.id]];
  if (u.role === 'teacher') return ['s.class_arm_id IN (SELECT id FROM class_arms WHERE class_teacher_id=? OR assistant_teacher_id=?)', [u.id, u.id]];
  return ['1=1', []];
}
const SEL = "SELECT s.*,l.name||' '||a.name AS class_name FROM students s LEFT JOIN class_arms a ON a.id=s.class_arm_id LEFT JOIN levels l ON l.id=a.level_id";
const studentFor = (u, id) => { const [w, p] = scope(u); return get(`${SEL} WHERE s.id=? AND ${w}`, +id, ...p) || bad('Student not found.', 404); };
const studentNo = () => { const y = new Date().getFullYear(), pre = settings().id_prefix || 'STU'; return `${pre}/${y}/${String(next('student:' + y)).padStart(4, '0')}`; };
function studentFields(b) {
  return { first_name: S(b, 'first_name', { max: 60 }), last_name: S(b, 'last_name', { max: 60 }), gender: E(b, 'gender', ['Male', 'Female'], true), dob: D(b, 'dob', true), state_of_origin: S(b, 'state_of_origin', { opt: true, max: 40 }), address: S(b, 'address', { opt: true, max: 240 }) };
}
function assign(studentId, armId, user) {
  const a = get('SELECT a.*,l.active AS lvl_active FROM class_arms a JOIN levels l ON l.id=a.level_id WHERE a.id=?', armId); if (!a) bad('Class arm not found.', 404);
  if (!a.lvl_active) bad('That level is inactive.', 409);
  const cur = get('SELECT class_arm_id FROM students WHERE id=?', studentId);
  if (cur.class_arm_id === armId) return;
  if (get("SELECT COUNT(*) c FROM students WHERE class_arm_id=? AND status='Active'", armId).c >= a.capacity) bad('That class is full. Raise its capacity or choose another arm.', 409);
  const sess = get("SELECT id FROM academic_sessions WHERE status='active'");
  run('UPDATE students SET class_arm_id=? WHERE id=?', armId, studentId);
  run('INSERT INTO student_class_history(student_id,class_arm_id,session_id,assigned_at) VALUES(?,?,?,?)', studentId, armId, sess?.id ?? null, Date.now());
}
R('GET', '/api/students', 'students.view', ({ user, query }) => {
  const [w, p] = scope(user), c = [w];
  if (query.q) { c.push("(s.first_name||' '||s.last_name LIKE ? OR s.student_no LIKE ?)"); p.push(`%${query.q}%`, `%${query.q}%`); }
  if (query.arm === 'none') c.push('s.class_arm_id IS NULL'); else if (query.arm) { c.push('s.class_arm_id=?'); p.push(+query.arm); }
  if (query.status) { c.push('s.status=?'); p.push(query.status); }
  return { students: all(`${SEL} WHERE ${c.join(' AND ')} ORDER BY s.last_name,s.first_name LIMIT 500`, ...p) };
});
R('GET', '/api/students/:id', 'students.view', ({ user, params }) => {
  const s = studentFor(user, params.id);
  return { student: s, parents: all('SELECT p.id,p.name,p.phone,p.email,ps.relationship FROM parents p JOIN parent_students ps ON ps.parent_id=p.id WHERE ps.student_id=?', s.id), history: all("SELECT h.assigned_at,l.name||' '||a.name AS class_name,x.name AS session FROM student_class_history h JOIN class_arms a ON a.id=h.class_arm_id JOIN levels l ON l.id=a.level_id LEFT JOIN academic_sessions x ON x.id=h.session_id WHERE h.student_id=? ORDER BY h.id DESC", s.id) };
});
R('POST', '/api/students', 'students.manage', ({ user, body }) => {
  const f = studentFields(body), arm = I(body, 'class_arm_id', 1, 1e9, true);
  const id = tx(() => {
    const id = Number(run('INSERT INTO students(student_no,first_name,last_name,gender,dob,state_of_origin,address,admitted_on,created_at) VALUES(?,?,?,?,?,?,?,?,?)', studentNo(), f.first_name, f.last_name, f.gender, f.dob, f.state_of_origin, f.address, new Date().toISOString().slice(0, 10), Date.now()).lastInsertRowid);
    if (arm) assign(id, arm, user); return id;
  });
  audit(user, 'create', 'student', id, `${f.first_name} ${f.last_name}`); return { id };
});
R('PUT', '/api/students/:id', 'students.manage', ({ user, params, body }) => {
  const s = studentFor(user, params.id), f = studentFields(body), status = E(body, 'status', ['Active', 'Graduated', 'Withdrawn', 'Suspended', 'Transferred', 'Archived']);
  run('UPDATE students SET first_name=?,last_name=?,gender=?,dob=?,state_of_origin=?,address=?,status=? WHERE id=?', f.first_name, f.last_name, f.gender, f.dob, f.state_of_origin, f.address, status, s.id);
  audit(user, 'update', 'student', s.id, status !== s.status ? `status ${s.status} -> ${status}` : null); return { ok: true };
});
R('POST', '/api/students/:id/assign', 'students.manage', ({ user, params, body }) => {
  const s = studentFor(user, params.id), arm = I(body, 'class_arm_id', 1, 1e9);
  tx(() => assign(s.id, arm, user)); audit(user, 'assign_class', 'student', s.id, `arm ${arm}`); return { ok: true };
});
R('POST', '/api/students/:id/parents', 'parents.manage', ({ user, params, body }) => {
  const s = studentFor(user, params.id), name = S(body, 'name', { min: 2 }), phone = S(body, 'phone', { opt: true, max: 30 }), email = EM(body, 'email', true), rel = E(body, 'relationship', ['Father', 'Mother', 'Guardian']);
  let temp = null;
  tx(() => {
    let p = email && get('SELECT * FROM parents WHERE email=?', email);
    if (!p) {
      let uid = null;
      if (body.create_login) {
        if (!email) bad('An email address is needed to create a parent login.');
        if (get('SELECT 1 FROM users WHERE email=?', email)) bad('A user with that email already exists.', 409);
        temp = A.tempPassword(); uid = Number(run("INSERT INTO users(email,name,role,password_hash,must_change,created_at) VALUES(?,?,'parent',?,1,?)", email, name, A.hash(temp), Date.now()).lastInsertRowid);
      }
      p = { id: Number(run('INSERT INTO parents(user_id,name,phone,email) VALUES(?,?,?,?)', uid, name, phone, email).lastInsertRowid) };
    }
    if (get('SELECT 1 FROM parent_students WHERE parent_id=? AND student_id=?', p.id, s.id)) bad('This parent is already linked to the student.', 409);
    run('INSERT INTO parent_students VALUES(?,?,?)', p.id, s.id, rel);
  });
  audit(user, 'link_parent', 'student', s.id, name); return { ok: true, temp_password: temp };
});

// ---------- admissions (Phase 2) ----------
const FLOW = { Submitted: ['Under Review', 'Rejected'], 'Under Review': ['Interview Scheduled', 'Examination Pending', 'Approved', 'Rejected', 'Waitlisted'], 'Interview Scheduled': ['Examination Pending', 'Approved', 'Rejected', 'Waitlisted'], 'Examination Pending': ['Interview Scheduled', 'Approved', 'Rejected', 'Waitlisted'], Waitlisted: ['Approved', 'Rejected'], Approved: ['Accepted', 'Rejected'], Accepted: [], Rejected: [], Enrolled: [] };
R('POST', '/api/apply', null, ({ body, ip }) => {
  rate(ip, 'apply', 10, 3600e3);
  const lvl = I(body, 'level_id', 1, 1e9);
  if (!get('SELECT 1 FROM levels WHERE id=? AND active=1', lvl)) bad('Choose a valid class to apply for.');
  const f = { first_name: S(body, 'first_name', { max: 60 }), last_name: S(body, 'last_name', { max: 60 }), gender: E(body, 'gender', ['Male', 'Female'], true), dob: D(body, 'dob'), parent_name: S(body, 'parent_name', { min: 2 }), parent_phone: S(body, 'parent_phone', { min: 7, max: 20 }), parent_email: EM(body, 'parent_email', true), prev: S(body, 'previous_school', { opt: true, max: 120 }) };
  const y = new Date().getFullYear(), ref = `APP-${y}-${String(next('app:' + y)).padStart(4, '0')}`;
  run('INSERT INTO admissions(ref,first_name,last_name,gender,dob,parent_name,parent_phone,parent_email,level_id,previous_school,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', ref, f.first_name, f.last_name, f.gender, f.dob, f.parent_name, f.parent_phone, f.parent_email, lvl, f.prev, Date.now());
  audit(null, 'apply', 'admission', ref); return { ref };
});
R('GET', '/api/admissions', 'admissions.manage', () => ({ admissions: all('SELECT a.*,l.name AS level_name FROM admissions a LEFT JOIN levels l ON l.id=a.level_id ORDER BY a.id DESC').map(a => ({ ...a, next: FLOW[a.status] || [] })) }));
R('PUT', '/api/admissions/:id/status', 'admissions.manage', ({ user, params, body }) => {
  const a = get('SELECT * FROM admissions WHERE id=?', +params.id); if (!a) bad('Application not found.', 404);
  const to = S(body, 'status'); if (!(FLOW[a.status] || []).includes(to)) bad(`An application cannot move from ${a.status} to ${to}.`, 409);
  run('UPDATE admissions SET status=?,notes=? WHERE id=?', to, S(body, 'notes', { opt: true, max: 500 }) ?? a.notes, a.id); audit(user, 'status', 'admission', a.ref, `${a.status} -> ${to}`); return { ok: true };
});
R('POST', '/api/admissions/:id/enroll', 'admissions.manage', ({ user, params, body }) => {
  const a = get('SELECT * FROM admissions WHERE id=?', +params.id); if (!a) bad('Application not found.', 404);
  if (a.status !== 'Accepted') bad('Only an accepted application can be enrolled.', 409);
  const arm = I(body, 'class_arm_id', 1, 1e9);
  const sid = tx(() => {
    const no = studentNo(), id = Number(run('INSERT INTO students(student_no,admission_no,first_name,last_name,gender,dob,admitted_on,created_at) VALUES(?,?,?,?,?,?,?,?)', no, a.ref, a.first_name, a.last_name, a.gender, a.dob, new Date().toISOString().slice(0, 10), Date.now()).lastInsertRowid);
    assign(id, arm, user);
    let p = a.parent_email && get('SELECT * FROM parents WHERE email=?', a.parent_email);
    if (!p) p = { id: Number(run('INSERT INTO parents(name,phone,email) VALUES(?,?,?)', a.parent_name, a.parent_phone, a.parent_email).lastInsertRowid) };
    run('INSERT INTO parent_students VALUES(?,?,?)', p.id, id, 'Guardian');
    run("UPDATE admissions SET status='Enrolled',student_id=? WHERE id=?", id, a.id); return id;
  });
  audit(user, 'enroll', 'admission', a.ref, `student ${sid}`); return { student_id: sid };
});

require('./phase3')({ R, bad, S, D, I, E, audit, settings, studentFor, scope, assign });
require('./phase4')({ R, bad, S, D, I, E, audit, settings, studentFor });
module.exports = { handle, audit, settings };
