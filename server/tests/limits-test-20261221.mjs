// The card server's limits (2026-12-21): requests a minute per address and per reader, daily caps on stored votes and
// messages, JSON from Papermon's own page only, a card's cost held while it is made, and short errors for friends.
// Starts the real server module with the free dry writer in a throwaway data folder, on loopback. A stand-in answers
// for Europe PMC, so there is no network, no AI and no money. Visitors "come through the tunnel" by carrying its mark
// and a forwarded address from the ranges kept for documentation.
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openCatalog} from '../catalog-20261114.mjs';
import {drawWithOpenAI, publicMessage, CardError} from '../card-maker-20261114.mjs';

const dir = mkdtempSync(join(tmpdir(), 'papermon-limits-test-'));
Object.assign(process.env, {
  PAPERMON_DATA: dir, PAPERMON_WRITER: 'dry', PAPERMON_DAILY_BUDGET_USD: '0.5',
  PAPERMON_REQUESTS_PER_MINUTE: '20', PAPERMON_POSTS_PER_MINUTE: '6',
  PAPERMON_VOTE_CAPS: '2,3,5', PAPERMON_MESSAGE_CAPS: '1,2,3',
});

// The stand-in for Europe PMC: an open, CC BY eLife paper for any id, except PMC0000199, which is not open access.
// A test can hold a paper's answer back (gates) to keep its card "being made".
const realFetch = globalThis.fetch;
const EPMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest';
const ABSTRACT = 'Spiders in a small arena told a familiar neighbor from a stranger. They waited longer near the stranger, '
  + 'which suggests that even a tiny brain can keep track of who it has met before.';
const gates = new Map();
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (!u.startsWith(EPMC)) return realFetch(url, init);
  const pmcid = (u.match(/PMC\d+/) || [''])[0];
  await gates.get(pmcid)?.promise;
  if (u.includes('/search?')) {
    return new Response(JSON.stringify({resultList: {result: [{title: 'Spiders remember', journalInfo: {journal: {title: 'eLife'}, volume: '1'},
      isOpenAccess: pmcid === 'PMC0000199' ? 'N' : 'Y', pubYear: '2025', firstPublicationDate: '2025-01-01', doi: '10.7554/eLife.00001',
      authorString: 'Test A.', abstractText: ABSTRACT}]}}));
  }
  return new Response(`<article><front><license xlink:href="https://creativecommons.org/licenses/by/4.0/"/><abstract><p>${ABSTRACT}</p></abstract></front><body><p>Body.</p></body></article>`);
};

const {server} = await import('../papermon-server-20261114.mjs');
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port, base = `http://127.0.0.1:${port}`;
const side = openCatalog(join(dir, 'papermon-catalog-20261114.sqlite'));   // a second door into the same catalog
after(() => { server.close(); server.closeAllConnections?.(); side.db.close(); try { rmSync(dir, {recursive: true, force: true}); } catch {} });

const visitor = ip => ({'Tailscale-Funnel-Request': '?1', 'X-Forwarded-For': ip});
const status = (path, headers = {}) => realFetch(base + path, {headers}).then(async r => { await r.arrayBuffer(); return r.status; });
const post = (path, data, headers = {}) => realFetch(base + path, {method: 'POST', headers: {'Content-Type': 'application/json', ...headers}, body: JSON.stringify(data)})
  .then(async r => ({http: r.status, retryAfter: r.headers.get('retry-after'), ...(await r.json().catch(() => ({})))}));
/** The finished job (each look comes from its own address, so polling doesn't use up anyone's minute). */
async function finished(job) {
  for (let i = 0; i < 100; i++) {
    const r = await realFetch(`${base}/api/jobs/${job}`, {headers: visitor(`198.18.0.${i + 1}`)}).then(r => r.json());
    if (r.status !== 'working') return r;
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error('the card took too long');
}

test('one address gets its requests a minute, then waits; another address does not', async () => {
  for (let i = 0; i < 20; i++) assert.equal(await status('/api/health', visitor('203.0.113.1')), 200, `request ${i + 1}`);
  const refused = await realFetch(`${base}/api/health`, {headers: visitor('203.0.113.1')});
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get('retry-after'), '60');
  assert.match((await refused.json()).error, /Too many requests/);
  assert.equal(await status('/api/health', visitor('203.0.113.2')), 200);
});

test('an IPv6 network counts as one address', async () => {
  for (let i = 0; i < 20; i++) await status('/api/health', visitor(i % 2 ? '2001:db8:1:2::1' : '2001:db8:1:2:aaaa:bbbb:cccc:dddd'));
  assert.equal(await status('/api/health', visitor('2001:db8:1:2::77')), 429, 'the same /64');
  assert.equal(await status('/api/health', visitor('2001:db8:1:3::1')), 200, 'the next /64');
});

test('one reader gets its POSTs a minute, from any address', async () => {
  const reader = 'r-limits-busy-reader';
  for (let i = 0; i < 6; i++) assert.equal((await post('/api/vote', {reader, no: '999,999', thumb: 1}, visitor(`198.51.100.${i + 1}`))).http, 400);
  assert.equal((await post('/api/vote', {reader, no: '999,999', thumb: 1}, visitor('198.51.100.99'))).http, 429);
  assert.equal((await post('/api/vote', {reader: 'r-limits-calm-reader', no: '999,999', thumb: 1}, visitor('198.51.100.99'))).http, 400, 'another reader');
});

test('votes stop at the daily caps: per reader, per address, for everyone', async () => {
  const vote = (reader, no, ip) => post('/api/vote', {reader, no, thumb: 1}, visitor(ip)).then(r => r.http);
  assert.equal(await vote('r-limits-vote-one', '000,001', '192.0.2.1'), 200);
  assert.equal(await vote('r-limits-vote-one', '000,002', '192.0.2.1'), 200);
  assert.equal(await vote('r-limits-vote-one', '000,003', '192.0.2.1'), 429, 'the reader cap (2)');
  assert.equal(await vote('r-limits-vote-two', '000,001', '192.0.2.1'), 200);
  assert.equal(await vote('r-limits-vote-two', '000,002', '192.0.2.1'), 429, 'the address cap (3)');
  assert.equal(await vote('r-limits-vote-three', '000,001', '192.0.2.2'), 200);
  assert.equal(await vote('r-limits-vote-three', '000,002', '192.0.2.2'), 200);
  assert.equal(await vote('r-limits-vote-four', '000,001', '192.0.2.3'), 429, "everyone's cap (5)");
  assert.equal(side.votes().length, 5);
});

test('messages stop at the daily caps, and a long one is kept at 4,000 characters', async () => {
  const message = (reader, ip, fields = {details: 'The picture shows the wrong animal.'}) =>
    post('/api/message', {reader, kind: 'report', no: '000,001', fields}, visitor(ip)).then(r => r.http);
  assert.equal(await message('r-limits-note-one', '192.0.2.11', {details: 'x'.repeat(2500), more: 'y'.repeat(2500), extra: 'z'.repeat(2500)}), 200);
  assert.equal(await message('r-limits-note-one', '192.0.2.11'), 429, 'the reader cap (1)');
  assert.equal(await message('r-limits-note-two', '192.0.2.11'), 200);
  assert.equal(await message('r-limits-note-three', '192.0.2.11'), 429, 'the address cap (2)');
  assert.equal(await message('r-limits-note-four', '192.0.2.12'), 200);
  assert.equal(await message('r-limits-note-five', '192.0.2.13'), 429, "everyone's cap (3)");
  const long = side.messages().find(m => m.reader === 'r-limits-note-one');
  assert.equal(Object.values(long.body).join('').length, 4000);
  assert.equal(side.messages().length, 3);
});

test("POSTs must be JSON, and from a browser only from Papermon's page", async () => {
  const send = (headers, body = JSON.stringify({reader: 'r-limits-json-reader', no: '999,999', thumb: 1})) =>
    realFetch(`${base}/api/vote`, {method: 'POST', headers: {...visitor('192.0.2.21'), ...headers}, body}).then(async r => ({http: r.status, ...(await r.json())}));
  assert.equal((await send({'Content-Type': 'text/plain'})).http, 415);
  assert.equal((await send({})).http, 415, 'fetch calls a string text/plain');
  assert.equal((await send({'Content-Type': 'application/json', Origin: 'https://elsewhere.example'})).http, 403);
  assert.equal((await send({'Content-Type': 'application/json', Origin: 'null'})).http, 403);
  // these pass the checks and reach the vote, which then finds no such card
  assert.equal((await send({'Content-Type': 'application/json; charset=utf-8', Origin: 'https://findastra.github.io'})).http, 400);
  assert.equal((await send({'Content-Type': 'application/json'})).http, 400, 'no Origin: not a browser');
});

test("a card's cost is held while it is made, so two cards can't count on the same money", async () => {
  // $0.50 a day and $0.30 a card: while the first card is being made, a second can't start
  const gate = Promise.withResolvers();
  gates.set('PMC0000101', gate);
  const draw = (reader, pmcid, ip) => post('/api/draw', {reader, subject: '', lv: 0, have: [], pmcid}, visitor(ip));
  const first = await draw('r-limits-hold-one', 'PMC0000101', '192.0.2.31');
  assert.equal(first.http, 202);
  const second = await draw('r-limits-hold-two', 'PMC0000102', '192.0.2.32');
  assert.equal(second.http, 200);
  assert.equal(second.reason, 'budget', 'the first card holds $0.30 of the $0.50');
  assert.equal((await realFetch(`${base}/api/health`, {headers: visitor('192.0.2.33')}).then(r => r.json())).newCardsToday, false);
  gate.resolve();
  assert.equal((await finished(first.job)).status, 'done');
  const third = await draw('r-limits-hold-two', 'PMC0000102', '192.0.2.32');
  assert.equal(third.http, 202, 'the hold ends when the card is done (the stand-in writer costs nothing)');
  assert.equal((await finished(third.job)).status, 'done');
  // money already spent counts too: $0.25 spent leaves $0.25, less than a card
  side.addSpend(new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Denver'}).format(new Date()), 0.25, 'words for PMC0000103');
  assert.equal((await draw('r-limits-hold-three', 'PMC0000104', '192.0.2.35')).reason, 'budget');
});

test("a card that can't be made tells the page a few fixed words", async () => {
  // after the test above, money is short; the not-open-access paper fails before any money is needed, so allow one card
  side.db.exec("DELETE FROM spend WHERE what = 'words for PMC0000103'");
  const r = await post('/api/draw', {reader: 'r-limits-closed-paper', subject: '', lv: 0, have: [], pmcid: 'PMC0000199'}, visitor('192.0.2.41'));
  assert.equal(r.http, 202);
  const done = await finished(r.job);
  assert.equal(done.status, 'failed');
  assert.equal(done.retry, true, 'that paper only: the page tries another');
  assert.equal(done.error, "That paper couldn't become a card.");
});

test("a provider's own error text and the keys' names never reach the page", async () => {
  const down = await drawWithOpenAI({subject: 's', scene: 'Background: x.'}, {apiKey: 'fake',
    fetchImpl: async () => new Response(JSON.stringify({error: {message: 'internal detail 4711'}}), {status: 500})}).catch(e => e);
  assert.match(down.message, /internal detail 4711/, "the server's own log still gets it");
  assert.doesNotMatch(publicMessage(down), /internal|4711|500|OpenAI/);
  assert.doesNotMatch(publicMessage(new CardError('Claude has no key yet (PAPER_GIRL_ANTHROPIC_API_KEY), so no new cards can be written.', 503)), /KEY|Claude/);
  assert.equal(publicMessage(new Error('boom')), 'Something went wrong making the card.');
});

test('a malformed request gets a short answer, and the server keeps going', async () => {
  const firstLine = await new Promise(resolve => {
    const s = net.connect(port, '127.0.0.1', () => s.write('GET http://[ HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n'));
    let text = '';
    s.on('data', d => { text += d; });
    s.on('close', () => resolve(text.split('\r\n')[0]));
  });
  assert.match(firstLine, /^HTTP\/1\.1 400/);
  assert.equal(await status('/api/health', visitor('192.0.2.51')), 200);
});

// Last: this one uses up this PC's own minute.
test("without the tunnel's mark, a forwarded address is ignored", async () => {
  const answers = [];
  for (let i = 0; i < 25; i++) answers.push(await status('/api/health', {'X-Forwarded-For': `203.0.113.${100 + i}`}));
  assert.ok(answers.filter(s => s === 200).length <= 20, 'all of them count as this PC');
  assert.equal(answers.at(-1), 429);
  assert.equal(await status('/api/health'), 429, 'and so does this PC itself');
});
