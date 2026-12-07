import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { type Ctx, isHttps, now, randomId } from './env';

export type CeremonyKind = 'register' | 'auth' | 'refresh' | 'test' | 'postcreate';

export type Ceremony<P = Record<string, unknown>> = {
  id: string;
  kind: CeremonyKind;
  challenge: string | null;
  user_id: string | null;
  payload: P;
  expires_at: number;
};

const cookieName = (kind: CeremonyKind) => `cer_${kind}`;

const TTL: Record<CeremonyKind, number> = {
  register: 5 * 60_000,
  auth: 10 * 60_000, // conditional UI requests can sit for a while
  refresh: 10 * 60_000,
  test: 5 * 60_000,
  postcreate: 10 * 60_000,
};

/** Start (or replace) a ceremony of the given kind and bind it to this browser with a cookie. */
export async function startCeremony<P>(
  c: Ctx,
  kind: CeremonyKind,
  data: { challenge?: string; userId?: string | null; payload?: P },
): Promise<string> {
  const previous = getCookie(c, cookieName(kind));
  const id = randomId();
  const stmts = [
    c.env.DB.prepare(
      'INSERT INTO ceremonies (id, kind, challenge, user_id, payload, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(id, kind, data.challenge ?? null, data.userId ?? null, JSON.stringify(data.payload ?? {}), now() + TTL[kind]),
  ];
  if (previous) stmts.push(c.env.DB.prepare('DELETE FROM ceremonies WHERE id = ?').bind(previous));
  await c.env.DB.batch(stmts);
  setCookie(c, cookieName(kind), id, {
    path: '/api',
    httpOnly: true,
    secure: isHttps(c),
    sameSite: 'Lax',
    maxAge: TTL[kind] / 1000,
  });
  return id;
}

/** Read the active ceremony of this kind (without consuming it). */
export async function getCeremony<P>(c: Ctx, kind: CeremonyKind): Promise<Ceremony<P> | null> {
  const id = getCookie(c, cookieName(kind));
  if (!id) return null;
  const row = await c.env.DB.prepare('SELECT * FROM ceremonies WHERE id = ? AND kind = ?')
    .bind(id, kind)
    .first<Omit<Ceremony<P>, 'payload'> & { payload: string }>();
  if (!row || row.expires_at < now()) return null;
  return { ...row, payload: JSON.parse(row.payload) as P };
}

export async function setCeremonyChallenge(c: Ctx, id: string, challenge: string) {
  await c.env.DB.prepare('UPDATE ceremonies SET challenge = ? WHERE id = ?').bind(challenge, id).run();
}

/** Read and delete the ceremony: challenges are single use. */
export async function consumeCeremony<P>(c: Ctx, kind: CeremonyKind): Promise<Ceremony<P> | null> {
  const ceremony = await getCeremony<P>(c, kind);
  const id = getCookie(c, cookieName(kind));
  if (id) await c.env.DB.prepare('DELETE FROM ceremonies WHERE id = ?').bind(id).run();
  deleteCookie(c, cookieName(kind), { path: '/api', secure: isHttps(c) });
  return ceremony;
}
