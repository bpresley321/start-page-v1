'use strict';
// Hourly wind forecast for the Frenwind page, from Open-Meteo (free, no key).

const BASE = 'https://api.open-meteo.com/v1/forecast';

function forecastUrl(lat, lon) {
  return (
    `${BASE}?latitude=${lat}&longitude=${lon}` +
    '&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m,temperature_2m,precipitation_probability' +
    '&daily=sunrise,sunset&wind_speed_unit=mph&temperature_unit=fahrenheit&timezone=auto&forecast_days=7'
  );
}

// "2026-11-29T07:12" -> 7.2 (hours into the local day)
function hoursOf(iso) {
  const m = /T(\d{2}):(\d{2})/.exec(iso || '');
  return m ? Math.round((+m[1] + +m[2] / 60) * 100) / 100 : null;
}

const r1 = (n) => (typeof n === 'number' && isFinite(n) ? Math.round(n * 10) / 10 : null);

// Open-Meteo response -> { tz, days: [{ date, sunrise, sunset, h: [24 x { s, d, g, t, p }] }] }
// s = wind mph, d = direction it blows FROM in degrees, g = gust mph, t = temp F, p = rain chance %.
// Days that don't have all 24 usable hours are dropped.
function compact(w) {
  const H = w && w.hourly, D = w && w.daily;
  if (!H || !D || !Array.isArray(H.time) || !Array.isArray(D.time)) throw new Error('Unexpected forecast shape');
  const days = D.time.map((date, i) => ({
    date,
    sunrise: hoursOf(D.sunrise && D.sunrise[i]),
    sunset: hoursOf(D.sunset && D.sunset[i]),
    h: [],
  }));
  const at = new Map(days.map((d, i) => [d.date, i]));
  H.time.forEach((t, i) => {
    const di = at.get(String(t).slice(0, 10));
    if (di == null) return;
    const hr = +String(t).slice(11, 13);
    const s = r1(H.wind_speed_10m[i]), d = H.wind_direction_10m[i];
    if (s == null || typeof d !== 'number' || !isFinite(d) || !(hr >= 0 && hr < 24)) return;
    days[di].h[hr] = {
      s,
      d: Math.round(d) % 360,
      g: r1(H.wind_gusts_10m && H.wind_gusts_10m[i]),
      t: r1(H.temperature_2m && H.temperature_2m[i]),
      p: H.precipitation_probability && typeof H.precipitation_probability[i] === 'number' ? Math.round(H.precipitation_probability[i]) : null,
    };
  });
  const ok = days.filter((d) => d.sunrise != null && d.sunset != null && Array.from({ length: 24 }, (_, i) => d.h[i]).every(Boolean));
  if (!ok.length) throw new Error('No usable forecast days');
  return { tz: w.timezone || null, days: ok };
}

module.exports = { forecastUrl, compact, hoursOf };
