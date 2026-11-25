const test = require('node:test'), { before, after } = require('node:test'), assert = require('node:assert/strict'), os = require('os'), path = require('path');
process.env.DB_FILE = path.join(os.tmpdir(), `portal-p3b-${process.pid}.db`);
const seed = require('../src/seed'); seed.seed();
const { start } = require('../server'); const { get, all, run } = require('../src/db');
const PW = seed.PASSWORD, DOM = seed.DOM; let base, srv; const cache = {};
before(async () => { srv = await start(0); base = 'http://127.0.0.1:' + srv.address().port; }); after(() => srv.close());
async function call(c, method, url, body) { const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(c?.cookie ? { Cookie: c.cookie } : {}), ...(c?.csrf ? { 'X-CSRF-Token': c.csrf } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; }
async function login(who) { if (cache[who]) return cache[who]; const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: who + DOM, password: PW }) }); const b = await r.json(); return cache[who] = { cookie: r.headers.get('set-cookie').split(';')[0], csrf: b.csrf }; }
const who = id => get('SELECT email FROM users WHERE id=?', id).email.replace(DOM, '');
const arms = all('SELECT a.id,l.name lname,a.name FROM class_arms a JOIN levels l ON l.id=a.level_id ORDER BY l.sort_order,a.name');
const lessonP = all("SELECT id FROM periods WHERE kind='lesson' ORDER BY sort").map(p => p.id), breakP = get("SELECT id FROM periods WHERE kind='break'").id;

test('timetable: clashes are blocked, lessons only, subject must belong to class', async () => {
  const ad = await login('admin'); run('DELETE FROM timetable_slots');
  const x = get('SELECT * FROM arm_subjects WHERE class_arm_id=? AND teacher_id IS NOT NULL LIMIT 1', arms[0].id);
  const put = (arm, subj, day, pid, room) => call(ad, 'PUT', '/api/timetable/slot', { class_arm_id: arm, day, period_id: pid, subject_id: subj, room });
  assert.equal((await put(arms[0].id, x.subject_id, 1, lessonP[0])).status, 200);
  const clash = get('SELECT y.* FROM arm_subjects y WHERE y.teacher_id=? AND y.class_arm_id<>? LIMIT 1', x.teacher_id, arms[0].id);
  assert.ok(clash, 'seed gives the same teacher a second class');
  const r = await put(clash.class_arm_id, clash.subject_id, 1, lessonP[0]); assert.equal(r.status, 409); assert.match(r.body.error, /Teacher clash/);
  assert.equal((await put(arms[0].id, x.subject_id, 2, lessonP[1], 'Lab 1')).status, 200);
  const other = get('SELECT * FROM arm_subjects WHERE class_arm_id=? LIMIT 1', arms[1].id), rc = await put(arms[1].id, other.subject_id, 2, lessonP[1], 'Lab 1'); assert.equal(rc.status, 409); assert.match(rc.body.error, /Room clash/);
  assert.equal((await put(arms[0].id, x.subject_id, 1, breakP)).status, 400, 'not in a break');
  assert.equal((await put(arms[0].id, get('SELECT id FROM subjects WHERE code=?', 'BIO').id, 3, lessonP[0])).status, 400, 'subject not taught');
  assert.equal((await put(arms[0].id, null, 2, lessonP[1])).status, 200, 'clearing a slot');
});
test('timetable access: parents see only their child class; teachers cannot edit', async () => {
  const p = await login('parent1'), t = await login('teacher1');
  assert.equal((await call(p, 'GET', `/api/timetable?arm=${arms[0].id}`)).status, 200);
  assert.equal((await call(p, 'GET', `/api/timetable?arm=${arms[4].id}`)).status, 403);
  assert.equal((await call(p, 'GET', '/api/timetable?arm=mine')).status, 403);
  const mine = await call(t, 'GET', '/api/timetable?arm=mine'); assert.equal(mine.status, 200); assert.ok(mine.body.slots.length > 0);
  assert.equal((await call(t, 'PUT', '/api/timetable/slot', { class_arm_id: arms[0].id, day: 1, period_id: lessonP[0], subject_id: null })).status, 403);
});
test('assignments: create rules, student submit, late flag, grading rules, scoping', async () => {
  const x = get('SELECT * FROM arm_subjects WHERE class_arm_id=? ORDER BY subject_id LIMIT 1', arms[0].id), t = await login(who(x.teacher_id)), s = await login('student1'), p = await login('parent1'), ad = await login('admin');
  const other = await login(who(get("SELECT id FROM users WHERE role='teacher' AND id<>? ORDER BY id", x.teacher_id).id)), future = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  const body = { class_arm_id: arms[0].id, subject_id: x.subject_id, title: 'Count to 20', instructions: 'Write 1 to 20', due_date: future, max_score: 10 };
  assert.equal((await call(other, 'POST', '/api/assignments', body)).status, 403, 'not their subject');
  assert.equal((await call(t, 'POST', '/api/assignments', { ...body, due_date: '2020-01-01' })).status, 400, 'past due');
  assert.equal((await call(s, 'POST', '/api/assignments', body)).status, 403, 'students cannot create');
  const mk = await call(t, 'POST', '/api/assignments', body); assert.equal(mk.status, 200); const id = mk.body.id;
  assert.equal((await call(s, 'POST', `/api/assignments/${id}/submit`, { text: '' })).status, 400);
  const sub = await call(s, 'POST', `/api/assignments/${id}/submit`, { text: '1 2 3 ...' }); assert.equal(sub.status, 200); assert.equal(sub.body.late, false);
  assert.equal((await call(s, 'POST', `/api/assignments/${id}/submit`, { text: 'updated' })).status, 200, 'can edit before grading');
  const kid = get('SELECT user_id,id FROM students WHERE user_id IS NOT NULL').id;
  assert.equal((await call(t, 'PUT', `/api/assignments/${id}/grade`, { student_id: kid, score: 11 })).status, 400, 'above max');
  assert.equal((await call(other, 'PUT', `/api/assignments/${id}/grade`, { student_id: kid, score: 7 })).status, 403);
  assert.equal((await call(p, 'PUT', `/api/assignments/${id}/grade`, { student_id: kid, score: 7 })).status, 403);
  assert.equal((await call(t, 'PUT', `/api/assignments/${id}/grade`, { student_id: kid, score: 7, feedback: 'Good' })).status, 200);
  assert.equal((await call(s, 'POST', `/api/assignments/${id}/submit`, { text: 'too late to change' })).status, 409, 'locked once graded');
  const pv = (await call(p, 'GET', '/api/assignments')).body; assert.equal(pv.staff, false); assert.ok(pv.items.every(i => i.student_id));
  const ss = (await call(s, 'GET', '/api/assignments')).body.items.find(i => i.id === id); assert.equal(ss.status, 'Graded'); assert.equal(ss.score, 7);
  assert.equal((await call(await login('parent2'), 'GET', `/api/assignments/${id}`)).status, 404, 'other parents cannot open it');
  const mk2 = await call(t, 'POST', '/api/assignments', body); run('UPDATE assignments SET due_date=? WHERE id=?', '2020-01-01', mk2.body.id);
  assert.equal((await call(s, 'POST', `/api/assignments/${mk2.body.id}/submit`, { text: 'late work' })).body.late, true);
  assert.equal((await call(ad, 'GET', `/api/assignments/${id}`)).body.rows.length > 1, true, 'staff see the whole class');
});
test('promotion: suggestions, validation, history kept, no double decisions, graduation', async () => {
  const ad = await login('admin'), a = arms[2], pre = (await call(ad, 'GET', `/api/promotion?arm=${a.id}`)).body;
  assert.ok(pre.students.length > 0); assert.equal(pre.final_level, false);
  const st = pre.students[0], target = pre.students.find(s => s.to_arm_id)?.to_arm_id || get('SELECT id FROM class_arms WHERE level_id=(SELECT id FROM levels WHERE name=?) LIMIT 1', 'Nursery 3').id;
  assert.equal((await call(ad, 'POST', '/api/promotion', { arm: a.id, decisions: [{ student_id: st.id, action: 'promote' }] })).status, 400, 'needs a target class');
  assert.equal((await call(ad, 'POST', '/api/promotion', { arm: a.id, decisions: [{ student_id: st.id, action: 'promote', to_arm_id: a.id }] })).status, 400, 'must move up');
  assert.equal((await call(ad, 'POST', '/api/promotion', { arm: a.id, decisions: [{ student_id: st.id, action: 'graduate' }] })).status, 400, 'not the final class');
  const histBefore = get('SELECT COUNT(*) c FROM student_class_history WHERE student_id=?', st.id).c;
  assert.equal((await call(ad, 'POST', '/api/promotion', { arm: a.id, decisions: [{ student_id: st.id, action: 'promote', to_arm_id: target, suggested: 'repeat' }] })).status, 200);
  assert.equal(get('SELECT class_arm_id c FROM students WHERE id=?', st.id).c, target);
  assert.equal(get('SELECT COUNT(*) c FROM student_class_history WHERE student_id=?', st.id).c, histBefore + 1, 'history is added to, never overwritten');
  assert.equal(get('SELECT overridden o FROM promotions WHERE student_id=?', st.id).o, 1, 'override recorded');
  assert.equal((await call(ad, 'POST', '/api/promotion', { arm: target, decisions: [{ student_id: st.id, action: 'repeat' }] })).status, 409, 'one decision per session');
  const ss3 = arms.find(x => x.lname === 'SS3'), fin = (await call(ad, 'GET', `/api/promotion?arm=${ss3.id}`)).body; assert.equal(fin.final_level, true);
  assert.equal((await call(ad, 'POST', '/api/promotion', { arm: ss3.id, decisions: [{ student_id: fin.students[0].id, action: 'graduate' }] })).status, 200);
  assert.equal(get('SELECT status s FROM students WHERE id=?', fin.students[0].id).s, 'Graduated');
  assert.equal((await call(await login('teacher1'), 'GET', `/api/promotion?arm=${a.id}`)).status, 403);
  assert.ok((await call(ad, 'GET', '/api/promotion/history')).body.history.length >= 2);
});
test('promotion is atomic: one bad decision rolls back the whole batch', async () => {
  const ad = await login('admin'), a = arms[3], pre = (await call(ad, 'GET', `/api/promotion?arm=${a.id}`)).body, [s1, s2] = pre.students.filter(s => !s.decided);
  const target = get('SELECT id FROM class_arms WHERE level_id=(SELECT id FROM levels WHERE name=?) LIMIT 1', 'Nursery 3').id;
  const r = await call(ad, 'POST', '/api/promotion', { arm: a.id, decisions: [{ student_id: s1.id, action: 'promote', to_arm_id: target }, { student_id: s2.id, action: 'promote' }] });
  assert.equal(r.status, 400); assert.equal(get('SELECT class_arm_id c FROM students WHERE id=?', s1.id).c, a.id); assert.equal(get('SELECT COUNT(*) c FROM promotions WHERE student_id=?', s1.id).c, 0);
});
test('early-years ratings: class teacher only, valid ratings, appear on the report card', async () => {
  const a = arms[2], ct = await login(who(get('SELECT class_teacher_id id FROM class_arms WHERE id=?', a.id).id)), t2 = await login('teacher6');
  const g = (await call(ct, 'GET', `/api/ratings?arm=${a.id}`)).body, sk = g.skills[0].id, sid = g.students.find(s => get('SELECT class_arm_id c FROM students WHERE id=?', s.id).c === a.id).id;
  assert.equal((await call(t2, 'GET', `/api/ratings?arm=${a.id}`)).status, 403);
  assert.equal((await call(ct, 'PUT', '/api/ratings', { arm: a.id, rows: [{ student_id: sid, ratings: { [sk]: 'Brilliant' } }] })).status, 400);
  assert.equal((await call(ct, 'PUT', '/api/ratings', { arm: a.id, rows: [{ student_id: sid, ratings: { [sk]: 'Very Good' } }] })).status, 200);
  const primary = arms.find(x => x.lname === 'Primary 1'); assert.equal((await call(await login('admin'), 'GET', `/api/ratings?arm=${primary.id}`)).status, 409, 'not an early-years class');
  const rep = (await call(await login('admin'), 'GET', `/api/report/${sid}`)).body; assert.equal(rep.early_years, true); assert.ok(rep.dev.some(d => d.rating === 'Very Good'));
});
test('renaming a skill keeps the old name on past ratings', async () => {
  const s = await login('super'), sk = (await call(s, 'GET', '/api/skills')).body.skills, kid = get('SELECT student_id FROM dev_ratings LIMIT 1').student_id, before = get('SELECT skill_name n FROM dev_ratings WHERE skill_id=? LIMIT 1', sk[0].id).n;
  assert.equal((await call(s, 'PUT', '/api/skills', { skills: sk.map(k => k.id === sk[0].id ? { ...k, name: 'Renamed skill' } : k) })).status, 200);
  assert.equal(get('SELECT skill_name n FROM dev_ratings WHERE skill_id=? LIMIT 1', sk[0].id).n, before);
  assert.equal((await call(s, 'PUT', '/api/skills', { skills: [{ name: 'Dup' }, { name: 'dup' }] })).status, 400);
});
test('settings accept a valid promotion pass mark only', async () => {
  const s = await login('super'); assert.equal((await call(s, 'PUT', '/api/settings', { promotion_pass_mark: '150x' })).status, 400); assert.equal((await call(s, 'PUT', '/api/settings', { promotion_pass_mark: '50' })).status, 200);
});
test('existing Phase 3 databases upgrade to 3b without losing data', () => {
  run("UPDATE settings SET value='3' WHERE key='phase'");
  const n = get('SELECT COUNT(*) c FROM students').c; seed.ensure(); assert.equal(get("SELECT value v FROM settings WHERE key='phase'").v, '4'); assert.equal(get('SELECT COUNT(*) c FROM students').c, n);
});
