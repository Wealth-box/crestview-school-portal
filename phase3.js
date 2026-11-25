const { all, get, run, tx } = require('./db');
const { can } = require('./rbac');
const AC = require('./academics');
const CATS = ['Core', 'Elective', 'Early Years', 'Vocational'];

module.exports = ctx0 => {
  const { R, bad, S, D, I, E, audit, settings, studentFor } = ctx0;
  const today = () => new Date().toLocaleDateString('en-CA', { timeZone: settings().timezone || 'Africa/Lagos' });
  const activeTerm = () => get("SELECT t.* FROM terms t JOIN academic_sessions s ON s.id=t.session_id WHERE t.status='active' AND s.status='active'");
  const termOr = id => (id ? get('SELECT * FROM terms WHERE id=?', +id) : activeTerm()) || bad('No active term. Start a term under Sessions & Terms first.', 409);
  const armOr = id => get('SELECT a.*,l.name AS level_name FROM class_arms a JOIN levels l ON l.id=a.level_id WHERE a.id=?', +id) || bad('Class arm not found.', 404);
  const isClassTeacher = (u, a) => a.class_teacher_id === u.id || a.assistant_teacher_id === u.id;
  const teachesArm = (u, a) => isClassTeacher(u, a) || !!get('SELECT 1 FROM arm_subjects WHERE class_arm_id=? AND teacher_id=?', a.id, u.id);
  const need = (u, ...perms) => { if (!perms.some(p => can(u.role, p))) bad('You do not have permission to do this.', 403); };

  // ----- subjects & assessment setup -----
  R('GET', '/api/subjects', 'academics.view', () => ({ categories: CATS, subjects: all('SELECT s.*,(SELECT COUNT(*) FROM arm_subjects x WHERE x.subject_id=s.id) AS classes FROM subjects s ORDER BY s.active DESC,s.name') }));
  R('POST', '/api/subjects', 'academics.manage', ({ user, body }) => {
    const code = S(body, 'code', { max: 8 }).toUpperCase(), name = S(body, 'name', { max: 60 }), cat = E(body, 'category', CATS);
    if (!/^[A-Z0-9]{2,8}$/.test(code)) bad('Subject code must be 2-8 letters or digits.');
    if (get('SELECT 1 FROM subjects WHERE code=? OR name=?', code, name)) bad('A subject with that code or name already exists.', 409);
    const id = Number(run('INSERT INTO subjects(code,name,category) VALUES(?,?,?)', code, name, cat).lastInsertRowid); audit(user, 'create', 'subject', id, name); return { id };
  });
  R('PUT', '/api/subjects/:id', 'academics.manage', ({ user, params, body }) => {
    const s = get('SELECT * FROM subjects WHERE id=?', +params.id) || bad('Subject not found.', 404), name = S(body, 'name', { max: 60 }), cat = E(body, 'category', CATS), active = body.active ? 1 : 0;
    if (get('SELECT 1 FROM subjects WHERE name=? AND id<>?', name, s.id)) bad('Another subject already has that name.', 409);
    if (!active && get('SELECT COUNT(*) c FROM arm_subjects WHERE subject_id=?', s.id).c) bad('Remove this subject from all classes before archiving it.', 409);
    run('UPDATE subjects SET name=?,category=?,active=? WHERE id=?', name, cat, active, s.id); audit(user, 'update', 'subject', s.id, name); return { ok: true };
  });
  R('GET', '/api/arms/:id/subjects', 'academics.view', ({ params }) => ({ items: all('SELECT x.subject_id,s.name,x.teacher_id FROM arm_subjects x JOIN subjects s ON s.id=x.subject_id WHERE x.class_arm_id=? ORDER BY s.name', armOr(params.id).id) }));
  R('PUT', '/api/arms/:id/subjects', 'academics.manage', ({ user, params, body }) => {
    const a = armOr(params.id); if (!Array.isArray(body.items) || body.items.length > 40) bad('Provide a list of up to 40 subjects.');
    const ids = new Set();
    for (const it of body.items) {
      const sid = I(it, 'subject_id', 1, 1e9), tid = I(it, 'teacher_id', 1, 1e9, true);
      if (ids.has(sid)) bad('A subject is listed twice.'); ids.add(sid);
      if (!get('SELECT 1 FROM subjects WHERE id=? AND active=1', sid)) bad('Choose active subjects only.');
      if (tid && !get("SELECT 1 FROM users WHERE id=? AND role='teacher' AND active=1", tid)) bad('Subject teachers must be active users with the Teacher role.');
    }
    tx(() => {
      for (const ex of all('SELECT subject_id FROM arm_subjects WHERE class_arm_id=?', a.id)) if (!ids.has(ex.subject_id)) {
        if (get('SELECT COUNT(*) c FROM scores WHERE class_arm_id=? AND subject_id=?', a.id, ex.subject_id).c) bad('A subject with recorded scores cannot be removed from this class.', 409);
        run('DELETE FROM arm_subjects WHERE class_arm_id=? AND subject_id=?', a.id, ex.subject_id);
      }
      for (const it of body.items) run('INSERT INTO arm_subjects(class_arm_id,subject_id,teacher_id) VALUES(?,?,?) ON CONFLICT(class_arm_id,subject_id) DO UPDATE SET teacher_id=excluded.teacher_id', a.id, +it.subject_id, it.teacher_id ? +it.teacher_id : null);
    });
    audit(user, 'assign_subjects', 'class_arm', a.id, `${body.items.length} subjects`); return { ok: true };
  });
  R('GET', '/api/assessment', 'academics.view', () => AC.config());
  R('PUT', '/api/assessment/components', 'academics.manage', ({ user, body }) => {
    const L = body.components; if (!Array.isArray(L) || L.length < 1 || L.length > 8) bad('Provide between 1 and 8 assessment components.');
    const seen = new Set(); let sum = 0;
    const comps = L.map(c => { const code = S(c, 'code', { max: 8 }).toUpperCase(), name = S(c, 'name', { max: 40 }), max = I(c, 'max_score', 1, 100); if (!/^[A-Z0-9]{1,8}$/.test(code)) bad('Component codes use letters and digits only.'); if (seen.has(code)) bad(`Component code ${code} is used twice.`); seen.add(code); sum += max; return { id: c.id ? +c.id : null, code, name, max }; });
    if (sum !== 100) bad(`Component marks must add up to 100 (currently ${sum}).`);
    const ex = all('SELECT * FROM assessment_components');
    if (get("SELECT 1 FROM result_status WHERE status IN('submitted','approved')")) bad('Results are awaiting approval. Return or publish them before changing the assessment structure.', 409);
    for (const e of ex) { const n = comps.find(c => c.id === e.id); const hi = get('SELECT COUNT(*) c,MAX(score) m FROM scores WHERE component_id=?', e.id); if (!n && hi.c) bad(`${e.name} has recorded scores and cannot be removed.`, 409); if (n && hi.c && hi.m > n.max) bad(`${e.name} already has a score of ${hi.m}, which is above the new maximum of ${n.max}.`, 409); }
    tx(() => { for (const e of ex) if (!comps.find(c => c.id === e.id)) run('DELETE FROM assessment_components WHERE id=?', e.id);
      comps.forEach((c, i) => { if (c.id && ex.find(e => e.id === c.id)) run('UPDATE assessment_components SET code=?,name=?,max_score=?,sort=? WHERE id=?', c.code, c.name, c.max, i, c.id); else run('INSERT INTO assessment_components(code,name,max_score,sort) VALUES(?,?,?,?)', c.code, c.name, c.max, i); }); });
    audit(user, 'update', 'assessment', null, comps.map(c => `${c.code}=${c.max}`).join(' ')); return AC.config();
  });
  R('PUT', '/api/assessment/bands', 'academics.manage', ({ user, body }) => {
    const L = body.bands; if (!Array.isArray(L) || L.length < 2 || L.length > 15) bad('Provide between 2 and 15 grade bands.');
    const bands = L.map(b => ({ min: I(b, 'min_score', 0, 100), label: S(b, 'label', { max: 8 }), remark: S(b, 'remark', { opt: true, max: 40 }) }));
    if (new Set(bands.map(b => b.min)).size !== bands.length) bad('Two grade bands start at the same score, so they overlap.');
    if (!bands.some(b => b.min === 0)) bad('The lowest band must start at 0 so no score is left ungraded.');
    if (new Set(bands.map(b => b.label)).size !== bands.length) bad('Each grade needs a different label.');
    tx(() => { run('DELETE FROM grade_bands'); for (const b of bands) run('INSERT INTO grade_bands(min_score,label,remark) VALUES(?,?,?)', b.min, b.label, b.remark); });
    audit(user, 'update', 'grade_bands', null, `${bands.length} bands`); return AC.config();
  });

  // ----- attendance -----
  const attAccess = (u, a, write) => {
    if (can(u.role, 'attendance.manage')) return;
    if (write ? can(u.role, 'attendance.mark') && isClassTeacher(u, a) : (can(u.role, 'attendance.view') || (can(u.role, 'attendance.mark') && isClassTeacher(u, a)))) return;
    bad('You can only work with attendance for classes you teach.', 403);
  };
  R('GET', '/api/attendance', 'auth', ({ user, query }) => {
    const a = armOr(query.arm), date = D(query, 'date'); attAccess(user, a, false);
    const t = activeTerm(), from = t?.start_date || date, to = t?.end_date || date;
    const students = all("SELECT id,student_no,first_name,last_name FROM students WHERE class_arm_id=? AND status='Active' ORDER BY last_name,first_name", a.id).map(s => {
      const r = get('SELECT status,note FROM attendance WHERE student_id=? AND date=?', s.id, date);
      return { id: s.id, student_no: s.student_no, name: `${s.first_name} ${s.last_name}`, status: r?.status ?? null, note: r?.note ?? '', term_pct: AC.attSummary(s.id, from, to).pct };
    });
    return { arm: `${a.level_name} ${a.name}`, date, today: today(), editable: can(user.role, 'attendance.manage') || (can(user.role, 'attendance.mark') && isClassTeacher(user, a) && date === today()), statuses: AC.ATT, students };
  });
  R('POST', '/api/attendance', 'auth', ({ user, body }) => {
    const a = armOr(body.class_arm_id); attAccess(user, a, true);
    const date = D(body, 'date'), td = today();
    if (date > td) bad('Attendance cannot be recorded for a future date.');
    if (date !== td && !can(user.role, 'attendance.manage')) bad('Only an administrator can record or correct attendance for a past date.', 403);
    if (!Array.isArray(body.records) || !body.records.length) bad('Mark at least one student.');
    const ids = new Set(all("SELECT id FROM students WHERE class_arm_id=? AND status='Active'", a.id).map(r => r.id)); let added = 0, changed = 0;
    tx(() => { for (const r of body.records) {
      const sid = I(r, 'student_id', 1, 1e9), status = E(r, 'status', AC.ATT), note = S(r, 'note', { opt: true, max: 200 });
      if (!ids.has(sid)) bad('A student in the list does not belong to this class.');
      const ex = get('SELECT * FROM attendance WHERE student_id=? AND date=?', sid, date);
      if (!ex) { run('INSERT INTO attendance(student_id,date,class_arm_id,status,note,marked_by,marked_at) VALUES(?,?,?,?,?,?,?)', sid, date, a.id, status, note, user.id, Date.now()); added++; }
      else if (ex.status !== status || (ex.note || null) !== note) { run('UPDATE attendance SET status=?,note=?,class_arm_id=?,marked_by=?,marked_at=? WHERE id=?', status, note, a.id, user.id, Date.now(), ex.id); audit(user, 'edit_attendance', 'student', sid, `${date}: ${ex.status} -> ${status}`); changed++; }
    } });
    audit(user, 'mark_attendance', 'class_arm', a.id, `${date}: ${added} new, ${changed} edited`); return { added, changed };
  });
  R('GET', '/api/students/:id/attendance', 'students.view', ({ user, params, query }) => {
    const s = studentFor(user, params.id), t = termOr(query.term); return { term: t.name, ...AC.attSummary(s.id, t.start_date, t.end_date) };
  });

  // ----- score entry -----
  const canScore = (u, arm, subj) => can(u.role, 'scores.enter_any') || !!get('SELECT 1 FROM arm_subjects WHERE class_arm_id=? AND subject_id=? AND teacher_id=?', arm, subj, u.id);
  R('GET', '/api/teaching', 'scores.enter', ({ user }) => {
    const any = can(user.role, 'scores.enter_any');
    return { term: activeTerm() || null, items: all(`SELECT x.class_arm_id AS arm_id,l.name||' '||a.name AS arm,x.subject_id,s.name AS subject FROM arm_subjects x JOIN class_arms a ON a.id=x.class_arm_id JOIN levels l ON l.id=a.level_id JOIN subjects s ON s.id=x.subject_id ${any ? '' : 'WHERE x.teacher_id=?'} ORDER BY l.sort_order,a.name,s.name`, ...(any ? [] : [user.id])) };
  });
  R('GET', '/api/scores', 'scores.enter', ({ user, query }) => {
    const arm = +query.arm, subj = +query.subject; if (!canScore(user, arm, subj)) bad('You are not assigned to this subject in this class.', 403);
    const t = termOr(), cfg = AC.config(), rs = get('SELECT status FROM result_status WHERE class_arm_id=? AND term_id=?', arm, t.id);
    const students = all("SELECT id,first_name,last_name FROM students WHERE class_arm_id=? AND status='Active' ORDER BY last_name,first_name", arm).map(s => ({ id: s.id, name: `${s.first_name} ${s.last_name}`, scores: Object.fromEntries(cfg.components.map(c => [c.code, get('SELECT score FROM scores WHERE student_id=? AND subject_id=? AND term_id=? AND component_id=?', s.id, subj, t.id, c.id)?.score ?? null])) }));
    return { term: t.name, status: rs?.status || 'open', components: cfg.components, students };
  });
  R('PUT', '/api/scores', 'scores.enter', ({ user, body }) => {
    const arm = I(body, 'arm', 1, 1e9), subj = I(body, 'subject', 1, 1e9); if (!canScore(user, arm, subj)) bad('You are not assigned to this subject in this class.', 403);
    const t = termOr(); if (t.status !== 'active') bad('Scores can only be entered in the active term.', 409);
    const rs = get('SELECT status FROM result_status WHERE class_arm_id=? AND term_id=?', arm, t.id); if (rs && rs.status !== 'open') bad(`Results for this class are ${rs.status}, so scores are locked. Ask a reviewer to return them for correction.`, 409);
    if (!Array.isArray(body.rows) || !body.rows.length) bad('No scores to save.');
    const comps = AC.config().components, ids = new Set(all("SELECT id FROM students WHERE class_arm_id=? AND status='Active'", arm).map(r => r.id)); let n = 0;
    tx(() => { for (const row of body.rows) {
      const sid = I(row, 'student_id', 1, 1e9); if (!ids.has(sid)) bad('A student in the list does not belong to this class.');
      for (const c of comps) { if (!row.scores || !(c.code in row.scores)) continue; const v = row.scores[c.code];
        if (v === null || v === '') { run('DELETE FROM scores WHERE student_id=? AND subject_id=? AND term_id=? AND component_id=?', sid, subj, t.id, c.id); continue; }
        const x = Number(v); if (!Number.isFinite(x) || x < 0 || x > c.max_score || Math.round(x * 10) / 10 !== x) bad(`${c.name} must be a number from 0 to ${c.max_score} (one decimal place at most).`);
        run('INSERT INTO scores(student_id,subject_id,term_id,class_arm_id,component_id,score,entered_by,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(student_id,subject_id,term_id,component_id) DO UPDATE SET score=excluded.score,class_arm_id=excluded.class_arm_id,entered_by=excluded.entered_by,updated_at=excluded.updated_at', sid, subj, t.id, arm, c.id, x, user.id, Date.now()); n++; } } });
    audit(user, 'enter_scores', 'class_arm', arm, `subject ${subj}: ${n} scores`); return { saved: n };
  });

  // ----- results workflow -----
  const resultsAccess = (u, a) => { if (can(u.role, 'results.view')) return; if ((can(u.role, 'scores.enter') || can(u.role, 'attendance.mark')) && teachesArm(u, a)) return; bad('You do not have access to results for this class.', 403); };
  R('GET', '/api/results', 'auth', ({ user, query }) => { const a = armOr(query.arm), t = termOr(query.term); resultsAccess(user, a); return { arm: `${a.level_name} ${a.name}`, ...AC.compute(a.id, t.id) }; });
  R('POST', '/api/results/status', 'auth', ({ user, body }) => {
    const a = armOr(body.arm), t = termOr(body.term), action = E(body, 'action', ['submit', 'approve', 'publish', 'return']);
    const cur = get('SELECT * FROM result_status WHERE class_arm_id=? AND term_id=?', a.id, t.id)?.status || 'open';
    const FLOW = { submit: ['open', 'submitted'], approve: ['submitted', 'approved'], publish: ['approved', 'published'] };
    let to, snapshot = null;
    if (action === 'return') { need(user, 'results.review'); if (cur === 'open') bad('These results are already open for editing.', 409); to = 'open'; }
    else {
      if (action === 'submit') { if (!(can(user.role, 'results.review') || (isClassTeacher(user, a) && can(user.role, 'scores.enter')))) bad('Only the class teacher or a reviewer can submit results.', 403); }
      else need(user, 'results.review');
      if (cur !== FLOW[action][0]) bad(`Results are ${cur}; they cannot be ${action === 'submit' ? 'submitted' : action === 'approve' ? 'approved' : 'published'} from that state.`, 409);
      to = FLOW[action][1];
      if (action === 'submit') { const c = AC.compute(a.id, t.id); if (!c.students.length || !c.subjects.length) bad('This class has no students or no subjects assigned.', 409); if (c.missingTotal) bad(`${c.missingTotal} subject result(s) still have missing scores. Complete all scores before submitting.`, 409); }
      if (action === 'publish') snapshot = JSON.stringify(AC.config());
    }
    run('INSERT INTO result_status(class_arm_id,term_id,status,snapshot,updated_by,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(class_arm_id,term_id) DO UPDATE SET status=excluded.status,snapshot=excluded.snapshot,updated_by=excluded.updated_by,updated_at=excluded.updated_at', a.id, t.id, to, snapshot, user.id, Date.now());
    audit(user, `results_${action}`, 'class_arm', a.id, `${a.level_name} ${a.name} · ${t.name}: ${cur} -> ${to}`); return { status: to };
  });
  R('PUT', '/api/remarks', 'auth', ({ user, body }) => {
    const s = studentFor(user, I(body, 'student_id', 1, 1e9)), t = termOr(body.term), arm = s.class_arm_id; if (!arm) bad('The student has no class.', 409);
    const ex = get('SELECT * FROM remarks WHERE student_id=? AND term_id=?', s.id, t.id) || {}; let tr = ex.teacher_remark ?? null, pr = ex.principal_remark ?? null;
    if ('teacher_remark' in body) { if (!(can(user.role, 'results.review') || (can(user.role, 'scores.enter') && user.role === 'teacher'))) bad('You cannot write the class teacher remark.', 403); tr = S(body, 'teacher_remark', { opt: true, max: 300 }); }
    if ('principal_remark' in body) { need(user, 'results.review'); pr = S(body, 'principal_remark', { opt: true, max: 300 }); }
    const rs = get('SELECT status FROM result_status WHERE class_arm_id=? AND term_id=?', arm, t.id)?.status || 'open';
    if (rs === 'published') bad('Published results are locked. Return them first to change remarks.', 409);
    run('INSERT INTO remarks VALUES(?,?,?,?) ON CONFLICT(student_id,term_id) DO UPDATE SET teacher_remark=excluded.teacher_remark,principal_remark=excluded.principal_remark', s.id, t.id, tr, pr); audit(user, 'remark', 'student', s.id, t.name); return { ok: true };
  });
  R('GET', '/api/report/:id', 'students.view', ({ user, params, query }) => {
    const s = studentFor(user, params.id), t = termOr(query.term);
    const sc = get('SELECT class_arm_id FROM scores WHERE student_id=? AND term_id=? LIMIT 1', s.id, t.id), armId = sc?.class_arm_id || s.class_arm_id; if (!armId) bad('No results for this term.', 404);
    const a = armOr(armId), c = AC.compute(a.id, t.id);
    if (c.status !== 'published' && !can(user.role, 'results.review') && user.role !== 'teacher') bad('This report card has not been published yet.', 403);
    const row = c.students.find(x => x.id === s.id); if (!row) bad('No results for this term.', 404);
    const sess = get('SELECT name FROM academic_sessions WHERE id=?', t.session_id), set = settings();
    return { published: c.status === 'published', status: c.status, school: { name: set.school_name, motto: set.motto, address: set.address, phone: set.phone, email: set.email }, student: { name: `${s.first_name} ${s.last_name}`, student_no: s.student_no, gender: s.gender, class: `${a.level_name} ${a.name}` }, session: sess.name, term: t.name, next_resumption: t.next_resumption, components: c.components, bands: c.bands, subjects: c.subjects.map(x => ({ id: x.id, name: x.name, teacher: x.teacher, ...row.scores[x.id], stats: c.subjStats[x.id] })), total: row.total, average: row.average, position: row.position, class_size: c.students.length, class_average: c.classAverage, attendance: AC.attSummary(s.id, t.start_date, t.end_date), remarks: get('SELECT teacher_remark,principal_remark FROM remarks WHERE student_id=? AND term_id=?', s.id, t.id) || {}, early_years: ['Kindergarten', 'Nursery'].includes(get('SELECT stage FROM levels WHERE id=?', a.level_id).stage), dev: all('SELECT skill_name AS skill,rating FROM dev_ratings WHERE student_id=? AND term_id=? ORDER BY rowid', s.id, t.id) };
  });
  require('./phase3b')({ ...ctx0, today, activeTerm, termOr, armOr, teachesArm, isClassTeacher, need });
};
