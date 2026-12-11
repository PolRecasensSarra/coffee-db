#!/usr/bin/env node
// Block 8: asks for the settings of the email notices and stores them in
// GitHub. Run by Pol on his PC (needs `gh auth login`), never by a workflow:
//
//   node scripts/email-secrets.mjs
//
// What is typed or pasted shows as asterisks and is never printed.
import { spawn } from 'node:child_process';
import { setEmailSecrets } from './lib/email-secrets.ts';

if (!process.stdin.isTTY) {
  console.error('Run this in a terminal window.');
  process.exit(1);
}

function ask(question) {
  return new Promise((resolve) => {
    let value = '';
    process.stdout.write(question);
    process.stdin.setRawMode(true);
    process.stdin.setEncoding('utf8');
    process.stdin.resume();
    const read = (chunk) => {
      for (const char of chunk) {
        if (char === '\u0003') process.exit(1); // Ctrl+C
        if (char === '\r' || char === '\n') {
          process.stdin.off('data', read);
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (char === '\b' || char === '\u007f') {
          if (value !== '') process.stdout.write('\b \b');
          value = value.slice(0, -1);
        } else if (char >= ' ') {
          value += char;
          process.stdout.write('*');
        }
      }
    };
    process.stdin.on('data', read);
  });
}

function gh(args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn('gh', args, { stdio: ['pipe', 'inherit', 'inherit'], shell: false });
    child.stdin.end(input ?? '');
    child.on('error', () => reject(new Error('gh could not start. Is it installed?')));
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`gh failed (exit ${code}).`))));
  });
}

try {
  await setEmailSecrets({ ask, gh, log: (line) => console.log(line) });
} catch (error) {
  console.error(`\n${error.message} You can run the script again.`);
  process.exit(1);
}
