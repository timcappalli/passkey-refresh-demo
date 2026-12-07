import type { Env } from './env';
import customAaguidsJson from '../data/custom_aaguids.json';

const AAGUID_URL =
  'https://raw.githubusercontent.com/passkeydeveloper/passkey-authenticator-aaguids/main/combined_aaguid.json';

export const ZERO_AAGUID = '00000000-0000-0000-0000-000000000000';
export const UNKNOWN_PROVIDER_NAME = 'Passkey location unknown';

type AaguidEntry = { name: string; icon_light?: string; icon_dark?: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * AAGUIDs from src/worker/data/custom_aaguids.json, keyed by lowercase AAGUID. Keys that aren't
 * AAGUIDs (such as "$comment") and entries without a name are ignored.
 */
const CUSTOM_AAGUIDS: ReadonlyMap<string, AaguidEntry> = new Map(
  Object.entries(customAaguidsJson as Record<string, unknown>).flatMap(([key, value]) => {
    const aaguid = key.toLowerCase();
    const e = value as Partial<AaguidEntry> | null;
    if (!UUID_RE.test(aaguid) || aaguid === ZERO_AAGUID || typeof e?.name !== 'string' || !e.name) return [];
    return [[aaguid, { name: e.name, icon_light: e.icon_light, icon_dark: e.icon_dark }] as const];
  }),
);

/** Look up an AAGUID in the custom list (used only when it isn't in the community list). */
export function customAaguid(aaguid: string): AaguidEntry | undefined {
  return CUSTOM_AAGUIDS.get(aaguid.toLowerCase());
}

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
 * Resolve the AAGUID to store for a newly created passkey. An AAGUID missing from the cached
 * community list is checked against the custom list; if it isn't there either, the cached list is
 * refreshed once, and if it's still unknown the passkey is stored with the all-zero AAGUID.
 */
export async function resolveAaguid(env: Env, rawAaguid: string): Promise<string> {
  const aaguid = rawAaguid.toLowerCase();
  if (aaguid === ZERO_AAGUID) return ZERO_AAGUID;
  try {
    await ensureAaguidCache(env);
    if (await isKnown(env, aaguid)) return aaguid;
    if (customAaguid(aaguid)) return aaguid;
    await refreshAaguidCache(env);
    if (await isKnown(env, aaguid)) return aaguid;
  } catch (err) {
    console.error('AAGUID lookup failed', err);
  }
  return customAaguid(aaguid) ? aaguid : ZERO_AAGUID;
}
