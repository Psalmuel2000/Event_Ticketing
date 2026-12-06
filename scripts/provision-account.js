import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { DATABASE_PATH } from '../src/config.js';
import { newId } from '../src/domain/ids.js';
import { hashPassword } from '../src/lib/password.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';

function readHidden(prompt) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
    return Promise.reject(new Error('Run this command in an interactive terminal so the password can stay hidden.'));
  }
  return new Promise((resolve, reject) => {
    let value = '';
    const wasRaw = Boolean(stdin.isRaw);
    const onData = (chunk) => {
      for (const character of String(chunk)) {
        if (character === '\u0003') {
          finish(new Error('Staff setup cancelled.'));
          return;
        }
        if (character === '\r' || character === '\n') {
          stdout.write('\n');
          finish(undefined, value);
          return;
        }
        if (character === '\u007f' || character === '\b') {
          if (value.length) {
            value = value.slice(0, -1);
            stdout.write('\b \b');
          }
          continue;
        }
        if (character >= ' ' && character !== '\u007f') {
          value += character;
          stdout.write('•');
        }
      }
    };
    const finish = (error, answer) => {
      stdin.off('data', onData);
      stdin.setRawMode(wasRaw);
      stdin.pause();
      if (error) reject(error);
      else resolve(answer);
    };
    stdout.write(prompt);
    stdin.setEncoding('utf8');
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

async function main() {
  const role = process.argv[2] ?? 'staff';
  if (!['organizer', 'staff'].includes(role)) throw new Error('Role must be organizer or staff.');
  const roleLabel = role === 'organizer' ? 'Organizer' : 'Staff';
  const prompt = createInterface({ input: stdin, output: stdout });
  let email;
  let name;
  try {
    email = (await prompt.question(`${roleLabel} email: `)).trim().toLowerCase();
    name = (await prompt.question(`${roleLabel} name (optional): `)).trim();
  } finally {
    prompt.close();
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
  if (name.length > 100) throw new Error(`${roleLabel} name must be 100 characters or fewer.`);
  const password = await readHidden(`${roleLabel} password (8+ characters): `);
  const confirmation = await readHidden('Confirm password: ');
  if (password.length < 8) throw new Error('Password must contain at least 8 characters.');
  if (password !== confirmation) throw new Error('The passwords do not match. No account was created.');

  const repository = createSqliteRepository({ path: DATABASE_PATH });
  try {
    if (await repository.findUserByEmail(email)) throw new Error('An account with this email already exists.');
    await repository.insertUser({
      id: newId(),
      email,
      ...(name ? { name } : {}),
      role,
      passwordHash: hashPassword(password),
    });
    stdout.write(`${roleLabel} account provisioned for ${email}. The password was not stored in plaintext.\n`);
  } finally {
    repository.close();
  }
}

main().catch((error) => {
  stdout.write(`Account was not created: ${error.message}\n`);
  process.exitCode = 1;
});
