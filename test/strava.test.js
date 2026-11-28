'use strict';
const test = require('node:test');
const assert = require('node:assert');
const P = require('../lib/polyline');
const S = require('../lib/strava');
const A = require('../lib/auth');
const handler = require('../api/rides');

const act = (o) => ({ id: 1, type: 'Ride', sport_type: 'Ride', distance: 40000, total_elevation_gain: 200,
  start_latlng: [32.7, -97.3], start_date_local: '2026-11-01T08:00:00Z', average_speed: 7, name: 'Morning Ride', ...o });

test('polyline round trip and resample', () => {
  const pts = [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]];
  assert.deepStrictEqual(P.decode(P.encode(pts)), pts);
  const line = Array.from({ length: 200 }, (_, i) => [32 + i * 0.0005, -97]);
  assert.ok(P.resample(line, 0.25).length < 60);
  assert.deepStrictEqual(P.decode(''), []);
});

test('cluster groups repeats, drops indoor/short/old, learns pace', () => {
  const now = Date.parse('2026-11-28T00:00:00Z');
  const list = [
    act({ id: 1, name: 'Loop A', start_date_local: '2026-11-20T08:00:00Z' }),
    act({ id: 2, distance: 40800, start_date_local: '2026-11-10T08:00:00Z', average_speed: 7.5 }),
    act({ id: 3, distance: 80000, total_elevation_gain: 600 }),
    act({ id: 4, trainer: true }), act({ id: 5, distance: 3000 }),
    act({ id: 6, type: 'Run', sport_type: 'Run' }),
    act({ id: 7, start_date_local: '2020-01-01T00:00:00Z' }),
    act({ id: 8, start_latlng: [], }),
  ];
  const g = S.cluster(list, now);
  assert.strictEqual(g.totalRides, 3);
  assert.strictEqual(g.clusters.length, 2);
  assert.strictEqual(g.clusters[0].count, 2);
  assert.strictEqual(g.clusters[0].name, 'Loop A');
  assert.ok(Math.abs(g.clusters[0].mph - 16.2) < 0.2);
});

function mk(headers = {}) {
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; }, end() {} };
  return [{ url: '/api/rides?action=strava-status', headers, method: 'GET' }, res];
}

test('strava actions require sign-in and server setup', async () => {
  const [req, res] = mk();
  await handler(req, res);
  assert.strictEqual(res.statusCode, 401);

  process.env.GOOGLE_CLIENT_ID = 'g'; process.env.GOOGLE_CLIENT_SECRET = 's'; process.env.ALLOWED_EMAILS = 'me@x.com';
  const cfg = A.config();
  const cookie = A.SESSION_COOKIE + '=' + encodeURIComponent(A.makeSession(cfg, 'me@x.com'));
  delete process.env.STRAVA_CLIENT_ID; delete process.env.STRAVA_CLIENT_SECRET;
  const [r2, s2] = mk({ cookie });
  await handler(r2, s2);
  assert.strictEqual(s2.statusCode, 503);
});

test('login redirects to Strava with state cookie and scope', async () => {
  process.env.STRAVA_CLIENT_ID = '123'; process.env.STRAVA_CLIENT_SECRET = 'sec';
  process.env.KV_REST_API_URL = 'https://r.example'; process.env.KV_REST_API_TOKEN = 't';
  const cookie = A.SESSION_COOKIE + '=' + encodeURIComponent(A.makeSession(A.config(), 'me@x.com'));
  const [req, res] = mk({ cookie, host: 'start-page-v1-remd.vercel.app' });
  req.url = '/api/rides?action=strava-login';
  await handler(req, res);
  assert.strictEqual(res.statusCode, 302);
  const u = new URL(res.headers.Location);
  assert.strictEqual(u.host, 'www.strava.com');
  assert.strictEqual(u.searchParams.get('scope'), 'read,activity:read_all');
  assert.strictEqual(u.searchParams.get('redirect_uri'), 'https://start-page-v1-remd.vercel.app/api/rides?action=strava-callback');
  assert.ok(String(res.headers['Set-Cookie']).includes(u.searchParams.get('state')));
});

test('rides: refreshes expired token, pages history, groups and caches', async () => {
  const store = {};
  store['frenwind:tokens:me@x.com'] = JSON.stringify({ access: 'old', refresh: 'r1', exp: 1, athlete: { name: 'B' } });
  const calls = [];
  const realFetch = global.fetch;
  global.fetch = async (url, opt = {}) => {
    url = String(url); calls.push(url);
    if (url === 'https://r.example') {
      const [c, k, v] = JSON.parse(opt.body);
      if (c === 'GET') return { ok: true, json: async () => ({ result: store[k] ?? null }) };
      if (c === 'SET') { store[k] = v; return { ok: true, json: async () => ({ result: 'OK' }) }; }
    }
    if (url.includes('/oauth/token')) return { ok: true, json: async () => ({ access_token: 'new', refresh_token: 'r2', expires_at: 9999999999 }) };
    if (url.includes('/athlete/activities')) {
      assert.strictEqual(opt.headers.Authorization, 'Bearer new');
      return { ok: true, status: 200, json: async () => [act({ id: 11, map: { summary_polyline: P.encode([[32.7, -97.3], [32.8, -97.3], [32.8, -97.2]]) } }), act({ id: 12 })] };
    }
    throw new Error('unexpected ' + url);
  };
  try {
    const cookie = A.SESSION_COOKIE + '=' + encodeURIComponent(A.makeSession(A.config(), 'me@x.com'));
    const [req, res] = mk({ cookie });
    req.url = '/api/rides?action=strava-rides';
    await handler(req, res);
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.routes.length, 1);
    assert.strictEqual(res.body.routes[0].count, 2);
    assert.ok(res.body.routes[0].line);
    assert.ok(JSON.parse(store['frenwind:tokens:me@x.com']).refresh === 'r2');
    assert.ok(!JSON.stringify(res.body).includes('r2'));
    const n = calls.length;
    const [q2, s2] = mk({ cookie }); q2.url = '/api/rides?action=strava-rides';
    await handler(q2, s2);
    assert.strictEqual(s2.body.cached, true);
    assert.strictEqual(calls.filter((u) => u.includes('strava.com')).length, calls.slice(0, n).filter((u) => u.includes('strava.com')).length);
  } finally { global.fetch = realFetch; }
});
