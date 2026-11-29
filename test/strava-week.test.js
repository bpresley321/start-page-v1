'use strict';
// Home page's weekly Strava counter (start page chat). Separate file from Frenwind's strava tests.
const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/auth');
const handler = require('../api/rides');
const { weekStart, weekTotals } = require('../lib/handlers/rides-strava');

test('week starts Monday 00:00 Central (CST and across a month boundary)', () => {
  assert.strictEqual(new Date(weekStart(Date.parse('2026-11-29T15:00:00-06:00'))).toISOString(), '2026-11-23T06:00:00.000Z'); // Sunday
  assert.strictEqual(new Date(weekStart(Date.parse('2026-11-30T00:30:00-06:00'))).toISOString(), '2026-11-30T06:00:00.000Z'); // Monday
  assert.strictEqual(new Date(weekStart(Date.parse('2026-07-01T09:00:00-05:00'))).toISOString(), '2026-06-29T05:00:00.000Z'); // CDT
});

test('weekly totals: ride and run types, miles to one decimal, others ignored', () => {
  const m = (mi) => mi * 1609.344;
  assert.deepStrictEqual(weekTotals([
    { sport_type: 'Ride', distance: m(20.04) }, { sport_type: 'GravelRide', distance: m(12) }, { type: 'VirtualRide', distance: m(10) },
    { sport_type: 'Run', distance: m(3.2) }, { sport_type: 'TrailRun', distance: m(5) }, { sport_type: 'Walk', distance: m(2) }, { sport_type: 'WeightTraining' },
  ]), { rides: 3, rideMiles: 42, runs: 2, runMiles: 8.2 });
  assert.deepStrictEqual(weekTotals([]), { rides: 0, rideMiles: 0, runs: 0, runMiles: 0 });
});

test('strava-week action: counts since Monday, caches 15 minutes, needs a connection', async () => {
  const env = { ...process.env }, realFetch = global.fetch, store = {}, calls = [];
  process.env.GOOGLE_CLIENT_ID = 'g'; process.env.GOOGLE_CLIENT_SECRET = 's'; process.env.ALLOWED_EMAILS = 'me@x.com';
  process.env.STRAVA_CLIENT_ID = '1'; process.env.STRAVA_CLIENT_SECRET = 's'; process.env.KV_REST_API_URL = 'https://r.example'; process.env.KV_REST_API_TOKEN = 't';
  global.fetch = async (url, opt = {}) => {
    url = String(url); calls.push(url);
    if (url === 'https://r.example') { const [c, k, v] = JSON.parse(opt.body);
      if (c === 'GET') return { ok: true, json: async () => ({ result: store[k] ?? null }) };
      store[k] = v; return { ok: true, json: async () => ({ result: 'OK' }) }; }
    if (url.includes('/athlete/activities')) return { ok: true, status: 200, json: async () => [{ sport_type: 'Run', distance: 5150 }, { sport_type: 'Ride', distance: 32187 }] };
    throw new Error('unexpected ' + url);
  };
  const call = async () => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, end() {} };
    const cookie = A.SESSION_COOKIE + '=' + encodeURIComponent(A.makeSession(A.config(), 'me@x.com'));
    await handler({ url: '/api/rides?action=strava-week', headers: { cookie }, method: 'GET' }, res);
    return res;
  };
  try {
    let r = await call();
    assert.deepStrictEqual([r.statusCode, r.body.connected], [409, false]);
    store['frenwind:tokens:me@x.com'] = JSON.stringify({ access: 'a', refresh: 'r', exp: 9999999999 });
    r = await call();
    assert.strictEqual(r.statusCode, 200);
    assert.deepStrictEqual([r.body.rides, r.body.rideMiles, r.body.runs, r.body.runMiles], [1, 20, 1, 3.2]);
    const after = +new URL(calls.find((u) => u.includes('/athlete/activities'))).searchParams.get('after');
    assert.strictEqual(after * 1000, weekStart());
    const n = calls.filter((u) => u.includes('strava.com')).length;
    r = await call();
    assert.strictEqual(r.body.cached, true);
    assert.strictEqual(calls.filter((u) => u.includes('strava.com')).length, n);
  } finally { process.env = env; global.fetch = realFetch; }
});
