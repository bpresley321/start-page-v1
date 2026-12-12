'use strict';
const test = require('node:test');
const assert = require('node:assert');
const P = require('../lib/packages');

test('packages: carrier guessed from the number format', () => {
  assert.strictEqual(P.guessCarrier('1Z999AA10123456784'), 'ups');
  assert.strictEqual(P.guessCarrier('9400 1000 0000 0000 0000 00'), 'usps');
  assert.strictEqual(P.guessCarrier('EA123456789US'), 'usps');
  assert.strictEqual(P.guessCarrier('123456789012'), 'fedex');
  assert.strictEqual(P.guessCarrier('ABC'), '');
});

const rec = (status, detail, extra = {}) => ({
  trackNo: '1Z999AA10123456784', transitStatus: status, expectedDelivery: '2026-12-14 20:00:00',
  localLogisticsInfo: { courierCode: 'ups', courierNameEN: 'UPS', trackingDetails: [
    { eventTimeZeroUTC: '2026-12-10 10:00:00', eventDetail: 'Departed facility', address: 'Memphis, TN' },
    { eventTimeZeroUTC: '2026-12-11 14:30:00', eventDetail: detail, address: 'Fort Worth, TX' },
  ] },
  ...extra,
});

test('packages: Track123 statuses become card states', () => {
  let r = P.normalize(rec('WAITING_DELIVERY', 'Out For Delivery Today'));
  assert.deepStrictEqual([r.state, r.text, r.where, r.carrier, r.carrierName], ['out', 'Out for delivery', 'Fort Worth, TX', 'ups', 'UPS']);
  assert.strictEqual(r.at, '2026-12-11T14:30:00.000Z');
  assert.strictEqual(r.eta, '2026-12-14T20:00:00');
  assert.strictEqual(P.normalize(rec('WAITING_DELIVERY', 'Available for pickup at UPS Access Point')).state, 'pickup');
  assert.strictEqual(P.normalize(rec('ABNORMAL', 'Damaged')).state, 'problem');
  assert.strictEqual(P.normalize(rec('DELIVERY_FAILED', 'No access')).text, 'Delivery attempted');
  const d = P.normalize(rec('DELIVERED', 'Delivered', { deliveredTime: '2026-12-11 14:14:00' }));
  assert.deepStrictEqual([d.state, d.deliveredAt], ['delivered', '2026-12-11T14:14:00']);
  assert.strictEqual(P.normalize(rec('', '')).state, 'pending');
});

test('packages: registers new numbers, then reads their status', async () => {
  delete process.env.KV_REST_API_URL; delete process.env.UPSTASH_REDIS_REST_URL;
  const calls = [];
  global.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push([url.split('/').pop(), body, opts.headers['Track123-Api-Secret']]);
    if (url.endsWith('/import')) return { ok: true, json: async () => ({ code: '00000', data: { accepted: [{ trackNo: body[0].trackNo }], rejected: [{ trackNo: 'BADNUMBER1', error: { msg: 'Invalid tracking number' } }] } }) };
    return { ok: true, json: async () => ({ code: '00000', data: { accepted: { content: [rec('IN_TRANSIT', 'Arrived at facility')] } } }) };
  };
  const out = await P.track(['1z999aa10123456784', 'BADNUMBER1'], {}, 'k');
  assert.deepStrictEqual(calls.map((c) => c[0]), ['import', 'query']);
  assert.strictEqual(calls[0][1][0].courierCode, 'ups');
  assert.strictEqual(calls[0][2], 'k');
  assert.deepStrictEqual(calls[1][1].trackNos, ['1Z999AA10123456784']);
  assert.strictEqual(out.results['1Z999AA10123456784'].state, 'transit');
  assert.strictEqual(out.errors.BADNUMBER1, 'Invalid tracking number');
});

test('packages: links go to the carrier', () => {
  assert.match(P.trackLink('1Z999AA10123456784', 'ups'), /^https:\/\/www\.ups\.com\/track\?tracknum=1Z999/);
  assert.match(P.trackLink('x', ''), /google\.com/);
});
