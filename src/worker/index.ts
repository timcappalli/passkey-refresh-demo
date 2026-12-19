import { Hono } from 'hono';
import { type AppEnv, type Env, now } from './lib/env';
import { ensureAaguidCache } from './lib/aaguid';
import { register } from './routes/register';
import { auth } from './routes/auth';
import { refresh } from './routes/refresh';
import { account } from './routes/account';

const app = new Hono<AppEnv>();

// Populate the AAGUID cache the first time the app runs.
let aaguidChecked = false;
app.use('/api/*', async (c, next) => {
  if (!aaguidChecked) {
    aaguidChecked = true;
    c.executionCtx.waitUntil(
      ensureAaguidCache(c.env).catch((err) => {
        aaguidChecked = false;
        console.error('Initial AAGUID fetch failed', err);
      }),
    );
  }
  await next();
});

app.route('/api/register', register);
app.route('/api/auth', auth);
app.route('/api/refresh', refresh);
app.route('/api', account);

app.notFound((c) => c.json({ error: 'not_found' }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: 'Something went wrong.' }, 500);
});

const MAX_PASSKEY_AGE = 7 * 24 * 60 * 60_000;

/** Daily demo cleanup: drop passkeys older than 7 days and anything left orphaned. */
async function cleanup(env: Env) {
  const t = now();
  const results = await env.DB.batch([
    env.DB.prepare('DELETE FROM passkeys WHERE created_at < ?').bind(t - MAX_PASSKEY_AGE),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ? OR user_id NOT IN (SELECT DISTINCT user_id FROM passkeys)').bind(t),
    env.DB.prepare('DELETE FROM users WHERE id NOT IN (SELECT DISTINCT user_id FROM passkeys)'),
    env.DB.prepare('DELETE FROM ceremonies WHERE expires_at < ?').bind(t),
    env.DB.prepare('DELETE FROM audit_log WHERE created_at < ?').bind(t - MAX_PASSKEY_AGE),
  ]);
  console.log(
    `Cleanup: ${results[0]?.meta.changes ?? 0} passkeys, ${results[2]?.meta.changes ?? 0} users, ` +
      `${results[1]?.meta.changes ?? 0} sessions, ${results[3]?.meta.changes ?? 0} ceremonies removed`,
  );
}

export default {
  fetch: app.fetch,
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(cleanup(env));
  },
} satisfies ExportedHandler<Env>;
