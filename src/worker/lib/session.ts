import { createMiddleware } from 'hono/factory';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { type AppEnv, type Ctx, isHttps, now, randomId } from './env';

const SESSION_COOKIE = 'sid';
const SESSION_TTL = 24 * 60 * 60_000;

export async function mintSession(c: Ctx, userId: string) {
  const id = randomId(32);
  const t = now();
  await c.env.DB.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(id, userId, t, t + SESSION_TTL)
    .run();
  setCookie(c, SESSION_COOKIE, id, {
    path: '/',
    httpOnly: true,
    secure: isHttps(c),
    sameSite: 'Lax',
    maxAge: SESSION_TTL / 1000,
  });
}

export async function destroySession(c: Ctx) {
  const id = getCookie(c, SESSION_COOKIE);
  if (id) await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(id).run();
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: isHttps(c) });
}

export const requireSession = createMiddleware<AppEnv>(async (c, next) => {
  const id = getCookie(c, SESSION_COOKIE);
  const row = id
    ? await c.env.DB.prepare('SELECT user_id, expires_at FROM sessions WHERE id = ?')
        .bind(id)
        .first<{ user_id: string; expires_at: number }>()
    : null;
  if (!row || row.expires_at < now()) {
    return c.json({ error: 'not_signed_in' }, 401);
  }
  c.set('userId', row.user_id);
  await next();
});
