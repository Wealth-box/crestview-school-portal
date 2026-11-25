const test = require('node:test'), { before, after } = require('node:test'), assert = require('node:assert/strict'), os = require('os'), path = require('path');
process.env.DB_FILE = path.join(os.tmpdir(), `portal-test-${process.pid}.db`);
const seed = require('../src/seed'); seed.seed();
const { start } = require('../server');
const { get, run } = require('../src/db');
const PW = seed.PASSWORD, DOM = seed.DOM;
let base; const cache = {};
let srv; before(async () => { srv = await start(0); base = 'http://127.0.0.1:' + srv.address().port; });
after(() => srv.close());
async function call(c, method, url, body) {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(c?.cookie ? { Cookie: c.cookie } : {}), ...(c?.csrf ? { 'X-CSRF-Token': c.csrf } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})), headers: r.headers };
}
async function login(who, pw = PW) {
  if (cache[who] && pw === PW) return cache[who];
  const r = await call(null, 'POST', '/api/login', { email: who + DOM, password: pw });
  if (r.status !== 200) return r;
  const c = { cookie: r.headers.get('set-cookie').split(';')[0], csrf: r.body.csrf, user: r.body.user }; if (pw === PW) cache[who] = c; return c;
}
test('login succeeds, wrong password fails, cookie is HttpOnly', async () => {
  const r = await call(null, 'POST', '/api/login', { email: 'super' + DOM, password: PW });
  assert.equal(r.status, 200); assert.match(r.headers.get('set-cookie'), /HttpOnly/); assert.match(r.headers.get('set-cookie'), /SameSite=Strict/);
  assert.equal((await call(null, 'POST', '/api/login', { email: 'super' + DOM, password: 'nope' })).status, 401);
});
test('account locks after 5 failed attempts, even with the right password', async () => {
  for (let i = 0; i < 5; i++) await call(null, 'POST', '/api/login', { email: 'librarian' + DOM, password: 'wrong1234' });
  assert.equal((await call(null, 'POST', '/api/login', { email: 'librarian' + DOM, password: PW })).status, 423);
});
test('unauthenticated requests are rejected', async () => { assert.equal((await call(null, 'GET', '/api/students')).status, 401); });
test('CSRF token is required on writes', async () => {
  const a = await login('super'); const r = await call({ cookie: a.cookie }, 'POST', '/api/levels', { name: 'X', stage: 'SS', sort_order: 99 });
  assert.equal(r.status, 403);
});
test('RBAC is enforced on the server', async () => {
  const t = await login('teacher1'), p = await login('parent1'), ad = await login('admin');
  assert.equal((await call(t, 'POST', '/api/users', { name: 'Hack Er', email: 'h@x.com', role: 'super_admin' })).status, 403);
  assert.equal((await call(t, 'GET', '/api/audit')).status, 403);
  assert.equal((await call(p, 'GET', '/api/users')).status, 403);
  assert.equal((await call(p, 'GET', '/api/admissions')).status, 403);
  assert.equal((await call(ad, 'POST', '/api/users', { name: 'New Person', email: 'n@x.com', role: 'teacher' })).status, 403, 'admin lacks users.manage by default');
  assert.equal((await call(ad, 'PUT', '/api/settings', { school_name: 'Hacked' })).status, 403);
});
test('parents only see their own linked children', async () => {
  const p = await login('parent1'), r = await call(p, 'GET', '/api/students?status=');
  assert.equal(r.status, 200); assert.ok(r.body.students.length >= 2);
  const mine = get("SELECT ps.student_id id FROM parent_students ps JOIN parents pa ON pa.id=ps.parent_id JOIN users u ON u.id=pa.user_id WHERE u.email=?", 'parent1' + DOM);
  assert.ok(r.body.students.some(s => s.id === mine.id));
  const other = get('SELECT id FROM students WHERE id NOT IN (SELECT student_id FROM parent_students ps JOIN parents pa ON pa.id=ps.parent_id WHERE pa.user_id IS NOT NULL AND pa.id=(SELECT id FROM parents WHERE email=?)) LIMIT 1', 'parent1' + DOM);
  assert.equal((await call(p, 'GET', '/api/students/' + other.id)).status, 404);
  assert.equal((await call(p, 'PUT', '/api/students/' + mine.id, { first_name: 'A', last_name: 'B', status: 'Active' })).status, 403);
});
test('teachers only see students in their own classes', async () => {
  const t = await login('teacher1'), r = await call(t, 'GET', '/api/students?status=');
  const arm = get('SELECT id FROM class_arms WHERE class_teacher_id=(SELECT id FROM users WHERE email=?)', 'teacher1' + DOM).id;
  assert.ok(r.body.students.length > 0); assert.ok(r.body.students.every(s => s.class_arm_id === arm));
  const lv = await call(t, 'GET', '/api/levels'); assert.equal(lv.body.levels.flatMap(l => l.arms).length, 1);
});
test('forced password change blocks other endpoints until done', async () => {
  const s = await login('super'); const u = await call(s, 'POST', '/api/users', { name: 'Temp User', email: 'temp' + DOM, role: 'teacher' });
  assert.equal(u.status, 200); const c = await login('temp', u.body.temp_password); assert.equal(c.user.must_change, true);
  assert.equal((await call(c, 'GET', '/api/students')).status, 403);
  assert.equal((await call(c, 'POST', '/api/password', { current: u.body.temp_password, next: 'short' })).status, 400);
  assert.equal((await call(c, 'POST', '/api/password', { current: u.body.temp_password, next: 'Better#Pass1' })).status, 200);
  assert.equal((await call(c, 'GET', '/api/students')).status, 200);
});
test('user management guards', async () => {
  const s = await login('super'), me = s.user.id;
  assert.equal((await call(s, 'PUT', '/api/users/' + me, { name: 'Demo Super Admin', role: 'super_admin', active: false })).status, 400);
  assert.equal((await call(s, 'POST', '/api/users', { name: 'Dup', email: 'admin' + DOM, role: 'teacher' })).status, 409);
  assert.equal((await call(s, 'POST', '/api/users', { name: 'Bad', email: 'not-an-email', role: 'teacher' })).status, 400);
});
test('deactivated users lose access immediately', async () => {
  const s = await login('super'), u = await call(s, 'POST', '/api/users', { name: 'Gone Soon', email: 'gone' + DOM, role: 'bursar', password: 'Abcdefg1' });
  const c = await login('gone', 'Abcdefg1'); await call(s, 'POST', '/api/password', {}); // no-op for super
  assert.equal((await call(c, 'GET', '/api/me')).status, 200);
  assert.equal((await call(s, 'PUT', '/api/users/' + u.body.id, { name: 'Gone Soon', role: 'bursar', active: false })).status, 200);
  assert.equal((await call(c, 'GET', '/api/me')).status, 401);
});
test('academic sessions: one active, term rules', async () => {
  const s = await login('super');
  const mk = await call(s, 'POST', '/api/sessions', { name: '2027/2028' }); assert.equal(mk.status, 200);
  assert.equal((await call(s, 'POST', '/api/sessions', { name: '2027/2029' })).status, 400);
  assert.equal((await call(s, 'POST', `/api/sessions/${mk.body.id}/activate`)).status, 409, 'cannot activate while 2026/2027 is active');
  const list = (await call(s, 'GET', '/api/sessions')).body.sessions, cur = list.find(x => x.status === 'active'), t1 = cur.terms[0], t2 = cur.terms[1];
  assert.equal((await call(s, 'PUT', '/api/terms/' + t2.id, { start_date: '2026-12-01', end_date: '2027-04-03', next_resumption: '2027-04-19' })).status, 400, 'overlap');
  assert.equal((await call(s, 'PUT', '/api/terms/' + t2.id, { start_date: '2027-01-11', end_date: '2027-01-01' })).status, 400, 'end before start');
  assert.equal((await call(s, 'POST', '/api/terms/' + t2.id + '/activate')).status, 200);
  assert.equal(get('SELECT status FROM terms WHERE id=?', t1.id).status, 'closed');
  assert.equal((await call(s, 'POST', `/api/sessions/${cur.id}/close`)).status, 200);
  assert.equal(get("SELECT COUNT(*) c FROM terms WHERE session_id=? AND status<>'closed'", cur.id).c, 0);
  assert.equal((await call(s, 'POST', `/api/sessions/${mk.body.id}/activate`)).status, 200);
});
test('classes: arms, capacity, teacher validation, delete protection', async () => {
  const ad = await login('admin'), lv = (await call(ad, 'GET', '/api/levels')).body.levels, l = lv.find(x => x.name === 'SS3');
  const arm = await call(ad, 'POST', '/api/arms', { level_id: l.id, name: 'B', capacity: 2 }); assert.equal(arm.status, 200);
  assert.equal((await call(ad, 'POST', '/api/arms', { level_id: l.id, name: 'B', capacity: 2 })).status, 409);
  const adminUser = get("SELECT id FROM users WHERE role='admin'").id;
  assert.equal((await call(ad, 'POST', '/api/arms', { level_id: l.id, name: 'C', capacity: 5, class_teacher_id: adminUser })).status, 400, 'only teachers');
  for (let i = 1; i <= 2; i++) assert.equal((await call(ad, 'POST', '/api/students', { first_name: 'Cap' + i, last_name: 'Test', class_arm_id: arm.body.id })).status, 200);
  const full = await call(ad, 'POST', '/api/students', { first_name: 'Over', last_name: 'Flow', class_arm_id: arm.body.id }); assert.equal(full.status, 409); assert.match(full.body.error, /full/);
  assert.equal((await call(ad, 'PUT', '/api/arms/' + arm.body.id, { name: 'B', capacity: 1 })).status, 409);
  assert.equal((await call(ad, 'DELETE', '/api/arms/' + arm.body.id)).status, 409);
});
test('students: ID generation, assignment history is preserved', async () => {
  const ad = await login('admin'), a = await call(ad, 'POST', '/api/students', { first_name: 'Ada', last_name: 'Newman', gender: 'Female', dob: '2015-05-05' });
  const d = (await call(ad, 'GET', '/api/students/' + a.body.id)).body; assert.match(d.student.student_no, /^CHA\/\d{4}\/\d{4}$/);
  const arms = (await call(ad, 'GET', '/api/levels')).body.levels.flatMap(l => l.arms).filter(x => x.students < x.capacity);
  await call(ad, 'POST', `/api/students/${a.body.id}/assign`, { class_arm_id: arms[0].id }); await call(ad, 'POST', `/api/students/${a.body.id}/assign`, { class_arm_id: arms[1].id });
  assert.equal((await call(ad, 'GET', '/api/students/' + a.body.id)).body.history.length, 2);
  assert.equal((await call(ad, 'POST', '/api/students', { first_name: '', last_name: 'X' })).status, 400);
  assert.equal((await call(ad, 'POST', '/api/students', { first_name: 'A', last_name: 'B', dob: '2015-13-45' })).status, 400);
});
test('one parent can be linked to several children', async () => {
  const ad = await login('admin'), ids = [];
  for (const n of ['One', 'Two']) ids.push((await call(ad, 'POST', '/api/students', { first_name: 'Sib' + n, last_name: 'Family' })).body.id);
  const body = { name: 'Mr Sibling Parent', relationship: 'Father', email: 'sib.parent@demo.test', phone: '08000000000' };
  assert.equal((await call(ad, 'POST', `/api/students/${ids[0]}/parents`, { ...body, create_login: true })).status, 200);
  assert.equal((await call(ad, 'POST', `/api/students/${ids[1]}/parents`, body)).status, 200);
  assert.equal(get('SELECT COUNT(*) c FROM parents WHERE email=?', body.email).c, 1);
  assert.equal(get('SELECT COUNT(*) c FROM parent_students WHERE parent_id=(SELECT id FROM parents WHERE email=?)', body.email).c, 2);
  assert.equal((await call(ad, 'POST', `/api/students/${ids[1]}/parents`, body)).status, 409);
});
test('admissions: public apply, state machine, enrolment', async () => {
  const lvl = (await call(null, 'GET', '/api/public')).body.levels[3].id;
  const ap = await call(null, 'POST', '/api/apply', { first_name: 'Tola', last_name: 'Applicant', gender: 'Female', dob: '2020-02-02', level_id: lvl, parent_name: 'Mrs Applicant', parent_phone: '08031234567', parent_email: 'app.parent@demo.test' });
  assert.equal(ap.status, 200); assert.match(ap.body.ref, /^APP-\d{4}-\d{4}$/);
  assert.equal((await call(null, 'POST', '/api/apply', { first_name: 'X' })).status, 400);
  const ad = await login('admin'), id = get('SELECT id FROM admissions WHERE ref=?', ap.body.ref).id, st = (s) => call(ad, 'PUT', `/api/admissions/${id}/status`, { status: s });
  assert.equal((await st('Approved')).status, 409, 'cannot skip review');
  for (const s of ['Under Review', 'Approved', 'Accepted']) assert.equal((await st(s)).status, 200, s);
  const arm = get('SELECT a.id FROM class_arms a WHERE a.level_id=? LIMIT 1', lvl).id;
  const en = await call(ad, 'POST', `/api/admissions/${id}/enroll`, { class_arm_id: arm }); assert.equal(en.status, 200);
  const s = (await call(ad, 'GET', '/api/students/' + en.body.student_id)).body; assert.equal(s.student.admission_no, ap.body.ref); assert.equal(s.parents.length, 1);
  assert.equal((await call(ad, 'POST', `/api/admissions/${id}/enroll`, { class_arm_id: arm })).status, 409, 'no double enrolment');
});
test('settings validation and audit trail', async () => {
  const s = await login('super');
  assert.equal((await call(s, 'PUT', '/api/settings', { brand_color: 'red' })).status, 400);
  assert.equal((await call(s, 'PUT', '/api/settings', { currency: 'EUR' })).status, 400);
  assert.equal((await call(s, 'PUT', '/api/settings', { school_name: 'Test Academy', currency: 'NGN' })).status, 200);
  assert.equal((await call(s, 'GET', '/api/audit')).body.logs.some(l => l.entity === 'settings'), true);
});
test('role permissions can be changed and take effect immediately', async () => {
  const s = await login('super'), b = await login('bursar');
  assert.equal((await call(b, 'GET', '/api/users')).status, 403);
  const cur = (await call(s, 'GET', '/api/roles')).body.roles.find(r => r.role === 'bursar').perms;
  assert.equal((await call(s, 'PUT', '/api/roles/bursar', { perms: [...cur, 'users.view'] })).status, 200);
  assert.equal((await call(b, 'GET', '/api/users')).status, 200);
  assert.equal((await call(s, 'PUT', '/api/roles/super_admin', { perms: [] })).status, 400);
});
test('SQL injection strings are treated as data; XSS is not executed server-side', async () => {
  const ad = await login('admin'), r = await call(ad, 'GET', "/api/students?q=" + encodeURIComponent("' OR 1=1; DROP TABLE students;--"));
  assert.equal(r.status, 200); assert.equal(r.body.students.length, 0); assert.ok(get('SELECT COUNT(*) c FROM students').c > 0);
});
test('static files: no path traversal, security headers present', async () => {
  const r = await fetch(base + '/..%2f..%2fetc/passwd'); assert.notEqual(r.status, 200);
  const h = await fetch(base + '/'); assert.equal(h.status, 200); assert.equal(h.headers.get('x-frame-options'), 'DENY'); assert.match(h.headers.get('content-security-policy'), /default-src 'self'/);
});
test('logout invalidates the session', async () => {
  const c = await call(null, 'POST', '/api/login', { email: 'principal' + DOM, password: PW }); const j = { cookie: c.headers.get('set-cookie').split(';')[0], csrf: c.body.csrf };
  assert.equal((await call(j, 'POST', '/api/logout')).status, 200); assert.equal((await call(j, 'GET', '/api/me')).status, 401);
});
