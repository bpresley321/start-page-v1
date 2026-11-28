'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { compact, forecastUrl, hoursOf } = require('../lib/wind');

function mkRes() {
  const r = { code: 200, headers: {}, body: null };
  r.status = (c) => ((r.code = c), r);
  r.json = (b) => ((r.body = b), r);
  r.setHeader = (k, v) => (r.headers[k] = v);
  return r;
}
const realFetch = global.fetch;
test.afterEach(() => { global.fetch = realFetch; });

function fakeForecast(days = 2) {
  const time = [], speed = [], dir = [], gust = [], temp = [], rain = [], date = [], rise = [], set = [];
  for (let d = 0; d < days; d++) {
    const day = `2026-11-${String(29 + d).padStart(2, '0')}`;
    date.push(day); rise.push(day + 'T07:12'); set.push(day + 'T17:21');
    for (let h = 0; h < 24; h++) {
      time.push(`${day}T${String(h).padStart(2, '0')}:00`);
      speed.push(10 + h / 4); dir.push(200 + h); gust.push(20); temp.push(50); rain.push(h);
    }
  }
  return {
    timezone: 'America/Chicago',
    hourly: { time, wind_speed_10m: speed, wind_direction_10m: dir, wind_gusts_10m: gust, temperature_2m: temp, precipitation_probability: rain },
    daily: { time: date, sunrise: rise, sunset: set },
  };
}

test('wind: compact turns hourly data into 24 hours per day with sunrise and sunset', () => {
  const out = compact(fakeForecast(2));
  assert.strictEqual(out.days.length, 2);
  assert.strictEqual(out.days[0].h.length, 24);
  assert.deepStrictEqual(out.days[0].h[3], { s: 10.8, d: 203, g: 20, t: 50, p: 3 });
  assert.strictEqual(out.days[0].sunrise, 7.2);
  assert.strictEqual(out.days[0].sunset, 17.35);
  assert.strictEqual(out.tz, 'America/Chicago');
});

test('wind: days missing an hour are dropped, and garbage throws', () => {
  const f = fakeForecast(2);
  f.hourly.wind_speed_10m[5] = null; // hole in day one
  const out = compact(f);
  assert.strictEqual(out.days.length, 1);
  assert.strictEqual(out.days[0].date, '2026-11-30');
  assert.throws(() => compact({}), /Unexpected/);
});

test('wind: hoursOf and forecastUrl', () => {
  assert.strictEqual(hoursOf('2026-11-29T16:30'), 16.5);
  assert.strictEqual(hoursOf('nope'), null);
  assert.match(forecastUrl(32.7, -97.4), /latitude=32\.7&longitude=-97\.4.*wind_speed_unit=mph/);
});

test('rides: unknown action is a 404 and never fetches', async () => {
  global.fetch = () => { throw new Error('should not fetch'); };
  for (const url of ['/api/rides', '/api/rides?action=nope', '/api/rides?action=constructor']) {
    const res = mkRes();
    await require('../api/rides')({ url }, res);
    assert.strictEqual(res.code, 404, url);
  }
});

test('rides: wind by lat/lon rounds the point and returns days', async () => {
  const seen = [];
  global.fetch = async (u) => { seen.push(u); return { ok: true, json: async () => fakeForecast(1) }; };
  const res = mkRes();
  await require('../api/rides')({ url: '/api/rides?action=wind&lat=32.66612&lon=-97.41234' }, res);
  assert.strictEqual(res.code, 200);
  assert.strictEqual(res.body.lat, 32.666);
  assert.strictEqual(res.body.lon, -97.412);
  assert.match(seen[0], /latitude=32\.666&longitude=-97\.412/);
  assert.strictEqual(res.body.days.length, 1);
  assert.match(res.headers['Cache-Control'], /s-maxage/);
});

test('rides: wind by city geocodes first; missing city is a 400', async () => {
  global.fetch = async (u) => {
    if (/geocoding-api/.test(u)) return { ok: true, json: async () => ({ results: [{ name: 'Fort Worth', admin1: 'Texas', latitude: 32.75, longitude: -97.33, country_code: 'US' }] }) };
    return { ok: true, json: async () => fakeForecast(1) };
  };
  const res = mkRes();
  await require('../api/rides')({ url: '/api/rides?action=wind&city=Fort%20Worth,%20TX' }, res);
  assert.strictEqual(res.code, 200);
  assert.strictEqual(res.body.place, 'Fort Worth, Texas');
  const bad = mkRes();
  await require('../api/rides')({ url: '/api/rides?action=wind' }, bad);
  assert.strictEqual(bad.code, 400);
});

test('rides: upstream failure is a 502 with no-store', async () => {
  global.fetch = async () => ({ ok: false, status: 500 });
  const res = mkRes();
  await require('../api/rides')({ url: '/api/rides?action=wind&lat=1&lon=2' }, res);
  assert.strictEqual(res.code, 502);
  assert.strictEqual(res.headers['Cache-Control'], 'no-store');
});
