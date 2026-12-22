// Friends' writes stop before the data folder's drive fills up (2026-12-21). Here the server is told to keep a billion
// MB free, which no drive has, so every write is refused while reading still works. Throwaway data folder, dry writer.
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'papermon-disk-test-'));
Object.assign(process.env, {PAPERMON_DATA: dir, PAPERMON_WRITER: 'dry', PAPERMON_MIN_FREE_MB: '1000000000'});
const {server} = await import('../papermon-server-20261114.mjs');
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
after(() => { server.close(); server.closeAllConnections?.(); try { rmSync(dir, {recursive: true, force: true}); } catch {} });

const post = (path, data) => fetch(base + path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)})
  .then(async r => ({http: r.status, ...(await r.json())}));

test("friends' writes stop when the drive is nearly full; reading still works", async () => {
  const reader = 'r-disk-test-reader';
  for (const [path, data] of [['/api/draw', {reader, subject: '', lv: 0, have: []}], ['/api/vote', {reader, no: '000,001', thumb: 1}],
    ['/api/message', {reader, kind: 'report', no: '000,001', fields: {details: 'x'}}]]) {
    const r = await post(path, data);
    assert.equal(r.http, 507, path);
    assert.match(r.error, /full/);
  }
  assert.equal((await fetch(`${base}/api/health`)).status, 200);
});
