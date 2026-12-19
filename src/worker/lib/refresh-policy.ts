import refreshAaguidsJson from '../data/refresh_aaguids.json';
import { ALG, now } from './env';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * AAGUIDs from src/worker/data/refresh_aaguids.json: providers known to support ES384 or better.
 * Entries that aren't AAGUID strings are ignored.
 */
const REFRESH_AAGUIDS: ReadonlySet<string> = new Set(
  (refreshAaguidsJson as unknown[])
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim().toLowerCase())
    .filter((v) => UUID_RE.test(v)),
);

/**
 * Whether signing in with this passkey should send the user into the refresh flow. ES256 passkeys
 * are always refreshed when the AAGUID list is empty, or when the client asks to ignore the list
 * (`forceRefresh`, for providers testing before they're on it). Otherwise only ES256 passkeys from
 * a listed provider are refreshed; everyone else signs in normally. A passkey whose refresh the user
 * skipped isn't refreshed again until its holddown ends, unless `forceRefresh` is set.
 */
export function needsRefresh(
  passkey: { alg: number; aaguid: string; refresh_snoozed_until: number | null },
  forceRefresh = false,
): boolean {
  if (passkey.alg !== ALG.ES256) return false;
  if (forceRefresh) return true;
  if (passkey.refresh_snoozed_until && passkey.refresh_snoozed_until > now()) return false;
  if (REFRESH_AAGUIDS.size === 0) return true;
  return REFRESH_AAGUIDS.has(passkey.aaguid.toLowerCase());
}
