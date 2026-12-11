// Adds a school for Google Play's app reviewers, with made-up people only, and
// prints the sign-in details to paste into Play Console (App access).
// It goes through the API, so it works for a live backend from any computer:
//
//   node scripts/addReviewSchool.js https://example.com/att
//
// It asks for the platform owner's password (not shown while typing, never saved).
// Every other password is random and printed once. Nothing in other schools is
// changed. To stop the accounts working, disable the school as the platform owner.

const crypto = require('crypto');
const readline = require('readline');

const NAME = 'Review School';
const PREFIX = 'rev';

const BASE = (process.argv[2] || '').replace(/\/+$/, '');
if (!/^https:\/\//.test(BASE) && !/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(BASE)) {
  console.error('Give the backend address (https), such as: node scripts/addReviewSchool.js https://example.com/att');
  process.exit(1);
}

// Easy to type on a phone: no letters or digits that look alike.
function newPassword() {
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 14 }, () => letters[crypto.randomInt(letters.length)]).join('');
}

async function call(user, method, path, body) {
  const response = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      // A login token, or the user's id for a backend without tokens.
      ...(user && (user.token ? { Authorization: `Bearer ${user.token}` } : { 'X-User-Id': user.id })),
    },
    body: body && JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${method} ${path}: ${data?.error || response.status}`);
  return data;
}

const login = (username, password) => call(null, 'POST', '/api/login', { username, password });

function ask(question, hidden) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) console.log('');
      resolve(answer);
    });
    if (hidden) rl._writeToOutput = () => {};
  });
}

function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const isSunday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay() === 0;

const accounts = []; // printed at the end, also when something fails half-way

async function main() {
  const ownerName = process.env.OWNER_USERNAME || (await ask('Platform owner username [owner]: ')) || 'owner';
  const owner = await login(ownerName, process.env.OWNER_PASSWORD || (await ask('Platform owner password: ', true)));
  if (owner.role !== 'owner') throw new Error('That is not the platform owner.');

  // The school and its super admin.
  const pw = { head: newPassword(), admin: newPassword(), teacher: newPassword(), parent: newPassword() };
  await call(owner, 'POST', '/api/platform/academies', {
    name: NAME,
    prefix: PREFIX,
    superAdmin: { name: 'Review Principal', username: 'principal', password: pw.head },
  });
  accounts.push({ label: 'Super admin account', username: `${PREFIX}.principal`, password: pw.head });
  const head = await login(`${PREFIX}.principal`, pw.head);

  // Staff.
  await call(head, 'POST', '/api/admins', { name: 'Review Admin', username: 'admin', password: pw.admin });
  accounts.push({ label: 'Admin account', username: `${PREFIX}.admin`, password: pw.admin });
  const admin = await login(`${PREFIX}.admin`, pw.admin);
  const teacherRow = await call(head, 'POST', '/api/teachers', { name: 'Review Teacher', username: 'teacher', password: pw.teacher });
  accounts.push({ label: 'Teacher account', username: `${PREFIX}.teacher`, password: pw.teacher });
  const teacher = await login(`${PREFIX}.teacher`, pw.teacher);

  // The admin manages classes, subjects, students and parents.
  const settings = await call(head, 'GET', '/api/settings');
  await call(head, 'PUT', '/api/settings', {
    ...settings,
    adminPermissions: { ...settings.adminPermissions, classes: true, subjects: true, students: true, parents: true },
  });

  const cls = await call(admin, 'POST', '/api/classes', { name: 'Grade 5', teacherId: teacherRow.id });
  const subjects = [];
  for (const name of ['English', 'Mathematics', 'Science']) subjects.push(await call(admin, 'POST', '/api/subjects', { name }));
  await call(admin, 'PUT', `/api/class-subjects/${cls.id}`, {
    subjects: subjects.map((s) => ({ subjectId: s.id, teacherId: teacherRow.id })),
  });

  // Six students; the parent account belongs to the first one.
  const students = [];
  const people = [
    ['Sample Student A', 'female'],
    ['Sample Student B', 'male'],
    ['Sample Student C', 'female'],
    ['Sample Student D', 'male'],
    ['Sample Student E', 'female'],
    ['Sample Student F', 'male'],
  ];
  for (const [i, [name, gender]] of people.entries()) {
    const student = { name, gender, rollNumber: String(i + 1), classId: cls.id, guardianName: '', phone: '' };
    if (i === 0) {
      student.parents = [
        { name: 'Review Parent', relation: 'Mother', phone: '0300-0000000', username: 'parent', password: pw.parent },
      ];
    }
    students.push(await call(admin, 'POST', '/api/students', student));
  }
  accounts.push({ label: 'Parent account', username: `${PREFIX}.parent`, password: pw.parent });
  const parent = await login(`${PREFIX}.parent`, pw.parent);

  // Something to look at on every screen.
  for (let n = 10; n >= 1; n--) {
    const date = daysAgo(n);
    if (isSunday(date)) continue;
    const absent = n % 3 === 0 ? [students[n % 2].name] : [];
    await call(admin, 'POST', '/api/attendance', {
      classId: cls.id,
      date,
      totalStudents: students.length,
      present: students.length - absent.length,
      absent: absent.length,
      addedToday: 0,
      leftToday: 0,
      absentees: absent.map((name) => ({ name, reason: 'Family trip' })),
    });
  }
  const exam = await call(head, 'POST', '/api/exams', {
    name: 'Monthly Test',
    date: daysAgo(2),
    classId: cls.id,
    subjects: subjects.map((s) => ({ subjectId: s.id, maxMarks: 50 })),
  });
  for (const [k, s] of subjects.entries()) {
    await call(teacher, 'PUT', `/api/exams/${exam.id}/marks`, {
      subjectId: s.id,
      marks: students.map((st, i) => ({ studentId: st.id, obtained: 46 - i * 3 - k, absent: false, remarks: '' })),
    });
    await call(teacher, 'POST', `/api/exams/${exam.id}/subjects/${s.id}/submit`);
  }
  await call(head, 'POST', `/api/exams/${exam.id}/publish`);
  await call(teacher, 'POST', '/api/diary', {
    classId: cls.id,
    subjectId: subjects[0].id,
    date: daysAgo(1),
    title: 'Reading',
    body: 'Read chapter 2 and write five new words.',
  });
  await call(admin, 'POST', '/api/messages', { parentIds: [parent.id], body: 'Welcome to Review School.' });
  await call(teacher, 'POST', '/api/messages', { parentIds: [parent.id], body: 'Sample Student A is doing well in class.' });
}

main()
  .then(() => console.log(`\n"${NAME}" is ready.`))
  .catch((err) => {
    console.error(`\nStopped: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => {
    if (!accounts.length) return;
    console.log('\nSave these now: the passwords are not shown again.\n');
    for (const a of accounts) console.log(`${a.label}\n  Username: ${a.username}\n  Password: ${a.password}\n`);
  });
