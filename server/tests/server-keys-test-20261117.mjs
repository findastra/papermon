// No key ever leaves the server (2026-11-17: /api/health once answered newCardsToday with the OpenAI key itself).
// Starts the real server module with fake keys and a throwaway data folder; no network, no AI, no money.
// Astra's page (2026-12-21) lives on its own loopback port; its checks below use the real owner key, so each lock is
// tested on its own (the old tunnel test sent a wrong key, so it passed whatever the tunnel check did).
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtempSync, rmSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'papermon-keys-test-'));
const FAKE = {claude: 'fake-claude-key-for-tests-0000', openai: 'fake-openai-key-for-tests-0000'};  // not key-shaped, so key scanners stay quiet
Object.assign(process.env, {
  PAPERMON_DATA: dir, PAPERMON_WRITER: 'claude',
  PAPER_GIRL_ANTHROPIC_API_KEY: FAKE.claude, PAPERMON_PATTY_OPENAI_API_KEY: FAKE.openai, PAPERGIRL_PATTY_OPENAI_API_KEY: '',
});
const {server, ownerServer} = await import('../papermon-server-20261114.mjs');
await new Promise(r => server.listen(0, '127.0.0.1', r));
await new Promise(r => ownerServer.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const ownerPort = ownerServer.address().port, ownerBase = `http://127.0.0.1:${ownerPort}`;
const {ownerKey} = JSON.parse(readFileSync(join(dir, 'papermon-server-20261114.json'), 'utf8'));
after(() => {
  for (const s of [server, ownerServer]) { s.close(); s.closeAllConnections?.(); }
  try { rmSync(dir, {recursive: true, force: true}); } catch {}
});

const leaks = text => Object.values(FAKE).filter(k => text.includes(k) || text.includes(k.slice(0, 15)));
const status = (url, headers = {}) => fetch(url, {headers}).then(async r => { await r.arrayBuffer(); return r.status; });
// fetch can't change the Host header, so this one request goes through node:http
const withHost = (path, headers) => new Promise((resolve, reject) => {
  http.get({host: '127.0.0.1', port: ownerPort, path, headers}, r => { r.resume(); resolve(r.statusCode); }).on('error', reject);
});

test('the health check answers true/false, never a key', async () => {
  const text = await (await fetch(`${base}/api/health`)).text();
  assert.deepEqual(leaks(text), []);
  const h = JSON.parse(text);
  assert.equal(h.newCardsToday, true);
  assert.equal(h.catalog, false);
  for (const v of Object.values(h)) assert.ok(['boolean', 'number', 'string'].includes(typeof v));
  assert.ok(typeof h.writer === 'string' && h.writer.length < 10);
});

test('no public answer carries a key', async () => {
  const answers = await Promise.all([
    fetch(`${base}/api/catalog`), fetch(`${base}/owner`), fetch(`${base}/api/owner`), fetch(`${base}/nowhere`),
    fetch(`${base}/api/draw`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({reader: 'r-keys-test-reader', subject: 'Biology', lv: 1, have: []})}),
    fetch(`${base}/api/vote`, {method: 'POST', body: '{}'}),
    fetch(`${ownerBase}/api/owner`, {headers: {'X-Papermon-Owner': ownerKey}}),
  ]);
  for (const a of answers) assert.deepEqual(leaks(await a.text()), [], a.url);
});

test("friends' port has no owner page, even with the right key", async () => {
  for (const path of ['/owner', '/api/owner']) assert.equal(await status(base + path, {'X-Papermon-Owner': ownerKey}), 404, path);
});

test("Astra's page opens on its own port with the right key, from this PC only", async () => {
  const wrong = ownerKey.slice(0, -1) + (ownerKey.endsWith('A') ? 'B' : 'A');
  assert.equal(await status(`${ownerBase}/api/owner`, {'X-Papermon-Owner': ownerKey}), 200, 'the right key');
  assert.equal(await status(`${ownerBase}/api/owner`, {'X-Papermon-Owner': wrong}), 403, 'a wrong key');
  assert.equal(await status(`${ownerBase}/api/owner`), 403, 'no key');
  assert.equal(await status(`${ownerBase}/api/owner?key=${ownerKey}`), 403, 'the key in the address');
  assert.equal(await status(`${ownerBase}/api/owner`, {'X-Papermon-Owner': ownerKey, 'Tailscale-Funnel-Request': '?1'}), 403, 'the right key through the tunnel');
  assert.equal(await status(`${ownerBase}/api/owner`, {'X-Papermon-Owner': ownerKey, 'X-Forwarded-For': '203.0.113.9'}), 403, 'the right key, forwarded');
  assert.equal(await withHost('/api/owner', {Host: 'papermon.example', 'X-Papermon-Owner': ownerKey}), 403, 'the right key, another host name');
});

test("Astra's page can't be framed by another page and holds no key itself", async () => {
  const r = await fetch(`${ownerBase}/owner`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.ok(!(await r.text()).includes(ownerKey));
});
