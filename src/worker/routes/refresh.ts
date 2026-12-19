import { Hono } from 'hono';
import {
  type RegistrationResponseJSON,
  generateRegistrationOptions,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { type AppEnv, REFRESH_ALGS, REFRESH_HOLDDOWN_MS, now, rp } from '../lib/env';
import { consumeCeremony, getCeremony, setCeremonyChallenge } from '../lib/ceremony';
import { mintSession } from '../lib/session';
import { insertPasskeyStmt } from '../lib/passkeys';
import { type PasskeyRow, coseAlg, parseTransports, transportsToHints, withoutAttestation } from '../lib/webauthn';
import type { RefreshPayload } from './auth';

export const refresh = new Hono<AppEnv>();

/**
 * Creation options that overwrite the legacy credential: same user handle, PQC + ES384 algorithms,
 * the account's other passkeys (never the old one) in excludeCredentials, and hints derived from the transports of the passkey just used (plus a
 * cross-platform attachment when those hints target a security key).
 */
refresh.post('/options', async (c) => {
  const ceremony = await getCeremony<RefreshPayload>(c, 'refresh');
  if (!ceremony) return c.json({ error: 'Please sign in again to refresh your passkey.' }, 401);

  const user = await c.env.DB.prepare('SELECT id, name, email FROM users WHERE id = ?')
    .bind(ceremony.payload.userId)
    .first<{ id: string; name: string; email: string }>();
  if (!user) return c.json({ error: 'Account not found.' }, 404);

  // Exclude the account's other passkeys so a different credential manager holding one refuses instead
  // of quietly overwriting it (they share this user handle). Never exclude the old passkey: its
  // credential manager would refuse the request.
  const { results: others } = await c.env.DB.prepare('SELECT id, transports FROM passkeys WHERE user_id = ? AND id != ?')
    .bind(user.id, ceremony.payload.oldCredentialId)
    .all<Pick<PasskeyRow, 'id' | 'transports'>>();

  const { rpID, rpName } = rp(c.env);
  const hints = transportsToHints(ceremony.payload.transports);
  // When targeting a security key, also require a cross-platform authenticator for clients that ignore hints.
  const targetsSecurityKey = hints.includes('security-key') && !hints.includes('client-device');
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userID: isoBase64URL.toBuffer(user.id),
    userName: user.email,
    userDisplayName: user.name,
    attestationType: 'direct',
    supportedAlgorithmIDs: REFRESH_ALGS,
    excludeCredentials: others.map((p) => ({ id: p.id, transports: parseTransports(p) as AuthenticatorTransport[] })),
    authenticatorSelection: {
      residentKey: 'required',
      userVerification: 'required',
      ...(targetsSecurityKey && { authenticatorAttachment: 'cross-platform' }),
    },
  });
  if (hints.length) options.hints = hints;

  await setCeremonyChallenge(c, ceremony.id, options.challenge);
  return c.json(options);
});

refresh.post('/verify', async (c) => {
  const body = await c.req.json<{ response: RegistrationResponseJSON }>();
  const ceremony = await getCeremony<RefreshPayload>(c, 'refresh');
  if (!ceremony?.challenge) return c.json({ error: 'Please sign in again to refresh your passkey.' }, 401);
  const { userId, oldCredentialId } = ceremony.payload;

  const { origins, rpID } = rp(c.env);
  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: withoutAttestation(body.response),
      expectedChallenge: ceremony.challenge,
      expectedOrigin: origins,
      expectedRPID: rpID,
      requireUserVerification: true,
      supportedAlgorithmIDs: REFRESH_ALGS,
    });
  } catch (err) {
    console.error('Refresh verification failed', err);
    return c.json({ error: 'We couldn’t verify your new passkey.' }, 400);
  }
  if (!verification.verified) return c.json({ error: 'We couldn’t verify your new passkey.' }, 400);

  const newId = verification.registrationInfo.credential.id;
  const alg = coseAlg(verification.registrationInfo.credential.publicKey);
  if (!REFRESH_ALGS.includes(alg as (typeof REFRESH_ALGS)[number])) {
    return c.json({ error: 'Your passkey provider returned an unsupported algorithm.' }, 400);
  }

  // Ceremony is single-use once it succeeds.
  await consumeCeremony(c, 'refresh');

  // Save the new passkey, delete the old one, and record the replacement, all in one transaction.
  const stmts = [await insertPasskeyStmt(c.env, userId, verification.registrationInfo)];
  if (newId !== oldCredentialId) {
    stmts.push(
      c.env.DB.prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?').bind(oldCredentialId, userId),
      c.env.DB.prepare(
        `INSERT INTO audit_log (user_id, event, credential_id, detail, created_at) VALUES (?, 'passkey_replaced', ?, ?, ?)`,
      ).bind(userId, oldCredentialId, JSON.stringify({ replacedBy: newId }), now()),
    );
  }
  await c.env.DB.batch(stmts);

  // The user already signed in with the old passkey at the start of the refresh: no second sign-in.
  await mintSession(c, userId);
  return c.json({ next: 'account' });
});

/**
 * "Not now": the user tried the refresh at least once (options were issued for this ceremony) and
 * it didn't work. Sign them in and hold the refresh off for this passkey for REFRESH_HOLDDOWN_MS,
 * so it doesn't come up on every sign-in.
 */
refresh.post('/skip', async (c) => {
  const ceremony = await getCeremony<RefreshPayload>(c, 'refresh');
  if (!ceremony) return c.json({ error: 'Please sign in again.' }, 401);
  if (!ceremony.challenge) return c.json({ error: 'Please try refreshing your passkey first.' }, 409);
  const { userId, oldCredentialId } = ceremony.payload;

  await consumeCeremony(c, 'refresh');
  await c.env.DB.prepare('UPDATE passkeys SET refresh_snoozed_until = ? WHERE id = ? AND user_id = ?')
    .bind(now() + REFRESH_HOLDDOWN_MS, oldCredentialId, userId)
    .run();

  await mintSession(c, userId);
  return c.json({ next: 'account' });
});
