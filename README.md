# Crestview School Portal — Phases 1, 2 (core), 3 (complete), 4 (finance core)

Zero-dependency Node.js app: built-in HTTP server + built-in SQLite (`node:sqlite`). **Requires Node 22.5 or newer.**

## Run it
```bash
cd school-portal
npm start          # first run creates data/school.db and loads demo data
# open http://localhost:3000
npm test           # 53 automated API/security tests (uses a temporary database)
npm run seed       # wipe and reload demo data
```
Change the port with `PORT=8080 npm start`. Set `NODE_ENV=production` behind HTTPS so cookies are marked Secure.

## Demo accounts (all use password `Demo@12345`, all fictional)
| Role | Email |
|---|---|
| Super Administrator | super@demo.crestview.test |
| School Administrator | admin@demo.crestview.test |
| Principal | principal@demo.crestview.test |
| Teacher (class teacher of Kindergarten 1A) | teacher1@demo.crestview.test … teacher6 |
| Parent (linked to several children) | parent1@demo.crestview.test … parent4 |
| Student (Kindergarten 1A) | student1@demo.crestview.test |
| Bursar (records payments and expenses) | bursar@demo.crestview.test |
| Librarian | librarian@demo.crestview.test |

**Change or delete these accounts before any real use.** Public admission form: `/#apply`.

## What is implemented
Phase 1: sign-in (scrypt hashes, 5-attempt lockout, HttpOnly SameSite cookie, CSRF token, forced change of temporary passwords), server-enforced role permissions (editable on the Roles page), user management, audit log + login history, school settings, academic sessions and terms (activate/close/archive, overlap and date validation), levels, class arms, capacity and class teachers, dashboard with charts, dark mode, responsive layout.
Phase 2 (core): student records with generated IDs, class assignment with capacity checks and preserved class history, parents linked to many children, optional parent logins, public admission form, admission status workflow, enrolment into a class. Parents see only their children; teachers only their classes.

Phase 3 (core): subjects and per-class teacher assignment; configurable assessment components (must total 100) and grade bands (no overlaps or gaps); attendance (teachers mark today only for their own class, admins correct past dates with an audit trail, one record per student per day); score entry limited to assigned subjects; result workflow open → submitted → approved → published with locking; positions, class and subject averages; printable report cards (Print / Save as PDF) with a grading snapshot so later changes never rewrite published results; parents see only published results of their own children.
Attendance % = (Present + Late) / days recorded, excluding Excused, Sick and On leave days.
Existing Phase 1/2 databases upgrade automatically on `npm start`.

Phase 3 finishing: class and teacher timetables (teacher and room clashes blocked, print from the browser); assignments (teachers set work for their own subjects, students submit text answers, late flag, grading with feedback, parents see statuses); end-of-year promotion (suggestions from the session average and a configurable pass mark, manual override recorded, repeat/graduate/transfer, atomic batches, one decision per student per session, class history kept); Kindergarten/Nursery developmental ratings with customisable skills, shown on report cards.

Phase 4 (finance core): fee categories and fee structure per class level and term; bulk invoice generation (idempotent, skips levels without fees, configurable sibling discount); manual payments (cash, bank transfer, POS) with unique references, partial payments, no overpayment, no future dates; sequential receipts (printable); discounts and scholarships; refunds and invoice cancellation that need an approver (admin/principal), not the bursar; expenses with approval (you cannot approve your own); cashbook with running balance; term summary (billed, collected, outstanding, collection rate, income vs expenses on a cash basis); CSV exports with spreadsheet-formula protection; parents see only their own children's invoices and receipts. All money is stored as whole kobo, so there is no rounding drift. Currency and enabled payment methods are set under School Settings.

### Online payments (Paystack) - disabled until you configure it
```bash
PAYSTACK_SECRET_KEY=sk_live_xxx npm start     # then add "online" to Payment methods in School Settings
```
Set your Paystack webhook URL to `https://YOUR-DOMAIN/api/webhooks/paystack`. A payment is marked paid only when a webhook arrives with a valid HMAC signature and the amount and currency match; replays are ignored. The signature handling is covered by tests using a local test key. The "start payment" call to Paystack's API has NOT been exercised against Paystack itself (no network here), so test it with Paystack test keys before going live. Never put the key in the code or the database.

## Not built yet
Finance leftovers: budgets, petty cash, vendor register, instalment plans and overpayment credit, fee reminders (need Phase 5 notifications), automatic transport/boarding billing, Flutterwave, bank reconciliation. Payroll is in Phase 6.
Phase 3 leftovers: drag-and-drop timetable editing, assignment file attachments, parent notifications, server-generated PDFs (browser Print / Save as PDF is used).
Phase 2 extras (photo/document upload, bulk import, ID cards, PDF letters), and Phases 5-7 (communication, CBT, library, staff/payroll, health, transport, etc).
