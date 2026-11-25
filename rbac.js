const { all } = require('./db');
const ROLES = { super_admin: 'Super Administrator', admin: 'School Administrator', principal: 'Principal / Head Teacher', teacher: 'Teacher', parent: 'Parent / Guardian', student: 'Student', bursar: 'Accountant / Bursar', librarian: 'Librarian', nurse: 'Health Officer', transport: 'Transport Manager', boarding: 'Boarding Manager' };
const ALL_PERMS = {
  'dashboard.view': 'View dashboard analytics', 'settings.view': 'View school settings', 'settings.manage': 'Change school settings',
  'users.view': 'View user accounts', 'users.manage': 'Create and manage user accounts', 'roles.manage': 'Manage role permissions', 'audit.view': 'View audit log',
  'sessions.view': 'View academic sessions and terms', 'sessions.manage': 'Manage academic sessions and terms',
  'classes.view': 'View classes and arms', 'classes.manage': 'Manage levels, arms and class teachers',
  'students.view': 'View student records (scoped by role)', 'students.manage': 'Create and edit students, assign classes',
  'parents.manage': 'Manage parents and parent-student links', 'admissions.manage': 'Manage admissions',
  'academics.view': 'View subjects and assessment setup', 'academics.manage': 'Manage subjects, teacher assignments, assessment and grading setup',
  'attendance.mark': 'Mark attendance for own classes (today only)', 'attendance.manage': 'Mark or correct attendance for any class and date', 'attendance.view': 'View attendance for any class',
  'scores.enter': 'Enter scores for assigned subjects', 'scores.enter_any': 'Enter scores for any class and subject', 'results.view': 'View results for any class', 'results.review': 'Approve, publish and return results',
  'timetable.view': 'View class timetables (scoped by role)', 'timetable.manage': 'Edit timetables', 'assignments.view': 'View assignments (scoped by role)', 'assignments.create': 'Create and grade assignments', 'assignments.submit': 'Submit assignments', 'promotion.manage': 'Promote, repeat, graduate and transfer students',
  'finance.view': 'View fees, payments, expenses and financial reports', 'finance.manage': 'Manage fee structures, invoices, payments and expenses', 'finance.approve': 'Approve refunds and expenses, cancel invoices', 'fees.view_own': "View own children's invoices and receipts"
};
const DEFAULTS = {
  admin: ['finance.view', 'finance.manage', 'finance.approve', 'timetable.view', 'timetable.manage', 'assignments.view', 'assignments.create', 'promotion.manage', 'academics.view', 'academics.manage', 'attendance.manage', 'attendance.view', 'scores.enter', 'scores.enter_any', 'results.view', 'results.review', 'dashboard.view', 'settings.view', 'users.view', 'sessions.view', 'sessions.manage', 'classes.view', 'classes.manage', 'students.view', 'students.manage', 'parents.manage', 'admissions.manage'],
  principal: ['finance.view', 'finance.approve', 'timetable.view', 'assignments.view', 'promotion.manage', 'academics.view', 'attendance.view', 'results.view', 'results.review', 'dashboard.view', 'settings.view', 'users.view', 'sessions.view', 'classes.view', 'students.view', 'admissions.manage', 'audit.view'],
  teacher: ['timetable.view', 'assignments.view', 'assignments.create', 'academics.view', 'attendance.mark', 'scores.enter', 'sessions.view', 'classes.view', 'students.view'],
  parent: ['fees.view_own', 'timetable.view', 'assignments.view', 'students.view', 'sessions.view'], student: ['timetable.view', 'assignments.view', 'assignments.submit', 'students.view', 'sessions.view'],
  bursar: ['finance.view', 'finance.manage', 'dashboard.view', 'sessions.view', 'students.view'],
  librarian: ['sessions.view'], nurse: ['sessions.view'], transport: ['sessions.view'], boarding: ['sessions.view']
};
let cache = null;
const load = () => { cache = {}; for (const r of all('SELECT role,perm FROM role_permissions')) (cache[r.role] ??= new Set()).add(r.perm); };
const reload = () => { cache = null; };
const can = (role, perm) => { if (role === 'super_admin') return true; if (!cache) load(); return !!cache[role]?.has(perm); };
const permsOf = role => { if (role === 'super_admin') return Object.keys(ALL_PERMS); if (!cache) load(); return [...(cache[role] || [])]; };
module.exports = { ROLES, ALL_PERMS, DEFAULTS, can, permsOf, reload };
