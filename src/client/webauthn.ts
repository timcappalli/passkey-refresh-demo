/**
 * Thin wrappers around SimpleWebAuthn's ceremony helpers that log each
 * navigator.credentials.get() / create() request (and its result) to the console.
 */
import {
  startAuthentication as swaStartAuthentication,
  startRegistration as swaStartRegistration,
} from '@simplewebauthn/browser';

type AuthArgs = Parameters<typeof swaStartAuthentication>[0];
type RegArgs = Parameters<typeof swaStartRegistration>[0];

async function logged<T>(label: string, request: unknown, run: () => Promise<T>): Promise<T> {
  console.log(`[WebAuthn] ${label} request`, request);
  try {
    const response = await run();
    console.log(`[WebAuthn] ${label} response`, response);
    return response;
  } catch (err) {
    console.log(`[WebAuthn] ${label} error`, err);
    throw err;
  }
}

export function startAuthentication(args: AuthArgs) {
  const label = args.useBrowserAutofill ? 'get (conditional)' : 'get';
  return logged(label, args.optionsJSON, () => swaStartAuthentication(args));
}

export function startRegistration(args: RegArgs) {
  return logged('create', args.optionsJSON, () => swaStartRegistration(args));
}
