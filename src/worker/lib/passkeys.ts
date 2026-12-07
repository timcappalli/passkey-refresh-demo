import type { VerifiedRegistrationResponse } from '@simplewebauthn/server';
import { type Env, now } from './env';
import { resolveAaguid } from './aaguid';
import { coseAlg } from './webauthn';

type RegistrationInfo = Extract<VerifiedRegistrationResponse, { verified: true }>['registrationInfo'];

/** Build the INSERT for a newly registered passkey (resolves the AAGUID first). */
export async function insertPasskeyStmt(env: Env, userId: string, info: RegistrationInfo) {
  const { credential, credentialBackedUp, aaguid } = info;
  const resolvedAaguid = await resolveAaguid(env, aaguid);
  return env.DB.prepare(
    `INSERT INTO passkeys (id, user_id, public_key, alg, counter, transports, aaguid, backed_up, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'enabled', ?)
     ON CONFLICT(id) DO UPDATE SET
       public_key = excluded.public_key, alg = excluded.alg, counter = excluded.counter,
       transports = excluded.transports, aaguid = excluded.aaguid, backed_up = excluded.backed_up,
       status = 'enabled', replaced_by = NULL, created_at = excluded.created_at, last_used_at = NULL`,
  ).bind(
    credential.id,
    userId,
    credential.publicKey,
    coseAlg(credential.publicKey),
    credential.counter,
    JSON.stringify(credential.transports ?? []),
    resolvedAaguid,
    credentialBackedUp ? 1 : 0,
    now(),
  );
}
