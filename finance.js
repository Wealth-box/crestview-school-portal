const { all, get, run, tx, next } = require('./db');
const setting = (k, d) => get('SELECT value FROM settings WHERE key=?', k)?.value ?? d;
const todayStr = () => new Date().toLocaleDateString('en-CA', { timeZone: setting('timezone', 'Africa/Lagos') });
const BASE = `SELECT i.*,s.first_name,s.last_name,s.student_no,l.name||' '||a.name AS class_name,t.name AS term_name,
 (SELECT COALESCE(SUM(amount_kobo),0) FROM invoice_items WHERE invoice_id=i.id) AS gross,
 (SELECT COALESCE(SUM(amount_kobo),0) FROM invoice_adjustments WHERE invoice_id=i.id) AS adj,
 (SELECT COALESCE(SUM(amount_kobo),0) FROM payments WHERE invoice_id=i.id AND status='confirmed') AS paid,
 (SELECT COALESCE(SUM(r.amount_kobo),0) FROM refunds r JOIN payments p ON p.id=r.payment_id WHERE p.invoice_id=i.id) AS refunded
 FROM invoices i JOIN students s ON s.id=i.student_id JOIN terms t ON t.id=i.term_id LEFT JOIN class_arms a ON a.id=s.class_arm_id LEFT JOIN levels l ON l.id=a.level_id`;
function shape(r) {
  const due = r.gross - r.adj, net = r.paid - r.refunded, cancelled = r.status === 'cancelled', balance = cancelled ? 0 : due - net;
  return { ...r, student: `${r.first_name} ${r.last_name}`, due, net_paid: net, balance, label: cancelled ? 'Cancelled' : net >= due ? 'Paid' : net > 0 ? 'Part-paid' : 'Unpaid', overdue: !cancelled && balance > 0 && r.due_date < todayStr() };
}
const invoice = id => { const r = get(`${BASE} WHERE i.id=?`, id); return r && shape(r); };
const pad = n => String(n).padStart(4, '0');
function generate({ termId, levelId, dueDate, userId }) {
  const pct = +setting('sibling_discount_percent', '0'), year = new Date().getFullYear(); let created = 0, existing = 0, skipped = 0, siblings = 0;
  const students = all(`SELECT s.id,s.first_name,s.last_name,a.level_id FROM students s JOIN class_arms a ON a.id=s.class_arm_id WHERE s.status='Active' ${levelId ? 'AND a.level_id=?' : ''} ORDER BY s.id`, ...(levelId ? [levelId] : []));
  tx(() => { for (const s of students) {
    if (get('SELECT 1 FROM invoices WHERE student_id=? AND term_id=?', s.id, termId)) { existing++; continue; }
    const items = all('SELECT fi.category_id,fi.amount_kobo,c.name FROM fee_items fi JOIN fee_categories c ON c.id=fi.category_id WHERE fi.term_id=? AND fi.level_id=? ORDER BY c.id', termId, s.level_id);
    if (!items.length) { skipped++; continue; }
    const id = Number(run('INSERT INTO invoices(number,student_id,term_id,issued_on,due_date,created_by) VALUES(?,?,?,?,?,?)', `INV-${year}-${pad(next('inv:' + year))}`, s.id, termId, todayStr(), dueDate, userId ?? null).lastInsertRowid);
    for (const it of items) run('INSERT INTO invoice_items(invoice_id,category_id,description,amount_kobo) VALUES(?,?,?,?)', id, it.category_id, it.name, it.amount_kobo);
    if (pct > 0 && get("SELECT 1 FROM parent_students a JOIN parent_students b ON a.parent_id=b.parent_id JOIN students sb ON sb.id=b.student_id WHERE a.student_id=? AND b.student_id<? AND sb.status='Active'", s.id, s.id)) {
      const gross = items.reduce((a, x) => a + x.amount_kobo, 0); run("INSERT INTO invoice_adjustments(invoice_id,kind,label,amount_kobo,created_by,created_at) VALUES(?,'sibling',?,?,?,?)", id, `Sibling discount (${pct}%)`, Math.round(gross * pct / 100), userId ?? null, Date.now()); siblings++;
    }
    created++;
  } });
  return { created, existing, skipped_no_structure: skipped, sibling_discounts: siblings };
}
const receiptNo = () => { const y = new Date().getFullYear(); return `RCT-${y}-${pad(next('rct:' + y))}`; };
module.exports = { setting, todayStr, BASE, shape, invoice, generate, receiptNo, pad };
