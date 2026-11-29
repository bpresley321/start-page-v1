'use strict';
// Strava connection for Frenwind. Everything requires the start page's Google sign-in, and Strava tokens
// stay on the server (Upstash Redis); the browser only ever receives compact route summaries.
//   strava-login     -> redirects to Strava to approve access
//   strava-callback  -> Strava sends the browser back here with a code
//   strava-status    -> { connected, athlete }
//   strava-rides     -> your usual routes, grouped from ride history
//   strava-route     -> the line of one route (?id=), thinned to ~0.25 km points
//   strava-disconnect-> forgets the tokens and cached data
//   strava-week      -> this week's ride and run totals (Monday 00:00 Central onward), for the start page's Home counter
const crypto = require('crypto');
const A = require('../auth');
const R = require('../redis');
const P = require('../polyline');
const S = require('../strava');
const { zonedToUtc } = require('../ical');

const STATE_COOKIE = 'fw_strava_state';
const SCOPE = 'read,activity:read_all';
const MAX_PAGES = 8;            // 8 x 200 = 1,600 activities per refresh (8 of Strava's 100 reads per 15 minutes)
const RIDES_TTL = 3600;         // seconds a grouped history is reused before asking Strava again
const key = (kind, email) => `frenwind:${kind}:${String(email).toLowerCase()}`;

function json(res, code, body) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(code).json(body);
}

function redirect(res, cookies, to) {
  if (cookies) res.setHeader('Set-Cookie', cookies);
  res.statusCode = 302;
  res.setHeader('Location', to);
  res.setHeader('Cache-Control', 'no-store');
  res.end();
}

function creds() {
  const id = process.env.STRAVA_CLIENT_ID, secret = process.env.STRAVA_CLIENT_SECRET;
  return id && secret ? { id, secret } : null;
}

const callbackUri = (req) => A.origin(req) + '/api/rides?action=strava-callback';

async function tokenCall(c, params) {
  const r = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, ...params }),
    signal: AbortSignal.timeout(8000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error('Strava sign-in failed');
  return j;
}

// Returns a valid access token for the signed-in user, refreshing (and saving) it when it is about to expire.
async function accessToken(db, c, email, now = Date.now()) {
  const saved = await R.getJson(db, key('tokens', email));
  if (!saved || !saved.refresh) return null;
  if (saved.access && saved.exp * 1000 > now + 120000) return saved.access;
  const j = await tokenCall(c, { grant_type: 'refresh_token', refresh_token: saved.refresh });
  await R.cmd(db, ['SET', key('tokens', email), JSON.stringify({ ...saved, access: j.access_token, refresh: j.refresh_token || saved.refresh, exp: j.expires_at })]);
  return j.access_token;
}

async function strava(path, token) {
  const r = await fetch('https://www.strava.com/api/v3' + path, {
    headers: { Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(9000),
  });
  if (r.status === 429) { const e = new Error('Strava rate limit reached. Try again in 15 minutes.'); e.status = 429; throw e; }
  if (r.status === 401) { const e = new Error('Strava access was revoked. Connect again.'); e.status = 401; throw e; }
  if (!r.ok) { const e = new Error('Strava error ' + r.status); e.status = 502; throw e; }
  return r.json();
}

// ?action=strava-... for the browser: shared checks, then the specific step.
async function login(req, res, user, c) {
  const state = crypto.randomBytes(16).toString('hex');
  const url = 'https://www.strava.com/oauth/authorize?' + new URLSearchParams({
    client_id: c.id, redirect_uri: callbackUri(req), response_type: 'code',
    approval_prompt: 'auto', scope: SCOPE, state,
  });
  return redirect(res, [A.cookie(STATE_COOKIE, state, 600)], url);
}

async function callback(req, res, user, c, db) {
  const clear = A.cookie(STATE_COOKIE, '', 0);
  const q = new URL(req.url, 'http://x').searchParams;
  const back = (m) => redirect(res, [clear], '/?strava=' + m + '#rides');
  if (q.get('error')) return back('cancelled');
  const state = A.cookies(req)[STATE_COOKIE];
  if (!state || !q.get('state') || !A.same(state, q.get('state')) || !q.get('code')) return back('expired');
  const granted = String(q.get('scope') || '').split(',');
  if (!granted.includes('activity:read_all') && !granted.includes('activity:read')) return back('scope');
  try {
    const j = await tokenCall(c, { code: q.get('code'), grant_type: 'authorization_code' });
    const a = j.athlete || {};
    await R.cmd(db, ['SET', key('tokens', user.email), JSON.stringify({
      access: j.access_token, refresh: j.refresh_token, exp: j.expires_at,
      athlete: { id: a.id, name: [a.firstname, a.lastname].filter(Boolean).join(' ') },
    })]);
    await R.cmd(db, ['DEL', key('rides', user.email)]);
    return back('connected');
  } catch { return back('failed'); }
}

async function status(req, res, user, c, db) {
  const t = await R.getJson(db, key('tokens', user.email));
  return json(res, 200, { connected: !!(t && t.refresh), athlete: t && t.athlete ? t.athlete.name || null : null });
}

async function rides(req, res, user, c, db) {
  const force = new URL(req.url, 'http://x').searchParams.get('refresh') === '1';
  if (!force) {
    const hit = await R.getJson(db, key('rides', user.email));
    if (hit && Date.now() - hit.at < RIDES_TTL * 1000) return json(res, 200, { ...hit, cached: true });
  }
  const token = await accessToken(db, c, user.email);
  if (!token) return json(res, 409, { error: 'Strava is not connected.' });
  const after = Math.floor(Date.now() / 1000 - 24 * 30.44 * 86400);
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const batch = await strava(`/athlete/activities?after=${after}&per_page=200&page=${page}`, token);
    all.push(...batch);
    if (batch.length < 200) break;
  }
  const g = S.cluster(all);
  const out = {
    at: Date.now(), totalRides: g.totalRides,
    routes: g.clusters.slice(0, 40).map((k) => ({
      id: k.id, name: k.name, km: k.km, gainM: k.gainM, mph: k.mph, count: k.count, last: k.last,
      line: k.polyline ? P.encode(P.resample(P.decode(k.polyline), 0.25)) : null,
    })),
  };
  await R.cmd(db, ['SET', key('rides', user.email), JSON.stringify(out), 'EX', 86400]);
  return json(res, 200, out);
}

async function route(req, res, user, c, db) {
  const id = new URL(req.url, 'http://x').searchParams.get('id') || '';
  if (!/^\d{1,15}$/.test(id)) return json(res, 400, { error: 'Bad route id.' });
  const cached = await R.getJson(db, key('line:' + id, user.email));
  if (cached) return json(res, 200, cached);
  const token = await accessToken(db, c, user.email);
  if (!token) return json(res, 409, { error: 'Strava is not connected.' });
  const a = await strava(`/activities/${id}?include_all_efforts=false`, token);
  const enc = a && a.map && (a.map.polyline || a.map.summary_polyline);
  if (!enc) return json(res, 404, { error: 'That ride has no map.' });
  const out = { id, line: P.encode(P.resample(P.decode(enc), 0.25)) };
  await R.cmd(db, ['SET', key('line:' + id, user.email), JSON.stringify(out), 'EX', 30 * 86400]);
  return json(res, 200, out);
}

// Monday 00:00 America/Chicago of the current week, as epoch ms.
function weekStart(now = Date.now()) {
  const tz = 'America/Chicago';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short' }).formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  const back = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday);
  const d = new Date(Date.UTC(+p.year, +p.month - 1, +p.day - back));
  return zonedToUtc({ y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: 0, mi: 0, s: 0 }, tz);
}
const RIDE = /^(Ride|VirtualRide|GravelRide|MountainBikeRide|EBikeRide|EMountainBikeRide)$/;
const RUN = /^(Run|TrailRun|VirtualRun)$/;
function weekTotals(activities) {
  const t = { rides: 0, rideMiles: 0, runs: 0, runMiles: 0 };
  for (const a of activities || []) {
    const type = a.sport_type || a.type || '', mi = (+a.distance || 0) / 1609.344;
    if (RIDE.test(type)) { t.rides++; t.rideMiles += mi; } else if (RUN.test(type)) { t.runs++; t.runMiles += mi; }
  }
  t.rideMiles = Math.round(t.rideMiles * 10) / 10; t.runMiles = Math.round(t.runMiles * 10) / 10;
  return t;
}
async function week(req, res, user, c, db) {
  const start = weekStart();
  const hit = await R.getJson(db, key('week', user.email));
  if (hit && hit.start === start && Date.now() - hit.at < 15 * 60 * 1000) return json(res, 200, { ...hit, cached: true });
  const token = await accessToken(db, c, user.email);
  if (!token) return json(res, 409, { error: 'Strava is not connected.', connected: false });
  const acts = await strava(`/athlete/activities?after=${Math.floor(start / 1000)}&per_page=200`, token);
  const out = { at: Date.now(), start, ...weekTotals(acts) };
  await R.cmd(db, ['SET', key('week', user.email), JSON.stringify(out), 'EX', 3600]);
  return json(res, 200, out);
}

async function disconnect(req, res, user, c, db) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Use POST.' });
  await R.cmd(db, ['DEL', key('tokens', user.email), key('rides', user.email), key('week', user.email)]);
  return json(res, 200, { connected: false });
}

const STEPS = { login, callback, status, rides, route, disconnect, week };

module.exports = (step) => async (req, res) => {
  try {
    const user = A.currentUser(req);
    if (!user) return step === 'login' || step === 'callback'
      ? redirect(res, null, '/?strava=signin#rides')
      : json(res, 401, { error: 'Sign in first.' });
    const c = creds(), db = R.config();
    if (!c || !db) return json(res, 503, { error: 'Strava is not set up on the server yet (STRAVA_CLIENT_ID / STRAVA_CLIENT_SECRET).' });
    return await STEPS[step](req, res, user, c, db);
  } catch (e) {
    return json(res, e.status || 502, { error: e.status ? e.message : 'Could not reach Strava.' });
  }
};
module.exports.STEPS = STEPS;
module.exports.weekStart = weekStart;
module.exports.weekTotals = weekTotals;
