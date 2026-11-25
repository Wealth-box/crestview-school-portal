const { all, get } = require('./db');
const ATT = ['Present', 'Absent', 'Late', 'Excused', 'Sick', 'On leave'];
const config = () => ({ components: all('SELECT id,code,name,max_score FROM assessment_components ORDER BY sort,id'), bands: all('SELECT min_score,label,remark FROM grade_bands ORDER BY min_score DESC') });
const gradeOf = (bands, t) => { if (t == null) return null; for (const b of bands) if (t >= b.min_score) return b; return bands[bands.length - 1]; };
const r1 = x => Math.round(x * 10) / 10;
// Attendance %: (Present + Late) / days recorded, excluding Excused, Sick and On leave days.
function attSummary(studentId, from, to) {
  const c = Object.fromEntries(ATT.map(a => [a, 0]));
  for (const r of all('SELECT status,COUNT(*) n FROM attendance WHERE student_id=? AND date BETWEEN ? AND ? GROUP BY status', studentId, from, to)) c[r.status] = r.n;
  const counted = c.Present + c.Late + c.Absent, total = Object.values(c).reduce((a, b) => a + b, 0);
  return { counts: c, days: total, pct: counted ? r1(100 * (c.Present + c.Late) / counted) : null };
}
function compute(armId, termId) {
  const rs = get('SELECT * FROM result_status WHERE class_arm_id=? AND term_id=?', armId, termId), status = rs?.status || 'open';
  const cfg = status === 'published' && rs.snapshot ? JSON.parse(rs.snapshot) : config();
  const term = get('SELECT * FROM terms WHERE id=?', termId);
  const subjects = all('SELECT s.id,s.name,s.code,x.teacher_id,u.name AS teacher FROM arm_subjects x JOIN subjects s ON s.id=x.subject_id LEFT JOIN users u ON u.id=x.teacher_id WHERE x.class_arm_id=? ORDER BY s.name', armId);
  const students = term.status === 'active'
    ? all("SELECT id,student_no,first_name,last_name FROM students WHERE class_arm_id=? AND status='Active' ORDER BY last_name,first_name", armId)
    : all('SELECT DISTINCT st.id,st.student_no,st.first_name,st.last_name FROM scores sc JOIN students st ON st.id=sc.student_id WHERE sc.class_arm_id=? AND sc.term_id=? ORDER BY st.last_name,st.first_name', armId, termId);
  const m = new Map(all('SELECT student_id,subject_id,component_id,score FROM scores WHERE class_arm_id=? AND term_id=?', armId, termId).map(r => [`${r.student_id}|${r.subject_id}|${r.component_id}`, r.score]));
  const stats = {}; subjects.forEach(s => stats[s.id] = { vals: [] });
  const rows = students.map(st => {
    let missing = 0, sum = 0, n = 0; const sc = {};
    for (const s of subjects) {
      const comps = {}; let filled = 0, tot = 0;
      for (const c of cfg.components) { const v = m.get(`${st.id}|${s.id}|${c.id}`) ?? null; comps[c.code] = v; if (v != null) { filled++; tot += v; } }
      if (filled < cfg.components.length) missing++;
      const total = filled ? r1(tot) : null, g = gradeOf(cfg.bands, total);
      sc[s.id] = { comps, total, grade: g?.label ?? null, remark: g?.remark ?? null, complete: filled === cfg.components.length };
      if (total != null) { sum += total; n++; stats[s.id].vals.push(total); }
    }
    return { id: st.id, student_no: st.student_no, name: `${st.first_name} ${st.last_name}`, scores: sc, total: r1(sum), average: n ? r1(sum / n) : null, missing, position: null };
  });
  const ranked = rows.filter(r => r.average != null).sort((a, b) => b.average - a.average);
  ranked.forEach((r, i) => r.position = i && r.average === ranked[i - 1].average ? ranked[i - 1].position : i + 1);
  const subjStats = {}; for (const s of subjects) { const v = stats[s.id].vals; subjStats[s.id] = v.length ? { avg: r1(v.reduce((a, b) => a + b, 0) / v.length), high: Math.max(...v), low: Math.min(...v), count: v.length } : null; }
  const avgs = ranked.map(r => r.average);
  return { status, term, components: cfg.components, bands: cfg.bands, subjects, students: rows, subjStats, classAverage: avgs.length ? r1(avgs.reduce((a, b) => a + b, 0) / avgs.length) : null, missingTotal: rows.reduce((a, r) => a + r.missing, 0) };
}
module.exports = { ATT, config, gradeOf, compute, attSummary };
