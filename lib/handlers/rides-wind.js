'use strict';
// GET /api/rides?action=wind&city=Fort%20Worth,%20TX   (or &lat=..&lon=..)
// Returns the next 7 days of hourly wind plus sunrise and sunset for the Frenwind page.
const { parseCity, pickPlace } = require('../weather');
const { forecastUrl, compact } = require('../wind');

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('Upstream ' + r.status);
  return r.json();
}

module.exports = async (req, res) => {
  const u = new URL(req.url || '/', 'http://x');
  const la = u.searchParams.get('lat'), lo = u.searchParams.get('lon');
  try {
    let lat, lon, place = '';
    if (la != null && lo != null && la !== '' && lo !== '' && isFinite(+la) && isFinite(+lo) && Math.abs(+la) <= 90 && Math.abs(+lo) <= 180) {
      lat = Math.round(+la * 1000) / 1000;
      lon = Math.round(+lo * 1000) / 1000;
    } else {
      const { name, region } = parseCity((u.searchParams.get('city') || '').slice(0, 80));
      if (!name) return res.status(400).json({ error: 'Enter a city' });
      const geo = await getJson(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=10&language=en&format=json`
      );
      const p = pickPlace(geo.results, region);
      if (!p) return res.status(404).json({ error: `No place found for "${name}"` });
      lat = p.latitude; lon = p.longitude;
      place = [p.name, p.admin1].filter(Boolean).join(', ');
    }
    const out = compact(await getJson(forecastUrl(lat, lon)));
    res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');
    return res.status(200).json({ place, lat, lon, ...out });
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ error: 'Could not load the wind forecast: ' + e.message });
  }
};
