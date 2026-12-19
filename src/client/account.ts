import {
  type PublicKeyCredentialRequestOptionsJSON,
  sendSignal,
} from '@simplewebauthn/browser';
import { ApiError, REFRESHED_KEY, api, escapeHtml } from './api';
import { passkeyIcon } from './icons';
import { startAuthentication } from './webauthn';

type Passkey = {
  id: string;
  providerName: string;
  iconLight: string | null;
  iconDark: string | null;
  unknownProvider: boolean;
  alg: number;
  algName: string;
  synced: boolean;
  createdAt: number;
  lastUsedAt: number | null;
};

type Me = {
  rpId: string;
  user: { id: string; name: string; email: string; createdAt: number };
  passkeys: Passkey[];
};

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const list = $('passkey-list');
const notice = $('passkeys-notice');

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const dateOnly = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });
const PQC_ALGS = new Set([-48, -49, -50]);

let me: Me | null = null;

function showError(message: string) {
  showNotice(message, 'error');
}

function showNotice(message: string, kind: 'error' | 'ok') {
  notice.textContent = message;
  notice.className = `notice notice--${kind}`;
  notice.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  notice.hidden = false;
}

function providerIcon(p: Passkey) {
  if (p.unknownProvider || (!p.iconLight && !p.iconDark)) return passkeyIcon;
  const light = p.iconLight ?? p.iconDark!;
  const dark = p.iconDark ?? p.iconLight!;
  return `<picture>
    <source srcset="${escapeHtml(dark)}" media="(prefers-color-scheme: dark)" />
    <img src="${escapeHtml(light)}" alt="" />
  </picture>`;
}

function render() {
  if (!me) return;
  const { user, passkeys } = me;
  const firstName = user.name.split(/\s+/)[0] ?? user.name;

  $('greeting').textContent = `Hi, ${firstName}`;
  $('greeting-sub').textContent = 'Manage your details and how you sign in.';
  $('header-user').textContent = user.email;
  $('d-name').textContent = user.name;
  $('d-email').textContent = user.email;
  $('d-since').textContent = dateOnly.format(user.createdAt);
  $('d-id').textContent = user.id;

  if (!passkeys.length) {
    list.innerHTML = '<ul class="passkeys"><li class="empty">No passkeys yet.</li></ul>';
    return;
  }

  list.innerHTML = `<ul class="passkeys">${passkeys.map((p) => passkeyItem(p, passkeys.length <= 1)).join('')}</ul>`;
}

function passkeyItem(p: Passkey, onlyOne: boolean) {
  const meta = [
    `<span>Created ${dateTime.format(p.createdAt)}</span>`,
    `<span>${p.lastUsedAt ? `Last used ${dateTime.format(p.lastUsedAt)}` : 'Never used'}</span>`,
  ].join('');
  return `
      <li class="passkey" data-id="${escapeHtml(p.id)}">
        <div class="passkey__icon">${providerIcon(p)}</div>
        <div>
          <div class="passkey__title">
            <span class="passkey__name">${escapeHtml(p.providerName)}</span>
            ${
              p.synced
                ? '<span class="badge badge--synced" title="Backup eligible (BE=1)">Synced</span>'
                : '<span class="badge badge--device" title="Not backup eligible (BE=0)">Device-bound</span>'
            }
            <span class="badge badge--alg${PQC_ALGS.has(p.alg) ? ' is-pqc' : ''}" title="COSE algorithm ${p.alg}">${escapeHtml(p.algName)}</span>
          </div>
          <div class="passkey__meta">${meta}</div>
        </div>
        <div class="passkey__actions">
          <button class="btn btn--ghost btn--sm" type="button" data-action="test">Test</button>
          <button class="btn btn--ghost btn--sm" type="button" data-action="delete"
            ${onlyOne ? 'disabled title="You can’t delete your only passkey"' : ''}>Delete</button>
        </div>
      </li>`;
}

async function load() {
  try {
    me = await api<Me>('/api/me');
    render();
    if (sessionStorage.getItem(REFRESHED_KEY)) {
      sessionStorage.removeItem(REFRESHED_KEY);
      showNotice('Your passkey has been refreshed.', 'ok');
      // The old passkey is gone: let credential managers remove any leftover copies.
      sendSignal({
        signalName: 'allAcceptedCredentials',
        rpID: me.rpId,
        userID: me.user.id,
        allAcceptedCredentialIDs: me.passkeys.map((p) => p.id),
      }).catch(() => {});
    }
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return location.replace('/');
    list.innerHTML = '';
    showError('We couldn’t load your account. Please refresh the page.');
  }
}

/** Show a transient result inside the button itself. */
function flash(button: HTMLButtonElement, text: string, cls: 'is-ok' | 'is-fail', original: string) {
  button.textContent = text;
  button.classList.add(cls);
  setTimeout(() => {
    button.textContent = original;
    button.classList.remove(cls);
    button.disabled = false;
  }, 3000);
}

async function testPasskey(button: HTMLButtonElement, credentialId: string) {
  button.disabled = true;
  button.textContent = 'Testing…';
  try {
    const optionsJSON = await api<PublicKeyCredentialRequestOptionsJSON>('/api/test/options', { body: { credentialId } });
    const response = await startAuthentication({ optionsJSON });
    const result = await api<{ ok: boolean; error?: string }>('/api/test/verify', { body: { response } });
    if (result.ok) {
      flash(button, '✓ Works', 'is-ok', 'Test');
      // Refresh "last used" without disturbing the button result.
      setTimeout(load, 3100);
    } else {
      button.title = result.error ?? '';
      flash(button, '✕ Failed', 'is-fail', 'Test');
    }
  } catch (err) {
    button.title = (err as Error)?.message ?? '';
    flash(button, '✕ Failed', 'is-fail', 'Test');
  }
}

const pendingDelete = new WeakMap<HTMLButtonElement, number>();

async function deletePasskey(button: HTMLButtonElement, credentialId: string) {
  // Two-step confirm inside the button.
  if (!pendingDelete.has(button)) {
    button.textContent = 'Confirm';
    button.classList.add('is-confirm');
    pendingDelete.set(
      button,
      window.setTimeout(() => {
        pendingDelete.delete(button);
        button.textContent = 'Delete';
        button.classList.remove('is-confirm');
      }, 4000),
    );
    return;
  }
  clearTimeout(pendingDelete.get(button));
  pendingDelete.delete(button);
  button.disabled = true;
  button.textContent = 'Deleting…';
  try {
    const { rpId } = await api<{ deleted: string; rpId: string }>(`/api/passkeys/${encodeURIComponent(credentialId)}`, {
      method: 'DELETE',
    });
    // Ask the browser to tell the passkey provider this credential is gone.
    sendSignal({ signalName: 'unknownCredential', rpID: rpId, credentialID: credentialId }).catch((err) =>
      console.info('signalUnknownCredential unavailable', err),
    );
    await load();
  } catch (err) {
    button.disabled = false;
    button.textContent = 'Delete';
    button.classList.remove('is-confirm');
    showError(err instanceof ApiError ? err.message : 'We couldn’t delete that passkey.');
  }
}

list.addEventListener('click', (e) => {
  const button = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-action]');
  const id = button?.closest<HTMLElement>('[data-id]')?.dataset.id;
  if (!button || !id || button.disabled) return;
  notice.hidden = true;
  if (button.dataset.action === 'test') void testPasskey(button, id);
  if (button.dataset.action === 'delete') void deletePasskey(button, id);
});

$('sign-out').addEventListener('click', async () => {
  await api('/api/logout', { body: {} }).catch(() => {});
  location.replace('/');
});

void load();
