const { db, all, get, run, tx, next } = require('./db');
const A = require('./auth');
const { ROLES, DEFAULTS, reload } = require('./rbac');
const PASSWORD = 'Demo@12345', DOM = '@demo.crestview.test';

function reset() {
  db.exec('PRAGMA foreign_keys=OFF');
  for (const t of all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")) db.exec(`DELETE FROM ${t.name}`);
  db.exec('PRAGMA foreign_keys=ON');
}
function seed() {
  const S = { school_name: 'Crestview Heritage Academy (Demo)', motto: 'Knowledge, Character, Service', address: '12 Demo Avenue, Ikeja, Lagos', phone: '+234 800 000 0000', email: 'info' + DOM, website: 'https://crestview.demo.test', currency: 'NGN', timezone: 'Africa/Lagos', date_format: 'DD/MM/YYYY', brand_color: '#c9a227', id_prefix: 'CHA', demo_data: '1' };
  const pw = () => A.hash(PASSWORD), mk = (email, name, role) => Number(run('INSERT INTO users(email,name,role,password_hash,created_at) VALUES(?,?,?,?,?)', email + DOM, name, role, pw(), Date.now()).lastInsertRowid);
  tx(() => {
    for (const [k, v] of Object.entries(S)) run('INSERT INTO settings VALUES(?,?)', k, v);
    for (const [r, ps] of Object.entries(DEFAULTS)) for (const p of ps) run('INSERT INTO role_permissions VALUES(?,?)', r, p);
    mk('super', 'Demo Super Admin', 'super_admin'); mk('admin', 'Demo School Admin', 'admin'); mk('principal', 'Demo Principal', 'principal'); mk('bursar', 'Demo Bursar', 'bursar'); mk('librarian', 'Demo Librarian', 'librarian');
    const T = ['Mrs Adaeze Demo-Okoro', 'Mr Tunde Demo-Bello', 'Miss Halima Demo-Musa', 'Mr Emeka Demo-Eze', 'Mrs Funke Demo-Adeyemi', 'Mr Segun Demo-Balogun'].map((n, i) => mk('teacher' + (i + 1), n, 'teacher'));
    const levels = [['Kindergarten 1', 'Kindergarten'], ['Kindergarten 2', 'Kindergarten'], ['Nursery 1', 'Nursery'], ['Nursery 2', 'Nursery'], ['Nursery 3', 'Nursery'], ...[1, 2, 3, 4, 5, 6].map(n => ['Primary ' + n, 'Primary']), ...[1, 2, 3].map(n => ['JSS' + n, 'JSS']), ...[1, 2, 3].map(n => ['SS' + n, 'SS'])];
    const arms = [];
    levels.forEach(([n, st], i) => {
      const lid = Number(run('INSERT INTO levels(name,stage,sort_order) VALUES(?,?,?)', n, st, i + 1).lastInsertRowid);
      for (const a of (st === 'Primary' || st === 'JSS') && i % 2 === 0 ? ['A', 'B'] : ['A']) arms.push(Number(run('INSERT INTO class_arms(level_id,name,capacity,class_teacher_id) VALUES(?,?,?,?)', lid, a, 25, arms.length < 6 ? T[arms.length] : null).lastInsertRowid));
    });
    const sid1 = Number(run("INSERT INTO academic_sessions VALUES(NULL,'2025/2026','2025-09-01','2026-08-31','closed')").lastInsertRowid);
    const sid2 = Number(run("INSERT INTO academic_sessions VALUES(NULL,'2026/2027','2026-09-01','2027-08-31','active')").lastInsertRowid);
    [[sid1, 2025, 'closed'], [sid2, 2026, null]].forEach(([sid, y, st]) => [['First Term', `${y}-09-07`, `${y}-12-18`, `${y + 1}-01-11`], ['Second Term', `${y + 1}-01-11`, `${y + 1}-04-03`, `${y + 1}-04-19`], ['Third Term', `${y + 1}-04-19`, `${y + 1}-07-24`, `${y + 1}-09-06`]].forEach((t, i) =>
      run('INSERT INTO terms(session_id,name,start_date,end_date,next_resumption,status) VALUES(?,?,?,?,?,?)', sid, t[0], t[1], t[2], t[3], st || (i === 0 ? 'active' : 'upcoming'))));
    const FN = ['Chioma', 'Ibrahim', 'Temitope', 'Obinna', 'Aisha', 'Femi', 'Ngozi', 'Yusuf', 'Bukola', 'Kelechi', 'Zainab', 'Tobi', 'Amaka', 'Suleiman', 'Ifeoma', 'Dayo', 'Hauwa', 'Uche', 'Folake', 'Musa'], LN = ['Adebayo', 'Okafor', 'Bello', 'Eze', 'Danjuma', 'Ogunleye', 'Nwosu', 'Abubakar', 'Okeke', 'Lawal', 'Balogun', 'Igwe'], ST = ['Lagos', 'Anambra', 'Kano', 'Oyo', 'Enugu', 'Kaduna', 'Ogun', 'Rivers'];
    const pre = 'CHA', y = new Date().getFullYear(), parentIds = [];
    for (let i = 0; i < 30; i++) parentIds.push(Number(run('INSERT INTO parents(user_id,name,phone,email) VALUES(?,?,?,?)', i < 4 ? mk('parent' + (i + 1), `Demo Parent ${LN[i]}`, 'parent') : null, `Demo Parent ${LN[i % 12]}${i > 11 ? ' ' + (i - 11) : ''}`, `+23480${String(10000000 + i * 7919).slice(0, 8)}`, i < 4 ? `parent${i + 1}${DOM}` : null).lastInsertRowid));
    for (let i = 0; i < 64; i++) {
      const arm = arms[i % arms.length], yr = 2021 - Math.floor((i % arms.length) / 2) - 1 + (i % 3);
      const id = Number(run('INSERT INTO students(student_no,first_name,last_name,gender,dob,state_of_origin,address,class_arm_id,admitted_on,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', `${pre}/${y}/${String(next('student:' + y)).padStart(4, '0')}`, FN[i % 20], LN[(i * 5) % 12] + ' (Demo)', i % 2 ? 'Male' : 'Female', `${Math.max(2008, yr - 5 + (i % 4))}-0${1 + i % 9}-1${i % 9}`, ST[i % 8], `${i + 1} Demo Street, Lagos`, arm, '2025-09-08', Date.now()).lastInsertRowid);
      run('INSERT INTO student_class_history(student_id,class_arm_id,session_id,assigned_at) VALUES(?,?,?,?)', id, arm, sid2, Date.now());
      run('INSERT INTO parent_students VALUES(?,?,?)', parentIds[i % 30], id, i % 2 ? 'Mother' : 'Father');
    }
    const st = ['Submitted', 'Under Review', 'Interview Scheduled', 'Examination Pending', 'Approved', 'Waitlisted', 'Accepted', 'Rejected', 'Submitted'];
    st.forEach((s, i) => run('INSERT INTO admissions(ref,first_name,last_name,gender,dob,parent_name,parent_phone,parent_email,level_id,previous_school,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', `APP-${y}-${String(next('app:' + y)).padStart(4, '0')}`, FN[(i * 3) % 20], LN[i % 12] + ' (Demo)', i % 2 ? 'Male' : 'Female', `201${2 + i % 4}-04-1${i}`, `Demo Guardian ${i + 1}`, `+2348030000${100 + i}`, `guardian${i + 1}${DOM}`, 3 + (i % 8), i % 2 ? 'Little Stars Demo School' : null, s, Date.now() - i * 864e5));
    run("INSERT INTO audit_logs(user_name,action,entity,detail,at) VALUES('System','seed','database','Demo data loaded',?)", Date.now());
  });
  reload();
  seedAcademics();
  seedPhase3b();
  seedPhase4();
}

function seedAcademics() {
  const AC = require('./academics'), today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
  tx(() => {
    for (const [role, ps] of Object.entries(DEFAULTS)) for (const p of ps) run('INSERT OR IGNORE INTO role_permissions VALUES(?,?)', role, p);
    const SUB = [['ENG', 'English Language', 'Core'], ['MTH', 'Mathematics', 'Core'], ['BSC', 'Basic Science', 'Core'], ['SOS', 'Social Studies', 'Core'], ['CVE', 'Civic Education', 'Core'], ['CMP', 'Computer Studies', 'Core'], ['BTC', 'Basic Technology', 'Core'], ['BUS', 'Business Studies', 'Elective'], ['BIO', 'Biology', 'Core'], ['CHM', 'Chemistry', 'Core'], ['PHY', 'Physics', 'Core'], ['ECO', 'Economics', 'Elective'], ['LIT', 'Literacy', 'Early Years'], ['NUM', 'Numeracy', 'Early Years'], ['CRA', 'Creative Arts', 'Early Years']];
    const sid = {}; for (const [c, n, k] of SUB) { run('INSERT OR IGNORE INTO subjects(code,name,category) VALUES(?,?,?)', c, n, k); sid[c] = get('SELECT id FROM subjects WHERE code=?', c).id; }
    [['CA1', 'First CA', 10], ['CA2', 'Second CA', 10], ['ASG', 'Assignment / Project', 10], ['EXM', 'Examination', 70]].forEach((c, i) => run('INSERT OR IGNORE INTO assessment_components(code,name,max_score,sort) VALUES(?,?,?,?)', c[0], c[1], c[2], i));
    [[90, 'A1', 'Excellent'], [80, 'A2', 'Very good'], [70, 'B2', 'Good'], [65, 'B3', 'Good'], [60, 'C4', 'Credit'], [55, 'C5', 'Credit'], [50, 'C6', 'Credit'], [45, 'D7', 'Pass'], [40, 'E8', 'Pass'], [0, 'F9', 'Fail']].forEach(b => run('INSERT OR IGNORE INTO grade_bands(min_score,label,remark) VALUES(?,?,?)', ...b));
    const by = { Kindergarten: ['LIT', 'NUM', 'CRA'], Nursery: ['LIT', 'NUM', 'CRA'], Primary: ['ENG', 'MTH', 'BSC', 'SOS', 'CVE', 'CMP'], JSS: ['ENG', 'MTH', 'BSC', 'BTC', 'BUS', 'CVE', 'CMP'], SS: ['ENG', 'MTH', 'BIO', 'CHM', 'PHY', 'ECO', 'CVE'] };
    const T = all("SELECT id FROM users WHERE role='teacher' ORDER BY id").map(t => t.id), arms = all('SELECT a.id,l.stage FROM class_arms a JOIN levels l ON l.id=a.level_id ORDER BY l.sort_order,a.name');
    arms.forEach((a, ai) => by[a.stage].forEach((c, ci) => run('INSERT OR IGNORE INTO arm_subjects(class_arm_id,subject_id,teacher_id) VALUES(?,?,?)', a.id, sid[c], ai < 6 && T.length ? T[(ai + ci) % T.length] : null)));
    const term = get("SELECT id FROM terms WHERE status='active'"), cfg = AC.config(), admin = get("SELECT id FROM users WHERE role='admin'").id;
    if (term && arms.length >= 4 && get('SELECT COUNT(*) c FROM scores').c === 0) {
      arms.slice(0, 4).forEach((a, ai) => { for (const st of all("SELECT id FROM students WHERE class_arm_id=? AND status='Active'", a.id)) for (const s of all('SELECT subject_id FROM arm_subjects WHERE class_arm_id=?', a.id)) for (const c of cfg.components) {
        if (ai === 3 && (st.id + s.subject_id) % 4 === 0 && c.code === 'EXM') continue;
        const f = ((st.id * 37 + s.subject_id * 17 + c.id * 11) % 100) / 100; run('INSERT INTO scores(student_id,subject_id,term_id,class_arm_id,component_id,score,entered_by,updated_at) VALUES(?,?,?,?,?,?,?,?)', st.id, s.subject_id, term.id, a.id, c.id, Math.round(c.max_score * (0.42 + 0.5 * f) * 10) / 10, admin, Date.now()); } });
      run("INSERT INTO result_status(class_arm_id,term_id,status,snapshot,updated_by,updated_at) VALUES(?,?,'published',?,?,?)", arms[0].id, term.id, JSON.stringify(cfg), admin, Date.now());
      run("INSERT INTO result_status(class_arm_id,term_id,status,updated_by,updated_at) VALUES(?,?,'submitted',?,?)", arms[1].id, term.id, admin, Date.now());
      for (const st of all('SELECT id FROM students WHERE class_arm_id=?', arms[0].id)) run('INSERT INTO remarks VALUES(?,?,?,?)', st.id, term.id, 'A pleasant, hardworking pupil. Keep it up.', 'Commendable performance this term.');
    }
    if (get('SELECT COUNT(*) c FROM attendance').c === 0) {
      const days = []; for (let d = new Date(today + 'T12:00:00Z'); days.length < 12; d.setUTCDate(d.getUTCDate() - 1)) if (![0, 6].includes(d.getUTCDay())) days.push(d.toISOString().slice(0, 10));
      for (const st of all("SELECT id,class_arm_id FROM students WHERE status='Active' AND class_arm_id IS NOT NULL")) days.forEach((d, i) => { const k = st.id * 7 + i, s = k % 23 === 0 ? 'Absent' : k % 17 === 0 ? 'Late' : k % 31 === 0 ? 'Sick' : 'Present'; run('INSERT INTO attendance(student_id,date,class_arm_id,status,marked_by,marked_at) VALUES(?,?,?,?,?,?)', st.id, d, st.class_arm_id, s, admin, Date.now()); });
    }
    run("INSERT OR REPLACE INTO settings VALUES('phase','3')");
  });
  reload();
}

function seedPhase3b() {
  tx(() => {
    for (const [role, ps] of Object.entries(DEFAULTS)) for (const p of ps) run('INSERT OR IGNORE INTO role_permissions VALUES(?,?)', role, p);
    run("INSERT OR IGNORE INTO settings VALUES('promotion_pass_mark','45')");
    [['Assembly', '08:00', '08:20', 'assembly'], ['Period 1', '08:20', '09:00', 'lesson'], ['Period 2', '09:00', '09:40', 'lesson'], ['Short break', '09:40', '10:10', 'break'], ['Period 3', '10:10', '10:50', 'lesson'], ['Period 4', '10:50', '11:30', 'lesson'], ['Lunch', '11:30', '12:10', 'lunch'], ['Period 5', '12:10', '12:50', 'lesson'], ['Period 6', '12:50', '13:30', 'lesson']].forEach((p, i) => { if (!get('SELECT 1 FROM periods WHERE label=?', p[0])) run('INSERT INTO periods(sort,label,start_time,end_time,kind) VALUES(?,?,?,?,?)', i, p[0], p[1], p[2], p[3]); });
    ['Cognitive development', 'Language development', 'Social development', 'Emotional development', 'Physical development', 'Fine motor skills', 'Gross motor skills', 'Creativity', 'Communication', 'Numeracy', 'Literacy', 'Behaviour'].forEach((n, i) => run('INSERT OR IGNORE INTO dev_skills(name,sort) VALUES(?,?)', n, i));
    const admin = get("SELECT id FROM users WHERE role='admin'")?.id, term = get("SELECT id FROM terms WHERE status='active'"), arms = all('SELECT a.id FROM class_arms a JOIN levels l ON l.id=a.level_id ORDER BY l.sort_order,a.name');
    run("INSERT OR REPLACE INTO settings VALUES('phase','3b')");
    if (!admin || !term || arms.length < 6 || get('SELECT COUNT(*) c FROM timetable_slots').c) return;
    const lessons = all("SELECT id FROM periods WHERE kind='lesson' ORDER BY sort").map(p => p.id), busy = new Set();
    arms.slice(0, 6).forEach(a => { const subs = all('SELECT subject_id,teacher_id FROM arm_subjects WHERE class_arm_id=?', a.id); for (let d = 1; d <= 5; d++) lessons.forEach((pid, pi) => { for (let k = 0; k < subs.length; k++) { const s = subs[(d * 2 + pi + k) % subs.length], key = `${d}|${pid}|${s.teacher_id}`; if (s.teacher_id && busy.has(key)) continue; if (s.teacher_id) busy.add(key); run('INSERT INTO timetable_slots(class_arm_id,day,period_id,subject_id,room) VALUES(?,?,?,?,?)', a.id, d, pid, s.subject_id, null); break; } }); });
    const stu1 = get('SELECT id FROM students WHERE class_arm_id=? ORDER BY id LIMIT 1', arms[0].id).id;
    if (!get("SELECT 1 FROM users WHERE email='student1'||?", DOM)) { const uid = Number(run("INSERT INTO users(email,name,role,password_hash,created_at) VALUES(?,?,'student',?,?)", 'student1' + DOM, 'Demo Student (Kindergarten 1A)', A.hash(PASSWORD), Date.now()).lastInsertRowid); run('UPDATE students SET user_id=? WHERE id=?', uid, stu1); }
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }), plus = n => { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const x = get('SELECT * FROM arm_subjects WHERE class_arm_id=? ORDER BY subject_id LIMIT 1', arms[0].id), mk = (t, ins, due) => Number(run('INSERT INTO assignments(class_arm_id,subject_id,title,instructions,due_date,max_score,created_by,created_at) VALUES(?,?,?,?,?,10,?,?)', arms[0].id, x.subject_id, t, ins, due, x.teacher_id || admin, Date.now()).lastInsertRowid);
    const a1 = mk('Colour the shapes', 'Name each shape and colour it in. Write one sentence about your favourite.', plus(-5)), a2 = mk('My family picture', 'Draw your family and write the names.', plus(7));
    const st = all("SELECT id FROM students WHERE class_arm_id=? ORDER BY id", arms[0].id).slice(0, 4);
    st.forEach((s, i) => { if (i < 3) run('INSERT INTO submissions(assignment_id,student_id,text,submitted_at,is_late,score,feedback,graded_by,graded_at) VALUES(?,?,?,?,?,?,?,?,?)', a1, s.id, 'Circle, square, triangle. My favourite is the circle.', Date.now(), i === 2 ? 1 : 0, i === 0 ? 8 : null, i === 0 ? 'Very neat work!' : null, i === 0 ? admin : null, i === 0 ? Date.now() : null); });
    const sk = all('SELECT id,name FROM dev_skills WHERE active=1'), R5 = ['Excellent', 'Very Good', 'Good', 'Developing'];
    for (const a of arms.slice(0, 2)) for (const s of all("SELECT id FROM students WHERE class_arm_id=?", a.id)) sk.forEach((k, i) => run('INSERT OR IGNORE INTO dev_ratings VALUES(?,?,?,?,?)', s.id, term.id, k.id, k.name, R5[(s.id + i) % 4]));
    run("INSERT OR REPLACE INTO settings VALUES('phase','3b')");
  });
  reload();
}

function seedPhase4() {
  const F = require('./finance');
  tx(() => {
    for (const [role, ps] of Object.entries(DEFAULTS)) for (const p of ps) run('INSERT OR IGNORE INTO role_permissions VALUES(?,?)', role, p);
    run("INSERT OR IGNORE INTO settings VALUES('sibling_discount_percent','10')"); run("INSERT OR IGNORE INTO settings VALUES('payment_methods','cash,bank_transfer,pos')");
    ['Tuition', 'Registration', 'Admission', 'Books', 'Uniform', 'Examination', 'ICT', 'Transport', 'Boarding', 'Meals', 'Sports', 'Development levy', 'PTA', 'Miscellaneous'].forEach(n => run('INSERT OR IGNORE INTO fee_categories(name) VALUES(?)', n));
    run("INSERT OR REPLACE INTO settings VALUES('phase','4')");
  });
  const term = get("SELECT id FROM terms WHERE status='active'"), admin = get("SELECT id FROM users WHERE role='admin'")?.id, bursar = get("SELECT id FROM users WHERE role='bursar'")?.id;
  if (!term || !admin || get('SELECT COUNT(*) c FROM fee_items').c || !get('SELECT COUNT(*) c FROM students').c) { reload(); return; }
  const cat = n => get('SELECT id FROM fee_categories WHERE name=?', n).id, N = x => x * 100, today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
  const back = n => { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); }, fwd = n => back(-n);
  tx(() => {
    const T = { Kindergarten: 80000, Nursery: 100000, Primary: 120000, JSS: 160000, SS: 190000 }, B = { Kindergarten: 15000, Nursery: 15000, Primary: 25000, JSS: 30000, SS: 35000 };
    for (const l of all('SELECT id,stage FROM levels')) { const add = (c, a) => run('INSERT INTO fee_items(term_id,level_id,category_id,amount_kobo) VALUES(?,?,?,?)', term.id, l.id, cat(c), N(a)); add('Tuition', T[l.stage]); add('Registration', 10000); add('Books', B[l.stage]); add('Development levy', 10000); add('PTA', 2000); if (!['Kindergarten', 'Nursery'].includes(l.stage)) { add('Examination', 5000); add('ICT', 8000); } }
    F.generate({ termId: term.id, dueDate: fwd(30), userId: admin });
    all('SELECT id FROM invoices ORDER BY id').forEach((inv, i) => { const x = F.invoice(inv.id), pat = i % 4; if (pat === 3) return; const amt = pat === 0 ? x.due : Math.round(x.due * (pat === 1 ? 0.5 : 0.25) / 100) * 100, m = pat === 0 ? 'cash' : pat === 1 ? 'bank_transfer' : 'pos';
      run("INSERT INTO payments(receipt_no,invoice_id,amount_kobo,method,reference,paid_on,status,received_by,created_at) VALUES(?,?,?,?,?,?,'confirmed',?,?)", F.receiptNo(), inv.id, amt, m, pat === 0 ? null : `${m.toUpperCase()}-${1000 + i}`, back(i % 30), bursar || admin, Date.now()); });
    const pay = get("SELECT id FROM payments WHERE method='cash' ORDER BY id LIMIT 1"); if (pay) run("INSERT INTO refunds(payment_id,amount_kobo,reason,refunded_on,refunded_by) VALUES(?,?,'Overpaid levy (demo)',?,?)", pay.id, N(2000), back(3), admin);
    [['Utilities', 'Demo Power Ltd', 'Generator fuel and electricity', 185000, 'approved'], ['Supplies', 'Demo Stationers', 'Exercise books and chalk', 92500, 'approved'], ['Maintenance', 'Demo Builders', 'Classroom roof repair', 240000, 'approved'], ['Internet', 'Demo Telecom', 'Monthly internet subscription', 45000, 'approved'], ['Security', 'Demo Guards', 'Security services', 120000, 'approved'], ['Printing', 'Demo Print', 'Report card printing', 60000, 'pending'], ['Food', 'Demo Foods', 'Staff meals', 38000, 'pending'], ['Equipment', 'Demo Tech', 'Projector bulb', 27500, 'rejected']].forEach((e, i) => run('INSERT INTO expenses(category,vendor,description,amount_kobo,spent_on,method,status,requested_by,decided_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', e[0], e[1], e[2], N(e[3]), back(2 + i * 3), 'bank_transfer', e[4], bursar || admin, e[4] === 'pending' ? null : admin, Date.now()));
  });
  reload();
}
function ensure() {
  if (!get('SELECT COUNT(*) c FROM users').c) { console.log('Empty database: loading demo data...'); return seed(); }
  let ph = get("SELECT value FROM settings WHERE key='phase'")?.value;
  if (!ph) { console.log('Upgrading database to Phase 3...'); seedAcademics(); ph = '3'; }
  if (ph === '3') { console.log('Upgrading database to Phase 3b...'); seedPhase3b(); ph = '3b'; }
  if (ph === '3b') { console.log('Upgrading database to Phase 4...'); seedPhase4(); }
}
if (require.main === module) { if (process.argv.includes('--reset')) reset(); seed(); console.log(`Demo data loaded. Sign in with e.g. super${DOM} / ${PASSWORD}`); }
module.exports = { ensure, seed, reset, PASSWORD, DOM };
