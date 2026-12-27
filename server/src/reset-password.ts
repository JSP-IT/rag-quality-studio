// Gives a person a new random password when nobody else can help them:
//   docker compose exec app node dist/reset-password.js person@example.com
// It works only for someone who can already run commands where the application runs and read its database.
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { databasePath } from './config.ts';
import { openDatabase, transaction } from './db/database.ts';
import { hashPassword } from './security/password.ts';
import { Sessions } from './security/sessions.ts';
import { Audit, COMMAND_LINE } from './services/audit.ts';
import { People } from './services/people.ts';

const email = process.argv[2]?.trim() ?? '';
const path = databasePath(process.env);
if (!email) {
  console.error('Usage: node dist/reset-password.js <email address>');
  process.exit(2);
}
if (!existsSync(path)) {
  console.error(`There is no database at ${path}. Set DATABASE_PATH as for the server.`);
  process.exit(2);
}
const db = openDatabase(path);
const people = new People(db);
const person = people.byEmail(email);
if (!person) {
  console.error('There is no person with this email address.');
  process.exitCode = 1;
} else {
  const password = randomBytes(12).toString('base64url');
  const hash = await hashPassword(password);
  transaction(db, () => {
    people.setPassword(person.id, hash);
    new Sessions(db).endOf(person.id);
    new Audit(db).write(COMMAND_LINE, 'password.reset', { id: person.id, name: person.name });
  });
  console.log(`New password: ${password}\nThe earlier sessions have ended. Change the password after signing in.`);
  if (person.closed) console.log('The account is closed. An administrator has to open it before it can be used.');
}
db.close();
