'use strict';
// Turns a Strava ride history into "your usual routes": rides that start in the same place and cover
// about the same distance and climbing are treated as the same route.
const { distKm } = require('./polyline');

const RIDE_TYPES = new Set(['Ride', 'GravelRide', 'MountainBikeRide', 'EBikeRide', 'EMountainBikeRide']);
const MIN_KM = 8;
const START_KM = 1.5;      // starts within this distance count as the same place
const DIST_TOL = 0.08;     // distances within 8% count as the same length
const MPS_TO_MPH = 2.23694;

function usable(a) {
  if (!a || a.trainer || a.manual) return false;
  if (!RIDE_TYPES.has(a.sport_type || a.type)) return false;
  if (!Array.isArray(a.start_latlng) || a.start_latlng.length !== 2) return false;
  return typeof a.distance === 'number' && a.distance / 1000 >= MIN_KM;
}

function sameRoute(rep, a) {
  if (distKm(rep.start_latlng, a.start_latlng) > START_KM) return false;
  const d1 = rep.distance, d2 = a.distance;
  if (Math.abs(d1 - d2) / Math.max(d1, d2) > DIST_TOL) return false;
  const g1 = rep.total_elevation_gain || 0, g2 = a.total_elevation_gain || 0;
  return Math.abs(g1 - g2) <= Math.max(30, 0.35 * Math.max(g1, g2));
}

function median(xs) {
  const s = xs.filter((x) => typeof x === 'number' && x > 0).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const GENERIC = /^(early |late )?(morning|lunch|afternoon|evening|night)?\s*(e-?bike |gravel |mountain bike )?ride$/i;

// activities: Strava SummaryActivity objects (any order). Returns clusters, most-used first.
function cluster(activities, now = Date.now(), months = 24) {
  const since = now - months * 30.44 * 864e5;
  const rides = activities
    .filter((a) => usable(a) && new Date(a.start_date_local || a.start_date || 0).getTime() >= since)
    .sort((a, b) => String(b.start_date_local).localeCompare(String(a.start_date_local)));   // newest first
  const clusters = [];
  for (const a of rides) {
    const c = clusters.find((k) => sameRoute(k.rep, a));
    if (c) c.rides.push(a); else clusters.push({ rep: a, rides: [a] });
  }
  return {
    totalRides: rides.length,
    clusters: clusters
      .map((c) => {
        const weight = c.rides.reduce((w, r) => w + Math.exp(-Math.max(0, now - new Date(r.start_date_local).getTime()) / 864e5 / 180), 0);
        const mph = median(c.rides.map((r) => r.average_speed)) * MPS_TO_MPH;
        const km = c.rides.reduce((s, r) => s + r.distance, 0) / c.rides.length / 1000;
        const gain = c.rides.reduce((s, r) => s + (r.total_elevation_gain || 0), 0) / c.rides.length;
        const title = c.rides.map((r) => r.name).find((n) => n && !GENERIC.test(String(n).trim()));
        return {
          id: c.rep.id, weight, count: c.rides.length,
          last: String(c.rep.start_date_local).slice(0, 10),
          name: (title || `${(km / 1.609344).toFixed(0)} mi ride`).slice(0, 48),
          km: Math.round(km * 10) / 10, gainM: Math.round(gain),
          mph: Number.isFinite(mph) ? Math.round(mph * 10) / 10 : null,
          rideIds: c.rides.map((r) => r.id),
          polyline: (c.rides.find((r) => r.map && r.map.summary_polyline) || {}).map?.summary_polyline || null,
        };
      })
      .sort((a, b) => b.weight - a.weight),
  };
}

module.exports = { usable, sameRoute, cluster, median };
