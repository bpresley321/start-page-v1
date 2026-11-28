'use strict';
// Google "encoded polyline" (the format Strava uses for ride lines): decode, encode and thin out by distance.
const R_KM = 6371;
const rad = (d) => (d * Math.PI) / 180;

function decode(str) {
  const s = String(str || ''), out = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => {
    let b, shift = 0, res = 0;
    do {
      b = s.charCodeAt(i++) - 63;
      if (!Number.isFinite(b)) return null;
      res |= (b & 31) << shift;
      shift += 5;
    } while (b >= 32 && shift < 35);
    return res & 1 ? ~(res >> 1) : res >> 1;
  };
  while (i < s.length && out.length < 100000) {
    const a = next(); if (a == null) break;
    const b = next(); if (b == null) break;
    lat += a; lon += b;
    out.push([lat / 1e5, lon / 1e5]);
  }
  return out;
}

function enc1(d) {
  let n = d < 0 ? ~(d << 1) : d << 1, o = '';
  while (n >= 0x20) { o += String.fromCharCode((0x20 | (n & 0x1f)) + 63); n >>= 5; }
  return o + String.fromCharCode(n + 63);
}

function encode(points) {
  let la = 0, lo = 0, s = '';
  for (const [a, b] of points) {
    const A = Math.round(a * 1e5), B = Math.round(b * 1e5);
    s += enc1(A - la) + enc1(B - lo);
    la = A; lo = B;
  }
  return s;
}

function distKm(a, b) {
  const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(x)));
}

// Keeps points about stepKm apart along the line (plus the first and last), so long rides stay small.
function resample(points, stepKm) {
  if (points.length < 3) return points.slice();
  const out = [points[0]];
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    acc += distKm(points[i - 1], points[i]);
    if (acc >= stepKm && i < points.length - 1) { out.push(points[i]); acc = 0; }
  }
  out.push(points[points.length - 1]);
  return out;
}

module.exports = { decode, encode, distKm, resample };
