const crypto = require('crypto');
const { all, get, run, tx } = require('./db');
const { can } = require('./rbac');
const F = require('./finance');
const EXP = ['Salaries', 'Utilities', 'Maintenance', 'Transport', 'Supplies', 'Food', 'Equipment', 'Internet', 'Security', 'Medical', 'Printing', 'Other'];
const MANUAL = ['cash', 'bank_transfer', 'pos'];

module.exports = ({ R, bad, S, D, I, E, audit, settings, studentFor }) => {
  const K = (b, k, o = {}) => { const v = Number(b[k]); if (b[k] === '' || b[k] == null || !Number.isFinite(v)) bad(`Enter ${k.replace(/_/g, ' ')} as a number.`); if (Math.round(v * 100) / 100 !== v) bad('Amounts can have at most 2 decimal places.'); if (v < (o.zero ? 0 : 0.01) || v > 1e9) bad('Enter an amount greater than zero.'); return Math.round(v * 100); };
  const termOr = id => (id ? get('SELECT t.*,s.name AS session FROM terms t JOIN academic_sessions s ON s.id=t.session_id WHERE t.id=?', +id) : get("SELECT t.*,s.name AS session FROM terms t JOIN academic_sessions s ON s.id=t.session_id WHERE t.status='active'")) || bad('Choose a term (there is no active term).', 409);
  const finance = u => { if (!(can(u.role, 'finance.view') || can(u.role, 'fees.view_own'))) bad('You do not have permission to do this.', 403); };
  const methods = () => F.setting('payment_methods', 'cash,bank_transfer,pos').split(',');
  const invFor = (u, id) => { const i = F.invoice(+id) || bad('Invoice not found.', 404); if (!can(u.role, 'finance.view')) { finance(u); studentFor(u, i.student_id); } return i; };

  // ----- fee structure -----
  R('GET', '/api/fees/categories', 'finance.view', () => ({ categories: all('SELECT * FROM fee_categories ORDER BY id') }));
  R('POST', '/api/fees/categories', 'finance.manage', ({ user, body }) => { const n = S(body, 'name', { max: 50 }); if (get('SELECT 1 FROM fee_categories WHERE name=? COLLATE NOCASE', n)) bad('That fee category already exists.', 409); const id = Number(run('INSERT INTO fee_categories(name) VALUES(?)', n).lastInsertRowid); audit(user, 'create', 'fee_category', id, n); return { id }; });
  R('GET', '/api/fees/structure', 'finance.view', ({ query }) => {
    const t = termOr(query.term), items = all('SELECT level_id,category_id,amount_kobo FROM fee_items WHERE term_id=?', t.id);
    return { term: t, categories: all('SELECT * FROM fee_categories WHERE active=1 ORDER BY id'), levels: all('SELECT id,name FROM levels WHERE active=1 ORDER BY sort_order').map(l => ({ ...l, items: items.filter(i => i.level_id === l.id) })) };
  });
  R('PUT', '/api/fees/structure', 'finance.manage', ({ user, body }) => {
    const t = termOr(body.term_id), lvl = I(body, 'level_id', 1, 1e9); if (t.status === 'closed') bad('Fees of a closed term cannot be changed.', 409);
    if (!get('SELECT 1 FROM levels WHERE id=?', lvl)) bad('Level not found.', 404); if (!Array.isArray(body.items)) bad('Provide the fee items.');
    const seen = new Set(), rows = body.items.filter(i => i.amount !== '' && i.amount != null).map(i => { const c = I(i, 'category_id', 1, 1e9); if (seen.has(c)) bad('A fee category is listed twice.'); seen.add(c); if (!get('SELECT 1 FROM fee_categories WHERE id=? AND active=1', c)) bad('Unknown fee category.'); return [c, K(i, 'amount')]; });
    tx(() => { run('DELETE FROM fee_items WHERE term_id=? AND level_id=?', t.id, lvl); for (const [c, a] of rows) run('INSERT INTO fee_items(term_id,level_id,category_id,amount_kobo) VALUES(?,?,?,?)', t.id, lvl, c, a); });
    audit(user, 'update', 'fee_structure', lvl, `${t.session} ${t.name}: ${rows.length} items`); return { ok: true };
  });

  // ----- invoices -----
  R('POST', '/api/invoices/generate', 'finance.manage', ({ user, body }) => {
    const t = termOr(body.term_id), due = D(body, 'due_date'), lvl = I(body, 'level_id', 1, 1e9, true); if (t.status === 'closed') bad('Invoices cannot be generated for a closed term.', 409);
    if (due < F.todayStr()) bad('The due date cannot be in the past.');
    const r = F.generate({ termId: t.id, levelId: lvl, dueDate: due, userId: user.id }); audit(user, 'generate_invoices', 'term', t.id, `${r.created} created, ${r.skipped_no_structure} skipped`); return r;
  });
  R('GET', '/api/invoices', 'finance.view', ({ query }) => {
    const t = termOr(query.term), c = ['i.term_id=?'], p = [t.id];
    if (query.q) { c.push("(s.first_name||' '||s.last_name LIKE ? OR s.student_no LIKE ? OR i.number LIKE ?)"); p.push(...Array(3).fill(`%${query.q}%`)); }
    let rows = all(`${F.BASE} WHERE ${c.join(' AND ')} ORDER BY s.last_name,s.first_name LIMIT 600`, ...p).map(F.shape);
    if (query.status) rows = rows.filter(r => r.label === query.status || (query.status === 'Overdue' && r.overdue));
    return { term: t, invoices: rows.map(r => ({ id: r.id, number: r.number, student: r.student, student_no: r.student_no, class_name: r.class_name, due_date: r.due_date, due: r.due, net_paid: r.net_paid, balance: r.balance, label: r.label, overdue: r.overdue })) };
  });
  R('GET', '/api/invoices/:id', 'auth', ({ user, params }) => {
    const i = invFor(user, params.id);
    return { invoice: i, items: all('SELECT description,amount_kobo FROM invoice_items WHERE invoice_id=?', i.id), adjustments: all('SELECT kind,label,amount_kobo FROM invoice_adjustments WHERE invoice_id=?', i.id),
      payments: all("SELECT p.id,p.receipt_no,p.amount_kobo,p.method,p.reference,p.paid_on,p.status,(SELECT COALESCE(SUM(amount_kobo),0) FROM refunds WHERE payment_id=p.id) AS refunded FROM payments p WHERE p.invoice_id=? AND p.status<>'failed' ORDER BY p.id", i.id), methods: methods().filter(m => m !== 'online'), can_manage: can(user.role, 'finance.manage'), can_approve: can(user.role, 'finance.approve') };
  });
  R('POST', '/api/invoices/:id/adjust', 'finance.manage', ({ user, params, body }) => {
    const i = F.invoice(+params.id) || bad('Invoice not found.', 404); if (i.status === 'cancelled') bad('This invoice is cancelled.', 409);
    const kind = E(body, 'kind', ['discount', 'scholarship']), label = S(body, 'label', { max: 100 }), amt = K(body, 'amount');
    if (i.due - amt < Math.max(i.net_paid, 0)) bad('That adjustment would reduce the amount due below what has already been paid. Refund the payment first.', 409);
    if (amt > i.due) bad('An adjustment cannot exceed the amount due.', 409);
    run('INSERT INTO invoice_adjustments(invoice_id,kind,label,amount_kobo,created_by,created_at) VALUES(?,?,?,?,?,?)', i.id, kind, label, amt, user.id, Date.now()); audit(user, 'adjust', 'invoice', i.number, `${kind} ${amt / 100}`); return { ok: true };
  });
  R('POST', '/api/invoices/:id/cancel', 'finance.approve', ({ user, params }) => {
    const i = F.invoice(+params.id) || bad('Invoice not found.', 404); if (i.status === 'cancelled') bad('Already cancelled.', 409);
    if (i.net_paid > 0) bad('This invoice has payments. Refund them before cancelling.', 409);
    run("UPDATE invoices SET status='cancelled' WHERE id=?", i.id); audit(user, 'cancel', 'invoice', i.number); return { ok: true };
  });

  // ----- payments -----
  R('POST', '/api/invoices/:id/payments', 'finance.manage', ({ user, params, body }) => {
    const i = F.invoice(+params.id) || bad('Invoice not found.', 404); if (i.status === 'cancelled') bad('This invoice is cancelled.', 409);
    const method = E(body, 'method', MANUAL); if (!methods().includes(method)) bad('That payment method is not enabled in settings.');
    const amt = K(body, 'amount'), paidOn = D(body, 'paid_on'), ref = S(body, 'reference', { opt: true, max: 60 }), note = S(body, 'note', { opt: true, max: 200 });
    if (paidOn > F.todayStr()) bad('The payment date cannot be in the future.');
    if (method !== 'cash' && !ref) bad('A reference is required for bank transfers and POS payments.');
    if (ref && get('SELECT 1 FROM payments WHERE reference=?', ref)) bad('A payment with that reference has already been recorded.', 409);
    if (amt > i.balance) bad(`The amount is more than the outstanding balance. Enter ${(i.balance / 100).toFixed(2)} or less.`, 409);
    const rn = tx(() => { const rn = F.receiptNo(); run("INSERT INTO payments(receipt_no,invoice_id,amount_kobo,method,reference,paid_on,status,note,received_by,created_at) VALUES(?,?,?,?,?,?,'confirmed',?,?,?)", rn, i.id, amt, method, ref, paidOn, note, user.id, Date.now()); return rn; });
    audit(user, 'payment', 'invoice', i.number, `${rn} ${amt / 100} ${method}`); const pid = get('SELECT id FROM payments WHERE receipt_no=?', rn).id; return { receipt_no: rn, payment_id: pid, balance: i.balance - amt };
  });
  R('POST', '/api/payments/:id/refund', 'finance.approve', ({ user, params, body }) => {
    const p = get("SELECT * FROM payments WHERE id=? AND status='confirmed'", +params.id) || bad('Payment not found.', 404), done = get('SELECT COALESCE(SUM(amount_kobo),0) s FROM refunds WHERE payment_id=?', p.id).s;
    const amt = K(body, 'amount'), reason = S(body, 'reason', { max: 200 }); if (amt > p.amount_kobo - done) bad(`At most ${((p.amount_kobo - done) / 100).toFixed(2)} can still be refunded on this payment.`, 409);
    run('INSERT INTO refunds(payment_id,amount_kobo,reason,refunded_on,refunded_by) VALUES(?,?,?,?,?)', p.id, amt, reason, F.todayStr(), user.id); audit(user, 'refund', 'payment', p.receipt_no, `${amt / 100}: ${reason}`); return { ok: true };
  });
  R('GET', '/api/payments/:id/receipt', 'auth', ({ user, params }) => {
    const p = get("SELECT p.*,u.name AS received_by_name FROM payments p LEFT JOIN users u ON u.id=p.received_by WHERE p.id=? AND p.status='confirmed'", +params.id) || bad('Receipt not found.', 404), i = invFor(user, p.invoice_id), set = settings();
    return { school: { name: set.school_name, address: set.address, phone: set.phone, email: set.email }, receipt_no: p.receipt_no, paid_on: p.paid_on, amount_kobo: p.amount_kobo, method: p.method, reference: p.reference, received_by: p.received_by_name || 'Online', student: i.student, student_no: i.student_no, class_name: i.class_name, invoice: i.number, term: i.term_name, balance: i.balance, currency: set.currency, refunded: get('SELECT COALESCE(SUM(amount_kobo),0) s FROM refunds WHERE payment_id=?', p.id).s };
  });
  R('GET', '/api/my/fees', 'fees.view_own', ({ user }) => {
    const rows = all(`${F.BASE} WHERE i.student_id IN (SELECT ps.student_id FROM parent_students ps JOIN parents p ON p.id=ps.parent_id WHERE p.user_id=?) ORDER BY i.id DESC`, user.id).map(F.shape);
    return { online: !!process.env.PAYSTACK_SECRET_KEY && methods().includes('online'), invoices: rows.map(r => ({ id: r.id, number: r.number, student: r.student, term: r.term_name, due_date: r.due_date, due: r.due, net_paid: r.net_paid, balance: r.balance, label: r.label, overdue: r.overdue })) };
  });

  // ----- online payments (Paystack). Disabled until PAYSTACK_SECRET_KEY is set; never marks paid without a verified, signed webhook. -----
  R('GET', '/api/payments/online/status', 'auth', () => ({ enabled: !!process.env.PAYSTACK_SECRET_KEY && methods().includes('online') }));
  R('POST', '/api/invoices/:id/online', 'fees.view_own', async ({ user, params }) => {
    if (!process.env.PAYSTACK_SECRET_KEY || !methods().includes('online')) bad('Online payment is not enabled for this school yet.', 409);
    const i = invFor(user, params.id); if (i.balance <= 0) bad('This invoice has nothing left to pay.', 409);
    const ref = 'OL-' + crypto.randomBytes(8).toString('hex'), email = user.email;
    const r = await fetch('https://api.paystack.co/transaction/initialize', { method: 'POST', headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, amount: i.balance, currency: 'NGN', reference: ref }) }).catch(() => null);
    const j = await r?.json().catch(() => null); if (!r?.ok || !j?.status) bad('The payment provider could not start this payment. Please try again later.', 502);
    run("INSERT INTO payments(invoice_id,amount_kobo,method,reference,paid_on,status,received_by,created_at) VALUES(?,?,'online',?,?,'pending',NULL,?)", i.id, i.balance, ref, F.todayStr(), Date.now()); return { authorization_url: j.data.authorization_url };
  });
  R('POST', '/api/webhooks/paystack', null, ({ req, body }) => {
    const key = process.env.PAYSTACK_SECRET_KEY; if (!key) bad('Online payments are not configured.', 503);
    const sig = String(req.headers['x-paystack-signature'] || ''), want = crypto.createHmac('sha512', key).update(req.rawBody || '').digest('hex');
    if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) bad('Invalid signature.', 401);
    if (body.event !== 'charge.success') return { ok: true, ignored: true };
    const d = body.data || {}, p = get("SELECT * FROM payments WHERE reference=? AND method='online'", String(d.reference || ''));
    if (!p) return { ok: true, ignored: true }; if (p.status === 'confirmed') return { ok: true, duplicate: true };
    if (d.status !== 'success' || d.currency !== 'NGN' || d.amount !== p.amount_kobo) { run("UPDATE payments SET status='failed',note='Amount, currency or status did not match' WHERE id=?", p.id); audit(null, 'online_mismatch', 'payment', p.reference); return { ok: true, mismatch: true }; }
    tx(() => run("UPDATE payments SET status='confirmed',receipt_no=?,paid_on=? WHERE id=? AND status='pending'", F.receiptNo(), F.todayStr(), p.id)); audit(null, 'online_payment', 'payment', p.reference, String(p.amount_kobo / 100)); return { ok: true };
  });

  // ----- expenses -----
  R('GET', '/api/expenses', 'finance.view', ({ user }) => ({ categories: EXP, can_manage: can(user.role, 'finance.manage'), can_approve: can(user.role, 'finance.approve'), me: user.id, expenses: all('SELECT e.*,u.name AS requested_by_name,d.name AS decided_by_name FROM expenses e LEFT JOIN users u ON u.id=e.requested_by LEFT JOIN users d ON d.id=e.decided_by ORDER BY e.id DESC LIMIT 300') }));
  R('POST', '/api/expenses', 'finance.manage', ({ user, body }) => {
    const id = Number(run('INSERT INTO expenses(category,vendor,description,amount_kobo,spent_on,method,reference,requested_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)', E(body, 'category', EXP), S(body, 'vendor', { opt: true, max: 80 }), S(body, 'description', { max: 200 }), K(body, 'amount'), (() => { const d = D(body, 'spent_on'); if (d > F.todayStr()) bad('The expense date cannot be in the future.'); return d; })(), S(body, 'method', { opt: true, max: 20 }), S(body, 'reference', { opt: true, max: 60 }), user.id, Date.now()).lastInsertRowid);
    audit(user, 'create', 'expense', id, body.description); return { id };
  });
  R('PUT', '/api/expenses/:id/decision', 'finance.approve', ({ user, params, body }) => {
    const e = get('SELECT * FROM expenses WHERE id=?', +params.id) || bad('Expense not found.', 404), dec = E(body, 'decision', ['approve', 'reject']);
    if (e.status !== 'pending') bad('This expense has already been decided.', 409); if (e.requested_by === user.id) bad('You cannot approve an expense you recorded yourself.', 403);
    run('UPDATE expenses SET status=?,decided_by=?,decision_note=? WHERE id=?', dec === 'approve' ? 'approved' : 'rejected', user.id, S(body, 'note', { opt: true, max: 200 }), e.id); audit(user, dec, 'expense', e.id, e.description); return { ok: true };
  });

  // ----- reports -----
  const cashEntries = () => [
    ...all("SELECT p.id,p.paid_on AS date,p.receipt_no AS ref,'Fees: '||s.first_name||' '||s.last_name||' ('||p.method||')' AS description,p.amount_kobo AS inflow,0 AS outflow FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN students s ON s.id=i.student_id WHERE p.status='confirmed'").map(r => ({ ...r, key: 'p' + r.id })),
    ...all("SELECT r.id,r.refunded_on AS date,p.receipt_no AS ref,'Refund: '||r.reason AS description,0 AS inflow,r.amount_kobo AS outflow FROM refunds r JOIN payments p ON p.id=r.payment_id").map(r => ({ ...r, key: 'r' + r.id })),
    ...all("SELECT id,spent_on AS date,'EXP-'||id AS ref,category||': '||description AS description,0 AS inflow,amount_kobo AS outflow FROM expenses WHERE status='approved'").map(r => ({ ...r, key: 'e' + r.id }))
  ].sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
  const book = (from, to) => { let bal = 0; const out = []; for (const e of cashEntries()) { bal += e.inflow - e.outflow; if ((!from || e.date >= from) && (!to || e.date <= to)) out.push({ ...e, balance: bal }); } const first = cashEntries().filter(e => from && e.date < from).reduce((a, e) => a + e.inflow - e.outflow, 0); return { opening: from ? first : 0, entries: out }; };
  R('GET', '/api/finance/cashbook', 'finance.view', ({ query }) => { const from = query.from ? D(query, 'from') : null, to = query.to ? D(query, 'to') : null, b = book(from, to); return { ...b, closing: b.entries.length ? b.entries[b.entries.length - 1].balance : b.opening }; });
  R('GET', '/api/finance/summary', 'finance.view', ({ query }) => {
    const t = termOr(query.term), inv = all(`${F.BASE} WHERE i.term_id=? AND i.status='open'`, t.id).map(F.shape), sum = (a, f) => a.reduce((x, r) => x + f(r), 0);
    const income = get("SELECT COALESCE(SUM(amount_kobo),0) s FROM payments WHERE status='confirmed' AND paid_on BETWEEN ? AND ?", t.start_date, t.end_date).s - get('SELECT COALESCE(SUM(amount_kobo),0) s FROM refunds WHERE refunded_on BETWEEN ? AND ?', t.start_date, t.end_date).s;
    const spent = get("SELECT COALESCE(SUM(amount_kobo),0) s FROM expenses WHERE status='approved' AND spent_on BETWEEN ? AND ?", t.start_date, t.end_date).s, due = sum(inv, r => r.due);
    const byClass = {}; inv.forEach(r => { const k = r.class_name || 'Unassigned'; (byClass[k] ??= { class_name: k, due: 0, collected: 0, outstanding: 0 }); byClass[k].due += r.due; byClass[k].collected += r.net_paid; byClass[k].outstanding += Math.max(r.balance, 0); });
    return { term: t, invoices: inv.length, billed: sum(inv, r => r.gross), discounts: sum(inv, r => r.adj), due, collected: sum(inv, r => r.net_paid), outstanding: sum(inv, r => Math.max(r.balance, 0)), rate: due ? Math.round(1000 * sum(inv, r => r.net_paid) / due) / 10 : null, overdue: inv.filter(r => r.overdue).length, income, expenses: spent, net: income - spent, byClass: Object.values(byClass),
      byMethod: all("SELECT p.method,SUM(p.amount_kobo) AS total,COUNT(*) AS n FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE p.status='confirmed' AND i.term_id=? GROUP BY p.method", t.id), byCategory: all("SELECT category,SUM(amount_kobo) AS total FROM expenses WHERE status='approved' AND spent_on BETWEEN ? AND ? GROUP BY category ORDER BY total DESC", t.start_date, t.end_date) };
  });
  const cell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const naira = k => (k / 100).toFixed(2);
  R('GET', '/api/finance/export', 'finance.view', ({ user, query }) => {
    const type = E(query, 'type', ['invoices', 'outstanding', 'payments', 'cashbook']); let head, rows;
    if (type === 'invoices' || type === 'outstanding') { const t = termOr(query.term); let r = all(`${F.BASE} WHERE i.term_id=? ORDER BY s.last_name`, t.id).map(F.shape); if (type === 'outstanding') r = r.filter(x => x.balance > 0); head = ['Invoice', 'Student ID', 'Student', 'Class', 'Due date', 'Amount due', 'Paid', 'Balance', 'Status']; rows = r.map(x => [x.number, x.student_no, x.student, x.class_name, x.due_date, naira(x.due), naira(x.net_paid), naira(x.balance), x.label]); }
    else if (type === 'payments') { head = ['Receipt', 'Date', 'Student', 'Invoice', 'Method', 'Reference', 'Amount']; rows = all("SELECT p.receipt_no,p.paid_on,s.first_name||' '||s.last_name AS st,i.number,p.method,p.reference,p.amount_kobo FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN students s ON s.id=i.student_id WHERE p.status='confirmed' ORDER BY p.paid_on,p.id").map(x => [x.receipt_no, x.paid_on, x.st, x.number, x.method, x.reference, naira(x.amount_kobo)]); }
    else { const b = book(query.from || null, query.to || null); head = ['Date', 'Reference', 'Description', 'Money in', 'Money out', 'Balance']; rows = b.entries.map(e => [e.date, e.ref, e.description, naira(e.inflow), naira(e.outflow), naira(e.balance)]); }
    audit(user, 'export', 'finance', type); return { _csv: [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n', _file: `${type}.csv` };
  });
};
