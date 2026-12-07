import {
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type PublicKeyCredentialHint,
  type RegistrationResponseJSON,
  type VerifiedAuthenticationResponse,
  PQCNotSupportedError,
  SettingsService,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import {
  cose,
  decodeAttestationObject,
  decodeCredentialPublicKey,
  isoBase64URL,
  isoCBOR,
} from '@simplewebauthn/server/helpers';
import { type Env, rp } from './env';
import { verifyMLDSAAuthentication } from './mldsa';

/**
 * Workers' WebCrypto doesn't implement ML-DSA yet, so SimpleWebAuthn would refuse ML-DSA passkeys
 * at registration. We verify ML-DSA assertions ourselves with @noble/post-quantum (see
 * `verifyAssertion`), so report PQC as supported. Attestation statements are dropped before
 * registration verification (see `withoutAttestation`), so no ML-DSA attestation signature needs
 * WebCrypto. If the runtime gains native ML-DSA support, the native check passes and SimpleWebAuthn
 * verifies everything itself.
 */
if (!SettingsService.runtimeSupportsPQC()) {
  SettingsService.runtimeSupportsPQC = () => true;
}

/**
 * Registrations request `attestation: 'direct'` only so that browsers keep the real AAGUID: with
 * `'none'`, browsers replace the AAGUID of security keys with all zeros. The AAGUID is used only to
 * name the passkey provider, so the attestation statement itself isn't verified. Rewriting it to the
 * `none` format before verification keeps the authenticator data (and AAGUID) intact and avoids
 * verifying attestation formats or signature algorithms that this runtime may not support.
 */
export function withoutAttestation(response: RegistrationResponseJSON): RegistrationResponseJSON {
  const attestationObject = decodeAttestationObject(isoBase64URL.toBuffer(response.response.attestationObject));
  if (attestationObject.get('fmt') === 'none') return response;
  const stripped = new Map<string, unknown>([
    ['fmt', 'none'],
    ['attStmt', new Map()],
    ['authData', attestationObject.get('authData')],
  ]);
  return {
    ...response,
    response: {
      ...response.response,
      attestationObject: isoBase64URL.fromBuffer(isoCBOR.encode(stripped as Parameters<typeof isoCBOR.encode>[0])),
    },
  };
}

export type PasskeyRow = {
  id: string;
  user_id: string;
  public_key: ArrayBuffer | number[];
  alg: number;
  counter: number;
  transports: string;
  aaguid: string;
  backed_up: number;
  status: 'enabled' | 'disabled';
  replaced_by: string | null;
  created_at: number;
  last_used_at: number | null;
};

export function publicKeyBytes(row: PasskeyRow): Uint8Array<ArrayBuffer> {
  return row.public_key instanceof ArrayBuffer ? new Uint8Array(row.public_key) : Uint8Array.from(row.public_key);
}

export function parseTransports(row: Pick<PasskeyRow, 'transports'>): string[] {
  try {
    const t = JSON.parse(row.transports);
    return Array.isArray(t) ? t : [];
  } catch {
    return [];
  }
}

export async function getPasskey(env: Env, id: string): Promise<PasskeyRow | null> {
  return env.DB.prepare('SELECT * FROM passkeys WHERE id = ?').bind(id).first<PasskeyRow>();
}

/** Read the COSE `alg` out of a credential public key. */
export function coseAlg(publicKey: Uint8Array<ArrayBuffer>): number {
  const alg = decodeCredentialPublicKey(publicKey).get(cose.COSEKEYS.alg);
  if (typeof alg !== 'number') throw new Error('Credential public key has no alg');
  return alg;
}

/**
 * Verify an assertion against a stored passkey. Falls back to a pure-JS ML-DSA verifier when the
 * runtime's WebCrypto doesn't support ML-DSA.
 */
export async function verifyAssertion(
  env: Env,
  response: AuthenticationResponseJSON,
  expectedChallenge: string,
  passkey: PasskeyRow,
): Promise<VerifiedAuthenticationResponse> {
  const { rpID, origins } = rp(env);
  const credential = {
    id: passkey.id,
    publicKey: publicKeyBytes(passkey),
    counter: passkey.counter,
    transports: parseTransports(passkey) as AuthenticatorTransport[],
  };
  try {
    return await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: origins,
      expectedRPID: rpID,
      credential,
      requireUserVerification: false,
    });
  } catch (err) {
    if (!(err instanceof PQCNotSupportedError)) throw err;
    console.log(`WebCrypto lacks ML-DSA; verifying alg ${passkey.alg} with @noble/post-quantum`);
    return verifyMLDSAAuthentication({ response, expectedChallenge, expectedOrigin: origins, expectedRPID: rpID, credential });
  }
}

/** Map the transports of the credential used to sign in onto WebAuthn `hints`. */
export function transportsToHints(transports: string[]): PublicKeyCredentialHint[] {
  const hints: PublicKeyCredentialHint[] = [];
  for (const t of transports) {
    const hint: PublicKeyCredentialHint | undefined =
      t === 'internal'
        ? 'client-device'
        : t === 'hybrid'
          ? 'hybrid'
          : ['usb', 'nfc', 'ble', 'smart-card'].includes(t)
            ? 'security-key'
            : undefined;
    if (hint && !hints.includes(hint)) hints.push(hint);
  }
  return hints;
}
