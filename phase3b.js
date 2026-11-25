const { all, get, run, tx } = require('./db');
const { can } = require('./rbac');
const AC = require('./academics');
const RATINGS = ['Excellent', 'Very Good', 'Good', 'Developing', 'Needs Improvement'];
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

module.exports = ({ R, bad, S, D, I, E, audit, settings, studentFor, scope, assign, today, activeTerm, termOr, armOr, teachesArm, isClassTeacher, need }) => {
  // ----- timetable -----
  const armAllowed = (u, armId) => {
    if (can(u.role, 'timetable.manage') || can(u.role, 'results.view')) return true;
    const a = armOr(armId); if (u.role === 'teacher') return teachesArm(u, a);
    const [w, p] = scope(u); return !!get(`SELECT 1 FROM students s WHERE ${w} AND s.class_arm_id=? LIMIT 1`, ...p, a.id);
  };
  const SLOT = 'SELECT t.day,t.period_id,t.room,t.class_arm_id,s.name AS subject,u.name AS teacher,l.name||\' \'||a.name AS arm FROM timetable_slots t JOIN subjects s ON s.id=t.subject_id JOIN class_arms a ON a.id=t.class_arm_id JOIN levels l ON l.id=a.level_id LEFT JOIN arm_subjects x ON x.class_arm_id=t.class_arm_id AND x.subject_id=t.subject_id LEFT JOIN users u ON u.id=x.teacher_id';
  R('GET', '/api/timetable', 'timetable.view', ({ user, query }) => {
    const periods = all('SELECT * FROM periods ORDER BY sort');
    if (query.arm === 'mine') { if (!can(user.role, 'scores.enter')) bad('Only teachers have a personal timetable.', 403); return { days: DAYS, periods, slots: all(`${SLOT} WHERE x.teacher_id=?`, user.id), editable: false }; }
    const a = armOr(query.arm); if (!armAllowed(user, a.id)) bad('You do not have access to this timetable.', 403);
    return { days: DAYS, periods, arm: `${a.level_name} ${a.name}`, slots: all(`${SLOT} WHERE t.class_arm_id=?`, a.id), subjects: all('SELECT x.subject_id,s.name FROM arm_subjects x JOIN subjects s ON s.id=x.subject_id WHERE x.class_arm_id=? ORDER BY s.name', a.id), editable: can(user.role, 'timetable.manage') };
  });
  R('GET', '/api/timetable/arms', 'timetable.view', ({ user }) => {
    const all_ = can(user.role, 'timetable.manage') || can(user.role, 'results.view');
    return { arms: all("SELECT a.id,l.name||' '||a.name AS name FROM class_arms a JOIN levels l ON l.id=a.level_id ORDER BY l.sort_order,a.name").filter(a => all_ || armAllowed(user, a.id)), mine: can(user.role, 'scores.enter') && user.role === 'teacher' };
  });
  R('PUT', '/api/timetable/slot', 'timetable.manage', ({ user, body }) => {
    const a = armOr(body.class_arm_id), day = I(body, 'day', 1, 5), pid = I(body, 'period_id', 1, 1e9), sub = I(body, 'subject_id', 1, 1e9, true), room = S(body, 'room', { opt: true, max: 30 });
    const p = get('SELECT * FROM periods WHERE id=?', pid); if (!p || p.kind !== 'lesson') bad('Lessons can only be placed in lesson periods.');
    if (!sub) { run('DELETE FROM timetable_slots WHERE class_arm_id=? AND day=? AND period_id=?', a.id, day, pid); audit(user, 'clear_slot', 'class_arm', a.id, `${DAYS[day - 1]} ${p.label}`); return { ok: true }; }
    const x = get('SELECT * FROM arm_subjects WHERE class_arm_id=? AND subject_id=?', a.id, sub) || bad('That subject is not taught in this class.');
    if (x.teacher_id) { const c = get(`SELECT u.name,l.name||' '||ca.name AS arm FROM timetable_slots t JOIN arm_subjects y ON y.class_arm_id=t.class_arm_id AND y.subject_id=t.subject_id JOIN users u ON u.id=y.teacher_id JOIN class_arms ca ON ca.id=t.class_arm_id JOIN levels l ON l.id=ca.level_id WHERE t.day=? AND t.period_id=? AND y.teacher_id=? AND t.class_arm_id<>?`, day, pid, x.teacher_id, a.id); if (c) bad(`Teacher clash: ${c.name} is already teaching ${c.arm} at this time.`, 409); }
    if (room) { const c = get(`SELECT l.name||' '||ca.name AS arm FROM timetable_slots t JOIN class_arms ca ON ca.id=t.class_arm_id JOIN levels l ON l.id=ca.level_id WHERE t.day=? AND t.period_id=? AND t.room=? AND t.class_arm_id<>?`, day, pid, room, a.id); if (c) bad(`Room clash: ${room} is already used by ${c.arm} at this time.`, 409); }
    run('INSERT INTO timetable_slots(class_arm_id,day,period_id,subject_id,room) VALUES(?,?,?,?,?) ON CONFLICT(class_arm_id,day,period_id) DO UPDATE SET subject_id=excluded.subject_id,room=excluded.room', a.id, day, pid, sub, room);
    audit(user, 'set_slot', 'class_arm', a.id, `${DAYS[day - 1]} ${p.label}`); return { ok: true };
  });
  R('PUT', '/api/periods/:id', 'timetable.manage', ({ user, params, body }) => {
    const p = get('SELECT * FROM periods WHERE id=?', +params.id) || bad('Period not found.', 404), label = S(body, 'label', { max: 30 }), st = S(body, 'start_time', { max: 5 }), en = S(body, 'end_time', { max: 5 });
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(st) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(en)) bad('Times must look like 08:30.'); if (en <= st) bad('A period must end after it starts.');
    run('UPDATE periods SET label=?,start_time=?,end_time=? WHERE id=?', label, st, en, p.id); audit(user, 'update', 'period', p.id, label); return { ok: true };
  });

  // ----- assignments -----
  const statusOf = (a, sub) => sub ? (sub.score != null ? 'Graded' : sub.is_late ? 'Late' : 'Submitted') : (today() > a.due_date ? 'Pending' : 'Assigned');
  const AS = 'SELECT a.*,s.name AS subject,l.name||\' \'||c.name AS arm FROM assignments a JOIN subjects s ON s.id=a.subject_id JOIN class_arms c ON c.id=a.class_arm_id JOIN levels l ON l.id=c.level_id';
  const staffOf = (u, a) => can(u.role, 'results.view') || (can(u.role, 'assignments.create') && (a.created_by === u.id || can(u.role, 'scores.enter_any') || !!get('SELECT 1 FROM arm_subjects WHERE class_arm_id=? AND subject_id=? AND teacher_id=?', a.class_arm_id, a.subject_id, u.id)));
  const visibleStudents = (u, a) => {
    if (staffOf(u, a)) return all("SELECT id,first_name,last_name FROM students WHERE class_arm_id=? AND status='Active' ORDER BY last_name,first_name", a.class_arm_id);
    if (u.role === 'student' || u.role === 'parent') { const [w, p] = scope(u); return all(`SELECT s.id,s.first_name,s.last_name FROM students s WHERE ${w} AND s.class_arm_id=? AND s.status='Active'`, ...p, a.class_arm_id); }
    return [];
  };
  const rowsFor = (u, a) => visibleStudents(u, a).map(s => { const sub = get('SELECT * FROM submissions WHERE assignment_id=? AND student_id=?', a.id, s.id); return { student_id: s.id, name: `${s.first_name} ${s.last_name}`, status: statusOf(a, sub), text: sub?.text ?? null, score: sub?.score ?? null, feedback: sub?.feedback ?? null, submitted_at: sub?.submitted_at ?? null }; });
  R('POST', '/api/assignments', 'assignments.create', ({ user, body }) => {
    const arm = I(body, 'class_arm_id', 1, 1e9), subj = I(body, 'subject_id', 1, 1e9);
    if (!get('SELECT 1 FROM arm_subjects WHERE class_arm_id=? AND subject_id=?', arm, subj)) bad('That subject is not taught in this class.');
    if (!can(user.role, 'scores.enter_any') && !get('SELECT 1 FROM arm_subjects WHERE class_arm_id=? AND subject_id=? AND teacher_id=?', arm, subj, user.id)) bad('You can only set assignments for subjects you teach.', 403);
    const title = S(body, 'title', { max: 120 }), ins = S(body, 'instructions', { opt: true, max: 2000 }), due = D(body, 'due_date'), max = I(body, 'max_score', 1, 100);
    if (due < today()) bad('The due date cannot be in the past.');
    const id = Number(run('INSERT INTO assignments(class_arm_id,subject_id,title,instructions,due_date,max_score,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)', arm, subj, title, ins, due, max, user.id, Date.now()).lastInsertRowid);
    audit(user, 'create', 'assignment', id, title); return { id };
  });
  R('GET', '/api/assignments', 'assignments.view', ({ user }) => {
    const list = all(`${AS} ORDER BY a.due_date DESC LIMIT 300`), out = [];
    for (const a of list) {
      const rows = rowsFor(user, a); if (!rows.length) continue;
      if (staffOf(user, a)) out.push({ id: a.id, title: a.title, arm: a.arm, subject: a.subject, due_date: a.due_date, max_score: a.max_score, submitted: rows.filter(r => ['Submitted', 'Late', 'Graded'].includes(r.status)).length, total: rows.length });
      else for (const r of rows) out.push({ id: a.id, title: a.title, arm: a.arm, subject: a.subject, due_date: a.due_date, max_score: a.max_score, student_id: r.student_id, student_name: r.name, status: r.status, score: r.score });
    }
    return { staff: out.length ? out[0].student_id === undefined : can(user.role, 'assignments.create') || can(user.role, 'results.view'), items: out, today: today() };
  });
  R('GET', '/api/assignments/:id', 'assignments.view', ({ user, params }) => {
    const a = get(`${AS} WHERE a.id=?`, +params.id) || bad('Assignment not found.', 404), rows = rowsFor(user, a); if (!rows.length) bad('Assignment not found.', 404);
    return { assignment: a, staff: staffOf(user, a), can_grade: staffOf(user, a) && can(user.role, 'assignments.create'), rows };
  });
  R('POST', '/api/assignments/:id/submit', 'assignments.submit', ({ user, params, body }) => {
    const a = get(`${AS} WHERE a.id=?`, +params.id) || bad('Assignment not found.', 404), me = visibleStudents(user, a)[0]; if (!me) bad('Assignment not found.', 404);
    const text = S(body, 'text', { max: 5000 }), ex = get('SELECT * FROM submissions WHERE assignment_id=? AND student_id=?', a.id, me.id);
    if (ex && ex.score != null) bad('This work has already been graded and can no longer be changed.', 409);
    const late = today() > a.due_date ? 1 : 0;
    run('INSERT INTO submissions(assignment_id,student_id,text,submitted_at,is_late) VALUES(?,?,?,?,?) ON CONFLICT(assignment_id,student_id) DO UPDATE SET text=excluded.text,submitted_at=excluded.submitted_at,is_late=excluded.is_late', a.id, me.id, text, Date.now(), late);
    audit(user, 'submit', 'assignment', a.id, late ? 'late' : 'on time'); return { late: !!late };
  });
  R('PUT', '/api/assignments/:id/grade', 'assignments.create', ({ user, params, body }) => {
    const a = get(`${AS} WHERE a.id=?`, +params.id) || bad('Assignment not found.', 404); if (!staffOf(user, a)) bad('You cannot grade this assignment.', 403);
    const sid = I(body, 'student_id', 1, 1e9), sc = Number(body.score), fb = S(body, 'feedback', { opt: true, max: 500 });
    if (!Number.isFinite(sc) || sc < 0 || sc > a.max_score || Math.round(sc * 10) / 10 !== sc) bad(`Score must be from 0 to ${a.max_score}.`);
    const sub = get('SELECT * FROM submissions WHERE assignment_id=? AND student_id=?', a.id, sid) || bad('This student has not submitted yet.', 409);
    run('UPDATE submissions SET score=?,feedback=?,graded_by=?,graded_at=? WHERE id=?', sc, fb, user.id, Date.now(), sub.id); audit(user, 'grade', 'assignment', a.id, `student ${sid}`); return { ok: true };
  });

  // ----- promotion -----
  const levels = () => all('SELECT * FROM levels WHERE active=1 ORDER BY sort_order');
  const activeSession = () => get("SELECT * FROM academic_sessions WHERE status='active'") || bad('There is no active academic session.', 409);
  R('GET', '/api/promotion', 'promotion.manage', ({ query }) => {
    const a = armOr(query.arm), sess = activeSession(), pass = +(settings().promotion_pass_mark || 45), L = levels(), idx = L.findIndex(l => l.id === a.level_id), next = L[idx + 1];
    const terms = all("SELECT * FROM terms WHERE session_id=? AND status<>'upcoming' ORDER BY start_date", sess.id), comps = terms.map(t => ({ t, c: AC.compute(a.id, t.id) }));
    const target = next ? (get('SELECT id FROM class_arms WHERE level_id=? AND name=?', next.id, a.name) || get('SELECT id FROM class_arms WHERE level_id=? ORDER BY name LIMIT 1', next.id))?.id ?? null : null;
    const students = all("SELECT id,first_name,last_name FROM students WHERE class_arm_id=? AND status='Active' ORDER BY last_name,first_name", a.id).map(s => {
      const avgs = comps.map(x => x.c.students.find(r => r.id === s.id)?.average).filter(v => v != null), avg = avgs.length ? Math.round(avgs.reduce((x, y) => x + y, 0) / avgs.length * 10) / 10 : null;
      const sug = avg == null ? null : avg >= pass ? (next ? 'promote' : 'graduate') : 'repeat';
      return { id: s.id, name: `${s.first_name} ${s.last_name}`, average: avg, terms: avgs.length, suggested: sug, to_arm_id: sug === 'promote' ? target : null, decided: get('SELECT action,note FROM promotions WHERE student_id=? AND session_id=?', s.id, sess.id) || null };
    });
    return { arm: `${a.level_name} ${a.name}`, session: sess.name, pass_mark: pass, final_level: !next, unpublished: comps.filter(x => x.c.status !== 'published').map(x => x.t.name), students, targets: all("SELECT a.id,l.name||' '||a.name||' ('||(SELECT COUNT(*) FROM students s WHERE s.class_arm_id=a.id AND s.status='Active')||'/'||a.capacity||')' AS name,l.sort_order FROM class_arms a JOIN levels l ON l.id=a.level_id WHERE l.active=1 ORDER BY l.sort_order,a.name") };
  });
  R('POST', '/api/promotion', 'promotion.manage', ({ user, body }) => {
    const a = armOr(body.arm), sess = activeSession(), L = levels(), curL = L.find(l => l.id === a.level_id) || bad('This level is inactive.', 409), isFinal = L[L.length - 1].id === curL.id;
    if (!Array.isArray(body.decisions) || !body.decisions.length) bad('Choose at least one student.');
    const prev = new Map(); let n = 0;
    tx(() => { for (const d of body.decisions) {
      const sid = I(d, 'student_id', 1, 1e9), action = E(d, 'action', ['promote', 'repeat', 'graduate', 'transfer']), note = S(d, 'note', { opt: true, max: 200 });
      const st = get("SELECT * FROM students WHERE id=? AND status='Active' AND class_arm_id=?", sid, a.id) || bad('A student in the list is not an active member of this class.');
      if (get('SELECT 1 FROM promotions WHERE student_id=? AND session_id=?', sid, sess.id)) bad(`${st.first_name} ${st.last_name} already has a promotion decision for ${sess.name}.`, 409);
      const to = I(d, 'to_arm_id', 1, 1e9, true), sug = d.suggested || null;
      const avg = Number.isFinite(+d.average) && d.average !== null && d.average !== '' ? +d.average : null;
      if (action === 'promote') { if (isFinal) bad('The final class cannot be promoted. Graduate these students instead.'); if (!to) bad('Choose the class to promote into.'); const t = armOr(to), tl = L.find(l => l.id === t.level_id); if (!tl || tl.sort_order <= curL.sort_order) bad('Promotion must move to a higher level.'); assign(sid, to, user); }
      if (action === 'repeat' && to) { const t = armOr(to); if (t.level_id !== a.level_id) bad('A repeating student must stay in the same level.'); assign(sid, to, user); }
      if (action === 'graduate') { if (!isFinal) bad('Only students in the final class can graduate. Promote them instead.'); run("UPDATE students SET status='Graduated' WHERE id=?", sid); }
      if (action === 'transfer') run("UPDATE students SET status='Transferred' WHERE id=?", sid);
      run('INSERT INTO promotions(student_id,session_id,from_arm_id,to_arm_id,action,suggested,overridden,average,note,decided_by,decided_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', sid, sess.id, a.id, to, action, sug, sug && sug !== action ? 1 : 0, avg, note, user.id, Date.now()); n++;
    } });
    audit(user, 'promotion', 'class_arm', a.id, `${a.level_name} ${a.name}: ${n} decisions (${sess.name})`); return { applied: n };
  });
  R('GET', '/api/promotion/history', 'promotion.manage', () => ({ history: all("SELECT p.*,st.first_name||' '||st.last_name AS student,fl.name||' '||fa.name AS from_class,tl.name||' '||ta.name AS to_class,s.name AS session,u.name AS decided_by_name FROM promotions p JOIN students st ON st.id=p.student_id JOIN academic_sessions s ON s.id=p.session_id LEFT JOIN class_arms fa ON fa.id=p.from_arm_id LEFT JOIN levels fl ON fl.id=fa.level_id LEFT JOIN class_arms ta ON ta.id=p.to_arm_id LEFT JOIN levels tl ON tl.id=ta.level_id LEFT JOIN users u ON u.id=p.decided_by ORDER BY p.id DESC LIMIT 300") }));

  // ----- early-years developmental ratings -----
  const earlyArm = a => { if (!['Kindergarten', 'Nursery'].includes(get('SELECT stage FROM levels WHERE id=?', a.level_id).stage)) bad('Developmental ratings apply to Kindergarten and Nursery classes only.', 409); };
  R('GET', '/api/skills', 'academics.view', () => ({ ratings: RATINGS, skills: all('SELECT * FROM dev_skills ORDER BY active DESC,sort,id') }));
  R('PUT', '/api/skills', 'academics.manage', ({ user, body }) => {
    if (!Array.isArray(body.skills) || body.skills.length > 30) bad('Provide up to 30 skills.');
    const names = new Set();
    tx(() => body.skills.forEach((k, i) => { const name = S(k, 'name', { max: 60 }); if (names.has(name.toLowerCase())) bad(`${name} is listed twice.`); names.add(name.toLowerCase());
      if (k.id) { if (!get('SELECT 1 FROM dev_skills WHERE id=?', +k.id)) bad('Skill not found.', 404); run('UPDATE dev_skills SET name=?,sort=?,active=? WHERE id=?', name, i, k.active === false ? 0 : 1, +k.id); } else run('INSERT INTO dev_skills(name,sort,active) VALUES(?,?,1)', name, i); }));
    audit(user, 'update', 'dev_skills', null, `${body.skills.length} skills`); return { skills: all('SELECT * FROM dev_skills ORDER BY active DESC,sort,id') };
  });
  const devAccess = (u, a) => { if (!(can(u.role, 'results.review') || can(u.role, 'scores.enter_any') || (can(u.role, 'scores.enter') && isClassTeacher(u, a)))) bad('Only the class teacher or a reviewer can rate this class.', 403); };
  R('GET', '/api/ratings', 'scores.enter', ({ user, query }) => {
    const a = armOr(query.arm), t = termOr(); earlyArm(a); devAccess(user, a);
    const skills = all('SELECT id,name FROM dev_skills WHERE active=1 ORDER BY sort,id'), st = get('SELECT status FROM result_status WHERE class_arm_id=? AND term_id=?', a.id, t.id)?.status || 'open';
    return { term: t.name, status: st, ratings: RATINGS, skills, students: all("SELECT id,first_name,last_name FROM students WHERE class_arm_id=? AND status='Active' ORDER BY last_name,first_name", a.id).map(s => ({ id: s.id, name: `${s.first_name} ${s.last_name}`, ratings: Object.fromEntries(all('SELECT skill_id,rating FROM dev_ratings WHERE student_id=? AND term_id=?', s.id, t.id).map(r => [r.skill_id, r.rating])) })) };
  });
  R('PUT', '/api/ratings', 'scores.enter', ({ user, body }) => {
    const a = armOr(body.arm), t = termOr(); earlyArm(a); devAccess(user, a); if (t.status !== 'active') bad('Ratings can only be entered in the active term.', 409);
    const rs = get('SELECT status FROM result_status WHERE class_arm_id=? AND term_id=?', a.id, t.id)?.status; if (rs && rs !== 'open') bad(`Results for this class are ${rs}, so ratings are locked.`, 409);
    if (!Array.isArray(body.rows)) bad('No ratings to save.');
    const ids = new Set(all("SELECT id FROM students WHERE class_arm_id=? AND status='Active'", a.id).map(r => r.id)), sk = new Map(all('SELECT id,name FROM dev_skills WHERE active=1').map(s => [s.id, s.name])); let n = 0;
    tx(() => { for (const r of body.rows) { const sid = I(r, 'student_id', 1, 1e9); if (!ids.has(sid)) bad('A student in the list does not belong to this class.');
      for (const [k, v] of Object.entries(r.ratings || {})) { const skid = +k; if (!sk.has(skid)) bad('Unknown or inactive skill.');
        if (v === null || v === '') run('DELETE FROM dev_ratings WHERE student_id=? AND term_id=? AND skill_id=?', sid, t.id, skid);
        else { if (!RATINGS.includes(v)) bad(`Rating must be one of: ${RATINGS.join(', ')}.`); run('INSERT INTO dev_ratings(student_id,term_id,skill_id,skill_name,rating) VALUES(?,?,?,?,?) ON CONFLICT(student_id,term_id,skill_id) DO UPDATE SET rating=excluded.rating,skill_name=excluded.skill_name', sid, t.id, skid, sk.get(skid), v); n++; } } } });
    audit(user, 'enter_ratings', 'class_arm', a.id, `${n} ratings`); return { saved: n };
  });
};
