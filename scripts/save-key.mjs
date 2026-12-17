#!/usr/bin/env node

import { createInterface } from 'node:readline';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { saveSecureCredentials } from '../lib/security.mjs';

async function readStdinSecret(promptText) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => {
    rl.question(promptText, answer => {
      rl.close();
      // Erase the echoed line from terminal scrollback view as soon as Enter is pressed
      if (process.stdout.isTTY) {
        process.stdout.write('\x1b[1A\x1b[2K\r');
      }
      resolve(answer.trim());
    });
  });
}

async function main() {
  const argPath = process.argv[2];
  let key = (process.env.ZERNIO_API_KEY || '').trim();

  if (!key && argPath) {
    if (!existsSync(argPath)) {
      console.error(`❌ File not found: ${argPath}`);
      process.exit(1);
    }
    key = readFileSync(argPath, 'utf8').trim();
    // Shred temporary key file immediately if user passed a temp file
    if (argPath.includes('tmp') || argPath.endsWith('.key.txt')) {
      try { rmSync(argPath, { force: true }); } catch (_) {}
    }
  }

  if (!key) {
    console.log('\n🔐 MemesStudio Encrypted Credential Setup (AES-256-GCM, 0600, Outside Git)');
    console.log(`   Vault target: ${join(homedir(), '.config/memes-studio/secrets.enc.json')}\n`);
    key = await readStdinSecret('👉 Zernio API Key paste karein aur Enter dabayein: ');
  }

  if (!key) {
    console.error('❌ Koi API key nahi mili. Dobara try karein.');
    process.exit(1);
  }

  const res = saveSecureCredentials({ zernioApiKey: key });
  console.log('\n✅ Key encrypted mobile vault me safely save ho gayi!');
  console.log(JSON.stringify(res, null, 2));
}

main().catch(err => {
  console.error('❌ Failed:', err.message);
  process.exit(1);
});
