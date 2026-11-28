'use strict';
// One function for everything Frenwind needs from the server (Vercel's free plan allows 12 functions per deployment).
// The action is read from ?action=. Strava sign-in and ride history will be added here as more actions.
const HANDLERS = {
  wind: require('../lib/handlers/rides-wind'),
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
