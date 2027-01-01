#!/usr/bin/env node
// Public repositories must never upload a plaintext token-bearing Debug APK or SDK logs.
import fs from 'node:fs';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const MAGIC = Buffer.from('SASDBG01');
const HEADER_SIZE = MAGIC.length + 12;
const TAG_SIZE = 16;

export async function protectArtifact(mode, input, output, keyText = process.env.PRIVATE_DEBUG_ARTIFACT_KEY) {
  if (!['encrypt', 'decrypt'].includes(mode) || !input || !output || input === output) {
    throw new Error('Private artifact operation requires distinct input and output paths');
  }
  if (!/^[a-fA-F0-9]{64}$/.test(keyText || '')) {
    throw new Error('Private artifact encryption key is missing or invalid');
  }
  const key = Buffer.from(keyText, 'hex');
  const temporary = `${output}.partial`;
  try {
    if (mode === 'encrypt') {
      const iv = randomBytes(12);
      const header = Buffer.concat([MAGIC, iv]);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(header);
      fs.writeFileSync(temporary, header, { mode: 0o600, flag: 'wx' });
      await pipeline(fs.createReadStream(input), cipher, fs.createWriteStream(temporary, { flags: 'a', mode: 0o600 }));
      fs.appendFileSync(temporary, cipher.getAuthTag());
    } else {
      const stat = fs.statSync(input);
      if (stat.size < HEADER_SIZE + TAG_SIZE) throw new Error('Private artifact is truncated');
      const file = fs.openSync(input, 'r');
      let header, tag;
      try {
        header = Buffer.alloc(HEADER_SIZE); tag = Buffer.alloc(TAG_SIZE);
        fs.readSync(file, header, 0, HEADER_SIZE, 0);
        fs.readSync(file, tag, 0, TAG_SIZE, stat.size - TAG_SIZE);
      } finally { fs.closeSync(file); }
      if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Private artifact format is invalid');
      const decipher = createDecipheriv('aes-256-gcm', key, header.subarray(MAGIC.length), { authTagLength: TAG_SIZE });
      decipher.setAAD(header); decipher.setAuthTag(tag);
      await pipeline(fs.createReadStream(input, { start: HEADER_SIZE, end: stat.size - TAG_SIZE - 1 }), decipher,
        fs.createWriteStream(temporary, { flags: 'wx', mode: 0o600 }));
    }
    fs.renameSync(temporary, output);
    fs.chmodSync(output, 0o600);
  } catch {
    fs.rmSync(temporary, { force: true });
    throw new Error('Private artifact protection failed; no plaintext output published');
  } finally { key.fill(0); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    await protectArtifact(...process.argv.slice(2));
    console.log('Private artifact protection PASS');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
