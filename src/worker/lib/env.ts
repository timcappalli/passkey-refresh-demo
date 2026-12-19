import type { Context } from 'hono';

export type Env = {
  DB: D1Database;
  ASSETS: Fetcher;
  RP_ID: string;
  RP_NAME: string;
  /** Comma-separated list of allowed origins. */
  ORIGIN: string;
};

export type AppEnv = {
  Bindings: Env;
  Variables: { userId: string };
};

export type Ctx = Context<AppEnv>;

export const now = () => Date.now();

export function rp(env: Env) {
  return {
    rpID: env.RP_ID,
    rpName: env.RP_NAME,
    origins: env.ORIGIN.split(',').map((o) => o.trim()).filter(Boolean),
  };
}

/** COSE algorithm identifiers used by this demo. */
export const ALG = {
  ES256: -7,
  ES384: -35,
  ML_DSA_44: -48,
  ML_DSA_65: -49,
  ML_DSA_87: -50,
} as const;

/** Algorithms offered when creating an account (legacy). */
export const LEGACY_ALGS = [ALG.ES256];

/** Algorithms offered during a passkey refresh, in preference order. */
export const REFRESH_ALGS = [ALG.ML_DSA_87, ALG.ML_DSA_65, ALG.ML_DSA_44, ALG.ES384];

/** How long a skipped refresh stays hidden for that passkey before it's offered again. */
export const REFRESH_HOLDDOWN_MS = 7 * 24 * 60 * 60_000;

export const ALG_NAMES: Record<number, string> = {
  [-7]: 'ES256',
  [-35]: 'ES384',
  [-36]: 'ES512',
  [-8]: 'EdDSA',
  [-257]: 'RS256',
  [-48]: 'ML-DSA-44',
  [-49]: 'ML-DSA-65',
  [-50]: 'ML-DSA-87',
};

export function randomId(bytes = 24): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...buf)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Only mark cookies Secure on https (Safari drops Secure cookies on http://localhost). */
export const isHttps = (c: Ctx) => new URL(c.req.url).protocol === 'https:';
