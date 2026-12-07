import type { Env } from './env';

const AAGUID_URL =
  'https://raw.githubusercontent.com/passkeydeveloper/passkey-authenticator-aaguids/main/combined_aaguid.json';

export const ZERO_AAGUID = '00000000-0000-0000-0000-000000000000';
export const UNKNOWN_PROVIDER_NAME = 'Passkey location unknown';

type AaguidEntry = { name: string; icon_light?: string; icon_dark?: string };

/** Download the community AAGUID list and upsert it into D1. */
export async function refreshAaguidCache(env: Env): Promise<void> {
  const res = await fetch(AAGUID_URL, { headers: { 'User-Agent': 'passkey-refresh-demo' } });
  if (!res.ok) throw new Error(`AAGUID list fetch failed: ${res.status}`);
  const list = (await res.json()) as Record<string, AaguidEntry>;

  const upsert = env.DB.prepare(
    `INSERT INTO aaguids (aaguid, name, icon_light, icon_dark) VALUES (?, ?, ?, ?)
     ON CONFLICT(aaguid) DO UPDATE SET name = excluded.name, icon_light = excluded.icon_light, icon_dark = excluded.icon_dark`,
  );
  const stmts = Object.entries(list).map(([aaguid, e]) =>
    upsert.bind(aaguid.toLowerCase(), e.name, e.icon_light ?? null, e.icon_dark ?? null),
  );
  stmts.push(upsert.bind(ZERO_AAGUID, UNKNOWN_PROVIDER_NAME, null, null));
  stmts.push(
    env.DB.prepare(
      `INSERT INTO meta (key, value) VALUES ('aaguid_fetched_at', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).bind(String(Date.now())),
  );

  // Keep each batch modest; icon data URIs make rows fairly large.
  for (let i = 0; i < stmts.length; i += 50) {
    await env.DB.batch(stmts.slice(i, i + 50));
  }
}

/** Fetch the list the first time the app runs (no cache yet). */
export async function ensureAaguidCache(env: Env): Promise<void> {
  const fetched = await env.DB.prepare(`SELECT value FROM meta WHERE key = 'aaguid_fetched_at'`).first();
  if (!fetched) await refreshAaguidCache(env);
}

async function isKnown(env: Env, aaguid: string): Promise<boolean> {
  return !!(await env.DB.prepare('SELECT 1 FROM aaguids WHERE aaguid = ?').bind(aaguid).first());
}

/**
 * Resolve the AAGUID to store for a newly created passkey. Unknown AAGUIDs trigger one refresh of
 * the cached list; if still unknown the passkey is stored with the all-zero AAGUID.
 */
export async function resolveAaguid(env: Env, rawAaguid: string): Promise<string> {
  const aaguid = rawAaguid.toLowerCase();
  if (aaguid === ZERO_AAGUID) return ZERO_AAGUID;
  try {
    await ensureAaguidCache(env);
    if (await isKnown(env, aaguid)) return aaguid;
    await refreshAaguidCache(env);
    if (await isKnown(env, aaguid)) return aaguid;
  } catch (err) {
    console.error('AAGUID lookup failed', err);
  }
  return ZERO_AAGUID;
}
