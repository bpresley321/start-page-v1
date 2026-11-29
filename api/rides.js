'use strict';
// One function for everything Frenwind needs from the server (Vercel's free plan allows 12 functions per deployment).
// The action is read from ?action=. Strava sign-in and ride history are the strava-* actions.
const strava = require('../lib/handlers/rides-strava');
const HANDLERS = {
  wind: require('../lib/handlers/rides-wind'),
  'strava-login': strava('login'),
  'strava-callback': strava('callback'),
  'strava-status': strava('status'),
  'strava-rides': strava('rides'),
  'strava-route': strava('route'),
  'strava-disconnect': strava('disconnect'),
  'strava-week': strava('week'),   // Home's weekly counter (start page)
};

function action(req) {
  const u = new URL(req.url || '/', 'http://x');
  return u.searchParams.get('action') || (req.query && req.query.action) || '';
}

module.exports = async (req, res) => {
  const a = String(action(req));
  if (!Object.prototype.hasOwnProperty.call(HANDLERS, a)) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(404).json({ error: 'Not found' });
  }
  return HANDLERS[a](req, res);
};
module.exports.action = action;
