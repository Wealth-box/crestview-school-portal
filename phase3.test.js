const test = require('node:test'), { before, after } = require('node:test'), assert = require('node:assert/strict'), os = require('os'), path = require('path');
process.env.DB_FILE = path.join(os.tmpdir(), `portal-p3-${process.pid}.db`);
const seed = require('../src/seed'); seed.seed();
const { start } = require('../server'); const { get, all } = require('../src/db');
const PW = seed.PASSWORD, DOM = seed.DOM; let base, srv; const cache = {};
before(async () => { srv = await start(0); base = 'http://127.0.0.1:' + srv.address().port; }); after(() => srv.close());
async function call(c, method, url, body) { const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(c?.cookie ? { Cookie: c.cookie } : {}), ...(c?.csrf ? { 'X-CSRF-Token': c.csrf } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; }
async function login(who) { if (cache[who]) return cache[who]; const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: who + DOM, password: PW }) }); const b = await r.json(); return cache[who] = { cookie: r.headers.get('set-cookie').split(';')[0], csrf: b.csrf }; }
const who = userId => get('SELECT email FROM users WHERE id=?', userId).email.replace(DOM, '');
const armIds = all('SELECT a.id FROM class_arms a JOIN levels l ON l.id=a.level_id ORDER BY l.sort_order,a.name').map(a => a.id);
const rowsFor = (arm, val) => all("SELECT id FROM students WHERE class_arm_id=? AND status='Active'", arm).map(s => ({ student_id: s.id, scores: { CA1: val, CA2: val, ASG: val, EXM: val * 5 } }));
const classTeacher = arm => login(who(get('SELECT class_teacher_id id FROM class_arms WHERE id=?', arm).id));
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });

test('seed: demo academics loaded', () => { assert.ok(get('SELECT COUNT(*) c FROM subjects').c >= 10); assert.equal(get('SELECT SUM(max_score) s FROM assessment_components').s, 100); });
test('assessment setup validation', async () => {
  const s = await login('super'), comps = (await call(s, 'GET', '/api/assessment')).body.components;
  assert.equal((await call(s, 'PUT', '/api/assessment/components', { components: comps.map(c => c.code === 'EXM' ? { ...c, max_score: 60 } : c) })).status, 400, 'must total 100');
  assert.equal((await call(s, 'PUT', '/api/assessment/components', { components: comps })).status, 409, 'blocked while results await approval');
  const overlap = [{ min_score: 0, label: 'F', remark: '' }, { min_score: 50, label: 'P', remark: '' }, { min_score: 50, label: 'Q', remark: '' }];
  assert.equal((await call(s, 'PUT', '/api/assessment/bands', { bands: overlap })).status, 400, 'overlap');
  assert.equal((await call(s, 'PUT', '/api/assessment/bands', { bands: [{ min_score: 10, label: 'F', remark: '' }, { min_score: 50, label: 'P', remark: '' }] })).status, 400, 'gap below lowest band');
  assert.equal((await call(await login('teacher1'), 'PUT', '/api/assessment/bands', { bands: overlap })).status, 403);
});
test('subjects: unique codes, teacher-role rule', async () => {
  const s = await login('super');
  assert.equal((await call(s, 'POST', '/api/subjects', { code: 'ENG', name: 'English 2', category: 'Core' })).status, 409);
  const sub = await call(s, 'POST', '/api/subjects', { code: 'ART', name: 'Fine Art', category: 'Elective' }); assert.equal(sub.status, 200);
  const items = (await call(s, 'GET', `/api/arms/${armIds[10]}/subjects`)).body.items;
  assert.equal((await call(s, 'PUT', `/api/arms/${armIds[10]}/subjects`, { items: [...items, { subject_id: sub.body.id, teacher_id: get("SELECT id FROM users WHERE role='admin'").id }] })).status, 400);
  assert.equal((await call(s, 'PUT', `/api/arms/${armIds[10]}/subjects`, { items: [...items, { subject_id: sub.body.id, teacher_id: null }] })).status, 200);
});
test('score entry: assignment scope, validation, lock workflow', async () => {
  const arm = armIds[2], x = get('SELECT * FROM arm_subjects WHERE class_arm_id=? ORDER BY subject_id LIMIT 1', arm), t = await login(who(x.teacher_id));
  const o = await login(who(get("SELECT id FROM users WHERE role='teacher' AND id<>? ORDER BY id", x.teacher_id).id));
  assert.equal((await call(o, 'PUT', '/api/scores', { arm, subject: x.subject_id, rows: rowsFor(arm, 5) })).status, 403, 'unassigned teacher');
  assert.equal((await call(t, 'PUT', '/api/scores', { arm, subject: x.subject_id, rows: rowsFor(arm, 12) })).status, 400, 'above max');
  const r1 = rowsFor(arm, 5); r1[0].scores.CA1 = 4.55; assert.equal((await call(t, 'PUT', '/api/scores', { arm, subject: x.subject_id, rows: r1 })).status, 400, 'decimals');
  assert.equal((await call(t, 'PUT', '/api/scores', { arm, subject: x.subject_id, rows: rowsFor(arm, 8) })).status, 200);
  const ct = await classTeacher(arm), ad = await login('admin'), pr = await login('principal'), st = (c, action) => call(c, 'POST', '/api/results/status', { arm, term: 4, action });
  assert.equal((await st(ct, 'submit')).status, 200);
  assert.equal((await call(t, 'PUT', '/api/scores', { arm, subject: x.subject_id, rows: rowsFor(arm, 9) })).status, 409, 'locked after submit');
  assert.equal((await st(ct, 'approve')).status, 403, 'teacher cannot approve');
  assert.equal((await st(ad, 'publish')).status, 409, 'cannot skip approval');
  assert.equal((await st(pr, 'approve')).status, 200); assert.equal((await st(ad, 'publish')).status, 200); assert.equal((await st(ad, 'return')).status, 200);
  assert.equal((await call(t, 'PUT', '/api/scores', { arm, subject: x.subject_id, rows: rowsFor(arm, 9) })).status, 200, 'editable after return');
});
test('submit is blocked while scores are missing', async () => {
  const arm = armIds[3], r = await call(await classTeacher(arm), 'POST', '/api/results/status', { arm, term: 4, action: 'submit' });
  assert.equal(r.status, 409); assert.match(r.body.error, /missing/);
});
test('results math: totals, grades and positions are consistent', async () => {
  const d = (await call(await login('principal'), 'GET', `/api/results?arm=${armIds[0]}&term=4`)).body;
  for (const s of d.students) { const sum = d.subjects.reduce((a, j) => a + s.scores[j.id].total, 0); assert.equal(Math.round(sum * 10) / 10, s.total); for (const j of d.subjects) { const c = s.scores[j.id]; assert.equal(c.grade, d.bands.find(b => c.total >= b.min_score).label); } }
  const ranked = d.students.filter(s => s.position).sort((a, b) => a.position - b.position); for (let i = 1; i < ranked.length; i++) assert.ok(ranked[i - 1].average >= ranked[i].average);
  assert.equal(ranked[0].position, 1);
});
test('published results keep their grading snapshot when bands change later', async () => {
  const s = await login('super'), p = await login('parent1'), sid = get('SELECT id FROM students WHERE class_arm_id=? ORDER BY id LIMIT 1', armIds[0]).id;
  const before = (await call(p, 'GET', `/api/report/${sid}`)).body; assert.equal(before.published, true);
  assert.equal((await call(s, 'PUT', '/api/assessment/bands', { bands: [{ min_score: 99, label: 'X1', remark: 'x' }, { min_score: 0, label: 'Z9', remark: 'z' }] })).status, 200);
  const after = (await call(p, 'GET', `/api/report/${sid}`)).body; assert.deepEqual(after.subjects.map(x => x.grade), before.subjects.map(x => x.grade));
  assert.ok((await call(await login('principal'), 'GET', `/api/results?arm=${armIds[1]}&term=4`)).body.bands.some(b => b.label === 'X1'), 'unpublished results use live bands');
  await call(s, 'PUT', '/api/assessment/bands', { bands: before.bands });
});
test('report cards: parents see only published results for their own children', async () => {
  const p = await login('parent1'), kids = (await call(p, 'GET', '/api/students?status=')).body.students;
  const pub = kids.find(k => k.class_arm_id === armIds[0]), unpub = kids.find(k => k.class_arm_id !== armIds[0]);
  assert.equal((await call(p, 'GET', `/api/report/${pub.id}`)).status, 200);
  const u = await call(p, 'GET', `/api/report/${unpub.id}`); assert.equal(u.status, 403); assert.match(u.body.error, /not been published/);
  const stranger = get('SELECT id FROM students WHERE id<>? AND class_arm_id=? LIMIT 1', pub.id, armIds[0]).id;
  assert.equal((await call(p, 'GET', `/api/report/${stranger}`)).status, 404);
  assert.equal((await call(p, 'PUT', '/api/remarks', { student_id: pub.id, principal_remark: 'hi' })).status, 403);
});
test('attendance: scoping, no duplicates, past-date rules, audit', async () => {
  const arm = armIds[0], t1 = await login('teacher1'), t2 = await login('teacher2'), ad = await login('admin'), p = await login('parent1');
  const ids = all("SELECT id FROM students WHERE class_arm_id=? AND status='Active'", arm).map(s => s.id), rec = st => ids.map(id => ({ student_id: id, status: st }));
  assert.equal((await call(t2, 'POST', '/api/attendance', { class_arm_id: arm, date: today, records: rec('Present') })).status, 403, 'not their class');
  assert.equal((await call(p, 'GET', `/api/attendance?arm=${arm}&date=${today}`)).status, 403);
  assert.equal((await call(t1, 'POST', '/api/attendance', { class_arm_id: arm, date: today, records: rec('Present') })).status, 200);
  const again = await call(t1, 'POST', '/api/attendance', { class_arm_id: arm, date: today, records: rec('Present') }); assert.deepEqual([again.body.added, again.body.changed], [0, 0]);
  assert.equal(get('SELECT COUNT(*) c FROM attendance WHERE student_id=? AND date=?', ids[0], today).c, 1);
  assert.equal((await call(t1, 'POST', '/api/attendance', { class_arm_id: arm, date: today, records: rec('Late') })).body.changed, ids.length);
  assert.equal((await call(t1, 'POST', '/api/attendance', { class_arm_id: arm, date: today, records: [{ student_id: ids[0], status: 'Holiday' }] })).status, 400);
  assert.equal((await call(t1, 'POST', '/api/attendance', { class_arm_id: arm, date: '2999-01-01', records: rec('Present') })).status, 400, 'future');
  const past = get('SELECT date FROM attendance WHERE class_arm_id=? AND date<? ORDER BY date DESC LIMIT 1', arm, today).date;
  assert.equal((await call(t1, 'POST', '/api/attendance', { class_arm_id: arm, date: past, records: rec('Absent') })).status, 403, 'teacher cannot edit past');
  const n = get("SELECT COUNT(*) c FROM audit_logs WHERE action='edit_attendance'").c;
  assert.equal((await call(ad, 'POST', '/api/attendance', { class_arm_id: arm, date: past, records: rec('Excused') })).status, 200);
  assert.ok(get("SELECT COUNT(*) c FROM audit_logs WHERE action='edit_attendance'").c > n, 'edits are audited');
  const g = (await call(t1, 'GET', `/api/attendance?arm=${arm}&date=${today}`)).body; assert.equal(g.editable, true); assert.ok(g.students.every(s => s.status === 'Late'));
  const sum = await call(p, 'GET', `/api/students/${ids[0]}/attendance`); assert.equal(sum.status, 200); assert.ok(sum.body.days > 0);
});
test('remarks: class teacher cannot write the principal remark', async () => {
  const arm = armIds[2], ct = await classTeacher(arm), sid = get('SELECT id FROM students WHERE class_arm_id=? LIMIT 1', arm).id;
  assert.equal((await call(ct, 'PUT', '/api/remarks', { student_id: sid, teacher_remark: 'Good progress.' })).status, 200);
  assert.equal((await call(ct, 'PUT', '/api/remarks', { student_id: sid, principal_remark: 'Self-approved' })).status, 403);
  assert.equal((await call(await login('principal'), 'PUT', '/api/remarks', { student_id: sid, principal_remark: 'Well done.' })).status, 200);
});
test('removing a subject that has recorded scores is refused', async () => {
  const s = await login('super'), arm = armIds[2], items = (await call(s, 'GET', `/api/arms/${arm}/subjects`)).body.items;
  assert.equal((await call(s, 'PUT', `/api/arms/${arm}/subjects`, { items: items.slice(1) })).status, 409);
});
