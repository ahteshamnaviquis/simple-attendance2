// npm run add-review-admin: adds the sign-ins for Google Play's reviewers, in a
// school of its own, by running sql/review-admin.sql and then sql/review-users.sql
// on the database in .env.
// For a host without phpMyAdmin or a terminal, but with a "run npm script" button.
// Only adds rows; running it again adds nothing. The SQL files hold passwords,
// so they are not in git: upload them with this script. The passwords in them are
// hashed straight after (passwords.js), so the database never keeps them as typed.

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { DB } = require('../config');
const { closeDatabase } = require('../store');
const { hashStoredPasswords } = require('../passwords');

async function main() {
  const files = ['review-admin.sql', 'review-users.sql']
    .map((name) => path.join(__dirname, '..', 'sql', name))
    .filter((file) => fs.existsSync(file));
  if (!files.length) throw new Error('sql/review-admin.sql is missing');
  const connection = await mysql.createConnection({
    host: DB.host,
    port: DB.port,
    user: DB.user,
    password: DB.password,
    database: DB.database,
    multipleStatements: true,
  });
  try {
    console.log(`Database: ${DB.database}`);
    for (const file of files) {
      const [results] = await connection.query(fs.readFileSync(file, 'utf8'));
      const rows = results[results.length - 1];
      if (!rows.length) throw new Error(`${path.basename(file)} added no account (is the prefix "rev" used by another school?)`);
      for (const row of rows) console.log(`Ready: ${row.username} (${row.role}), ${row.school}`);
    }
  } finally {
    await connection.end();
  }
  const hashed = await hashStoredPasswords();
  if (hashed) console.log(`Hashed ${hashed} password${hashed === 1 ? '' : 's'}`);
}

main().catch((err) => {
  console.error(`Not added: ${err.message || err.code || err}`);
  process.exitCode = 1;
}).finally(closeDatabase);
