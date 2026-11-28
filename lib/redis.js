'use strict';
// Minimal Upstash Redis (REST) client, the same database the start page already syncs to.
function config() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}

async function cmd(cfg, command) {
  const r = await fetch(cfg.url, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + cfg.token, 'content-type': 'application/json' },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(8000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error('Database error');
  return j.result;
}

async function getJson(cfg, key) {
  const v = await cmd(cfg, ['GET', key]);
  if (!v) return null;
  try { return JSON.parse(v); } catch { return null; }
}

module.exports = { config, cmd, getJson };
