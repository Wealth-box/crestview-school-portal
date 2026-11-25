'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const st = { me: null, csrf: '', pub: {} };
const can = p => st.me?.perms.includes(p);
const fmtDate = d => { if (!d) return '—'; const [y, m, x] = d.split('-'), f = st.pub.date_format; return f === 'YYYY-MM-DD' ? d : f === 'MM/DD/YYYY' ? `${m}/${x}/${y}` : `${x}/${m}/${y}`; };
const fmtTs = t => t ? new Date(t).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never';
async function api(method, url, body) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': st.csrf }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 401 && url !== '/api/login' && url !== '/api/me') { st.me = null; boot(); } throw new Error(d.error || 'Request failed.'); }
  return d;
}
const toast = m => { const t = $('#toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => t.style.display = 'none', 2800); };
const tag = (t, c = '') => `<span class="tag ${c}">${esc(t)}</span>`;
const table = (cols, rows, empty = 'Nothing here yet.') => rows.length ? `<div class="tw"><table><tr>${cols.map(c => `<th>${c[0]}</th>`).join('')}</tr>${rows.map(r => `<tr ${r._attr || ''}>${cols.map(c => `<td>${c[1](r)}</td>`).join('')}</tr>`).join('')}</table></div>` : `<div class="empty">${empty}</div>`;
const opts = (list, sel) => list.map(o => `<option value="${esc(o[0])}" ${String(o[0]) === String(sel) ? 'selected' : ''}>${esc(o[1])}</option>`).join('');

function showForm({ title, fields, values = {}, submit = 'Save', onSubmit, note }) {
  const d = $('#dlg');
  d.innerHTML = `<form method="dialog" novalidate><h2>${esc(title)}</h2>${note ? `<p class="mut">${note}</p>` : ''}${fields.map(f => {
    const v = values[f.n] ?? '', id = 'f_' + f.n;
    const inp = f.t === 'textarea' ? `<textarea id="${id}" name="${f.n}">${esc(v)}</textarea>` : f.t === 'select' ? `<select id="${id}" name="${f.n}">${opts(f.opts, v)}</select>` : f.t === 'checkbox' ? `<input id="${id}" name="${f.n}" type="checkbox" ${v ? 'checked' : ''}>` : `<input id="${id}" name="${f.n}" type="${f.t || 'text'}" value="${esc(v)}" ${f.ph ? `placeholder="${esc(f.ph)}"` : ''}>`;
    return `<label class="${f.t === 'checkbox' ? 'chk' : ''}" for="${id}"><span>${esc(f.l)}${f.req ? ' *' : ''}</span>${inp}</label>`;
  }).join('')}<p class="err" role="alert"></p><div class="row"><button class="btn gold" value="ok">${esc(submit)}</button><button class="btn" value="x" formnovalidate>Cancel</button></div></form>`;
  const fm = $('form', d);
  fm.onsubmit = async e => {
    if (e.submitter?.value !== 'ok') return; e.preventDefault();
    const o = {}; for (const f of fields) { const el = fm.elements[f.n]; o[f.n] = f.t === 'checkbox' ? el.checked : f.t === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value; }
    try { await onSubmit(o); d.close(); } catch (er) { $('.err', fm).textContent = er.message; }
  };
  d.showModal();
}
const showInfo = (title, html) => { const d = $('#dlg'); d.innerHTML = `<h2>${esc(title)}</h2>${html}<div class="row"><button class="btn pri" onclick="this.closest('dialog').close()">Close</button></div>`; d.showModal(); };
const showTemp = (who, pw) => showInfo('Temporary password', `<p>Share this with <b>${esc(who)}</b> now. It will not be shown again, and they must change it at first sign-in.</p><p><code style="font-size:18px">${esc(pw)}</code></p>`);

// ---------- views ----------
const bars = (rows, k, v) => { const m = Math.max(1, ...rows.map(r => r[v])); return `<div class="bars">${rows.map(r => `<div style="height:${r[v] / m * 100}%"><b>${r[v]}</b><span>${esc(r[k])}</span></div>`).join('')}</div>`; };
const V = {};
V.dashboard = async el => {
  const d = await api('GET', '/api/dashboard'), t = d.totals;
  el.innerHTML = `${d.session ? `<div class="banner"><b>${esc(d.session.name)}</b> · ${d.term ? esc(d.term.name) + ` (${fmtDate(d.term.start_date)} – ${fmtDate(d.term.end_date)})` : 'No active term yet'}</div>` : '<div class="banner warn">No active academic session. Create and activate one under Sessions & Terms.</div>'}
  <div class="grid">${[['Active students', t.students], ['Staff accounts', t.staff], ['Parents', t.parents], ['Class arms', t.arms], ['Open applications', t.openAdmissions], ['Unassigned students', t.unassigned], ...(d.finance ? [['Fees collected', money(d.finance.collected)]] : [])].map(c => `<div class="card"><small class="mut">${c[0]}</small><div class="big">${c[1]}</div></div>`).join('')}</div>
  <div class="cols"><div class="card"><h2>Students by stage</h2><br>${bars(d.byStage, 'stage', 'n')}</div>
  <div class="card"><h2>Admissions pipeline</h2><br>${d.pipeline.length ? d.pipeline.map(p => `<div class="hb"><span>${esc(p.status)}</span><i style="width:${p.n / Math.max(...d.pipeline.map(x => x.n)) * 100}%"></i><b>${p.n}</b></div>`).join('') : '<div class="empty">No applications yet.</div>'}</div>
  <div class="card"><h2>Class capacity</h2><br>${d.capacity.slice(0, 14).map(c => `<div class="hb"><span>${esc(c.arm)}</span><div class="meter"><i style="width:${Math.min(100, c.n / c.capacity * 100)}%"></i></div><b>${c.n}/${c.capacity}</b></div>`).join('') || '<div class="empty">No classes yet.</div>'}</div>
  ${d.recent.length ? `<div class="card"><h2>Recent activity</h2>${table([['Who', r => esc(r.user_name)], ['Action', r => esc(r.action + ' ' + (r.entity || ''))], ['When', r => fmtTs(r.at)]], d.recent)}</div>` : ''}</div>`;
};
V.students = async el => {
  const f = V.students.f ||= { q: '', arm: '', status: 'Active' };
  const [lv, ss] = await Promise.all([can('classes.view') ? api('GET', '/api/levels') : { levels: [] }, api('GET', `/api/students?q=${encodeURIComponent(f.q)}&arm=${f.arm}&status=${f.status}`)]);
  const arms = lv.levels.flatMap(l => l.arms.map(a => [a.id, `${l.name} ${a.name}`]));
  el.innerHTML = `<div class="row">${can('classes.view') ? `<input id="q" placeholder="Search name or ID" value="${esc(f.q)}"><select id="arm"><option value="">All classes</option><option value="none" ${f.arm === 'none' ? 'selected' : ''}>Unassigned</option>${opts(arms, f.arm)}</select>` : ''}<select id="status"><option value="">Any status</option>${opts(['Active', 'Graduated', 'Withdrawn', 'Suspended', 'Transferred', 'Archived'].map(x => [x, x]), f.status)}</select>${can('students.manage') ? '<button class="btn gold" id="add">Add student</button>' : ''}</div>
  <div class="card">${table([['ID', s => esc(s.student_no)], ['Name', s => esc(s.first_name + ' ' + s.last_name)], ['Class', s => esc(s.class_name || 'Unassigned')], ['Status', s => tag(s.status, s.status === 'Active' ? 'ok' : '')]], ss.students.map(s => ({ ...s, _attr: `class="click" data-open="${s.id}"` })), 'No students match. Clear the filters' + (can('students.manage') ? ' or add a student.' : '.'))}</div>`;
  const re = () => V.students(el);
  for (const k of ['q', 'arm', 'status']) { const i = $('#' + k, el); if (i) i.onchange = () => { f[k] = i.value; re(); }; }
  $('#add', el)?.addEventListener('click', () => showForm({ title: 'Add student', fields: [...studentFields(), { n: 'class_arm_id', l: 'Class', t: 'select', opts: [['', 'Assign later'], ...arms] }], onSubmit: async o => { await api('POST', '/api/students', o); toast('Student added'); re(); } }));
  el.onclick = e => { const r = e.target.closest('[data-open]'); if (r) openStudent(+r.dataset.open, re); };
};
const studentFields = () => [{ n: 'first_name', l: 'First name', req: 1 }, { n: 'last_name', l: 'Last name', req: 1 }, { n: 'gender', l: 'Gender', t: 'select', opts: [['', '—'], ['Male', 'Male'], ['Female', 'Female']] }, { n: 'dob', l: 'Date of birth', t: 'date' }, { n: 'state_of_origin', l: 'State of origin' }, { n: 'address', l: 'Address' }];
async function openStudent(id, refresh) {
  const [d, att] = await Promise.all([api('GET', '/api/students/' + id), api('GET', `/api/students/${id}/attendance`).catch(() => null)]), s = d.student, again = () => { refresh(); openStudent(id, refresh); };
  const arms = can('classes.view') ? (await api('GET', '/api/levels')).levels.flatMap(l => l.arms.map(a => [a.id, `${l.name} ${a.name} (${a.students}/${a.capacity})`])) : [];
  const dlg = $('#dlg');
  dlg.innerHTML = `<h2>${esc(s.first_name + ' ' + s.last_name)}</h2><p class="mut">${esc(s.student_no)} · ${esc(s.class_name || 'Unassigned')} · ${tag(s.status)}</p>
  <p><small class="mut">Born ${fmtDate(s.dob)} · ${esc(s.gender || '—')} · ${esc(s.state_of_origin || '—')}<br>${esc(s.address || '')}</small></p>
  <h3>Parents / guardians</h3>${d.parents.length ? d.parents.map(p => `<p>${esc(p.name)} <small class="mut">(${esc(p.relationship || '')}) ${esc(p.phone || '')} ${esc(p.email || '')}</small></p>`).join('') : '<p class="mut">None linked yet.</p>'}
  ${att ? `<h3>Attendance (${esc(att.term)})</h3><p><small>${att.pct == null ? 'No records yet' : att.pct + '% present'} · ${att.days} days recorded</small></p>` : ''}<h3>Class history</h3>${d.history.length ? d.history.map(h => `<p><small>${esc(h.class_name)} · ${esc(h.session || '—')} · ${fmtTs(h.assigned_at)}</small></p>`).join('') : '<p class="mut">No class history.</p>'}
  <div class="row">${can('students.manage') ? '<button class="btn sm" data-a="edit">Edit</button><button class="btn sm" data-a="assign">Assign class</button>' : ''}${can('parents.manage') ? '<button class="btn sm" data-a="parent">Add parent</button>' : ''}<button class="btn sm" data-a="report">Report card</button><button class="btn sm pri" data-a="close">Close</button></div>`;
  dlg.onclick = e => {
    const a = e.target.dataset.a; if (!a) return;
    if (a === 'close') return dlg.close();
    if (a === 'report') return openReport(id, null, () => openStudent(id, refresh));
    if (a === 'edit') showForm({ title: 'Edit student', values: s, fields: [...studentFields(), { n: 'status', l: 'Status', t: 'select', opts: ['Active', 'Graduated', 'Withdrawn', 'Suspended', 'Transferred', 'Archived'].map(x => [x, x]) }], onSubmit: async o => { await api('PUT', '/api/students/' + id, o); toast('Saved'); again(); } });
    if (a === 'assign') showForm({ title: 'Assign class', values: { class_arm_id: s.class_arm_id }, fields: [{ n: 'class_arm_id', l: 'Class', t: 'select', opts: arms }], onSubmit: async o => { await api('POST', `/api/students/${id}/assign`, o); toast('Class assigned'); again(); } });
    if (a === 'parent') showForm({ title: 'Add parent / guardian', note: 'If the email matches an existing parent, that parent is linked (one parent can have many children).', fields: [{ n: 'name', l: 'Full name', req: 1 }, { n: 'relationship', l: 'Relationship', t: 'select', opts: ['Father', 'Mother', 'Guardian'].map(x => [x, x]) }, { n: 'phone', l: 'Phone' }, { n: 'email', l: 'Email', t: 'email' }, { n: 'create_login', l: 'Create a portal login', t: 'checkbox' }], onSubmit: async o => { const r = await api('POST', `/api/students/${id}/parents`, o); toast('Parent linked'); refresh(); if (r.temp_password) showTemp(o.name, r.temp_password); else openStudent(id, refresh); } });
  };
  dlg.showModal();
}
V.admissions = async el => {
  const [d, lv] = await Promise.all([api('GET', '/api/admissions'), api('GET', '/api/levels')]);
  const arms = lv.levels.flatMap(l => l.arms.map(a => [a.id, `${l.name} ${a.name} (${a.students}/${a.capacity})`]));
  const cnt = {}; d.admissions.forEach(a => cnt[a.status] = (cnt[a.status] || 0) + 1);
  el.innerHTML = `<div class="row">${Object.entries(cnt).map(([k, v]) => tag(`${k}: ${v}`, 'gold')).join(' ')}<span class="mut"><small>Public form: <a href="#apply">#apply</a></small></span></div><div class="card">${table([['Ref', a => esc(a.ref)], ['Applicant', a => esc(a.first_name + ' ' + a.last_name)], ['Class', a => esc(a.level_name || '')], ['Parent', a => esc(a.parent_name)], ['Status', a => tag(a.status, a.status === 'Enrolled' ? 'ok' : a.status === 'Rejected' ? 'bad' : '')], ['', a => a.status === 'Accepted' ? `<button class="btn sm gold" data-enroll="${a.id}">Enrol</button>` : a.next.length ? `<button class="btn sm" data-move="${a.id}">Update</button>` : '']], d.admissions)}</div>`;
  el.onclick = e => {
    const m = e.target.dataset.move, en = e.target.dataset.enroll, a = d.admissions.find(x => x.id == (m || en));
    if (m) showForm({ title: `${a.ref}: ${a.first_name} ${a.last_name}`, note: `Currently ${a.status}`, fields: [{ n: 'status', l: 'Move to', t: 'select', opts: a.next.map(x => [x, x]) }, { n: 'notes', l: 'Notes' }], values: { notes: a.notes }, onSubmit: async o => { await api('PUT', `/api/admissions/${a.id}/status`, o); toast('Status updated'); V.admissions(el); } });
    if (en) showForm({ title: `Enrol ${a.first_name} ${a.last_name}`, note: 'Creates the student record, links the parent and assigns the class.', fields: [{ n: 'class_arm_id', l: 'Class', t: 'select', opts: arms }], onSubmit: async o => { const r = await api('POST', `/api/admissions/${a.id}/enroll`, o); toast('Enrolled'); V.admissions(el); } });
  };
};
V.classes = async el => {
  const [d, t] = await Promise.all([api('GET', '/api/levels'), can('classes.manage') ? api('GET', '/api/teachers') : { teachers: [] }]), M = can('classes.manage');
  const tOpts = [['', 'None'], ...t.teachers.map(x => [x.id, x.name])];
  const armF = [{ n: 'name', l: 'Arm name', req: 1, ph: 'A' }, { n: 'capacity', l: 'Capacity', t: 'number', req: 1 }, { n: 'class_teacher_id', l: 'Class teacher', t: 'select', opts: tOpts }, { n: 'assistant_teacher_id', l: 'Assistant teacher', t: 'select', opts: tOpts }];
  const lvF = [{ n: 'name', l: 'Level name', req: 1 }, { n: 'stage', l: 'Stage', t: 'select', opts: d.stages.map(x => [x, x]) }, { n: 'sort_order', l: 'Order', t: 'number', req: 1 }, { n: 'active', l: 'Active', t: 'checkbox' }];
  el.innerHTML = (M ? '<div class="row"><button class="btn gold" data-a="newlevel">Add level</button></div>' : '') + (d.levels.length ? d.stages.map(s => { const L = d.levels.filter(l => l.stage === s); return L.length ? `<div class="card"><h2>${s}</h2>${L.map(l => `<h3 style="margin-top:14px">${esc(l.name)} ${l.active ? '' : tag('inactive')} ${M ? `<button class="btn sm" data-a="editlevel" data-id="${l.id}">Edit</button> <button class="btn sm" data-a="newarm" data-id="${l.id}">Add arm</button>` : ''}</h3>${table([['Arm', a => esc(a.name)], ['Students', a => `${a.students}/${a.capacity}`], ['Class teacher', a => esc(a.class_teacher || '—')], ['Assistant', a => esc(a.assistant_teacher || '—')], ['', a => M ? `<button class="btn sm" data-a="editarm" data-id="${a.id}">Edit</button> <button class="btn sm danger" data-a="delarm" data-id="${a.id}">Delete</button>` : '']], l.arms, 'No arms yet.')}`).join('')}</div>` : ''; }).join('') : '<div class="empty">No classes are assigned to you yet.</div>');
  const all = d.levels.flatMap(l => l.arms), re = () => V.classes(el);
  el.onclick = e => {
    const a = e.target.dataset.a, id = +e.target.dataset.id; if (!a) return;
    if (a === 'newlevel') showForm({ title: 'Add level', fields: lvF, values: { stage: 'Primary', sort_order: d.levels.length + 1, active: true }, onSubmit: async o => { await api('POST', '/api/levels', o); toast('Level added'); re(); } });
    if (a === 'editlevel') showForm({ title: 'Edit level', fields: lvF, values: d.levels.find(l => l.id === id), onSubmit: async o => { await api('PUT', '/api/levels/' + id, o); toast('Level saved'); re(); } });
    if (a === 'newarm') showForm({ title: 'Add class arm', fields: armF, values: { capacity: 30 }, onSubmit: async o => { await api('POST', '/api/arms', { ...o, level_id: id }); toast('Arm added'); re(); } });
    if (a === 'editarm') showForm({ title: 'Edit class arm', fields: armF, values: all.find(x => x.id === id), onSubmit: async o => { await api('PUT', '/api/arms/' + id, o); toast('Arm saved'); re(); } });
    if (a === 'delarm' && confirm('Delete this class arm?')) api('DELETE', '/api/arms/' + id).then(() => { toast('Arm deleted'); re(); }).catch(er => toast(er.message));
  };
};
V.sessions = async el => {
  const d = await api('GET', '/api/sessions'), M = can('sessions.manage'), col = { active: 'ok', closed: '', draft: 'gold', archived: '' };
  el.innerHTML = (M ? '<div class="row"><button class="btn gold" data-a="new">New session</button></div>' : '') + (d.sessions.map(s => `<div class="card"><h2>${esc(s.name)} ${tag(s.status, col[s.status])}</h2><p class="mut"><small>${fmtDate(s.start_date)} – ${fmtDate(s.end_date)}</small></p>${M ? `<div class="row">${s.status === 'draft' ? `<button class="btn sm pri" data-a="act" data-id="${s.id}">Activate</button>` : ''}${s.status === 'active' ? `<button class="btn sm" data-a="close" data-id="${s.id}">Close session</button>` : ''}${s.status === 'closed' ? `<button class="btn sm" data-a="arch" data-id="${s.id}">Archive</button>` : ''}</div>` : ''}${table([['Term', t => esc(t.name)], ['Opens', t => fmtDate(t.start_date)], ['Closes', t => fmtDate(t.end_date)], ['Next resumption', t => fmtDate(t.next_resumption)], ['Status', t => tag(t.status, t.status === 'active' ? 'ok' : '')], ['', t => M && !['closed', 'archived'].includes(s.status) ? `<button class="btn sm" data-a="term" data-id="${t.id}">Dates</button> ${s.status === 'active' && t.status === 'upcoming' ? `<button class="btn sm pri" data-a="tact" data-id="${t.id}">Start term</button>` : ''}` : '']], s.terms)}</div>`).join('') || '<div class="empty">No sessions yet.</div>');
  const re = () => V.sessions(el), post = (u, m) => api('POST', u).then(() => { toast(m); re(); }).catch(er => toast(er.message));
  el.onclick = e => {
    const a = e.target.dataset.a, id = e.target.dataset.id; if (!a) return;
    if (a === 'new') showForm({ title: 'New academic session', note: 'Three terms are created with default dates you can edit.', fields: [{ n: 'name', l: 'Session name', ph: '2027/2028', req: 1 }], onSubmit: async o => { await api('POST', '/api/sessions', o); toast('Session created'); re(); } });
    if (a === 'act') post(`/api/sessions/${id}/activate`, 'Session activated');
    if (a === 'close' && confirm('Close this session? All its terms will be closed.')) post(`/api/sessions/${id}/close`, 'Session closed');
    if (a === 'arch') post(`/api/sessions/${id}/archive`, 'Session archived');
    if (a === 'tact') post(`/api/terms/${id}/activate`, 'Term started');
    if (a === 'term') { const t = d.sessions.flatMap(s => s.terms).find(x => x.id == id); showForm({ title: t.name + ' dates', values: t, fields: [{ n: 'start_date', l: 'Opens', t: 'date' }, { n: 'end_date', l: 'Closes', t: 'date' }, { n: 'next_resumption', l: 'Next resumption', t: 'date' }], onSubmit: async o => { await api('PUT', '/api/terms/' + id, o); toast('Term saved'); re(); } }); }
  };
};
V.users = async el => {
  const d = await api('GET', '/api/users'), M = can('users.manage'), roleOpts = Object.entries(d.roles);
  el.innerHTML = (M ? '<div class="row"><input id="uq" placeholder="Filter users"><button class="btn gold" data-a="new">Add user</button></div>' : '') + `<div class="card">${table([['Name', u => esc(u.name)], ['Email', u => esc(u.email)], ['Role', u => esc(u.role_label)], ['Status', u => u.active ? tag('Active', 'ok') : tag('Inactive', 'bad')], ['Last sign-in', u => fmtTs(u.last_login)], ['', u => M ? `<button class="btn sm" data-a="edit" data-id="${u.id}">Edit</button> <button class="btn sm" data-a="reset" data-id="${u.id}">Reset password</button>` : '']], d.users.map(u => ({ ...u, _attr: `data-s="${esc((u.name + u.email + u.role_label).toLowerCase())}"` })))}</div>`;
  $('#uq', el)?.addEventListener('input', e => el.querySelectorAll('tr[data-s]').forEach(r => r.style.display = r.dataset.s.includes(e.target.value.toLowerCase()) ? '' : 'none'));
  const re = () => V.users(el);
  el.onclick = e => {
    const a = e.target.dataset.a, id = +e.target.dataset.id; if (!a) return;
    if (a === 'new') showForm({ title: 'Add user', note: 'A temporary password is generated and must be changed at first sign-in.', fields: [{ n: 'name', l: 'Full name', req: 1 }, { n: 'email', l: 'Email', t: 'email', req: 1 }, { n: 'role', l: 'Role', t: 'select', opts: roleOpts }], values: { role: 'teacher' }, onSubmit: async o => { const r = await api('POST', '/api/users', o); re(); setTimeout(() => showTemp(o.name, r.temp_password), 50); } });
    if (a === 'edit') showForm({ title: 'Edit user', values: d.users.find(u => u.id === id), fields: [{ n: 'name', l: 'Full name' }, { n: 'role', l: 'Role', t: 'select', opts: roleOpts }, { n: 'active', l: 'Account active', t: 'checkbox' }], onSubmit: async o => { await api('PUT', '/api/users/' + id, o); toast('User saved'); re(); } });
    if (a === 'reset' && confirm('Reset this password? The user will be signed out.')) api('POST', `/api/users/${id}/reset-password`).then(r => showTemp(d.users.find(u => u.id === id).name, r.temp_password)).catch(er => toast(er.message));
  };
};
V.roles = async el => {
  const d = await api('GET', '/api/roles'), keys = Object.keys(d.all);
  el.innerHTML = `<p class="mut">Super Administrators always have every permission. Changes apply on the next request.</p><div class="card tw"><table><tr><th>Permission</th>${d.roles.map(r => `<th>${esc(r.label)}</th>`).join('')}</tr>${keys.map(k => `<tr><td>${esc(d.all[k])}<br><small class="mut">${k}</small></td>${d.roles.map(r => `<td><input type="checkbox" style="width:auto" data-role="${r.role}" data-perm="${k}" ${r.perms.includes(k) ? 'checked' : ''} aria-label="${esc(r.label + ': ' + d.all[k])}"></td>`).join('')}</tr>`).join('')}</table></div>`;
  el.onchange = async e => { const r = e.target.dataset.role; if (!r) return; const perms = [...el.querySelectorAll(`[data-role="${r}"]:checked`)].map(x => x.dataset.perm); try { await api('PUT', '/api/roles/' + r, { perms }); toast('Permissions saved'); } catch (er) { toast(er.message); } };
};
V.audit = async el => {
  const d = await api('GET', '/api/audit');
  el.innerHTML = `<div class="card"><h2>Audit log</h2>${table([['When', r => fmtTs(r.at)], ['Who', r => esc(r.user_name)], ['Action', r => esc(r.action)], ['Record', r => esc((r.entity || '') + ' ' + (r.entity_id || ''))], ['Detail', r => esc(r.detail || '')]], d.logs)}</div><div class="card"><h2>Recent sign-in attempts</h2>${table([['When', r => fmtTs(r.at)], ['Email', r => esc(r.email)], ['Result', r => r.ok ? tag('Success', 'ok') : tag('Failed', 'bad')], ['IP', r => esc(r.ip)]], d.logins)}</div>`;
};
V.settings = async el => {
  const { settings: s } = await api('GET', '/api/settings'), M = can('settings.manage');
  const F = [['school_name', 'School name'], ['motto', 'Motto'], ['address', 'Address'], ['phone', 'Phone'], ['email', 'Email'], ['website', 'Website'], ['id_prefix', 'Student ID prefix'], ['promotion_pass_mark', 'Promotion pass mark (%)'], ['sibling_discount_percent', 'Sibling discount (%)'], ['payment_methods', 'Payment methods (comma list: cash,bank_transfer,pos,online)'], ['brand_color', 'Brand colour (hex)']];
  el.innerHTML = `<form class="card" id="sf" style="max-width:520px">${F.map(([k, l]) => `<label><span>${l}</span><input name="${k}" value="${esc(s[k])}" ${M ? '' : 'disabled'}></label>`).join('')}<label><span>Currency</span><select name="currency" ${M ? '' : 'disabled'}>${opts([['NGN', '₦ Nigerian naira'], ['USD', '$ US dollar'], ['GHS', 'GH₵ Ghana cedi']], s.currency)}</select></label><label><span>Date format</span><select name="date_format" ${M ? '' : 'disabled'}>${opts(['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'].map(x => [x, x]), s.date_format)}</select></label><label><span>Timezone</span><input name="timezone" value="${esc(s.timezone)}" ${M ? '' : 'disabled'}></label><p class="err"></p>${M ? '<button class="btn gold">Save settings</button>' : '<p class="mut">You can view but not change settings.</p>'}</form>`;
  $('#sf', el).onsubmit = async e => { e.preventDefault(); const o = Object.fromEntries(new FormData(e.target)); try { const r = await api('PUT', '/api/settings', o); st.pub = { ...st.pub, ...r.settings }; applyBrand(); toast('Settings saved'); shell(); } catch (er) { $('.err', el).textContent = er.message; } };
};

// ---------- Phase 3: academics ----------
const todayStr = () => new Date().toLocaleDateString('en-CA');
const armList = async () => (await api('GET', '/api/levels')).levels.flatMap(l => l.arms.map(a => [a.id, `${l.name} ${a.name}`]));
async function openReport(studentId, termId, back) {
  let r; try { r = await api('GET', `/api/report/${studentId}` + (termId ? `?term=${termId}` : '')); } catch (e) { return toast(e.message); }
  const d = $('#dlg'), C = r.components, canRemark = can('scores.enter') || can('results.review');
  d.className = 'wide'; d.onclose = () => d.className = '';
  d.innerHTML = `<div class="rc"><div class="hd"><h1>${esc(r.school.name)}</h1><small class="mut">${esc(r.school.motto || '')}<br>${esc([r.school.address, r.school.phone, r.school.email].filter(Boolean).join(' · '))}</small></div>
  ${r.published ? '' : '<div class="banner warn noprint">Preview: these results are not published to parents yet.</div>'}
  <h2 style="text-align:center">Report Card · ${esc(r.term)}, ${esc(r.session)}</h2><p><b>${esc(r.student.name)}</b> · ${esc(r.student.student_no)} · ${esc(r.student.class)}</p>
  <div class="tw"><table><tr><th>Subject</th>${C.map(c => `<th>${esc(c.name)}<br>/${c.max_score}</th>`).join('')}<th>Total</th><th>Grade</th><th>Remark</th><th>Class avg</th></tr>${r.subjects.map(s => `<tr><td>${esc(s.name)}</td>${C.map(c => `<td>${s.comps[c.code] ?? '–'}</td>`).join('')}<td><b>${s.total ?? '–'}</b></td><td>${esc(s.grade || '–')}</td><td>${esc(s.remark || '')}</td><td>${s.stats ? s.stats.avg : '–'}</td></tr>`).join('')}</table></div>
  ${r.early_years && r.dev.length ? `<h3>Developmental assessment</h3><div class="tw"><table>${r.dev.map(x => `<tr><td>${esc(x.skill)}</td><td><b>${esc(x.rating)}</b></td></tr>`).join('')}</table></div>` : ''}
  <p><b>Total:</b> ${r.total} · <b>Average:</b> ${r.average ?? '–'} · <b>Position:</b> ${r.position ?? '–'} of ${r.class_size} · <b>Class average:</b> ${r.class_average ?? '–'}</p>
  <p><b>Attendance:</b> ${r.attendance.pct == null ? 'no records' : r.attendance.pct + '% present'} (${r.attendance.counts.Present + r.attendance.counts.Late} of ${r.attendance.days} days recorded)</p>
  <p><small class="mut">Grade key: ${r.bands.map((b, i) => `${esc(b.label)} ${b.min_score}–${i ? r.bands[i - 1].min_score - 1 : 100}`).join(' · ')}</small></p>
  <p><b>Class teacher:</b> ${esc(r.remarks.teacher_remark || '—')}<br><b>Principal:</b> ${esc(r.remarks.principal_remark || '—')}</p><p><b>Next term begins:</b> ${fmtDate(r.next_resumption)}</p>
  <div class="sig"><div>Class teacher</div><div>Principal</div><div>Parent / guardian</div></div></div>
  <div class="row noprint" style="margin-top:14px"><button class="btn gold" data-a="print">Print / save as PDF</button>${canRemark && !r.published ? '<button class="btn" data-a="remark">Edit remarks</button>' : ''}<button class="btn pri" data-a="close">Close</button></div>`;
  d.onclick = e => {
    const a = e.target.dataset.a; if (!a) return;
    if (a === 'print') print(); if (a === 'close') { d.close(); back?.(); }
    if (a === 'remark') showForm({ title: 'Remarks', values: r.remarks, fields: [{ n: 'teacher_remark', l: 'Class teacher remark' }, ...(can('results.review') ? [{ n: 'principal_remark', l: 'Principal remark' }] : [])], onSubmit: async o => { await api('PUT', '/api/remarks', { student_id: studentId, term: termId || undefined, ...o }); toast('Remarks saved'); openReport(studentId, termId, back); } });
  };
  d.showModal();
}
V.attendance = async el => {
  const f = V.attendance.f ||= { arm: '', date: todayStr() }, arms = await armList();
  if (!arms.length) return el.innerHTML = '<div class="empty">No classes are available to you yet.</div>';
  if (!arms.some(a => a[0] == f.arm)) f.arm = arms[0][0];
  const d = await api('GET', `/api/attendance?arm=${f.arm}&date=${f.date}`);
  el.innerHTML = `<div class="row"><select id="arm">${opts(arms, f.arm)}</select><input type="date" id="date" value="${f.date}" max="${d.today}"></div>${d.editable ? '' : '<div class="banner">Read-only. Teachers can record attendance for today only; an administrator can correct past dates.</div>'}
  <div class="card">${d.students.length ? `<div class="tw"><table><tr><th>Student</th><th>Status</th><th>Note</th><th>Term %</th></tr>${d.students.map(s => `<tr data-id="${s.id}"><td>${esc(s.name)}</td><td><select ${d.editable ? '' : 'disabled'}>${opts(d.statuses.map(x => [x, x]), s.status || 'Present')}</select> ${s.status ? '' : '<small class="mut">not marked</small>'}</td><td><input value="${esc(s.note)}" ${d.editable ? '' : 'disabled'} style="min-width:140px"></td><td>${s.term_pct == null ? '–' : s.term_pct + '%'}</td></tr>`).join('')}</table></div>${d.editable ? '<br><div class="row"><button class="btn" id="allp">Mark all present</button><button class="btn gold" id="sv">Save attendance</button></div>' : ''}` : '<div class="empty">No active students in this class.</div>'}</div>`;
  $('#arm', el).onchange = e => { f.arm = e.target.value; V.attendance(el); }; $('#date', el).onchange = e => { f.date = e.target.value || todayStr(); V.attendance(el); };
  $('#allp', el)?.addEventListener('click', () => el.querySelectorAll('tbody select, tr[data-id] select').forEach(x => x.value = 'Present'));
  $('#sv', el)?.addEventListener('click', async () => { const records = [...el.querySelectorAll('tr[data-id]')].map(r => ({ student_id: +r.dataset.id, status: $('select', r).value, note: $('input', r).value })); try { const r = await api('POST', '/api/attendance', { class_arm_id: +f.arm, date: f.date, records }); toast(`Saved: ${r.added} new, ${r.changed} changed`); V.attendance(el); } catch (e) { toast(e.message); } });
};
V.scores = async el => {
  const t = await api('GET', '/api/teaching');
  if (!t.items.length) return el.innerHTML = '<div class="empty">You have no subjects assigned. Ask an administrator to assign you under Subjects & Grading.</div>';
  const f = V.scores.f ||= { k: '' }; if (!t.items.some(i => `${i.arm_id}|${i.subject_id}` === f.k)) f.k = `${t.items[0].arm_id}|${t.items[0].subject_id}`;
  const [arm, subject] = f.k.split('|'); let d; try { d = await api('GET', `/api/scores?arm=${arm}&subject=${subject}`); } catch (e) { return el.innerHTML = `<div class="banner warn">${esc(e.message)}</div>`; }
  const locked = d.status !== 'open';
  el.innerHTML = `<div class="row"><select id="k">${opts(t.items.map(i => [`${i.arm_id}|${i.subject_id}`, `${i.arm} · ${i.subject}`]), f.k)}</select>${tag(d.term, 'gold')} ${tag('Results: ' + d.status, locked ? 'bad' : 'ok')}</div>${locked ? '<div class="banner warn">Scores are locked because results have been submitted or published. A reviewer can return them for correction.</div>' : ''}
  <div class="card"><div class="tw"><table><tr><th>Student</th>${d.components.map(c => `<th>${esc(c.name)} /${c.max_score}</th>`).join('')}<th>Total</th></tr>${d.students.map(s => `<tr data-id="${s.id}"><td>${esc(s.name)}</td>${d.components.map(c => `<td><input type="number" step="0.1" min="0" max="${c.max_score}" data-c="${c.code}" style="width:76px" value="${s.scores[c.code] ?? ''}" ${locked ? 'disabled' : ''}></td>`).join('')}<td class="tot">–</td></tr>`).join('')}</table></div>${locked ? '' : '<br><button class="btn gold" id="sv">Save scores</button>'}</div>`;
  const tot = r => { const v = [...r.querySelectorAll('input')].filter(i => i.value !== '').map(i => +i.value); $('.tot', r).textContent = v.length ? Math.round(v.reduce((a, b) => a + b, 0) * 10) / 10 : '–'; };
  el.querySelectorAll('tr[data-id]').forEach(r => { tot(r); r.addEventListener('input', () => tot(r)); });
  $('#k', el).onchange = e => { f.k = e.target.value; V.scores(el); };
  $('#sv', el)?.addEventListener('click', async () => { const rows = [...el.querySelectorAll('tr[data-id]')].map(r => ({ student_id: +r.dataset.id, scores: Object.fromEntries([...r.querySelectorAll('input')].map(i => [i.dataset.c, i.value === '' ? null : Number(i.value)])) })); try { const r = await api('PUT', '/api/scores', { arm: +arm, subject: +subject, rows }); toast(`${r.saved} scores saved`); V.scores(el); } catch (e) { toast(e.message); } });
};
V.results = async el => {
  const f = V.results.f ||= { arm: '', term: '' }, [arms, ss] = await Promise.all([armList(), api('GET', '/api/sessions')]);
  const terms = ss.sessions.flatMap(s => s.terms.map(t => [t.id, `${s.name} · ${t.name}`, t.status]));
  if (!arms.length) return el.innerHTML = '<div class="empty">No classes available.</div>';
  if (!arms.some(a => a[0] == f.arm)) f.arm = arms[0][0]; if (!terms.some(t => t[0] == f.term)) f.term = (terms.find(t => t[2] === 'active') || terms[0])?.[0];
  const d = await api('GET', `/api/results?arm=${f.arm}&term=${f.term}`), rv = can('results.review'), col = { open: '', submitted: 'gold', approved: 'gold', published: 'ok' };
  el.innerHTML = `<div class="row"><select id="arm">${opts(arms, f.arm)}</select><select id="term">${opts(terms.map(t => [t[0], t[1]]), f.term)}</select>${tag('Status: ' + d.status, col[d.status])}${d.classAverage != null ? tag('Class average ' + d.classAverage) : ''}${d.missingTotal ? tag(d.missingTotal + ' missing', 'bad') : ''}</div>
  <div class="row">${d.status === 'open' && (rv || can('scores.enter')) ? '<button class="btn pri" data-w="submit">Submit for approval</button>' : ''}${rv && d.status === 'submitted' ? '<button class="btn pri" data-w="approve">Approve</button>' : ''}${rv && d.status === 'approved' ? '<button class="btn gold" data-w="publish">Publish to parents</button>' : ''}${rv && d.status !== 'open' ? '<button class="btn" data-w="return">Return for correction</button>' : ''}</div>
  <div class="card">${d.students.length ? `<div class="tw"><table><tr><th>Student</th>${d.subjects.map(s => `<th title="${esc(s.name)}">${esc(s.code)}</th>`).join('')}<th>Total</th><th>Avg</th><th>Pos</th></tr>${d.students.map(s => `<tr class="click" data-open="${s.id}"><td>${esc(s.name)}</td>${d.subjects.map(j => { const c = s.scores[j.id]; return `<td class="${c.complete ? '' : 'bad'}">${c.total ?? '–'} <small class="mut">${esc(c.grade || '')}</small></td>`; }).join('')}<td>${s.total}</td><td>${s.average ?? '–'}</td><td>${s.position ?? '–'}</td></tr>`).join('')}<tr><td><b>Subject average</b></td>${d.subjects.map(j => `<td>${d.subjStats[j.id]?.avg ?? '–'}</td>`).join('')}<td></td><td></td><td></td></tr></table></div><small class="mut">Red = incomplete scores. Click a student to open the report card.</small>` : '<div class="empty">No results for this class and term.</div>'}</div>`;
  $('#arm', el).onchange = e => { f.arm = e.target.value; V.results(el); }; $('#term', el).onchange = e => { f.term = e.target.value; V.results(el); };
  el.onclick = async e => {
    const w = e.target.dataset.w, o = e.target.closest('[data-open]');
    if (w) { if (w === 'publish' && !confirm('Publish these results? Parents and students will be able to see them.')) return; try { await api('POST', '/api/results/status', { arm: +f.arm, term: +f.term, action: w }); toast('Results ' + (w === 'return' ? 'returned' : w + (w.endsWith('e') ? 'd' : 'ed'))); V.results(el); } catch (er) { toast(er.message); } }
    else if (o) openReport(+o.dataset.open, +f.term, () => V.results(el));
  };
};
V.subjects = async el => {
  const [sj, as, ts, arms] = await Promise.all([api('GET', '/api/subjects'), api('GET', '/api/assessment'), can('academics.manage') ? api('GET', '/api/teachers') : { teachers: [] }, can('classes.view') ? armList() : []]), M = can('academics.manage');
  const f = V.subjects.f ||= { arm: '' }; if (!arms.some(a => a[0] == f.arm)) f.arm = arms[0]?.[0];
  const ca = f.arm ? (await api('GET', `/api/arms/${f.arm}/subjects`)).items : [], tOpts = [['', 'No teacher'], ...ts.teachers.map(t => [t.id, t.name])];
  let comps = as.components.map(c => ({ ...c })), bands = as.bands.map(b => ({ ...b }));
  const sum = () => comps.reduce((a, c) => a + (+c.max_score || 0), 0);
  el.innerHTML = `<div class="card"><h2>Subjects</h2>${M ? '<div class="row"><button class="btn gold sm" data-a="newsub">Add subject</button></div>' : ''}${table([['Code', s => esc(s.code)], ['Subject', s => esc(s.name)], ['Category', s => esc(s.category)], ['Classes', s => s.classes], ['', s => s.active ? '' : tag('archived')], ['', s => M ? `<button class="btn sm" data-a="editsub" data-id="${s.id}">Edit</button>` : '']], sj.subjects)}</div>
  ${arms.length ? `<div class="card"><h2>Subjects per class</h2><div class="row"><select id="arm">${opts(arms, f.arm)}</select></div><div id="cs">${ca.map((c, i) => `<div class="row" data-i="${i}"><b style="min-width:170px">${esc(c.name)}</b>${M ? `<select data-t>${opts(tOpts, c.teacher_id || '')}</select><button class="btn sm danger" data-a="rm" data-id="${i}">Remove</button>` : ''}</div>`).join('') || '<p class="mut">No subjects assigned.</p>'}</div>${M ? `<div class="row"><select id="addsub">${opts(sj.subjects.filter(s => s.active && !ca.some(c => c.subject_id === s.id)).map(s => [s.id, s.name]), '')}</select><button class="btn sm" data-a="addsub">Add</button><button class="btn gold sm" data-a="savecs">Save class subjects</button></div>` : ''}</div>` : ''}
  <div class="card"><h2>Assessment components</h2><p class="mut"><small>Marks must total 100. Changing this never rewrites published results.</small></p><div id="cp"></div></div>
  <div class="card"><h2>Grade boundaries</h2><p class="mut"><small>Each band runs from its start score up to the next band, so ranges cannot overlap or leave gaps.</small></p><div id="bd"></div></div>`;
  const drawC = () => { $('#cp', el).innerHTML = comps.map((c, i) => `<div class="row"><input data-k="code" data-i="${i}" value="${esc(c.code)}" style="max-width:90px" ${M ? '' : 'disabled'}><input data-k="name" data-i="${i}" value="${esc(c.name)}" ${M ? '' : 'disabled'}><input type="number" data-k="max_score" data-i="${i}" value="${c.max_score}" style="max-width:90px" ${M ? '' : 'disabled'}>${M ? `<button class="btn sm danger" data-a="rmc" data-id="${i}">×</button>` : ''}</div>`).join('') + `<p>Total: <b class="${sum() === 100 ? 'ok' : 'bad'}">${sum()}</b> / 100</p>${M ? '<div class="row"><button class="btn sm" data-a="addc">Add component</button><button class="btn gold sm" data-a="savec">Save components</button></div>' : ''}`; };
  const drawB = () => { const s = [...bands].sort((a, b) => b.min_score - a.min_score); $('#bd', el).innerHTML = s.map((b, i) => `<div class="row"><input type="number" data-b="min_score" data-i="${bands.indexOf(b)}" value="${b.min_score}" style="max-width:80px" ${M ? '' : 'disabled'}><span class="mut" style="min-width:70px">to ${i ? s[i - 1].min_score - 1 : 100}</span><input data-b="label" data-i="${bands.indexOf(b)}" value="${esc(b.label)}" style="max-width:90px" ${M ? '' : 'disabled'}><input data-b="remark" data-i="${bands.indexOf(b)}" value="${esc(b.remark || '')}" ${M ? '' : 'disabled'}>${M ? `<button class="btn sm danger" data-a="rmb" data-id="${bands.indexOf(b)}">×</button>` : ''}</div>`).join('') + (M ? '<div class="row"><button class="btn sm" data-a="addb">Add band</button><button class="btn gold sm" data-a="saveb">Save grading</button></div>' : ''); };
  drawC(); drawB(); skillsCard(el); const re = () => V.subjects(el);
  $('#arm', el)?.addEventListener('change', e => { f.arm = e.target.value; re(); });
  el.oninput = e => { const t = e.target, i = +t.dataset.i; if (t.dataset.k) { comps[i][t.dataset.k] = t.dataset.k === 'max_score' ? +t.value : t.value; const p = t.parentNode.parentNode.querySelector('p b'); if (p) { p.textContent = sum(); p.className = sum() === 100 ? 'ok' : 'bad'; } } if (t.dataset.b) bands[i][t.dataset.b] = t.dataset.b === 'min_score' ? +t.value : t.value; };
  el.onchange = e => { if (e.target.dataset.b === 'min_score') drawB(); };
  const subF = [{ n: 'code', l: 'Code', req: 1 }, { n: 'name', l: 'Name', req: 1 }, { n: 'category', l: 'Category', t: 'select', opts: sj.categories.map(c => [c, c]) }];
  el.onclick = async e => {
    const a = e.target.dataset.a, id = +e.target.dataset.id; if (!a) return;
    try {
      if (a === 'newsub') showForm({ title: 'Add subject', fields: subF, onSubmit: async o => { await api('POST', '/api/subjects', o); toast('Subject added'); re(); } });
      if (a === 'editsub') showForm({ title: 'Edit subject', values: sj.subjects.find(s => s.id === id), fields: [subF[1], subF[2], { n: 'active', l: 'Active', t: 'checkbox' }], onSubmit: async o => { await api('PUT', '/api/subjects/' + id, o); toast('Saved'); re(); } });
      if (a === 'rm') { ca.splice(id, 1); await api('PUT', `/api/arms/${f.arm}/subjects`, { items: ca }); re(); }
      if (a === 'addsub') { const v = $('#addsub', el).value; if (v) { const items = [...el.querySelectorAll('#cs [data-i]')].map((r, i) => ({ subject_id: ca[i].subject_id, teacher_id: $('select', r).value || null })); items.push({ subject_id: +v, teacher_id: null }); await api('PUT', `/api/arms/${f.arm}/subjects`, { items }); toast('Subject added to class'); re(); } }
      if (a === 'savecs') { const items = [...el.querySelectorAll('#cs [data-i]')].map((r, i) => ({ subject_id: ca[i].subject_id, teacher_id: $('select', r).value || null })); await api('PUT', `/api/arms/${f.arm}/subjects`, { items }); toast('Class subjects saved'); re(); }
      if (a === 'addc') { comps.push({ code: 'NEW', name: 'New component', max_score: 0 }); drawC(); }
      if (a === 'rmc') { comps.splice(id, 1); drawC(); }
      if (a === 'savec') { await api('PUT', '/api/assessment/components', { components: comps }); toast('Assessment saved'); re(); }
      if (a === 'addb') { bands.push({ min_score: 0, label: '', remark: '' }); drawB(); }
      if (a === 'rmb') { bands.splice(id, 1); drawB(); }
      if (a === 'saveb') { await api('PUT', '/api/assessment/bands', { bands }); toast('Grading saved'); re(); }
    } catch (er) { toast(er.message); }
  };
};

// ---------- Phase 3b: timetable, assignments, ratings, promotion ----------
V.timetable = async el => {
  const f = V.timetable.f ||= { arm: '' }, A = await api('GET', '/api/timetable/arms'), list = [...(A.mine ? [['mine', 'My timetable']] : []), ...A.arms.map(a => [a.id, a.name])];
  if (!list.length) return el.innerHTML = '<div class="empty">No timetable is available to you yet.</div>';
  if (!list.some(x => x[0] == f.arm)) f.arm = list[0][0];
  const d = await api('GET', '/api/timetable?arm=' + f.arm), mine = f.arm === 'mine';
  el.innerHTML = `<div class="row noprint"><select id="arm">${opts(list, f.arm)}</select><button class="btn" id="pr">Print</button>${d.editable ? '<span class="mut"><small>Click a lesson cell to change it. Teacher and room clashes are blocked.</small></span>' : ''}</div>
  <div class="card tw"><table class="tt ${d.editable ? 'edit' : ''}"><tr><th>Time</th>${d.days.map(x => `<th>${x}</th>`).join('')}</tr>${d.periods.map(p => `<tr><th>${p.start_time}–${p.end_time}<br>${esc(p.label)}</th>${p.kind !== 'lesson' ? `<td class="brk" colspan="5">${esc(p.label)}</td>` : d.days.map((_, i) => { const s = d.slots.find(x => x.day === i + 1 && x.period_id === p.id); return `<td class="cell" data-d="${i + 1}" data-p="${p.id}">${s ? `<b>${esc(s.subject)}</b><br><span class="mut">${esc(mine ? s.arm : s.teacher || '')}${s.room ? ' · ' + esc(s.room) : ''}</span>` : ''}</td>`; }).join('')}</tr>`).join('')}</table></div>`;
  $('#arm', el).onchange = e => { f.arm = e.target.value; V.timetable(el); }; $('#pr', el).onclick = () => print();
  if (d.editable) el.onclick = e => { const c = e.target.closest('td.cell'); if (!c) return; const day = +c.dataset.d, pid = +c.dataset.p, cur = d.slots.find(x => x.day === day && x.period_id === pid);
    showForm({ title: `${d.days[day - 1]} · ${d.periods.find(p => p.id === pid).label}`, values: { subject_id: d.subjects.find(s => s.name === cur?.subject)?.subject_id || '', room: cur?.room || '' }, fields: [{ n: 'subject_id', l: 'Subject', t: 'select', opts: [['', '— Empty —'], ...d.subjects.map(s => [s.subject_id, s.name])] }, { n: 'room', l: 'Room (optional)' }], onSubmit: async o => { await api('PUT', '/api/timetable/slot', { class_arm_id: +f.arm, day, period_id: pid, subject_id: o.subject_id || null, room: o.room }); toast('Timetable updated'); V.timetable(el); } }); };
};
V.assignments = async el => {
  const d = await api('GET', '/api/assignments'), canNew = can('assignments.create'), tag2 = { Assigned: '', Submitted: 'gold', Late: 'bad', Graded: 'ok', Pending: 'bad' };
  el.innerHTML = (canNew ? '<div class="row"><button class="btn gold" id="new">New assignment</button></div>' : '') + `<div class="card">${table(d.staff ? [['Title', a => esc(a.title)], ['Class', a => esc(a.arm)], ['Subject', a => esc(a.subject)], ['Due', a => fmtDate(a.due_date)], ['Submitted', a => `${a.submitted}/${a.total}`]] : [['Title', a => esc(a.title)], ['Child', a => esc(a.student_name)], ['Subject', a => esc(a.subject)], ['Due', a => fmtDate(a.due_date)], ['Status', a => tag(a.status, tag2[a.status]) + (a.score != null ? ` ${a.score}/${a.max_score}` : '')]], d.items.map(a => ({ ...a, _attr: `class="click" data-id="${a.id}"` })), 'No assignments yet.')}</div>`;
  $('#new', el)?.addEventListener('click', async () => { const t = await api('GET', '/api/teaching'); showForm({ title: 'New assignment', fields: [{ n: 'k', l: 'Class and subject', t: 'select', opts: t.items.map(i => [`${i.arm_id}|${i.subject_id}`, `${i.arm} · ${i.subject}`]) }, { n: 'title', l: 'Title', req: 1 }, { n: 'instructions', l: 'Instructions', t: 'textarea' }, { n: 'due_date', l: 'Due date', t: 'date', req: 1 }, { n: 'max_score', l: 'Marks', t: 'number', req: 1 }], values: { max_score: 10 }, onSubmit: async o => { const [a, s] = o.k.split('|'); await api('POST', '/api/assignments', { class_arm_id: +a, subject_id: +s, title: o.title, instructions: o.instructions, due_date: o.due_date, max_score: o.max_score }); toast('Assignment created'); V.assignments(el); } }); });
  el.onclick = e => { const r = e.target.closest('[data-id]'); if (r) openAssignment(+r.dataset.id, () => V.assignments(el)); };
};
async function openAssignment(id, back) {
  const d = await api('GET', '/api/assignments/' + id), a = d.assignment, dlg = $('#dlg'), student = st.me.role === 'student';
  dlg.className = 'wide'; dlg.onclose = () => { dlg.className = ''; };
  dlg.innerHTML = `<h2>${esc(a.title)}</h2><p class="mut">${esc(a.arm)} · ${esc(a.subject)} · due ${fmtDate(a.due_date)} · ${a.max_score} marks</p><p>${esc(a.instructions || '')}</p>${table([['Student', r => esc(r.name)], ['Status', r => tag(r.status)], ['Answer', r => esc((r.text || '–').slice(0, 80))], ['Score', r => r.score ?? '–'], ['Feedback', r => esc(r.feedback || '')], ['', r => d.can_grade && r.text ? `<button class="btn sm" data-g="${r.student_id}">Grade</button>` : student && r.score == null ? `<button class="btn sm gold" data-s="1">${r.text ? 'Edit answer' : 'Submit'}</button>` : '']], d.rows)}<div class="row"><button class="btn pri" data-x="1">Close</button></div>`;
  dlg.onclick = e => { const t = e.target.dataset;
    if (t.x) { dlg.close(); back(); }
    if (t.s) showForm({ title: 'Your answer', values: { text: d.rows[0].text }, fields: [{ n: 'text', l: 'Answer', t: 'textarea', req: 1 }], submit: 'Submit work', onSubmit: async o => { const r = await api('POST', `/api/assignments/${id}/submit`, o); toast(r.late ? 'Submitted (late)' : 'Submitted'); openAssignment(id, back); } });
    if (t.g) { const r = d.rows.find(x => x.student_id == t.g); showForm({ title: 'Grade: ' + r.name, note: esc(r.text), values: { score: r.score ?? '', feedback: r.feedback || '' }, fields: [{ n: 'score', l: `Score (max ${a.max_score})`, t: 'number' }, { n: 'feedback', l: 'Feedback' }], onSubmit: async o => { await api('PUT', `/api/assignments/${id}/grade`, { student_id: +t.g, ...o }); toast('Graded'); openAssignment(id, back); } }); } };
  dlg.showModal();
}
V.ratings = async el => {
  const lv = (await api('GET', '/api/levels')).levels.filter(l => ['Kindergarten', 'Nursery'].includes(l.stage)), arms = lv.flatMap(l => l.arms.map(a => [a.id, `${l.name} ${a.name}`])), f = V.ratings.f ||= { arm: '' };
  if (!arms.length) return el.innerHTML = '<div class="empty">No Kindergarten or Nursery class is available to you.</div>';
  if (!arms.some(a => a[0] == f.arm)) f.arm = arms[0][0];
  let d; try { d = await api('GET', '/api/ratings?arm=' + f.arm); } catch (e) { return el.innerHTML = `<div class="banner warn">${esc(e.message)}</div>`; }
  const locked = d.status !== 'open';
  el.innerHTML = `<div class="row"><select id="arm">${opts(arms, f.arm)}</select>${tag(d.term, 'gold')}${tag('Results: ' + d.status, locked ? 'bad' : 'ok')}</div>${locked ? '<div class="banner warn">Ratings are locked while results are submitted or published.</div>' : ''}<div class="card tw"><table><tr><th>Student</th>${d.skills.map(k => `<th style="white-space:normal;min-width:110px">${esc(k.name)}</th>`).join('')}</tr>${d.students.map(s => `<tr data-id="${s.id}"><td>${esc(s.name)}</td>${d.skills.map(k => `<td><select data-k="${k.id}" ${locked ? 'disabled' : ''}><option value="">–</option>${opts(d.ratings.map(x => [x, x]), s.ratings[k.id])}</select></td>`).join('')}</tr>`).join('')}</table></div>${locked ? '' : '<button class="btn gold" id="sv">Save ratings</button>'}`;
  $('#arm', el).onchange = e => { f.arm = e.target.value; V.ratings(el); };
  $('#sv', el)?.addEventListener('click', async () => { const rows = [...el.querySelectorAll('tr[data-id]')].map(r => ({ student_id: +r.dataset.id, ratings: Object.fromEntries([...r.querySelectorAll('select')].map(x => [x.dataset.k, x.value || null])) })); try { const r = await api('PUT', '/api/ratings', { arm: +f.arm, rows }); toast(r.saved + ' ratings saved'); V.ratings(el); } catch (e) { toast(e.message); } });
};
V.promotion = async el => {
  const [arms, hist] = await Promise.all([armList(), api('GET', '/api/promotion/history')]), f = V.promotion.f ||= { arm: '' };
  if (!arms.some(a => a[0] == f.arm)) f.arm = arms[0]?.[0];
  let d; try { d = await api('GET', '/api/promotion?arm=' + f.arm); } catch (e) { return el.innerHTML = `<div class="banner warn">${esc(e.message)}</div>`; }
  const A = ['promote', 'repeat', 'graduate', 'transfer'], tg = d.targets.map(t => [t.id, t.name]);
  el.innerHTML = `<div class="row"><select id="arm">${opts(arms, f.arm)}</select>${tag(d.session, 'gold')}${tag('Pass mark ' + d.pass_mark)}</div>${d.unpublished.length ? `<div class="banner warn">Results not yet published for: ${esc(d.unpublished.join(', '))}. Review them before promoting.</div>` : ''}<p class="mut"><small>Suggestions come from the average across this session's terms. You can override any decision. Promote higher classes first so space is free in the next class.</small></p>
  <div class="card tw"><table><tr><th>Student</th><th>Average</th><th>Suggested</th><th>Decision</th><th>Move to</th></tr>${d.students.map(s => `<tr data-id="${s.id}" data-sug="${s.suggested || ''}" data-avg="${s.average ?? ''}"><td>${esc(s.name)}</td><td>${s.average ?? '–'}</td><td>${s.suggested ? tag(s.suggested) : '–'}</td><td>${s.decided ? tag(s.decided.action + ' (done)', 'ok') : `<select data-act><option value="">Not decided</option>${opts(A.map(x => [x, x]), s.suggested)}</select>`}</td><td>${s.decided ? '' : `<select data-to><option value="">–</option>${opts(tg, s.to_arm_id)}</select>`}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">No active students in this class.</td></tr>'}</table></div><button class="btn gold" id="ap">Apply decisions</button>
  <div class="card" style="margin-top:14px"><h2>History</h2>${table([['Student', h => esc(h.student)], ['Session', h => esc(h.session)], ['Decision', h => tag(h.action) + (h.overridden ? ' ' + tag('override', 'gold') : '')], ['From', h => esc(h.from_class || '')], ['To', h => esc(h.to_class || '')], ['By', h => esc(h.decided_by_name || '')]], hist.history, 'No promotions recorded yet.')}</div>`;
  $('#arm', el).onchange = e => { f.arm = e.target.value; V.promotion(el); };
  $('#ap', el).onclick = async () => { const decisions = [...el.querySelectorAll('tr[data-id]')].filter(r => $('[data-act]', r)?.value).map(r => ({ student_id: +r.dataset.id, action: $('[data-act]', r).value, to_arm_id: $('[data-to]', r).value || null, suggested: r.dataset.sug || null, average: r.dataset.avg === '' ? null : +r.dataset.avg })); if (!decisions.length) return toast('Choose a decision for at least one student.'); if (!confirm(`Apply ${decisions.length} decision(s)? This moves students and cannot be undone here.`)) return; try { const r = await api('POST', '/api/promotion', { arm: +f.arm, decisions }); toast(r.applied + ' decisions applied'); V.promotion(el); } catch (e) { toast(e.message); } };
};
async function skillsCard(el) {
  if (!can('academics.manage')) return; const d = await api('GET', '/api/skills'); let sk = d.skills.map(x => ({ ...x })); const box = document.createElement('div'); box.className = 'card'; el.appendChild(box);
  const draw = () => { box.innerHTML = `<h2>Early-years developmental skills</h2><p class="mut"><small>Rated ${d.ratings.join(' / ')} on Kindergarten and Nursery report cards. Past ratings keep their original skill name.</small></p>${sk.map((k, i) => `<div class="row"><input data-i="${i}" value="${esc(k.name)}"><label class="chk" style="margin:0"><input type="checkbox" data-c="${i}" ${k.active ? 'checked' : ''}> Active</label></div>`).join('')}<div class="row"><button class="btn sm" data-sk="add">Add skill</button><button class="btn sm gold" data-sk="save">Save skills</button></div>`; };
  draw(); box.oninput = e => { if (e.target.dataset.i) sk[+e.target.dataset.i].name = e.target.value; }; box.onchange = e => { if (e.target.dataset.c) sk[+e.target.dataset.c].active = e.target.checked ? 1 : 0; };
  box.onclick = async e => { const a = e.target.dataset.sk; if (a === 'add') { sk.push({ name: '', active: 1 }); draw(); } if (a === 'save') try { await api('PUT', '/api/skills', { skills: sk.map(k => ({ id: k.id, name: k.name, active: !!k.active })) }); toast('Skills saved'); } catch (er) { toast(er.message); } };
}

// ---------- Phase 4: finance ----------
const SYM = { NGN: '₦', USD: '$', GHS: 'GH₵' };
const money = k => (SYM[st.pub.currency] || '₦') + (k / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const termList = async () => (await api('GET', '/api/sessions')).sessions.flatMap(s => s.terms.map(t => [t.id, `${s.name} · ${t.name}`, t.status]));
const lblTag = i => tag(i.label + (i.overdue ? ' · overdue' : ''), i.label === 'Paid' ? 'ok' : i.overdue || i.label === 'Unpaid' ? 'bad' : i.label === 'Part-paid' ? 'gold' : '');
async function openReceipt(id, back) {
  let r; try { r = await api('GET', `/api/payments/${id}/receipt`); } catch (e) { return toast(e.message); }
  const d = $('#dlg'); d.className = ''; d.onclose = null;
  d.innerHTML = `<div class="rc"><div class="hd"><h1>${esc(r.school.name)}</h1><small class="mut">${esc([r.school.address, r.school.phone].filter(Boolean).join(' · '))}</small></div><h2 style="text-align:center">Payment Receipt</h2><div class="tw"><table>${[['Receipt no.', r.receipt_no], ['Date', fmtDate(r.paid_on)], ['Student', `${r.student} (${r.student_no})`], ['Class', r.class_name || '—'], ['Invoice', `${r.invoice} · ${r.term}`], ['Method', r.method.replace('_', ' ') + (r.reference ? ' · ' + r.reference : '')], ['Received by', r.received_by]].map(x => `<tr><th>${x[0]}</th><td>${esc(x[1])}</td></tr>`).join('')}</table></div><p class="big" style="margin:12px 0">${money(r.amount_kobo)}</p>${r.refunded ? `<p class="bad">Refunded: ${money(r.refunded)}</p>` : ''}<p>Outstanding on invoice: <b>${money(r.balance)}</b></p><div class="sig"><div>Received by</div><div>Parent / guardian</div></div></div><div class="row noprint" style="margin-top:14px"><button class="btn gold" data-a="print">Print / save as PDF</button><button class="btn pri" data-a="close">Close</button></div>`;
  d.onclick = e => { const a = e.target.dataset.a; if (a === 'print') print(); if (a === 'close') { d.close(); back?.(); } }; d.showModal();
}
async function openInvoice(id, back) {
  let d; try { d = await api('GET', '/api/invoices/' + id); } catch (e) { return toast(e.message); }
  const i = d.invoice, dlg = $('#dlg'), again = () => { back?.(); openInvoice(id, back); };
  dlg.className = 'wide'; dlg.onclose = () => { dlg.className = ''; };
  dlg.innerHTML = `<div class="rc"><h2>${esc(i.number)} ${lblTag(i)}</h2><p class="mut">${esc(i.student)} · ${esc(i.class_name || '')} · ${esc(i.term_name)} · due ${fmtDate(i.due_date)}</p>
  ${table([['Fee', x => esc(x.description)], ['Amount', x => money(x.amount_kobo)]], d.items)}${d.adjustments.length ? table([['Adjustment', x => esc(x.label) + ' ' + tag(x.kind)], ['Amount', x => '− ' + money(x.amount_kobo)]], d.adjustments) : ''}
  <p><b>Amount due:</b> ${money(i.due)} · <b>Paid:</b> ${money(i.net_paid)} · <b>Balance:</b> <span class="${i.balance ? 'bad' : 'ok'}">${money(i.balance)}</span></p>
  <h3>Payments</h3>${table([['Receipt', p => esc(p.receipt_no || 'pending')], ['Date', p => fmtDate(p.paid_on)], ['Method', p => esc(p.method.replace('_', ' ') + (p.reference ? ' · ' + p.reference : ''))], ['Amount', p => money(p.amount_kobo) + (p.refunded ? ` (refunded ${money(p.refunded)})` : '')], ['', p => p.status === 'confirmed' ? `<button class="btn sm" data-r="${p.id}">Receipt</button>${d.can_approve && p.refunded < p.amount_kobo ? ` <button class="btn sm danger" data-f="${p.id}" data-max="${p.amount_kobo - p.refunded}">Refund</button>` : ''}` : tag('pending')]], d.payments, 'No payments yet.')}</div>
  <div class="row noprint" style="margin-top:14px">${d.can_manage && i.status === 'open' && i.balance > 0 ? '<button class="btn gold" data-a="pay">Record payment</button>' : ''}${d.can_manage && i.status === 'open' ? '<button class="btn" data-a="adj">Add discount</button>' : ''}${d.can_approve && i.status === 'open' && !i.net_paid ? '<button class="btn danger" data-a="cancel">Cancel invoice</button>' : ''}<button class="btn" data-a="print">Print</button><button class="btn pri" data-a="close">Close</button></div>`;
  dlg.onclick = e => { const t = e.target.dataset;
    if (t.a === 'print') print(); if (t.a === 'close') { dlg.close(); back?.(); }
    if (t.r) openReceipt(+t.r, () => openInvoice(id, back));
    if (t.a === 'pay') showForm({ title: 'Record payment', note: `Outstanding: ${money(i.balance)}`, submit: 'Save payment', fields: [{ n: 'amount', l: `Amount (${SYM[st.pub.currency] || '₦'})`, t: 'number', req: 1 }, { n: 'method', l: 'Method', t: 'select', opts: d.methods.map(m => [m, m.replace('_', ' ')]) }, { n: 'reference', l: 'Reference (needed for transfer / POS)' }, { n: 'paid_on', l: 'Date paid', t: 'date' }, { n: 'note', l: 'Note' }], values: { method: d.methods[0], paid_on: todayStr(), amount: i.balance / 100 }, onSubmit: async o => { const r = await api('POST', `/api/invoices/${id}/payments`, o); toast('Receipt ' + r.receipt_no); back?.(); openReceipt(r.payment_id, () => openInvoice(id, back)); } });
    if (t.a === 'adj') showForm({ title: 'Discount or scholarship', fields: [{ n: 'kind', l: 'Type', t: 'select', opts: [['discount', 'Discount'], ['scholarship', 'Scholarship']] }, { n: 'label', l: 'Reason / label', req: 1 }, { n: 'amount', l: 'Amount', t: 'number', req: 1 }], onSubmit: async o => { await api('POST', `/api/invoices/${id}/adjust`, o); toast('Adjustment added'); again(); } });
    if (t.f) showForm({ title: 'Refund payment', note: `At most ${money(+t.max)} can be refunded.`, fields: [{ n: 'amount', l: 'Amount', t: 'number', req: 1 }, { n: 'reason', l: 'Reason', req: 1 }], onSubmit: async o => { await api('POST', `/api/payments/${t.f}/refund`, o); toast('Refund recorded'); again(); } });
    if (t.a === 'cancel' && confirm('Cancel this invoice?')) api('POST', `/api/invoices/${id}/cancel`).then(() => { toast('Invoice cancelled'); again(); }).catch(er => toast(er.message));
  };
  dlg.showModal();
}
V.finance = async el => {
  const f = V.finance.f ||= { term: '', q: '', status: '' }, terms = await termList(); if (!terms.some(t => t[0] == f.term)) f.term = (terms.find(t => t[2] === 'active') || terms[0])?.[0];
  if (!f.term) return el.innerHTML = '<div class="empty">Create an academic session and term first.</div>';
  const [sm, iv] = await Promise.all([api('GET', `/api/finance/summary?term=${f.term}`), api('GET', `/api/invoices?term=${f.term}&q=${encodeURIComponent(f.q)}&status=${f.status}`)]), M = can('finance.manage');
  el.innerHTML = `<div class="grid">${[['Billed (after discounts)', money(sm.due)], ['Collected', money(sm.collected)], ['Outstanding', money(sm.outstanding)], ['Collection rate', sm.rate == null ? '–' : sm.rate + '%'], ['Overdue invoices', sm.overdue]].map(c => `<div class="card"><small class="mut">${c[0]}</small><div class="big">${c[1]}</div></div>`).join('')}</div>
  <div class="row"><select id="term">${opts(terms.map(t => [t[0], t[1]]), f.term)}</select><input id="q" placeholder="Search student or invoice" value="${esc(f.q)}"><select id="st"><option value="">All statuses</option>${opts(['Unpaid', 'Part-paid', 'Paid', 'Overdue', 'Cancelled'].map(x => [x, x]), f.status)}</select>${M ? '<button class="btn gold" id="gen">Generate invoices</button>' : ''}<button class="btn" id="ex">Export outstanding (CSV)</button></div>
  ${sm.byClass.length ? `<div class="card"><h2>By class</h2>${table([['Class', c => esc(c.class_name)], ['Due', c => money(c.due)], ['Collected', c => money(c.collected)], ['Outstanding', c => money(c.outstanding)]], sm.byClass)}</div>` : ''}
  <div class="card">${table([['Invoice', i => esc(i.number)], ['Student', i => esc(i.student)], ['Class', i => esc(i.class_name || '')], ['Due', i => money(i.due)], ['Balance', i => money(i.balance)], ['Status', i => lblTag(i)]], iv.invoices.map(i => ({ ...i, _attr: `class="click" data-id="${i.id}"` })), 'No invoices for this term yet. Set the fee structure, then generate invoices.')}</div>`;
  const re = () => V.finance(el);
  $('#term', el).onchange = e => { f.term = e.target.value; re(); }; $('#q', el).onchange = e => { f.q = e.target.value; re(); }; $('#st', el).onchange = e => { f.status = e.target.value; re(); };
  $('#ex', el).onclick = () => { location.href = `/api/finance/export?type=outstanding&term=${f.term}`; };
  $('#gen', el)?.addEventListener('click', () => showForm({ title: 'Generate invoices', note: 'Creates one invoice per active student from the fee structure. Students that already have an invoice are skipped.', fields: [{ n: 'due_date', l: 'Due date', t: 'date', req: 1 }], onSubmit: async o => { const r = await api('POST', '/api/invoices/generate', { term_id: +f.term, ...o }); toast(`${r.created} created, ${r.existing} existed, ${r.skipped_no_structure} without fees set`); re(); } }));
  el.onclick = e => { const r = e.target.closest('[data-id]'); if (r) openInvoice(+r.dataset.id, re); };
};
V.feestructure = async el => {
  const f = V.feestructure.f ||= { term: '', level: '' }, terms = await termList(); if (!terms.some(t => t[0] == f.term)) f.term = (terms.find(t => t[2] === 'active') || terms[0])?.[0];
  if (!f.term) return el.innerHTML = '<div class="empty">Create an academic session and term first.</div>';
  const d = await api('GET', '/api/fees/structure?term=' + f.term), M = can('finance.manage'); if (!d.levels.some(l => l.id == f.level)) f.level = d.levels[0]?.id;
  const lv = d.levels.find(l => l.id == f.level), amt = c => { const x = lv?.items.find(i => i.category_id === c.id); return x ? x.amount_kobo / 100 : ''; };
  el.innerHTML = `<div class="row"><select id="term">${opts(terms.map(t => [t[0], t[1]]), f.term)}</select><select id="lv">${opts(d.levels.map(l => [l.id, l.name]), f.level)}</select>${M ? '<button class="btn" id="nc">New fee category</button>' : ''}</div><div class="card"><p class="mut"><small>Leave a fee blank if it does not apply. Changing fees never alters invoices already issued.</small></p>${d.categories.map(c => `<label><span>${esc(c.name)}</span><input type="number" step="0.01" min="0" data-c="${c.id}" value="${amt(c)}" ${M ? '' : 'disabled'}></label>`).join('')}<p>Total per student: <b id="tot">–</b></p>${M ? '<button class="btn gold" id="sv">Save fees for this class level</button>' : ''}</div>`;
  const tot = () => { $('#tot', el).textContent = money(Math.round([...el.querySelectorAll('input[data-c]')].reduce((a, i) => a + (+i.value || 0), 0) * 100)); }; tot(); el.oninput = tot;
  $('#term', el).onchange = e => { f.term = e.target.value; V.feestructure(el); }; $('#lv', el).onchange = e => { f.level = e.target.value; V.feestructure(el); };
  $('#sv', el)?.addEventListener('click', async () => { try { await api('PUT', '/api/fees/structure', { term_id: +f.term, level_id: +f.level, items: [...el.querySelectorAll('input[data-c]')].map(i => ({ category_id: +i.dataset.c, amount: i.value === '' ? '' : Number(i.value) })) }); toast('Fees saved'); V.feestructure(el); } catch (e) { toast(e.message); } });
  $('#nc', el)?.addEventListener('click', () => showForm({ title: 'New fee category', fields: [{ n: 'name', l: 'Name', req: 1 }], onSubmit: async o => { await api('POST', '/api/fees/categories', o); toast('Category added'); V.feestructure(el); } }));
};
V.expenses = async el => {
  const f = V.expenses.f ||= { from: '', to: '' }, [ex, cb] = await Promise.all([api('GET', '/api/expenses'), api('GET', `/api/finance/cashbook?from=${f.from}&to=${f.to}`)]), stTag = { pending: 'gold', approved: 'ok', rejected: 'bad' };
  el.innerHTML = `<div class="card"><h2>Expenses</h2>${ex.can_manage ? '<div class="row"><button class="btn gold" id="ne">Record expense</button></div>' : ''}${table([['Date', e => fmtDate(e.spent_on)], ['Category', e => esc(e.category)], ['Description', e => esc(e.description) + (e.vendor ? ` <small class="mut">(${esc(e.vendor)})</small>` : '')], ['Amount', e => money(e.amount_kobo)], ['Status', e => tag(e.status, stTag[e.status])], ['By', e => esc(e.requested_by_name || '')], ['', e => ex.can_approve && e.status === 'pending' && e.requested_by !== ex.me ? `<button class="btn sm" data-d="approve" data-id="${e.id}">Approve</button> <button class="btn sm danger" data-d="reject" data-id="${e.id}">Reject</button>` : '']], ex.expenses, 'No expenses recorded.')}</div>
  <div class="card"><h2>Cashbook</h2><div class="row"><input type="date" id="from" value="${f.from}"><input type="date" id="to" value="${f.to}"><button class="btn" id="cx">Export CSV</button></div><p>Opening: <b>${money(cb.opening)}</b> · Closing: <b>${money(cb.closing)}</b></p>${table([['Date', e => fmtDate(e.date)], ['Ref', e => esc(e.ref)], ['Description', e => esc(e.description)], ['In', e => e.inflow ? money(e.inflow) : ''], ['Out', e => e.outflow ? money(e.outflow) : ''], ['Balance', e => money(e.balance)]], cb.entries, 'No entries in this period.')}<p class="mut"><small>Only confirmed payments, refunds and approved expenses appear here.</small></p></div>`;
  const re = () => V.expenses(el); $('#from', el).onchange = e => { f.from = e.target.value; re(); }; $('#to', el).onchange = e => { f.to = e.target.value; re(); }; $('#cx', el).onclick = () => { location.href = `/api/finance/export?type=cashbook&from=${f.from}&to=${f.to}`; };
  $('#ne', el)?.addEventListener('click', () => showForm({ title: 'Record expense', note: 'It is pending until another authorised person approves it.', fields: [{ n: 'category', l: 'Category', t: 'select', opts: ex.categories.map(c => [c, c]) }, { n: 'description', l: 'Description', req: 1 }, { n: 'vendor', l: 'Vendor' }, { n: 'amount', l: 'Amount', t: 'number', req: 1 }, { n: 'spent_on', l: 'Date', t: 'date' }], values: { spent_on: todayStr() }, onSubmit: async o => { await api('POST', '/api/expenses', o); toast('Expense recorded'); re(); } }));
  el.onclick = async e => { const dd = e.target.dataset.d; if (dd) try { await api('PUT', `/api/expenses/${e.target.dataset.id}/decision`, { decision: dd }); toast('Expense ' + dd + 'd'); re(); } catch (er) { toast(er.message); } };
};
V.myfees = async el => {
  const d = await api('GET', '/api/my/fees');
  el.innerHTML = `<div class="card">${table([['Child', i => esc(i.student)], ['Term', i => esc(i.term)], ['Due', i => money(i.due)], ['Paid', i => money(i.net_paid)], ['Balance', i => money(i.balance)], ['Status', i => lblTag(i)], ['', i => d.online && i.balance > 0 ? `<button class="btn sm gold" data-pay="${i.id}">Pay online</button>` : '']], d.invoices.map(i => ({ ...i, _attr: `class="click" data-id="${i.id}"` })), 'No invoices yet.')}</div>${d.online ? '' : '<p class="mut"><small>Online payment is not enabled. Pay at the school bursary and your receipt will appear here.</small></p>'}`;
  el.onclick = async e => { const pay = e.target.dataset.pay; if (pay) { try { const r = await api('POST', `/api/invoices/${pay}/online`); location.href = r.authorization_url; } catch (er) { toast(er.message); } return; } const r = e.target.closest('[data-id]'); if (r) openInvoice(+r.dataset.id, () => V.myfees(el)); };
};
const NAV = [['dashboard', 'Dashboard', 'dashboard.view'], ['students', 'Students', 'students.view'], ['admissions', 'Admissions', 'admissions.manage'], ['classes', 'Classes', 'classes.view'], ['finance', 'Fees & Billing', 'finance.view'], ['feestructure', 'Fee Structure', 'finance.view'], ['expenses', 'Expenses & Cashbook', 'finance.view'], ['myfees', 'My Fees', 'fees.view_own'], ['timetable', 'Timetable', 'timetable.view'], ['assignments', 'Assignments', 'assignments.view'], ['ratings', 'Early Years Ratings', 'scores.enter'], ['promotion', 'Promotion', 'promotion.manage'], ['subjects', 'Subjects & Grading', 'academics.view'], ['attendance', 'Attendance', 'attendance.mark|attendance.manage|attendance.view'], ['scores', 'Enter Scores', 'scores.enter'], ['results', 'Results', 'results.view|scores.enter'], ['sessions', 'Sessions & Terms', 'sessions.view'], ['users', 'Users', 'users.view'], ['roles', 'Roles & Permissions', 'roles.manage'], ['audit', 'Audit Log', 'audit.view'], ['settings', 'School Settings', 'settings.view']];

// ---------- shell, login, apply ----------
function applyBrand() { if (/^#[0-9a-f]{6}$/i.test(st.pub.brand_color || '')) document.documentElement.style.setProperty('--gold', st.pub.brand_color); document.title = st.pub.school_name || 'School Portal'; }
function theme() { document.documentElement.dataset.theme = localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light'); }
let minimized = innerWidth < 760;
function shell() {
  const items = NAV.filter(n => n[2].split('|').some(can)), cur = location.hash.slice(1) || items[0]?.[0];
  const id = items.find(n => n[0] === cur) ? cur : items[0]?.[0];
  $('#app').innerHTML = `<div class="shell ${minimized ? 'min' : ''}"><nav><div class="brand">${esc(st.pub.school_name || 'School Portal')}</div>${items.map(n => `<a href="#${n[0]}" class="${n[0] === id ? 'on' : ''}">${n[1]}</a>`).join('')}</nav><div><header><button class="btn sm" id="tg" aria-label="Toggle menu">☰</button><span class="mut">${esc(items.find(n => n[0] === id)?.[1] || '')}</span><span class="sp"></span><button class="btn sm" id="th">Theme</button><button class="btn sm" id="pw">${esc(st.me.name)} · Password</button><button class="btn sm" id="out">Sign out</button></header><main>${st.pub.demo_data === '1' ? '<div class="banner">Demo data: all names, phone numbers and emails are fictional.</div>' : ''}<h1 style="margin-bottom:14px">${esc(items.find(n => n[0] === id)?.[1] || 'Welcome')}</h1><div id="view"><div class="skel"></div></div></main></div></div>`;
  $('#tg').onclick = () => { minimized = !minimized; $('.shell').classList.toggle('min', minimized); };
  $('#th').onclick = () => { localStorage.setItem('theme', document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'); theme(); };
  $('#out').onclick = async () => { await api('POST', '/api/logout').catch(() => { }); st.me = null; boot(); };
  $('#pw').onclick = () => pwForm(false);
  if (innerWidth < 760) $('nav').onclick = () => { minimized = true; $('.shell').classList.add('min'); };
  if (!id) return $('#view').innerHTML = '<div class="empty">Your account has no pages enabled yet. Ask an administrator for access.</div>';
  V[id]($('#view')).catch(e => $('#view').innerHTML = `<div class="card bad" role="alert">${esc(e.message)}</div>`);
}
function pwForm(forced) {
  showForm({ title: forced ? 'Choose a new password' : 'Change password', note: forced ? 'Your password was set by an administrator. Choose your own to continue.' : '', submit: 'Update password', fields: [{ n: 'current', l: 'Current password', t: 'password', req: 1 }, { n: 'next', l: 'New password (8+ characters, letter and number)', t: 'password', req: 1 }], onSubmit: async o => { await api('POST', '/api/password', o); st.me.must_change = false; toast('Password updated'); } });
  if (forced) $('#dlg').addEventListener('cancel', e => e.preventDefault(), { once: true });
}
function loginView() {
  $('#app').innerHTML = `<div class="login"><div class="card"><h1>${esc(st.pub.school_name || 'School Portal')}</h1><p class="mut">${esc(st.pub.motto || '')}</p><br><form id="lf"><label><span>Email</span><input name="email" type="email" autocomplete="username" required></label><label><span>Password</span><input name="password" type="password" autocomplete="current-password" required></label><p class="err" role="alert"></p><button class="btn gold" style="width:100%">Sign in</button></form><p style="text-align:center"><a href="#apply">Apply for admission</a></p>${st.pub.demo_data === '1' ? '<p class="mut"><small>Demo: super@demo.crestview.test / Demo@12345</small></p>' : ''}</div></div>`;
  $('#lf').onsubmit = async e => { e.preventDefault(); try { const r = await api('POST', '/api/login', Object.fromEntries(new FormData(e.target))); st.me = r.user; st.csrf = r.csrf; location.hash = ''; boot(); } catch (er) { $('.err').textContent = er.message; } };
}
async function applyView() {
  const levels = (await api('GET', '/api/public')).levels;
  $('#app').innerHTML = `<div class="login"><div class="card"><h1>Apply for admission</h1><p class="mut">${esc(st.pub.school_name || '')}</p><br><div id="af"></div><p><a href="#">Back to sign in</a></p></div></div>`;
  const f = $('#af'); f.innerHTML = '<form id="f2"></form>';
  const fields = [...studentFields().filter(x => ['first_name', 'last_name', 'gender'].includes(x.n)), { n: 'dob', l: 'Date of birth', t: 'date', req: 1 }, { n: 'level_id', l: 'Class applying for', t: 'select', opts: levels.map(l => [l.id, l.name]) }, { n: 'previous_school', l: 'Previous school' }, { n: 'parent_name', l: 'Parent / guardian name', req: 1 }, { n: 'parent_phone', l: 'Parent phone', req: 1 }, { n: 'parent_email', l: 'Parent email', t: 'email' }];
  $('#f2').innerHTML = fields.map(x => `<label><span>${x.l}${x.req ? ' *' : ''}</span>${x.t === 'select' ? `<select name="${x.n}">${opts(x.opts, '')}</select>` : `<input name="${x.n}" type="${x.t || 'text'}">`}</label>`).join('') + '<p class="err" role="alert"></p><button class="btn gold" style="width:100%">Submit application</button>';
  $('#f2').onsubmit = async e => { e.preventDefault(); try { const r = await api('POST', '/api/apply', Object.fromEntries(new FormData(e.target))); f.innerHTML = `<p class="ok"><b>Application received.</b></p><p>Your reference number is <b>${esc(r.ref)}</b>. Keep it for follow-up.</p>`; } catch (er) { $('.err', f).textContent = er.message; } };
}
async function boot() {
  theme();
  try { const r = await api('GET', '/api/me'); st.me = r.user; st.csrf = r.csrf; st.pub = r.settings; }
  catch { st.me = null; try { st.pub = (await api('GET', '/api/public')).settings; } catch { } }
  applyBrand();
  if (!st.me) return location.hash === '#apply' ? applyView() : loginView();
  shell(); if (st.me.must_change) pwForm(true);
}
addEventListener('hashchange', () => st.me ? shell() : (location.hash === '#apply' ? applyView() : loginView()));
boot();
