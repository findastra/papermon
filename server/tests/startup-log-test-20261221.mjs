// The server's startup lines never show the owner key, the mint pass or the salt (2026-12-21: they used to print the
// link to Astra's page with its key). Starts the real server as `npm start` would, on random loopback ports, with the
// dry writer, no keys and a throwaway data folder, then stops it.
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync, rmSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'papermon-startup-test-'));
const child = spawn(process.execPath, [fileURLToPath(new URL('../papermon-server-20261114.mjs', import.meta.url))], {
  env: {...process.env, PAPERMON_DATA: dir, PAPERMON_WRITER: 'dry', PAPERMON_PORT: '0', PAPERMON_OWNER_PORT: '0',
    PAPER_GIRL_ANTHROPIC_API_KEY: '', PAPERMON_PATTY_OPENAI_API_KEY: '', PAPERGIRL_PATTY_OPENAI_API_KEY: ''},
  stdio: ['ignore', 'pipe', 'pipe'],
});
const exited = new Promise(r => child.once('exit', r));
after(async () => { child.kill(); await exited; try { rmSync(dir, {recursive: true, force: true}); } catch {} });

test("the startup lines say where Astra's page is, without its key", async () => {
  let out = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no startup lines in 20 s:\n${out}`)), 20e3);
    const take = d => { out += d; if (/card server on/.test(out) && /Astra's page:/.test(out)) { clearTimeout(timer); resolve(); } };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    exited.then(code => { clearTimeout(timer); reject(new Error(`the server stopped (${code}):\n${out}`)); });
  });
  const {ownerKey, mintPass, salt} = JSON.parse(readFileSync(join(dir, 'papermon-server-20261114.json'), 'utf8'));
  for (const [name, secret] of Object.entries({ownerKey, mintPass, salt})) assert.ok(!out.includes(secret), `${name} was printed`);
  assert.match(out, /owner#key=<ownerKey in papermon-server-20261114\.json>/);
});
