// npm run hash-passwords: replaces every password still saved as typed with its
// hash (passwords.js), in every school and for the platform owner, on the
// database in .env. Passwords already hashed are left as they are, so running it
// again changes nothing. Everyone keeps signing in with the same password.
//
// The backend also does this by itself each time it starts, so this script is
// for converting before the new backend is running (or to check: it prints how
// many it changed). There is no undo: a hash cannot be turned back into the
// password, so a forgotten password must be set again by an admin.

const { initDatabase, closeDatabase } = require('../store');
const { hashStoredPasswords } = require('../passwords');

async function main() {
  await initDatabase(); // the tables and any missing columns, without sample data
  const changed = await hashStoredPasswords();
  console.log(changed ? `Hashed ${changed} password${changed === 1 ? '' : 's'}.` : 'Every password is already hashed.');
}

main()
  .catch((err) => {
    console.error(`Not done: ${err.message || err.code || err}`);
    process.exitCode = 1;
  })
  .finally(closeDatabase);
