import { Hono } from 'hono';
import { type AuthenticationResponseJSON, generateAuthenticationOptions } from '@simplewebauthn/server';
import { ALG_NAMES, type AppEnv, now, rp } from '../lib/env';
import { consumeCeremony, startCeremony } from '../lib/ceremony';
import { destroySession, requireSession } from '../lib/session';
import { type PasskeyRow, getPasskey, parseTransports, verifyAssertion } from '../lib/webauthn';
import { UNKNOWN_PROVIDER_NAME, ZERO_AAGUID, customAaguid } from '../lib/aaguid';

export const account = new Hono<AppEnv>();

account.use('*', requireSession);

account.get('/me', async (c) => {
  const userId = c.get('userId');
  const [user, passkeys] = await Promise.all([
    c.env.DB.prepare('SELECT id, name, email, created_at FROM users WHERE id = ?')
      .bind(userId)
      .first<{ id: string; name: string; email: string; created_at: number }>(),
    c.env.DB.prepare(
      `SELECT p.*, a.name AS provider_name, a.icon_light, a.icon_dark
       FROM passkeys p LEFT JOIN aaguids a ON a.aaguid = p.aaguid
       WHERE p.user_id = ?
       ORDER BY (p.status = 'enabled') DESC, p.created_at DESC`,
    )
      .bind(userId)
      .all<PasskeyRow & { provider_name: string | null; icon_light: string | null; icon_dark: string | null }>(),
  ]);
  if (!user) return c.json({ error: 'not_signed_in' }, 401);

  return c.json({
    rpId: rp(c.env).rpID,
    user: { id: user.id, name: user.name, email: user.email, createdAt: user.created_at },
    passkeys: passkeys.results.map((p) => {
      // The community list wins; fall back to the custom list for AAGUIDs it doesn't have.
      const custom = p.provider_name ? undefined : customAaguid(p.aaguid);
      const providerName = p.provider_name ?? custom?.name ?? null;
      return {
        id: p.id,
        providerName: providerName ?? UNKNOWN_PROVIDER_NAME,
        iconLight: custom ? (custom.icon_light ?? null) : p.icon_light,
        iconDark: custom ? (custom.icon_dark ?? null) : p.icon_dark,
        aaguid: p.aaguid,
        unknownProvider: p.aaguid === ZERO_AAGUID || !providerName,
        alg: p.alg,
        algName: ALG_NAMES[p.alg] ?? `COSE ${p.alg}`,
        synced: p.backed_up === 1,
        status: p.status,
        transports: parseTransports(p),
        createdAt: p.created_at,
        lastUsedAt: p.last_used_at,
      };
    }),
  });
});

account.delete('/passkeys/:id', async (c) => {
  const userId = c.get('userId');
  const id = c.req.param('id');
  const passkey = await getPasskey(c.env, id);
  if (!passkey || passkey.user_id !== userId) return c.json({ error: 'Passkey not found.' }, 404);

  if (passkey.status === 'enabled') {
    const { n } = (await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ? AND status = 'enabled'`,
    )
      .bind(userId)
      .first<{ n: number }>())!;
    if (n <= 1) return c.json({ error: 'You can’t delete your only passkey.' }, 409);
  }

  await c.env.DB.prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?').bind(id, userId).run();
  return c.json({ deleted: id, rpId: rp(c.env).rpID });
});

/** Per-passkey test: request options whose allowCredentials contains only this credential. */
account.post('/test/options', async (c) => {
  const userId = c.get('userId');
  const { credentialId } = await c.req.json<{ credentialId: string }>();
  const passkey = await getPasskey(c.env, credentialId);
  if (!passkey || passkey.user_id !== userId) return c.json({ error: 'Passkey not found.' }, 404);

  const options = await generateAuthenticationOptions({
    rpID: rp(c.env).rpID,
    userVerification: 'preferred',
    allowCredentials: [{ id: passkey.id, transports: parseTransports(passkey) as never }],
  });
  await startCeremony(c, 'test', { challenge: options.challenge, userId, payload: { credentialId } });
  return c.json(options);
});

account.post('/test/verify', async (c) => {
  const userId = c.get('userId');
  const { response } = await c.req.json<{ response: AuthenticationResponseJSON }>();
  const ceremony = await consumeCeremony<{ credentialId: string }>(c, 'test');
  if (!ceremony?.challenge || ceremony.user_id !== userId) return c.json({ ok: false, error: 'Test expired.' }, 400);
  if (response.id !== ceremony.payload.credentialId) return c.json({ ok: false, error: 'A different passkey was used.' });

  const passkey = await getPasskey(c.env, response.id);
  if (!passkey || passkey.user_id !== userId) return c.json({ ok: false, error: 'Passkey not found.' });

  try {
    const verification = await verifyAssertion(c.env, response, ceremony.challenge, passkey);
    if (!verification.verified) return c.json({ ok: false, error: 'Signature did not verify.' });
    await c.env.DB.prepare('UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?')
      .bind(verification.authenticationInfo.newCounter, now(), passkey.id)
      .run();
    return c.json({ ok: true });
  } catch (err) {
    console.error('Passkey test failed', err);
    return c.json({ ok: false, error: 'Verification failed.' });
  }
});

account.post('/logout', async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});
