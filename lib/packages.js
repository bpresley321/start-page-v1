'use strict';
// Package tracking for a handful of personal orders, through Track123 (free up to 50 shipments a month).
// A number is registered once, then its status is read back and cached in Redis for a couple of hours.
const R = require('./redis');

const API = 'https://api.track123.com/gateway/open-api/tk/v2/track';
const FRESH = 2 * 3600;           // cache a status for 2 hours
const FRESH_NEW = 10 * 60;        // just registered: Track123 is still fetching, look again soon
const FRESH_DONE = 3 * 86400;     // delivered: it won't change
const REG_TTL = 60 * 86400;       // remember that a number is registered

const clean = (no) => String(no || '').replace(/[\s-]/g, '').toUpperCase();
const validNo = (no) => /^[A-Z0-9]{8,40}$/.test(no);

// Best guess from the number's format. '' lets Track123 detect it.
function guessCarrier(raw) {
  const no = clean(raw);
  if (/^1Z[0-9A-Z]{16}$/.test(no)) return 'ups';
  if (/^(9[1-5]\d{18,24}|420\d{5}9[1-5]\d{18,24}|[A-Z]{2}\d{9}US|82\d{8})$/.test(no)) return 'usps';
  if (/^(\d{12}|\d{15}|\d{20}|\d{22})$/.test(no)) return 'fedex';
  return '';
}

const NAMES = { ups: 'UPS', usps: 'USPS', fedex: 'FedEx' };
function trackLink(no, carrier) {
  const n = encodeURIComponent(clean(no));
  if (carrier === 'ups') return 'https://www.ups.com/track?tracknum=' + n;
  if (carrier === 'usps') return 'https://tools.usps.com/go/TrackConfirmAction?tLabels=' + n;
  if (carrier === 'fedex') return 'https://www.fedex.com/fedextrack/?trknbr=' + n;
  return 'https://www.google.com/search?q=' + n + '+tracking';
}

// "2024-01-01 12:00:00" (UTC) or ISO -> ISO string
function utcIso(s) {
  if (!s) return null;
  let t = String(s).trim().replace(' ', 'T');
  if (!/[zZ]|[+-]\d\d:?\d\d$/.test(t)) t += 'Z';
  const d = new Date(t);
  return isNaN(d) ? null : d.toISOString();
}
// Carrier-local wall time "2024-01-01 12:00:00" -> "2024-01-01T12:00:00" (shown as-is, no zone shift)
const localIso = (s) => (s && /^\d{4}-\d\d-\d\d/.test(String(s)) ? String(s).trim().replace(' ', 'T').slice(0, 19) : null);

function latestEvent(rec) {
  const evs = [];
  for (const info of [rec.localLogisticsInfo, rec.lastMileInfo && rec.lastMileInfo.openApiWayBillInfo]) {
    if (info && Array.isArray(info.trackingDetails)) evs.push(...info.trackingDetails);
  }
  let best = null, bestT = -Infinity;
  for (const e of evs) {
    const t = Date.parse(utcIso(e.eventTimeZeroUTC) || utcIso(e.eventTime) || '') || 0;
    if (!best || t > bestT) { best = e; bestT = t; }
  }
  return best;
}

// Track123 record -> what the card shows.
function normalize(rec) {
  const ev = latestEvent(rec) || {};
  const detail = String(ev.eventDetail || '').trim();
  const status = String(rec.transitStatus || '').toUpperCase();
  let state, text;
  switch (status) {
    case 'WAITING_DELIVERY':
      if (/pick\s?-?up|available for|ready for|post office|locker|access point/i.test(detail)) { state = 'pickup'; text = 'Ready for pickup'; }
      else { state = 'out'; text = 'Out for delivery'; }
      break;
    case 'DELIVERED': state = 'delivered'; text = 'Delivered'; break;
    case 'DELIVERY_FAILED': state = 'problem'; text = 'Delivery attempted'; break;
    case 'ABNORMAL': state = 'problem'; text = 'Delivery exception'; break;
    case 'IN_TRANSIT': state = 'transit'; text = 'In transit'; break;
    case 'INFO_RECEIVED': state = 'info'; text = 'Label created'; break;
    case 'EXPIRED': state = 'stale'; text = 'No updates lately'; break;
    default: state = 'pending'; text = 'Waiting for the carrier';
  }
  const info = (rec.lastMileInfo && rec.lastMileInfo.openApiWayBillInfo && rec.lastMileInfo.openApiWayBillInfo.courierCode ? rec.lastMileInfo.openApiWayBillInfo : null) || rec.localLogisticsInfo || {};
  const carrier = String(info.courierCode || '').toLowerCase();
  return {
    no: clean(rec.trackNo),
    state, text,
    detail: detail.slice(0, 140) || null,
    where: String(ev.address || '').trim().slice(0, 60) || null,
    at: utcIso(ev.eventTimeZeroUTC) || null,
    eta: localIso(rec.expectedDelivery),
    deliveredAt: localIso(rec.deliveredTime),
    carrier: carrier || null,
    carrierName: NAMES[carrier] || info.courierNameEN || null,
  };
}

async function call(path, body, key) {
  const r = await fetch(API + path, {
    method: 'POST',
    headers: { 'Track123-Api-Secret': key, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(9000),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new Error('Track123 ' + r.status);
  return j;
}

// nos: tracking numbers; hints: { no: courierCode }. Returns { results: { no: normalized }, errors: { no: msg } }.
async function track(rawNos, hints, key, opts = {}) {
  const nos = [...new Set(rawNos.map(clean).filter(validNo))].slice(0, 20);
  const redis = R.config();
  const results = {}, errors = {}, ttl = {};
  let need = nos;
  if (redis && !opts.fresh) {
    const cached = await Promise.all(nos.map((n) => R.getJson(redis, 'startpage:pkg:' + n).catch(() => null)));
    need = nos.filter((n, i) => { if (cached[i]) { results[n] = cached[i]; return false; } return true; });
  }
  if (!need.length) return { results, errors };

  // Register numbers we haven't registered before (an "already imported" rejection counts as registered).
  const regd = redis ? await Promise.all(need.map((n) => R.cmd(redis, ['GET', 'startpage:pkgreg:' + n]).catch(() => null))) : need.map(() => null);
  const toReg = need.filter((n, i) => !regd[i]);
  const fresh = new Set();
  if (toReg.length) {
    const j = await call('/import', toReg.map((n) => ({ trackNo: n, courierCode: hints[n] || guessCarrier(n) || '' })), key);
    const acc = (j.data && j.data.accepted) || [], rej = (j.data && j.data.rejected) || [];
    for (const a of acc) fresh.add(clean(a.trackNo));
    for (const x of rej) {
      const n = clean(x.trackNo), msg = (x.error && x.error.msg) || '';
      if (/already|exist|imported|duplicate/i.test(msg)) continue;
      errors[n] = msg || "Track123 didn't accept this number";
    }
    if (redis) await Promise.all(toReg.filter((n) => !errors[n]).map((n) => R.cmd(redis, ['SET', 'startpage:pkgreg:' + n, '1', 'EX', REG_TTL]).catch(() => null)));
  }

  const ask = need.filter((n) => !errors[n]);
  if (ask.length) {
    const j = await call('/query', { trackNos: ask, cursor: '', queryPageSize: 100 }, key);
    const content = (j.data && j.data.accepted && j.data.accepted.content) || [];
    if (opts.raw) return { raw: j };
    for (const rec of content) {
      const r = normalize(rec);
      if (!r.no) continue;
      results[r.no] = r;
      ttl[r.no] = r.state === 'delivered' ? FRESH_DONE : (fresh.has(r.no) || r.state === 'pending') ? FRESH_NEW : FRESH;
    }
    for (const n of ask) if (!results[n]) { results[n] = { no: n, state: 'pending', text: 'Waiting for the carrier', carrier: hints[n] || guessCarrier(n) || null }; ttl[n] = FRESH_NEW; }
    if (redis) await Promise.all(Object.keys(ttl).map((n) => R.cmd(redis, ['SET', 'startpage:pkg:' + n, JSON.stringify(results[n]), 'EX', ttl[n]]).catch(() => null)));
  }
  return { results, errors };
}

module.exports = { track, normalize, guessCarrier, trackLink, clean, validNo };
