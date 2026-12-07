/**
 * Fallback verifier for ML-DSA assertions.
 *
 * SimpleWebAuthn verifies ML-DSA signatures with WebCrypto, which throws `PQCNotSupportedError`
 * when the runtime doesn't implement ML-DSA. In that case we perform the same assertion checks here
 * and verify the signature with @noble/post-quantum.
 */
import { ml_dsa44, ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  cose,
  decodeClientDataJSON,
  decodeCredentialPublicKey,
  isoBase64URL,
  isoUint8Array,
  parseAuthenticatorData,
} from '@simplewebauthn/server/helpers';
import type { AuthenticationResponseJSON, VerifiedAuthenticationResponse } from '@simplewebauthn/server';
import { ALG } from './env';

const VERIFIERS: Record<number, typeof ml_dsa44> = {
  [ALG.ML_DSA_44]: ml_dsa44,
  [ALG.ML_DSA_65]: ml_dsa65,
  [ALG.ML_DSA_87]: ml_dsa87,
};

export async function verifyMLDSAAuthentication(opts: {
  response: AuthenticationResponseJSON;
  expectedChallenge: string;
  expectedOrigin: string[];
  expectedRPID: string;
  credential: { id: string; publicKey: Uint8Array<ArrayBuffer>; counter: number };
}): Promise<VerifiedAuthenticationResponse> {
  const { response, expectedChallenge, expectedOrigin, expectedRPID, credential } = opts;

  if (response.id !== credential.id) throw new Error('Credential ID mismatch');

  const clientDataJSON = isoBase64URL.toBuffer(response.response.clientDataJSON);
  const clientData = decodeClientDataJSON(response.response.clientDataJSON);
  if (clientData.type !== 'webauthn.get') throw new Error(`Unexpected clientData type ${clientData.type}`);
  if (clientData.challenge !== expectedChallenge) throw new Error('Unexpected challenge');
  if (!expectedOrigin.includes(clientData.origin)) throw new Error(`Unexpected origin ${clientData.origin}`);

  const authData = isoBase64URL.toBuffer(response.response.authenticatorData);
  const parsed = parseAuthenticatorData(authData);
  const expectedRpIdHash = sha256(new TextEncoder().encode(expectedRPID));
  if (!isoUint8Array.areEqual(parsed.rpIdHash, expectedRpIdHash)) throw new Error('Unexpected RP ID hash');
  if (!parsed.flags.up) throw new Error('User not present');

  const cosePublicKey = decodeCredentialPublicKey(credential.publicKey);
  if (!cose.isCOSEPublicKeyAKP(cosePublicKey)) throw new Error('Not an ML-DSA (AKP) public key');
  const alg = cosePublicKey.get(cose.COSEKEYS.alg);
  const pub = cosePublicKey.get(cose.COSEKEYS.pub);
  const verifier = alg !== undefined ? VERIFIERS[alg] : undefined;
  if (!verifier || !pub) throw new Error('Unsupported ML-DSA public key');

  const signed = isoUint8Array.concat([authData, sha256(clientDataJSON)]);
  const signature = isoBase64URL.toBuffer(response.response.signature);
  const verified = verifier.verify(signature, signed, pub);

  const newCounter = parsed.counter;
  if ((newCounter > 0 || credential.counter > 0) && newCounter <= credential.counter) {
    throw new Error('Signature counter did not increase');
  }

  return {
    verified,
    authenticationInfo: {
      credentialID: credential.id,
      newCounter,
      userVerified: parsed.flags.uv,
      credentialDeviceType: parsed.flags.be ? 'multiDevice' : 'singleDevice',
      credentialBackedUp: parsed.flags.bs,
      origin: clientData.origin,
      rpID: expectedRPID,
    },
  };
}
