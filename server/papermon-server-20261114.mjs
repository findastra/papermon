// Papermon's card server (Astra, 2026-11-14: "I want to send this link to my friends so they can start generating cards
// and then tell me if these cards are good or bad. And I want to see these cards that my friends generate.")
//
// - Friends keep using the normal Papermon page. When it can reach this server, Draw Card asks here first: a card from
//   the Card Catalog that fits and that the friend doesn't have yet (free), or a brand-new card made from a fresh paper
//   (Claude writes, OpenAI draws), up to the day's budget. Five draws a day per person, counted here too.
// - Every card goes into the Card Catalog (catalog-20261114.mjs), the library of every card ever made.
// - Thumbs, reasons, notes, "Report a problem" and "I wrote this paper" land here instead of staying in one browser.
// - Astra's own page, /owner, shows everything; it opens only on this PC, on a second loopback port that the tunnel
//   never carries, with the owner key.
//
// Listens on 127.0.0.1 only. A tunnel (deck Q1) carries friends' requests here; nothing else on the PC is reachable.
// Limits (2026-12-21): requests a minute per address and per reader, daily caps on stored votes and messages, a
// free-space check before writes, and a card's estimated cost held from the moment it starts.
//   Start: npm start (in this folder), with the keys in the environment. docs/card-server-20261114.md has the details.
import http from 'node:http';
import {readFileSync, writeFileSync, existsSync, createReadStream, mkdirSync, statfsSync} from 'node:fs';
import {join, dirname, basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {pipeline} from 'node:stream';
import {randomBytes, createHash, timingSafeEqual} from 'node:crypto';
import {openCatalog, cardNumber, numberOf} from './catalog-20261114.mjs';
import {makeCard, writeWithClaude, drawWithOpenAI, CardError, publicMessage, CARD_ESTIMATE_USD, SUBJECTS, WRITER_MODEL, ARTIST_MODEL} from './card-maker-20261114.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const env = process.env;
/** A number setting from the environment; anything that isn't a number of 0 or more keeps the default. */
const setting = (name, fallback) => {
  const n = Number(env[name]);
  return env[name] !== undefined && env[name] !== '' && Number.isFinite(n) && n >= 0 ? n : fallback;
};
/** Three daily caps, "per reader,per address,everyone" (for example "10,30,200"). */
const caps = (name, [reader, address, all]) => {
  const n = String(env[name] || '').split(',').map(Number);
  return n.length === 3 && n.every(x => Number.isFinite(x) && x >= 0) ? {reader: n[0], address: n[1], all: n[2]} : {reader, address, all};
};
// Astra's PC data folder (never the repo). The catalog, the card pictures and the owner key live here.
const DATA = env.PAPERMON_DATA || join(env.USERPROFILE || env.HOME || '.', 'Documents', "Astra's PetOS Data", 'papermon');
const CONFIG = {
  port: Number(env.PAPERMON_PORT || 8830),
  draws: Number(env.PAPERMON_DRAWS_PER_DAY || 5),             // decided: five draws a day per person
  drawsPerNetwork: Number(env.PAPERMON_DRAWS_PER_NETWORK || 15), // one household or a person clearing their browser
  budget: Number(env.PAPERMON_DAILY_BUDGET_USD || 2),          // Astra, 2026-11-14: $2 a day to start (about 8 new cards)
  // Astra's mint pass (Astra, 2026-11-17: "can you please open up unlimited mints for me? I am going to lay in bed and
  // just spawn a bunch"). The browser that opened her pass link sends it with every draw: no daily draw limit, every
  // draw mints a new card, paid from its own daily stop so friends keep the whole $2. The stop is only there in case
  // the link ever leaks (about 150 cards a day).
  passBudget: Number(env.PAPERMON_PASS_BUDGET_USD || 25),
  writer: env.PAPERMON_WRITER || 'claude',                     // 'claude' (decided) or 'dry' for local tests only
  // Astra, 2026-11-14: friends see only the cards they drew or were traded, so the full list is hers alone unless set to 1
  publicCatalog: env.PAPERMON_PUBLIC_CATALOG === '1',
  origins: (env.PAPERMON_ORIGINS || 'https://findastra.github.io,http://127.0.0.1:8813').split(',').map(s => s.trim()).filter(Boolean),
  timeZone: 'America/Denver',
  // Limits (2026-12-21). Requests a minute from one address (pictures have their own, larger allowance) and POSTs a
  // minute from one reader; an active friend needs about 35 a minute.
  requestsPerMinute: setting('PAPERMON_REQUESTS_PER_MINUTE', 240),
  picturesPerMinute: setting('PAPERMON_PICTURES_PER_MINUTE', 600),
  postsPerMinute: setting('PAPERMON_POSTS_PER_MINUTE', 30),
  // Stored votes and messages a day: per reader, per address and for everyone together.
  caps: {vote: caps('PAPERMON_VOTE_CAPS', [100, 300, 2000]), message: caps('PAPERMON_MESSAGE_CAPS', [10, 30, 200])},
  // Friends' writes stop while the data folder's drive has less free space than this.
  minFreeMB: setting('PAPERMON_MIN_FREE_MB', 2048),
  maxConnections: setting('PAPERMON_MAX_CONNECTIONS', 256),
};
// One stop for everything new cards cost in a day, friends' and the mint pass's together.
CONFIG.totalBudget = setting('PAPERMON_TOTAL_BUDGET_USD', CONFIG.budget + CONFIG.passBudget);
// Astra's page has its own loopback port; only the main port is ever given to the tunnel.
CONFIG.ownerPort = setting('PAPERMON_OWNER_PORT', CONFIG.port + 1);
// The OpenAI key's new name (PR #19's rename) first, then the name API Fairy filed it under.
const KEYS = {anthropic: env.PAPER_GIRL_ANTHROPIC_API_KEY || '', openai: env.PAPERMON_PATTY_OPENAI_API_KEY || env.PAPERGIRL_PATTY_OPENAI_API_KEY || ''};

mkdirSync(DATA, {recursive: true});
const ART = join(DATA, 'art');
const local = loadLocalConfig();
const catalog = openCatalog(join(DATA, 'papermon-catalog-20261114.sqlite'));
seedStarters();

// ---------------------------------------------------------------------------------------------------------------

function loadLocalConfig() {
  const file = join(DATA, 'papermon-server-20261114.json');
  // The owner key opens /owner; the salt makes network hashes useless outside this PC. Neither goes anywhere else.
  const conf = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8'))
    : {ownerKey: randomBytes(18).toString('base64url'), salt: randomBytes(18).toString('base64url')};
  // Astra's mint pass: only in her pass link (the site address + #mint=<pass>). Delete it here and restart for a new one.
  const changed = !existsSync(file) || !conf.mintPass;
  if (!conf.mintPass) conf.mintPass = randomBytes(18).toString('base64url');
  if (changed) writeFileSync(file, JSON.stringify(conf, null, 2));
  return conf;
}

/** The starter cards (made by hand on 2026-11-14; ten since PR #21) keep their numbers, so new cards follow them. */
function seedStarters() {
  if (catalog.count()) return;
  const starters = JSON.parse(readFileSync(join(HERE, '..', 'lib', 'data', 'sample-deck-20261114.json'), 'utf8'));
  for (const c of starters) catalog.add({...c, no: numberOf(c.no)}, {writer: 'starter', artist: 'gpt-image-2', cost: 0, reader: null});
}

const today = () => new Intl.DateTimeFormat('en-CA', {timeZone: CONFIG.timeZone}).format(new Date());
const spentToday = () => catalog.spentOn(today());           // everything, for the log and Astra's page
const passSpentToday = () => catalog.passSpentOn(today());   // what Astra's mint pass spent
// A card that is being made holds its estimated cost, less what it has spent so far, until it is done; so cards that
// start at the same time can't each count on the same last dollar (2026-12-21).
const held = (which = 'all') => [...jobs.values()].reduce((sum, j) => j.status === 'working' && (which === 'all' || j.pass === which)
  ? sum + Math.max(0, CARD_ESTIMATE_USD - j.cost) : sum, 0);
// Friends' budget leaves out the pass's cards; the pass has its own stop; both stay under the one daily total.
const budgetLeft = (pass = false) => {
  const all = spentToday(), passSpent = passSpentToday();
  const own = pass ? CONFIG.passBudget - passSpent - held(true) : CONFIG.budget - (all - passSpent) - held(false);
  return Math.max(0, Math.min(own, CONFIG.totalBudget - all - held()));
};
// Always a real true/false: `a && b` hands back b itself, and /api/health is public, so a key must never be the answer
// (2026-11-17: before this, the health check sent the OpenAI key to anyone who asked).
const haveKeys = () => Boolean(KEYS.anthropic) && Boolean(KEYS.openai);
const canMakeNew = (pass = false) => budgetLeft(pass) >= CARD_ESTIMATE_USD && (CONFIG.writer === 'dry' || haveKeys());

/** True when a draw carries Astra's mint pass (sent by the page as X-Papermon-Pass). */
function passOK(req) {
  const given = Buffer.from(String(req.headers['x-papermon-pass'] || ''));
  const want = Buffer.from(String(local.mintPass || ''));
  return want.length > 0 && given.length === want.length && timingSafeEqual(given, want);
}

/**
 * The visitor's address. The server listens on loopback, so the connection itself only ever shows the tunnel or this
 * PC. Through Funnel, tailscaled sets X-Forwarded-For to the address it saw and marks the request with
 * Tailscale-Funnel-Request, and a visitor can't fake or remove either; so the forwarded address counts only on requests
 * with that mark. Everything else (this PC, Astra's own devices) shares this PC's address.
 */
function addressOf(req) {
  const forwarded = req.headers['tailscale-funnel-request'] ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
  return networkPart(forwarded || req.socket.remoteAddress || '');
}

/** An IPv4 address as it is; an IPv6 address by its first four groups (one home or phone network). */
function networkPart(ip) {
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (v4) return v4[1];
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('%')[0].toLowerCase().split('::');
  const left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return groups.slice(0, 4).map(g => (parseInt(g, 16) || 0).toString(16)).join(':') + '::/64';
}

// Only a salted hash of the address is kept.
const networkOf = req => createHash('sha256').update(local.salt + addressOf(req)).digest('hex').slice(0, 24);

/** True only for a request typed on this PC (not one that came through the tunnel). */
function fromThisPC(req) {
  const host = String(req.headers.host || '');
  const addr = req.socket.remoteAddress || '';
  return /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) && /^(::ffff:)?127\.0\.0\.1$|^::1$/.test(addr)
    && !req.headers['x-forwarded-for'] && !req.headers['tailscale-funnel-request'];
}

// The owner page sends the key in a header, so it never sits in an address.
function ownerOK(req) {
  const given = Buffer.from(String(req.headers['x-papermon-owner'] || ''));
  const want = Buffer.from(local.ownerKey);
  return fromThisPC(req) && given.length === want.length && timingSafeEqual(given, want);
}

/** Allows `perMinute` requests a minute for each key, refilled evenly (a token bucket). Idle keys are forgotten. */
function rateLimit(perMinute, maxKeys = 50000) {
  const buckets = new Map();
  let swept = Date.now();
  return key => {
    const now = Date.now();
    if (now - swept > 60e3) { for (const [k, b] of buckets) if (now - b.at > 60e3) buckets.delete(k); swept = now; }
    let b = buckets.get(key);
    if (!b) {
      if (buckets.size >= maxKeys) return false;   // a flood of new addresses waits for the next sweep
      b = {tokens: perMinute, at: now};
      buckets.set(key, b);
    }
    b.tokens = Math.min(perMinute, b.tokens + (now - b.at) * perMinute / 60e3);
    b.at = now;
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  };
}
const perAddress = rateLimit(CONFIG.requestsPerMinute), perAddressPictures = rateLimit(CONFIG.picturesPerMinute);
const perReader = rateLimit(CONFIG.postsPerMinute);
const SLOW_DOWN = {error: 'Too many requests. Wait a minute and try again.'};

// Daily caps on stored votes and messages, counted since the server started today (in memory: a refused write adds
// nothing, so the counts stay small).
const counts = new Map();
let countsDay = '';
function underCap(kind, reader, who) {
  const day = today(), cap = CONFIG.caps[kind];
  if (day !== countsDay) { counts.clear(); countsDay = day; }
  const keys = [[`${kind} reader ${reader}`, cap.reader], [`${kind} address ${who}`, cap.address], [`${kind} all`, cap.all]];
  if (keys.some(([k, n]) => (counts.get(k) || 0) >= n)) return false;
  for (const [k] of keys) counts.set(k, (counts.get(k) || 0) + 1);
  return true;
}
const ENOUGH = {error: 'Papermon has all the feedback it can keep today. Thank you!'};

// Friends' writes stop before the data folder's drive fills up (checked at most every 10 seconds).
let disk = {at: 0, ok: true};
function roomOnDisk() {
  const now = Date.now();
  if (now - disk.at > 10e3) {
    try { const s = statfsSync(DATA); disk = {at: now, ok: s.bavail * s.bsize >= CONFIG.minFreeMB * 2 ** 20}; }
    catch (e) { disk = {at: now, ok: true}; log(`free-space check failed: ${e.message}`); }
    if (!disk.ok) log(`less than ${CONFIG.minFreeMB} MB free for the data folder: friends' writes are paused`);
  }
  return disk.ok;
}

// ---------------------------------------------------------------------------------------------------------------
// New cards: one job each, so the page can show the steps while Claude writes and OpenAI draws (about a minute).

const jobs = new Map();
let making = 0;
const MAX_AT_ONCE = 2;

function startJob({pmcid, reader, who, pass = false}) {
  const id = randomBytes(9).toString('base64url');
  // While it is working, the job holds its estimated cost less `cost`, what it has spent so far (see `held`).
  const job = {id, status: 'working', step: 'Starting…', reader, pmcid, pass, cost: 0, created: Date.now()};
  jobs.set(id, job);
  making++;
  // The number is taken when the card is saved, so two cards made at once never share one.
  const write = CONFIG.writer === 'dry' ? dryWrite : paper => writeWithClaude(paper, {apiKey: KEYS.anthropic});
  const draw = CONFIG.writer === 'dry' ? dryDraw : drawing => drawWithOpenAI(drawing, {apiKey: KEYS.openai});
  makeCard(pmcid, {
    number: catalog.nextNumber() + making - 1, artDir: ART, today: today(), write, draw,
    // The pass's spending is marked "pass: ", so friends' $2 a day leaves it out (catalog.passSpentOn).
    spend: (usd, what) => { if (usd > 0) { job.cost += usd; catalog.addSpend(today(), usd, (pass ? 'pass: ' : '') + what); } },
    step: text => { job.step = text; },
  }).then(({card}) => {
    const existing = catalog.byPmcid(pmcid);   // another friend may have drawn the same paper meanwhile
    if (existing) { job.card = existing; } else {
      const no = catalog.nextNumber();
      catalog.add({...card, no}, {writer: CONFIG.writer === 'dry' ? 'dry-test' : WRITER_MODEL, artist: CONFIG.writer === 'dry' ? 'starter art' : ARTIST_MODEL, cost: job.cost, reader});
      job.card = catalog.byNumber(no);
    }
    // A draw counts once the card is in the friend's hands; a failed card costs them nothing.
    catalog.recordDraw({reader, who, day: today(), no: numberOf(job.card.no), kind: 'new'});
    job.status = 'done';
    log(`card ${job.card.no} made from ${pmcid} for ${reader.slice(0, 8)}${pass ? ' (mint pass)' : ''}; spent today $${spentToday().toFixed(2)} (mint pass $${passSpentToday().toFixed(2)})`);
  }).catch(e => {
    job.status = 'failed';
    job.error = publicMessage(e);   // fixed words for the page; the full reason stays in this log
    job.retry = e instanceof CardError && e.paper === true;   // this paper only: the page tries another one
    log(`card from ${pmcid} failed: ${e.message}`);
  }).finally(() => { making--; setTimeout(() => jobs.delete(id), 30 * 60e3).unref(); });   // unref: a finished job keeps nothing running
  return job;
}

// A free stand-in writer for trying the server on this PC: no AI, no money. Never used for friends.
async function dryWrite(paper) {
  const first = s => (s.split(/(?<=[.!?])\s+/)[0] || s).slice(0, 150);
  const para = paper.abstract.slice(0, 600) || 'No abstract.';
  return {usd: 0, words: {
    name: 'Untested Practice Card', headline: first(paper.title), hook: 'A test card made without any AI.',
    found: first(paper.abstract) || 'See the paper.', matters: 'It shows the card server working end to end.',
    subject: 'Biology', lv: 2, paper: {hook: para, found: para, matters: para},
    drawing: {slug: 'practice-card', subject: 'a placeholder', scene: 'Background: none.'},
    cite: `${paper.authorString} "${paper.title}" *${paper.journal}*, ${paper.year}, https://doi.org/${paper.doi}.`,
  }};
}
async function dryDraw() {
  return {usd: 0, ext: 'webp', bytes: readFileSync(join(HERE, '..', 'public', 'art', 'cards', 'bat-pup-e-20261114.webp'))};
}

// ---------------------------------------------------------------------------------------------------------------
// Routes

const READER = /^[a-z0-9-]{8,64}$/i;
const REASONS = ['Wrong about the science', 'Hard to follow', 'Boring', "Picture doesn't fit", 'Other'];
const short = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

/** Friends' routes, on the port the tunnel carries. */
async function route(req, res, url) {
  const path = url.pathname;
  if (req.method === 'GET' && path === '/api/health') {
    return send(res, 200, {ok: true, catalog: CONFIG.publicCatalog === true, cards: catalog.count(), newCardsToday: canMakeNew() === true, drawsPerDay: CONFIG.draws, writer: CONFIG.writer === 'dry' ? 'dry' : 'claude'});
  }

  if (req.method === 'POST' && path === '/api/draw') {
    const b = await body(req);
    const reader = String(b.reader || '');
    if (!READER.test(reader)) return send(res, 400, {error: 'This browser has no Papermon id yet. Reload the page.'});
    if (!perReader(reader)) return send(res, 429, SLOW_DOWN);
    const subject = SUBJECTS[b.subject] ? b.subject : '';
    const lv = [1, 2, 3, 4].includes(b.lv) ? b.lv : 0;
    const have = Array.isArray(b.have) ? b.have.slice(0, 2000) : [];
    const who = networkOf(req), day = today(), pass = passOK(req);
    const used = catalog.drawsToday(day, reader, who);
    if (!pass && ((used.byReader || 0) >= CONFIG.draws || (used.byWho || 0) >= CONFIG.drawsPerNetwork)) {
      return send(res, 429, {error: `That's all ${CONFIG.draws} draws for today. New draws at midnight.`, limit: true});
    }
    // The same paper always gives the same card.
    if (typeof b.pmcid === 'string' && b.pmcid) {
      const known = catalog.byPmcid(b.pmcid);
      if (known) { catalog.recordDraw({reader, who, day, no: numberOf(known.no), kind: 'catalog'}); return send(res, 200, {card: known, from: 'catalog'}); }
      if (!canMakeNew(pass)) return send(res, 200, {card: null, reason: 'budget'});
      if (making >= MAX_AT_ONCE) return send(res, 503, {error: 'Two cards are being made right now. Try again in a minute.'});
      for (const j of jobs.values()) if (j.reader === reader && j.status === 'working') return send(res, 409, {error: 'Your last card is still being made.', job: j.id});
      const job = startJob({pmcid: b.pmcid, reader, who, pass});
      return send(res, 202, {job: job.id, step: job.step});
    }
    // Astra's mint pass mints: every draw is a brand-new card, until the pass's own daily stop.
    if (pass && canMakeNew(true)) return send(res, 200, {need: 'paper'});
    // Reuse first: a catalog card that fits and that this friend doesn't hold yet (card plan: reuse saves money).
    const fit = catalog.pick({subject, lv, have});
    if (fit) { catalog.recordDraw({reader, who, day, no: numberOf(fit.no), kind: 'catalog'}); return send(res, 200, {card: fit, from: 'catalog'}); }
    if (canMakeNew()) return send(res, 200, {need: 'paper'});
    // Out of money for today: any catalog card this friend doesn't have, whatever its subject and difficulty.
    const any = catalog.pick({subject: '', lv: 0, have});
    if (any) { catalog.recordDraw({reader, who, day, no: numberOf(any.no), kind: 'catalog'}); return send(res, 200, {card: any, from: 'catalog', relaxed: true}); }
    return send(res, 200, {card: null, reason: 'budget'});
  }

  const jobMatch = path.match(/^\/api\/jobs\/([A-Za-z0-9_-]{6,40})$/);
  if (req.method === 'GET' && jobMatch) {
    const job = jobs.get(jobMatch[1]);
    if (!job) return send(res, 404, {error: 'That card job is gone. Draw again.'});
    return send(res, 200, {status: job.status, step: job.step, card: job.card, error: job.error, retry: job.retry === true});
  }

  if (req.method === 'GET' && path === '/api/catalog') {
    if (!CONFIG.publicCatalog) return send(res, 403, {error: 'The Card Catalog is private.'});
    return send(res, 200, {cards: catalog.all(), tallies: catalog.tallies()});
  }

  if (req.method === 'POST' && path === '/api/vote') {
    const b = await body(req);
    const reader = String(b.reader || '');
    if (!READER.test(reader)) return send(res, 400, {error: 'Unknown card.'});
    if (!perReader(reader)) return send(res, 429, SLOW_DOWN);
    const no = numberOf(b.no);
    if (!catalog.byNumber(no)) return send(res, 400, {error: 'Unknown card.'});
    if (!underCap('vote', reader, networkOf(req))) return send(res, 429, ENOUGH);
    const thumb = b.thumb === 1 || b.thumb === -1 ? b.thumb : 0;
    const reason = REASONS.includes(b.reason) ? b.reason : null;
    catalog.vote({reader, no, thumb, reason: thumb === -1 ? reason : null, note: short(b.note, 280) || null});
    return send(res, 200, {ok: true});
  }

  if (req.method === 'POST' && path === '/api/message') {
    const b = await body(req);
    const reader = String(b.reader || '');
    if (!READER.test(reader) || !['report', 'author'].includes(b.kind)) return send(res, 400, {error: 'Unknown message.'});
    if (!perReader(reader)) return send(res, 429, SLOW_DOWN);
    if (!underCap('message', reader, networkOf(req))) return send(res, 429, ENOUGH);
    const fields = b.fields && typeof b.fields === 'object' ? b.fields : {};
    // Up to 8 fields of up to 2,000 characters each, and 4,000 in all.
    let room = 4000;
    const kept = Object.fromEntries(Object.entries(fields).slice(0, 8).map(([k, v]) => {
      const text = short(v, Math.min(2000, room));
      room -= text.length;
      return [short(k, 40), text];
    }));
    catalog.addMessage({kind: b.kind, no: numberOf(b.no) || null, reader, body: kept});
    return send(res, 200, {ok: true});
  }

  if (picture(req, res, path)) return;
  return send(res, 404, {error: 'Not here.'});
}

/** New cards' pictures from the data folder; the starters' from the repo (public/art/cards). True when it answered. */
function picture(req, res, path) {
  const art = path.match(/^\/art\/(cards\/)?([a-z0-9-]+\.(webp|png))$/);
  if (req.method !== 'GET' || !art) return false;
  const [, starter, name, ext] = art;
  const file = starter ? join(HERE, '..', 'public', 'art', 'cards', basename(name)) : join(ART, basename(name));
  if (!existsSync(file)) { send(res, 404, {error: 'No such picture.'}); return true; }
  // pipeline closes the file when a visitor stops loading the picture halfway
  const stream = createReadStream(file);
  stream.once('error', e => { if (!res.headersSent) { log(`picture ${name}: ${e.message}`); send(res, 404, {error: 'No such picture.'}); } });
  stream.once('open', () => {
    res.writeHead(200, {'Content-Type': ext === 'png' ? 'image/png' : 'image/webp', 'Cache-Control': 'public, max-age=31536000, immutable', ...res.corsHeaders});
    pipeline(stream, res, e => { if (e && e.code !== 'ERR_STREAM_PREMATURE_CLOSE') log(`picture ${name}: ${e.message}`); });
  });
  return true;
}

// Astra's page: a strict policy, so no other page can frame it and it loads nothing from anywhere else.
const OWNER_PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff',
};

/** Astra's page and its data, on their own loopback port that the tunnel never carries. */
async function ownerRoute(req, res, url) {
  const path = url.pathname;
  if (req.method === 'GET' && path === '/owner') {
    // The page itself holds nothing private; its data needs the key.
    if (!fromThisPC(req)) return send(res, 403, {error: 'This page opens only on Astra\'s PC.'});
    res.writeHead(200, OWNER_PAGE_HEADERS);
    return res.end(readFileSync(join(HERE, 'owner-page-20261114.html')));
  }
  if (req.method === 'GET' && path === '/api/owner') {
    if (!ownerOK(req)) return send(res, 403, {error: 'This page opens only on Astra\'s PC.'});
    return send(res, 200, {
      config: {budget: CONFIG.budget, draws: CONFIG.draws, writer: CONFIG.writer, publicCatalog: CONFIG.publicCatalog, keys: {claude: !!KEYS.anthropic, openai: !!KEYS.openai}},
      today: today(), spentToday: spentToday(), spend: catalog.spendByDay(),
      cards: catalog.allForOwner(), tallies: catalog.tallies(), votes: catalog.votes(), messages: catalog.messages(),
    });
  }
  if (picture(req, res, path)) return;
  return send(res, 404, {error: 'Not here.'});
}

// ---------------------------------------------------------------------------------------------------------------

function cors(req) {
  const origin = String(req.headers.origin || '');
  return CONFIG.origins.includes(origin) ? {'Access-Control-Allow-Origin': origin, Vary: 'Origin'} : {};
}

function send(res, status, data) {
  if (res.headersSent) return;
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...res.corsHeaders});
  res.end(JSON.stringify(data));
}

function body(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const parts = [];
    req.on('data', c => { size += c.length; if (size > 64 * 1024) { reject(new CardError('Too much data.', 413)); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { resolve(parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {}); } catch { reject(new CardError('That was not JSON.', 400)); } });
    req.on('error', reject);
  });
}

const log = s => console.log(`[${new Date().toISOString()}] ${s}`);

/** Every request goes through here: short public errors, details only in this PC's log. */
const handler = (routes, {limits}) => async (req, res) => {
  res.corsHeaders = limits ? cors(req) : {};
  try {
    let url;
    try { url = new URL(req.url || '/', 'http://127.0.0.1'); } catch { return send(res, 400, {error: 'Bad request.'}); }
    if (limits) {
      // Before any other work: requests a minute from this address
      const pictures = req.method === 'GET' && url.pathname.startsWith('/art/');
      if (!(pictures ? perAddressPictures : perAddress)(addressOf(req))) { res.corsHeaders['Retry-After'] = '60'; return send(res, 429, SLOW_DOWN); }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {...res.corsHeaders, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type, X-Papermon-Pass', 'Access-Control-Max-Age': '600'});
        return res.end();
      }
      if (req.method === 'POST') {
        // Only JSON, and from a browser only when the page is Papermon's (a browser always says which page sent it)
        if (!/^application\/json\s*(;|$)/i.test(String(req.headers['content-type'] || ''))) return send(res, 415, {error: 'Send JSON.'});
        if (req.headers.origin !== undefined && !CONFIG.origins.includes(String(req.headers.origin))) return send(res, 403, {error: 'Not from Papermon.'});
        if (!roomOnDisk()) return send(res, 507, {error: 'Papermon is full for now. Try again later.'});
      }
    }
    await routes(req, res, url);
  } catch (e) {
    send(res, e instanceof CardError ? e.status : 500, {error: e instanceof CardError ? e.message : 'Something went wrong.'});
    if (!(e instanceof CardError)) log(e.stack || e.message);
  }
};

/** Friends' server, the one the tunnel carries. */
export const server = http.createServer(handler(route, {limits: true}));
server.headersTimeout = 10e3;          // a request's headers must arrive within 10 seconds,
server.requestTimeout = 30e3;          // the whole request within 30
server.maxConnections = CONFIG.maxConnections;

/** Astra's page, on its own loopback port. */
export const ownerServer = http.createServer(handler(ownerRoute, {limits: false}));

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  server.listen(CONFIG.port, '127.0.0.1', () => {
    log(`Papermon card server on http://127.0.0.1:${CONFIG.port} (loopback only)`);
    log(`catalog: ${catalog.count()} cards · writer: ${CONFIG.writer} · keys: Claude ${KEYS.anthropic ? 'yes' : 'NO'}, OpenAI ${KEYS.openai ? 'yes' : 'NO'} · budget $${CONFIG.budget}/day`);
  });
  // The owner key is never printed: it is ownerKey in papermon-server-20261114.json in the data folder.
  ownerServer.on('error', e => log(`Astra's page did not start: ${e.code || e.message}`));
  ownerServer.listen(CONFIG.ownerPort, '127.0.0.1', () => {
    log(`Astra's page: http://127.0.0.1:${CONFIG.ownerPort}/owner#key=<ownerKey in papermon-server-20261114.json> (this PC only; never give this port to the tunnel)`);
  });
}

export {cardNumber};
