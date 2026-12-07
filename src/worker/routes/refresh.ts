import { Hono } from 'hono';
import {
  type RegistrationResponseJSON,
  generateRegistrationOptions,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { type AppEnv, REFRESH_ALGS, rp } from '../lib/env';
import { consumeCeremony, getCeremony, setCeremonyChallenge } from '../lib/ceremony';
import { mintSession } from '../lib/session';
import { insertPasskeyStmt } from '../lib/passkeys';
import { coseAlg, transportsToHints, withoutAttestation } from '../lib/webauthn';
import type { RefreshPayload } from './auth';

export const refresh = new Hono<AppEnv>();

/**
 * Creation options that overwrite the legacy credential: same user handle, PQC + ES384 algorithms,
 * no excludeCredentials, and hints derived from the transports of the passkey just used.
 */
refresh.post('/options', async (c) => {
  const ceremony = await getCeremony<RefreshPayload>(c, 'refresh');
  if (!ceremony) return c.json({ error: 'Please sign in again to refresh your passkey.' }, 401);

  const user = await c.env.DB.prepare('SELECT id, name, email FROM users WHERE id = ?')
    .bind(ceremony.payload.userId)
    .first<{ id: string; name: string; email: string }>();
  if (!user) return c.json({ error: 'Account not found.' }, 404);

  const { rpID, rpName } = rp(c.env);
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userID: isoBase64URL.toBuffer(user.id),
    userName: user.email,
    userDisplayName: user.name,
    attestationType: 'direct',
    supportedAlgorithmIDs: REFRESH_ALGS,
    excludeCredentials: [],
    authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
  });
  const hints = transportsToHints(ceremony.payload.transports);
  if (hints.length) options.hints = hints;

  await setCeremonyChallenge(c, ceremony.id, options.challenge);
  return c.json(options);
});

refresh.post('/verify', async (c) => {
  const body = await c.req.json<{ response: RegistrationResponseJSON; noTestAfterCreate?: boolean }>();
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
      requireUserVerification: false,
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

  const stmts = [await insertPasskeyStmt(c.env, userId, verification.registrationInfo)];
  if (newId !== oldCredentialId) {
    stmts.push(
      c.env.DB.prepare(`UPDATE passkeys SET status = 'disabled', replaced_by = ? WHERE id = ? AND user_id = ?`).bind(
        newId,
        oldCredentialId,
        userId,
      ),
    );
  }
  await c.env.DB.batch(stmts);

  if (body.noTestAfterCreate) {
    await mintSession(c, userId);
    return c.json({ next: 'account' });
  }
  // The browser already knows who this is: return the email so the sign-in step can be prefilled
  // and use an allowlist instead of the account picker.
  const user = await c.env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first<{ email: string }>();
  return c.json({ next: 'signin', email: user?.email });
});
