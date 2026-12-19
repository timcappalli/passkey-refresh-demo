import {
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  WebAuthnAbortService,
  WebAuthnError,
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  sendSignal,
} from '@simplewebauthn/browser';
import { ApiError, REFRESHED_KEY, alwaysRefreshEs256, api, noTestAfterCreate } from './api';
import { passkeyIcon, refreshIcon, refreshOffIcon } from './icons';
import { startAuthentication, startRegistration } from './webauthn';

type RefreshInfo = { transports: string[]; providerName: string | null };
type Next = { next: 'account' | 'signin' | 'refresh'; email?: string; refresh?: RefreshInfo };
type SignInMode = 'default' | 'created';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const views = { signin: $('view-signin'), refresh: $('view-refresh') };
const signinTitle = $('signin-title');
const signinLede = $('signin-lede');
const signinNotice = $('signin-notice');
const signinButton = $<HTMLButtonElement>('signin-button');
const signinEmail = $<HTMLInputElement>('signin-email');
const createPanel = $('create-panel');
const authGrid = $('auth-grid');
const home = $('home');
const homeMain = $('home-main');
const homeAuth = $('home-auth');
const headerUser = $<HTMLAnchorElement>('header-user');
const startOver = $<HTMLButtonElement>('start-over');
const createNotice = $('create-notice');
const createButton = $<HTMLButtonElement>('create-button');
const refreshNotice = $('refresh-notice');
const refreshInstruction = $('refresh-instruction');
const refreshStart = $<HTMLButtonElement>('refresh-start');
const refreshSkipRow = $('refresh-skip-row');
const refreshSkip = $<HTMLButtonElement>('refresh-skip');
const toggle = $<HTMLButtonElement>('always-refresh-toggle');

document.querySelectorAll<HTMLElement>('[data-icon="passkey"]').forEach((el) => (el.outerHTML = passkeyIcon));
document.querySelectorAll<HTMLElement>('[data-icon="refresh"]').forEach((el) => (el.innerHTML = refreshIcon));

// ---------- helpers ----------

function showNotice(el: HTMLElement, message: string, kind: 'error' | 'ok' = 'error') {
  el.textContent = message;
  el.className = `notice notice--${kind}`;
  el.hidden = false;
}

function hideNotice(el: HTMLElement) {
  el.hidden = true;
  el.textContent = '';
}

function busy(button: HTMLButtonElement, on: boolean) {
  button.disabled = on;
  button.setAttribute('aria-busy', String(on));
}

function isCancel(err: unknown) {
  const name = (err as Error)?.name;
  return name === 'AbortError' || name === 'NotAllowedError' || (err instanceof WebAuthnError && err.code === 'ERROR_CEREMONY_ABORTED');
}

function friendlyError(err: unknown, fallback: string) {
  if (err instanceof ApiError) return err.message;
  if (err instanceof WebAuthnError && err.code === 'ERROR_AUTHENTICATOR_NO_SUPPORTED_PUBKEYCREDPARAMS_ALG') {
    return 'Your passkey provider doesn’t support the required algorithm yet.';
  }
  if ((err as Error)?.name === 'NotAllowedError') return 'The request was cancelled or timed out.';
  return fallback;
}

// ---------- views ----------

function showView(name: keyof typeof views) {
  for (const [key, el] of Object.entries(views)) el.hidden = key !== name;
}

/** Email the sign-in step is locked to (after account creation), used to build an allowlist. */
let knownEmail: string | null = null;
/** Which sign-in screen is showing. Only the post-create test sign-in skips the passkey refresh. */
let signInMode: SignInMode = 'default';

function showSignIn(mode: SignInMode, email?: string) {
  WebAuthnAbortService.cancelCeremony();
  signInMode = mode;
  knownEmail = mode !== 'default' && email ? email : null;
  signinEmail.value = knownEmail ?? '';
  signinEmail.readOnly = !!knownEmail;
  // A prefilled username uses an allowlist via the button; passkey autofill only for an empty field.
  signinEmail.autocomplete = knownEmail ? 'username' : 'username webauthn';
  showView('signin');
  hideNotice(signinNotice);
  // The home page sits beside sign in and create account. After creating an account, it gives way
  // to a single, centered sign-in panel.
  const focused = mode !== 'default';
  homeMain.hidden = focused;
  homeAuth.hidden = false;
  home.classList.toggle('is-full', focused);
  createPanel.hidden = focused;
  authGrid.classList.toggle('single', focused);
  authGrid.classList.toggle('stacked', !focused);
  startOver.hidden = !focused;

  if (mode === 'created') {
    signinTitle.textContent = 'Sign in with your new passkey';
    signinLede.textContent = 'Your account is ready. Sign in once to make sure your passkey works.';
  } else {
    signinTitle.textContent = 'Sign in';
    signinLede.textContent = 'Welcome back. Use the passkey saved on your device or password manager.';
  }
  document.title = focused ? `${signinTitle.textContent} · Juniper & Co.` : 'Juniper & Co.';
  if (knownEmail) signinButton.focus();
  else void startConditionalSignIn();
}

/** Tell the user what to expect on the next screen, based on how the passkey they just used is stored. */
function setRefreshInstruction(info?: RefreshInfo) {
  const t = info?.transports ?? [];
  const name = info?.providerName;
  const portable = t.includes('usb') || t.includes('nfc');
  let html = '';
  if (t.includes('internal')) {
    html = `Save your passkey in <strong></strong> when prompted on the next screen.`;
  } else if (portable) {
    html = `Connect your <strong></strong> and select <strong>Security Key</strong> on the next screen.`;
  }
  refreshInstruction.hidden = !html;
  refreshInstruction.innerHTML = html;
  const slot = refreshInstruction.querySelector('strong');
  if (slot) slot.textContent = name ?? (t.includes('internal') ? 'your passkey provider' : 'security key');
}

function showRefresh(info?: RefreshInfo) {
  WebAuthnAbortService.cancelCeremony();
  hideNotice(refreshNotice);
  refreshSkipRow.hidden = true;
  setRefreshInstruction(info);
  showView('refresh');
  document.title = 'Time for a quick passkey refresh · Juniper & Co.';
  refreshStart.focus();
}

// ---------- sign in ----------

async function finishSignIn(response: AuthenticationResponseJSON, postCreate = false) {
  try {
    const { next, refresh } = await api<Next>('/api/auth/verify', {
      body: { response, postCreate, forceRefresh: alwaysRefreshEs256.get() },
    });
    if (next === 'refresh') return showRefresh(refresh);
    location.assign('/account');
  } catch (err) {
    if (err instanceof ApiError && err.body.unknownCredential) {
      // Tell the passkey provider this credential is no longer accepted so it can hide it.
      sendSignal({
        signalName: 'unknownCredential',
        rpID: String(err.body.rpId),
        credentialID: String(err.body.credentialId),
      }).catch(() => {});
    }
    showNotice(signinNotice, friendlyError(err, 'Sign-in failed. Please try again.'));
    void startConditionalSignIn();
  }
}

/** Passkey autofill on the email field (conditional mediation). */
async function startConditionalSignIn() {
  if (knownEmail || !(await browserSupportsWebAuthnAutofill())) return;
  try {
    const optionsJSON = await api<PublicKeyCredentialRequestOptionsJSON>('/api/auth/options', { body: {} });
    const response = await startAuthentication({ optionsJSON, useBrowserAutofill: true });
    await finishSignIn(response);
  } catch (err) {
    if (!isCancel(err)) console.warn('Conditional sign-in ended', err);
  }
}

$('signin-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  hideNotice(signinNotice);
  busy(signinButton, true);
  try {
    const body = knownEmail ? { email: knownEmail } : {};
    const optionsJSON = await api<PublicKeyCredentialRequestOptionsJSON>('/api/auth/options', { body });
    const response = await startAuthentication({ optionsJSON });
    await finishSignIn(response, signInMode === 'created');
  } catch (err) {
    if (!isCancel(err)) showNotice(signinNotice, friendlyError(err, 'Sign-in failed. Please try again.'));
    void startConditionalSignIn();
  } finally {
    busy(signinButton, false);
  }
});

startOver.addEventListener('click', () => showSignIn('default'));

// ---------- create account ----------

$('create-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  hideNotice(createNotice);
  const form = e.currentTarget as HTMLFormElement;
  const name = (form.elements.namedItem('name') as HTMLInputElement).value.trim();
  const email = (form.elements.namedItem('email') as HTMLInputElement).value.trim();
  if (!name) return showNotice(createNotice, 'Please enter your name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return showNotice(createNotice, 'Please enter a valid email address.');

  busy(createButton, true);
  try {
    const optionsJSON = await api<PublicKeyCredentialCreationOptionsJSON>('/api/register/options', { body: { name, email } });
    const response = await startRegistration({ optionsJSON });
    const { next, email: createdEmail } = await api<Next>('/api/register/verify', {
      body: { response, noTestAfterCreate: noTestAfterCreate.get() },
    });
    form.reset();
    if (next === 'account') return location.assign('/account');
    showSignIn('created', createdEmail);
  } catch (err) {
    if (!isCancel(err)) showNotice(createNotice, friendlyError(err, 'We couldn’t create your account. Please try again.'));
    void startConditionalSignIn();
  } finally {
    busy(createButton, false);
  }
});

// ---------- refresh ----------

refreshStart.addEventListener('click', async () => {
  hideNotice(refreshNotice);
  busy(refreshStart, true);
  try {
    const optionsJSON = await api<PublicKeyCredentialCreationOptionsJSON>('/api/refresh/options', { body: {} });
    const response = await startRegistration({ optionsJSON });
    // The server deletes the old passkey and signs the user in: no second sign-in needed.
    await api<Next>('/api/refresh/verify', { body: { response } });
    sessionStorage.setItem(REFRESHED_KEY, '1');
    location.assign('/account');
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      showSignIn('default');
      return showNotice(signinNotice, err.message);
    }
    if (!isCancel(err)) showNotice(refreshNotice, friendlyError(err, 'We couldn’t refresh your passkey. Please try again.'));
    // One attempt is required. After it fails or is cancelled (for example, the credential manager
    // doesn't support the new algorithms yet), let the user skip it for a while.
    refreshSkipRow.hidden = false;
  } finally {
    busy(refreshStart, false);
  }
});

refreshSkip.addEventListener('click', async () => {
  hideNotice(refreshNotice);
  busy(refreshSkip, true);
  try {
    await api<Next>('/api/refresh/skip', { body: {} });
    location.assign('/account');
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      showSignIn('default');
      return showNotice(signinNotice, err.message);
    }
    showNotice(refreshNotice, friendlyError(err, 'Something went wrong. Please try again.'));
  } finally {
    busy(refreshSkip, false);
  }
});

// ---------- alwaysRefreshES256 toggle ----------

function renderToggle() {
  const on = alwaysRefreshEs256.get();
  toggle.innerHTML = on ? refreshIcon : refreshOffIcon;
  toggle.setAttribute('aria-pressed', String(on));
  const label = on
    ? 'Always refresh ES256 passkeys, ignoring the AAGUID list (on)'
    : 'Always refresh ES256 passkeys, ignoring the AAGUID list (off)';
  toggle.title = label;
  toggle.setAttribute('aria-label', label);
}

toggle.addEventListener('click', () => {
  alwaysRefreshEs256.set(!alwaysRefreshEs256.get());
  renderToggle();
});

// ---------- boot ----------

/** Signed in: just the home page, with the header linking to My account. */
function showSignedInHome(email: string) {
  showView('signin');
  homeAuth.hidden = true;
  home.classList.add('is-full');
  headerUser.textContent = email;
  headerUser.hidden = false;
}

async function boot() {
  renderToggle();
  const me = await api<{ user: { email: string } }>('/api/me').catch(() => null);
  if (me) return showSignedInHome(me.user.email);
  if (!browserSupportsWebAuthn()) {
    showNotice(signinNotice, 'This browser doesn’t support passkeys.');
  } else {
    showSignIn('default');
  }
}

void boot();
