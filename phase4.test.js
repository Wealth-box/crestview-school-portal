const test = require('node:test'), { before, after } = require('node:test'), assert = require('node:assert/strict'), os = require('os'), path = require('path'), crypto = require('crypto');
process.env.DB_FILE = path.join(os.tmpdir(), `portal-p4-${process.pid}.db`); process.env.PAYSTACK_SECRET_KEY = 'sk_test_unit';
const seed = require('../src/seed'); seed.seed();
const { start } = require('../server'); const { get, all, run } = require('../src/db'); const F = require('../src/finance');
const PW = seed.PASSWORD, DOM = seed.DOM; let base, srv; const cache = {};
before(async () => { srv = await start(0); base = 'http://127.0.0.1:' + srv.address().port; }); after(() => srv.close());
async function call(c, method, url, body, raw) { const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(c?.cookie ? { Cookie: c.cookie } : {}), ...(c?.csrf ? { 'X-CSRF-Token': c.csrf } : {}), ...(raw?.headers || {}) }, body: raw ? raw.body : body ? JSON.stringify(body) : undefined }); const text = await r.text(); let b = {}; try { b = JSON.parse(text); } catch { } return { status: r.status, body: b, text, type: r.headers.get('content-type') }; }
async function login(who) { if (cache[who]) return cache[who]; const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: who + DOM, password: PW }) }); const b = await r.json(); return cache[who] = { cookie: r.headers.get('set-cookie').split(';')[0], csrf: b.csrf }; }
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }), term = () => get("SELECT id FROM terms WHERE status='active'").id;
const inv = async (c, status) => (await call(c, 'GET', `/api/invoices?term=${term()}&status=${status}`)).body.invoices;
const pay = (c, id, o) => call(c, 'POST', `/api/invoices/${id}/payments`, { method: 'cash', paid_on: today, ...o });

test('seed: invoices are internally consistent and nothing is overpaid', () => {
  for (const r of all('SELECT id FROM invoices')) { const x = F.invoice(r.id); assert.equal(x.due, x.gross - x.adj); assert.ok(x.net_paid <= x.due, x.number); assert.ok(Number.isInteger(x.due)); }
});
test('fee structure validation and permissions', async () => {
  const b = await login('bursar'), t = await login('teacher1'), p = await login('principal'), lvl = get('SELECT id FROM levels LIMIT 1').id, tuition = get("SELECT id FROM fee_categories WHERE name='Tuition'").id;
  assert.equal((await call(t, 'GET', '/api/fees/structure')).status, 403); assert.equal((await call(p, 'PUT', '/api/fees/structure', { term_id: term(), level_id: lvl, items: [] })).status, 403, 'principal views only');
  for (const amount of [12.345, -5, 0, 'abc', 2e9]) assert.equal((await call(b, 'PUT', '/api/fees/structure', { term_id: term(), level_id: lvl, items: [{ category_id: tuition, amount }] })).status, 400, String(amount));
  assert.equal((await call(b, 'PUT', '/api/fees/structure', { term_id: term(), level_id: lvl, items: [{ category_id: tuition, amount: 1 }, { category_id: tuition, amount: 2 }] })).status, 400, 'duplicate category');
});
test('invoice generation: idempotent, skips levels without fees, rejects past due dates', async () => {
  const b = await login('bursar'), ad = await login('admin'), g = o => call(b, 'POST', '/api/invoices/generate', { term_id: term(), due_date: '2099-01-01', ...o });
  assert.equal((await g({ due_date: '2020-01-01' })).status, 400);
  const again = await g({}); assert.equal(again.body.created, 0); assert.ok(again.body.existing >= 60);
  const lv = await call(ad, 'POST', '/api/levels', { name: 'Test Level', stage: 'SS', sort_order: 99 }), arm = await call(ad, 'POST', '/api/arms', { level_id: lv.body.id, name: 'A', capacity: 5 });
  await call(ad, 'POST', '/api/students', { first_name: 'Fee', last_name: 'Tester', class_arm_id: arm.body.id });
  const skip = await g({ level_id: lv.body.id }); assert.equal(skip.body.created, 0); assert.equal(skip.body.skipped_no_structure, 1);
  const tuition = get("SELECT id FROM fee_categories WHERE name='Tuition'").id;
  assert.equal((await call(b, 'PUT', '/api/fees/structure', { term_id: term(), level_id: lv.body.id, items: [{ category_id: tuition, amount: 1234.56 }] })).status, 200);
  assert.equal((await g({ level_id: lv.body.id })).body.created, 1);
  const i = get("SELECT i.id FROM invoices i JOIN students s ON s.id=i.student_id WHERE s.last_name='Tester'").id; assert.equal(F.invoice(i).due, 123456, 'kobo is exact');
  await call(b, 'PUT', '/api/fees/structure', { term_id: term(), level_id: lv.body.id, items: [{ category_id: tuition, amount: 999 }] }); assert.equal(F.invoice(i).due, 123456, 'later fee changes never alter issued invoices');
});
test('sibling discount applies to later siblings only, using the configured percentage', () => {
  const adj = all("SELECT a.*,(SELECT COALESCE(SUM(amount_kobo),0) FROM invoice_items WHERE invoice_id=a.invoice_id) g FROM invoice_adjustments a WHERE kind='sibling'"); assert.ok(adj.length > 0);
  for (const a of adj) assert.equal(a.amount_kobo, Math.round(a.g * 10 / 100));
  const withAdj = new Set(adj.map(a => a.invoice_id)), first = get("SELECT MIN(student_id) m FROM parent_students WHERE parent_id=(SELECT parent_id FROM parent_students GROUP BY parent_id HAVING COUNT(*)>1 LIMIT 1)").m, fi = get('SELECT id FROM invoices WHERE student_id=?', first);
  assert.ok(!withAdj.has(fi.id), 'the eldest enrolled sibling pays full fees');
});
test('payments: every rule that protects the ledger', async () => {
  const b = await login('bursar'), [x] = await inv(b, 'Unpaid'), id = x.id;
  assert.equal((await pay(b, id, { amount: x.balance / 100 + 0.01 })).status, 409, 'overpayment'); assert.equal((await pay(b, id, { amount: 0 })).status, 400); assert.equal((await pay(b, id, { amount: 10.005 })).status, 400, '3 decimals');
  assert.equal((await pay(b, id, { amount: 0.1 + 0.2 })).status, 400, 'float noise rejected'); assert.equal((await pay(b, id, { amount: 10, paid_on: '2999-01-01' })).status, 400, 'future');
  assert.equal((await pay(b, id, { amount: 10, method: 'pos' })).status, 400, 'pos needs a reference'); assert.equal((await pay(b, id, { amount: 10, method: 'cheque' })).status, 400); assert.equal((await pay(b, id, { amount: 10, method: 'online' })).status, 400, 'online cannot be typed in by hand');
  const half = Math.floor(x.balance / 200), p1 = await pay(b, id, { amount: half, method: 'bank_transfer', reference: 'TRF-UNIT-1' }); assert.equal(p1.status, 200);
  assert.equal((await pay(b, id, { amount: 1, method: 'bank_transfer', reference: 'TRF-UNIT-1' })).status, 409, 'duplicate reference');
  assert.equal(F.invoice(id).label, 'Part-paid');
  const rest = F.invoice(id).balance / 100, p2 = await pay(b, id, { amount: rest }); assert.equal(p2.status, 200); assert.notEqual(p1.body.receipt_no, p2.body.receipt_no); assert.equal(F.invoice(id).label, 'Paid');
  assert.equal((await pay(b, id, { amount: 1 })).status, 409, 'nothing left to pay');
  await call(await login('super'), 'PUT', '/api/settings', { payment_methods: 'cash' }); assert.equal((await pay(b, (await inv(b, 'Unpaid'))[0].id, { amount: 5, method: 'bank_transfer', reference: 'TRF-X' })).status, 400, 'disabled method');
  await call(await login('super'), 'PUT', '/api/settings', { payment_methods: 'cash,bank_transfer,pos' });
});
test('refunds need approval authority and cannot exceed the payment', async () => {
  const b = await login('bursar'), ad = await login('admin'), [x] = await inv(b, 'Unpaid'), p = await pay(b, x.id, { amount: 100 });
  assert.equal((await call(b, 'POST', `/api/payments/${p.body.payment_id}/refund`, { amount: 10, reason: 'x' })).status, 403, 'bursar cannot self-approve refunds');
  assert.equal((await call(ad, 'POST', `/api/payments/${p.body.payment_id}/refund`, { amount: 100.01, reason: 'too much' })).status, 409);
  assert.equal((await call(ad, 'POST', `/api/payments/${p.body.payment_id}/refund`, { amount: 40, reason: 'Duplicate payment' })).status, 200);
  assert.equal(F.invoice(x.id).net_paid, 6000); assert.equal((await call(ad, 'POST', `/api/payments/${p.body.payment_id}/refund`, { amount: 60.01, reason: 'again' })).status, 409);
  assert.equal((await call(ad, 'POST', `/api/payments/${p.body.payment_id}/refund`, { amount: 60, reason: 'rest' })).status, 200); assert.equal(F.invoice(x.id).net_paid, 0);
});
test('discounts, scholarships and cancellation guard what has been paid', async () => {
  const b = await login('bursar'), ad = await login('admin'), list = await inv(b, 'Unpaid'), x = list[1];
  assert.equal((await call(b, 'POST', `/api/invoices/${x.id}/adjust`, { kind: 'sibling', label: 'x', amount: 1 })).status, 400, 'only discount/scholarship by hand');
  assert.equal((await call(b, 'POST', `/api/invoices/${x.id}/adjust`, { kind: 'scholarship', label: 'Merit scholarship', amount: 5000 })).status, 200); assert.equal(F.invoice(x.id).due, x.due - 500000);
  await pay(b, x.id, { amount: (x.due - 500000) / 100 - 1 }); assert.equal((await call(b, 'POST', `/api/invoices/${x.id}/adjust`, { kind: 'discount', label: 'late', amount: 100 })).status, 409, 'would push due below paid');
  assert.equal((await call(ad, 'POST', `/api/invoices/${x.id}/cancel`)).status, 409, 'has payments'); assert.equal((await call(b, 'POST', `/api/invoices/${list[2].id}/cancel`)).status, 403);
  assert.equal((await call(ad, 'POST', `/api/invoices/${list[2].id}/cancel`)).status, 200); assert.equal((await pay(b, list[2].id, { amount: 1 })).status, 409, 'cancelled invoices take no payments');
});
test('parents see only their own children, and can never record payments', async () => {
  const p = await login('parent1'), b = await login('bursar'), mine = (await call(p, 'GET', '/api/my/fees')).body.invoices, kids = new Set((await call(p, 'GET', '/api/students?status=')).body.students.map(s => s.id));
  assert.ok(mine.length >= 2); for (const i of mine) assert.ok(kids.has(get('SELECT student_id s FROM invoices WHERE id=?', i.id).s));
  const stranger = get('SELECT id FROM invoices WHERE student_id NOT IN (' + [...kids].join(',') + ') LIMIT 1').id;
  assert.equal((await call(p, 'GET', `/api/invoices/${stranger}`)).status, 404); assert.equal((await call(p, 'GET', `/api/invoices/${mine[0].id}`)).status, 200);
  assert.equal((await pay(p, mine[0].id, { amount: 1 })).status, 403); assert.equal((await call(p, 'GET', '/api/invoices')).status, 403); assert.equal((await call(p, 'GET', '/api/finance/summary')).status, 403);
  const rp = get("SELECT p.id FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE i.student_id IN (" + [...kids].join(',') + ") AND p.status='confirmed' LIMIT 1"), op = get("SELECT p.id FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE i.student_id NOT IN (" + [...kids].join(',') + ") AND p.status='confirmed' LIMIT 1");
  if (rp) assert.equal((await call(p, 'GET', `/api/payments/${rp.id}/receipt`)).status, 200); assert.equal((await call(p, 'GET', `/api/payments/${op.id}/receipt`)).status, 404);
  assert.equal((await call(await login('teacher1'), 'GET', '/api/invoices')).status, 403); assert.equal((await call(b, 'GET', `/api/invoices/${stranger}`)).status, 200);
});
test('expenses: separation of duties and only approved spending reaches the books', async () => {
  const b = await login('bursar'), ad = await login('admin'), pr = await login('principal'), e = { category: 'Supplies', vendor: 'Unit Vendor', description: 'Markers', amount: 5000, spent_on: today };
  assert.equal((await call(b, 'POST', '/api/expenses', { ...e, spent_on: '2999-01-01' })).status, 400); assert.equal((await call(b, 'POST', '/api/expenses', { ...e, category: 'Gifts' })).status, 400);
  const id = (await call(b, 'POST', '/api/expenses', e)).body.id, dec = (c, d) => call(c, 'PUT', `/api/expenses/${id}/decision`, { decision: d });
  assert.equal((await dec(b, 'approve')).status, 403); const own = (await call(ad, 'POST', '/api/expenses', e)).body.id;
  assert.equal((await call(ad, 'PUT', `/api/expenses/${own}/decision`, { decision: 'approve' })).status, 403, 'cannot approve your own'); assert.equal((await call(pr, 'PUT', `/api/expenses/${own}/decision`, { decision: 'approve' })).status, 200);
  const before = (await call(ad, 'GET', '/api/finance/cashbook')).body.closing; assert.equal((await dec(ad, 'approve')).status, 200); assert.equal((await dec(ad, 'reject')).status, 409);
  assert.equal((await call(ad, 'GET', '/api/finance/cashbook')).body.closing, before - 500000);
  const rej = (await call(b, 'POST', '/api/expenses', e)).body.id; await call(ad, 'PUT', `/api/expenses/${rej}/decision`, { decision: 'reject' }); assert.equal((await call(ad, 'GET', '/api/finance/cashbook')).body.closing, before - 500000, 'rejected spending is not in the books');
});
test('cashbook, summary and invoice list all agree to the kobo', async () => {
  const ad = await login('admin'), cb = (await call(ad, 'GET', '/api/finance/cashbook')).body, sm = (await call(ad, 'GET', `/api/finance/summary?term=${term()}`)).body, list = (await call(ad, 'GET', `/api/invoices?term=${term()}`)).body.invoices;
  const inflow = get("SELECT SUM(amount_kobo) s FROM payments WHERE status='confirmed'").s, refunds = get('SELECT SUM(amount_kobo) s FROM refunds').s, spend = get("SELECT SUM(amount_kobo) s FROM expenses WHERE status='approved'").s;
  assert.equal(cb.closing, inflow - refunds - spend); let run_ = cb.opening; for (const e of cb.entries) { run_ += e.inflow - e.outflow; assert.equal(e.balance, run_); }
  assert.equal(sm.collected, list.filter(i => i.label !== 'Cancelled').reduce((a, i) => a + i.net_paid, 0)); assert.equal(sm.outstanding, list.reduce((a, i) => a + Math.max(i.balance, 0), 0));
  assert.equal(sm.billed - sm.discounts, sm.due); assert.equal(sm.byMethod.reduce((a, m) => a + m.total, 0) >= sm.collected, true); assert.equal(sm.net, sm.income - sm.expenses);
  const mid = cb.entries[Math.floor(cb.entries.length / 2)].date, ranged = (await call(ad, 'GET', `/api/finance/cashbook?from=${mid}`)).body; assert.equal(ranged.closing, cb.closing);
});
test('CSV export: correct type, header, and spreadsheet formula injection is neutralised', async () => {
  const b = await login('bursar'), ad = await login('admin'), arm = get('SELECT id FROM class_arms LIMIT 1').id;
  await call(ad, 'POST', '/api/students', { first_name: '=HYPERLINK("http://evil")', last_name: 'Csv', class_arm_id: arm }); await call(b, 'POST', '/api/invoices/generate', { term_id: term(), due_date: '2099-01-01' });
  const r = await call(b, 'GET', `/api/finance/export?type=invoices&term=${term()}`); assert.match(r.type, /text\/csv/); assert.match(r.text, /^Invoice,Student ID,Student,Class,Due date,Amount due,Paid,Balance,Status/);
  assert.ok(!/(^|,)=HYPERLINK/m.test(r.text), 'no cell may start with ='); assert.ok(r.text.includes(`'=HYPERLINK`));
  assert.equal((await call(await login('parent1'), 'GET', '/api/finance/export?type=payments')).status, 403); assert.equal((await call(b, 'GET', '/api/finance/export?type=hack')).status, 400);
});
test('online payments: signed webhook only, idempotent, amount must match, never trusts the client', async () => {
  const b = await login('bursar'), [x] = await inv(b, 'Unpaid'), key = process.env.PAYSTACK_SECRET_KEY, amt = Math.floor(x.balance / 2);
  run("INSERT INTO payments(invoice_id,amount_kobo,method,reference,paid_on,status,created_at) VALUES(?,?,'online','OL-UNIT1',?, 'pending',?)", x.id, amt, today, Date.now()); run("INSERT INTO payments(invoice_id,amount_kobo,method,reference,paid_on,status,created_at) VALUES(?,?,'online','OL-UNIT2',?, 'pending',?)", x.id, amt, today, Date.now());
  const hook = (ev, sigOverride) => { const body = JSON.stringify(ev); return call(null, 'POST', '/api/webhooks/paystack', null, { body, headers: { 'x-paystack-signature': sigOverride ?? crypto.createHmac('sha512', key).update(body).digest('hex') } }); };
  const ev = (ref, amount, status = 'success') => ({ event: 'charge.success', data: { reference: ref, amount, currency: 'NGN', status } });
  assert.equal((await hook(ev('OL-UNIT1', amt), 'bad')).status, 401); assert.equal((await hook(ev('OL-UNIT1', amt), 'a'.repeat(128))).status, 401); assert.equal(F.invoice(x.id).net_paid, 0, 'pending money is not counted');
  assert.equal((await hook(ev('OL-UNIT1', amt))).status, 200); assert.equal(F.invoice(x.id).net_paid, amt); assert.ok(get("SELECT receipt_no r FROM payments WHERE reference='OL-UNIT1'").r);
  assert.equal((await hook(ev('OL-UNIT1', amt))).body.duplicate, true); assert.equal(F.invoice(x.id).net_paid, amt, 'replay does not double-count');
  const bad = await hook(ev('OL-UNIT2', amt + 1)); assert.equal(bad.body.mismatch, true); assert.equal(get("SELECT status s FROM payments WHERE reference='OL-UNIT2'").s, 'failed'); assert.equal(F.invoice(x.id).net_paid, amt);
  assert.equal((await hook(ev('NOPE', 1))).body.ignored, true); assert.equal((await hook({ event: 'charge.failed', data: {} })).body.ignored, true);
  delete process.env.PAYSTACK_SECRET_KEY; assert.equal((await call(null, 'POST', '/api/webhooks/paystack', { event: 'charge.success' })).status, 503);
  const p = await login('parent1'), mine = (await call(p, 'GET', '/api/my/fees')).body; assert.equal(mine.online, false); assert.equal((await call(p, 'POST', `/api/invoices/${mine.invoices[0].id}/online`)).status, 409, 'disabled until credentials are configured');
  process.env.PAYSTACK_SECRET_KEY = key;
});
test('existing Phase 3b databases upgrade to Phase 4 with fees in place', () => {
  run("UPDATE settings SET value='3b' WHERE key='phase'"); const n = get('SELECT COUNT(*) c FROM invoices').c; seed.ensure(); assert.equal(get("SELECT value v FROM settings WHERE key='phase'").v, '4'); assert.equal(get('SELECT COUNT(*) c FROM invoices').c, n);
});
