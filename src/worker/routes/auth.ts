import { Hono } from 'hono';
import {
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  generateAuthenticationOptions,
} from '@simplewebauthn/server';
import { type AppEnv, now, rp } from '../lib/env';
import { consumeCeremony, getCeremony, startCeremony } from '../lib/ceremony';
import { providerNameFor } from '../lib/aaguid';
import { needsRefresh } from '../lib/refresh-policy';
import { mintSession } from '../lib/session';
import { type PasskeyRow, getPasskey, parseTransports, verifyAssertion } from '../lib/webauthn';
import type { PostCreatePayload } from './register';

export type RefreshPayload = { userId: string; oldCredentialId: string; transports: string[] };

export const auth = new Hono<AppEnv>();

/**
 * Request options. With no email these are discoverable-credential options (autofill and the
 * button). With an email (prefilled after account creation), the user's passkeys go in
 * `allowCredentials` so the browser can go straight to the right credential.
 */
auth.post('/options', async (c) => {
  const body = await c.req.json<{ email?: string }>().catch(() => ({}) as { email?: string });
  const email = body.email?.trim().toLowerCase();

  let allowCredentials: { id: string; transports: AuthenticatorTransport[] }[] | undefined;
  if (email) {
    const { results } = await c.env.DB.prepare(
      `SELECT p.id, p.transports FROM passkeys p JOIN users u ON u.id = p.user_id
       WHERE u.email = ? ORDER BY p.created_at DESC`,
    )
      .bind(email)
      .all<Pick<PasskeyRow, 'id' | 'transports'>>();
    // Unknown email: fall back to discoverable options rather than an empty allowlist.
    if (results.length) {
      allowCredentials = results.map((p) => ({ id: p.id, transports: parseTransports(p) as AuthenticatorTransport[] }));
    }
  }

  const options = await generateAuthenticationOptions({
    rpID: rp(c.env).rpID,
    allowCredentials,
    userVerification: 'required',
    timeout: 5 * 60_000,
  });
  await startCeremony(c, 'auth', { challenge: options.challenge });
  return c.json(options);
});

auth.post('/verify', async (c) => {
  const { response, postCreate, forceRefresh } = await c.req.json<{
    response: AuthenticationResponseJSON;
    postCreate?: boolean;
    forceRefresh?: boolean;
  }>();
  const ceremony = await consumeCeremony(c, 'auth');
  if (!ceremony?.challenge) return c.json({ error: 'This sign-in attempt expired. Please try again.' }, 400);

  const passkey = await getPasskey(c.env, response.id);
  if (!passkey) {
    // The audit log tells a passkey replaced by a refresh apart from one we've never seen.
    const replaced = await c.env.DB.prepare(
      `SELECT 1 FROM audit_log WHERE credential_id = ? AND event = 'passkey_replaced' LIMIT 1`,
    )
      .bind(response.id)
      .first();
    // The client signals this credential as unknown so the provider can remove it.
    return c.json(
      {
        error: replaced
          ? 'That passkey was replaced. Use your new passkey instead.'
          : 'We don’t recognize that passkey.',
        unknownCredential: true,
        credentialId: response.id,
        rpId: rp(c.env).rpID,
      },
      401,
    );
  }
  if (response.response.userHandle && response.response.userHandle !== passkey.user_id) {
    return c.json({ error: 'That passkey doesn’t belong to this account.' }, 401);
  }

  let verification;
  try {
    verification = await verifyAssertion(c.env, response, ceremony.challenge, passkey);
  } catch (err) {
    console.error('Authentication verification failed', err);
    return c.json({ error: 'We couldn’t verify that passkey.' }, 400);
  }
  if (!verification.verified) return c.json({ error: 'We couldn’t verify that passkey.' }, 400);

  await c.env.DB.prepare('UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?')
    .bind(verification.authenticationInfo.newCounter, now(), passkey.id)
    .run();

  // The test sign-in right after account creation skips the refresh, but only when this browser
  // just created this exact credential. Signing in from the main page always gets the refresh.
  let justCreated = false;
  if (postCreate) {
    const pc = await getCeremony<PostCreatePayload>(c, 'postcreate');
    justCreated = pc?.payload.credentialId === passkey.id;
    if (justCreated) await consumeCeremony(c, 'postcreate');
  }

  if (needsRefresh(passkey, forceRefresh === true) && !justCreated) {
    // Legacy algorithm (and, if the AAGUID list is set and not overridden, a provider on it): no session yet. Hand the user to the "Refresh your passkey" interstitial.
    await startCeremony<RefreshPayload>(c, 'refresh', {
      userId: passkey.user_id,
      payload: { userId: passkey.user_id, oldCredentialId: passkey.id, transports: parseTransports(passkey) },
    });
    return c.json({
      next: 'refresh',
      // Lets the refresh screen tell the user what to expect on the next prompt.
      refresh: { transports: parseTransports(passkey), providerName: await providerNameFor(c.env, passkey.aaguid) },
    });
  }

  await mintSession(c, passkey.user_id);
  return c.json({ next: 'account' });
});
