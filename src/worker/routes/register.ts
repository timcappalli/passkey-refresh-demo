import { Hono } from 'hono';
import {
  type RegistrationResponseJSON,
  generateRegistrationOptions,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { type AppEnv, LEGACY_ALGS, now, randomId, rp } from '../lib/env';
import { consumeCeremony, startCeremony } from '../lib/ceremony';
import { mintSession } from '../lib/session';
import { insertPasskeyStmt } from '../lib/passkeys';
import { withoutAttestation } from '../lib/webauthn';

type RegisterPayload = { userId: string; name: string; email: string };
export type PostCreatePayload = { credentialId: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const register = new Hono<AppEnv>();

/** Create-account step 1: ES256-only creation options for a brand-new user handle. */
register.post('/options', async (c) => {
  const body = await c.req.json<{ name?: string; email?: string }>().catch(() => ({}) as { name?: string; email?: string });
  const name = body.name?.trim() ?? '';
  const email = body.email?.trim().toLowerCase() ?? '';
  if (!name || name.length > 100) return c.json({ error: 'Please enter your name.' }, 400);
  if (!EMAIL_RE.test(email) || email.length > 200) return c.json({ error: 'Please enter a valid email address.' }, 400);

  const existing = await c.env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first();
  if (existing) return c.json({ error: 'An account with that email already exists. Try signing in.' }, 409);

  const userId = randomId(32);
  const { rpID, rpName } = rp(c.env);
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userID: isoBase64URL.toBuffer(userId),
    userName: email,
    userDisplayName: name,
    attestationType: 'direct',
    supportedAlgorithmIDs: LEGACY_ALGS,
    authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
  });

  await startCeremony<RegisterPayload>(c, 'register', {
    challenge: options.challenge,
    userId,
    payload: { userId, name, email },
  });
  return c.json(options);
});

/** Create-account step 2: verify, then persist the user and their first passkey. */
register.post('/verify', async (c) => {
  const body = await c.req.json<{ response: RegistrationResponseJSON; noTestAfterCreate?: boolean }>();
  const ceremony = await consumeCeremony<RegisterPayload>(c, 'register');
  if (!ceremony?.challenge) return c.json({ error: 'This sign-up attempt expired. Please try again.' }, 400);
  const { userId, name, email } = ceremony.payload;

  const { origins, rpID } = rp(c.env);
  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: withoutAttestation(body.response),
      expectedChallenge: ceremony.challenge,
      expectedOrigin: origins,
      expectedRPID: rpID,
      requireUserVerification: false,
      supportedAlgorithmIDs: LEGACY_ALGS,
    });
  } catch (err) {
    console.error('Registration verification failed', err);
    return c.json({ error: 'We couldn’t verify that passkey.' }, 400);
  }
  if (!verification.verified) return c.json({ error: 'We couldn’t verify that passkey.' }, 400);

  const existing = await c.env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first();
  if (existing) return c.json({ error: 'An account with that email already exists.' }, 409);

  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO users (id, name, email, created_at) VALUES (?, ?, ?, ?)').bind(userId, name, email, now()),
    await insertPasskeyStmt(c.env, userId, verification.registrationInfo),
  ]);

  if (body.noTestAfterCreate) {
    await mintSession(c, userId);
    return c.json({ next: 'account' });
  }
  // Remember the new credential for this browser so the test sign-in that follows doesn't
  // immediately send the user into the refresh flow. A sign-in from the main page still does.
  await startCeremony<PostCreatePayload>(c, 'postcreate', {
    userId,
    payload: { credentialId: verification.registrationInfo.credential.id },
  });
  // Return the email so the sign-in step can be prefilled and use an allowlist instead of the
  // account picker.
  return c.json({ next: 'signin', email });
});
