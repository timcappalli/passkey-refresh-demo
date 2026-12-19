# Passkey refresh demo

A Cloudflare Workers demo of a **passkey algorithm upgrade**.
Accounts are created with an ES256-only passkey.
When someone signs in with an ES256 passkey, the app shows a **Refresh your passkey** interstitial.
That screen re-registers the account under the same `user.id`, offering ML-DSA-87, ML-DSA-65, ML-DSA-44 and then ES384, excluding the account's other passkeys (never the old one), so the credential manager/authenticator overwrites the old credential and a different one holding another of the account's passkeys refuses instead of overwriting it.

The demo is dressed as a fictional retailer, "Juniper & Co."

## Stack

- Cloudflare Worker running [Hono](https://hono.dev) for `/api/*`, with static assets for the pages
- D1 for users, passkeys, sessions, in-flight ceremonies and the cached AAGUID list
- [SimpleWebAuthn](https://simplewebauthn.dev) on both the client and the server
- Vite with `@cloudflare/vite-plugin`, plus vanilla TypeScript on the client
- [mise](https://mise.jdx.dev) to install tools and run tasks

## Getting started

```sh
mise install          # Node LTS
mise run setup        # npm install + local D1 migrations
mise run dev          # http://localhost:5173
```

| Task | What it does |
| --- | --- |
| `mise run dev` | Local dev server (Vite + Workers runtime) |
| `mise run typecheck` | `tsc --noEmit` |
| `mise run build` | Build the client assets and the worker into `dist/` |
| `mise run deploy` | Build, then `wrangler deploy` |
| `mise run db:migrate` / `db:migrate:remote` | Apply D1 migrations |
| `mise run cron:test` | Trigger the daily cleanup on the running dev server |

### Deploying

1. Run `npx wrangler d1 create passkey-refresh-demo` and put the id in `wrangler.jsonc`.
2. In `wrangler.jsonc`, set `RP_ID` (for example `demo.example.com`), `ORIGIN` (`https://demo.example.com`, comma-separated if there are several) and `RP_NAME`.
3. Run `mise run db:migrate:remote`, then `mise run deploy`.

## Flows

- **Create account:** collects a name and an email. The email becomes `user.name` and a new random `user.id` is generated. Only ES256 is offered.
- **Sign in:** the email field supports passkey autofill (`autocomplete="username webauthn"`), and there's also a button.
  - Signing in with an **ES256** passkey doesn't create a session. It opens the refresh interstitial instead.
  - **Refresh AAGUID list:** `src/worker/data/refresh_aaguids.json` is a JSON array of AAGUIDs for providers that support ES384 or better. When it's empty, every ES256 passkey is refreshed. When it has entries, only ES256 passkeys whose AAGUID is on the list are refreshed. Any other passkey signs in normally.
  - The exception is the test sign-in right after account creation. It goes straight to My Account, but only for the credential this browser just created (tracked by a short-lived `postcreate` ceremony cookie). Choosing **Start over** and signing in from the main page still shows the refresh.
  - The refresh asks for `ML-DSA-87, ML-DSA-65, ML-DSA-44, ES384` with the same `user.id` and the account's other passkeys in `excludeCredentials`. The `hints` come from the transports of the passkey just used.
  - **Not now:** the user has to try the refresh once. If that attempt fails or is cancelled, a **Not now** link appears. It signs the user in and sets `refresh_snoozed_until` on the old passkey, so the refresh isn't offered for that passkey for 7 days (`REFRESH_HOLDDOWN_MS` in `src/worker/lib/env.ts`). The `alwaysRefreshES256` toggle ignores the holddown. The server accepts the skip only after refresh options were issued for that sign-in.
  - Once the refresh succeeds, the new passkey is saved, the old one is deleted, and the replacement is recorded in the `audit_log` table, all in one transaction. The user already signed in with the old passkey, so the app creates a session and goes straight to My Account. It shows **Your passkey has been refreshed.** and calls `signalAllAcceptedCredentials` with the account's remaining passkeys.
- **`alwaysRefreshES256`:** the small refresh icon at the bottom right of the home page toggles `localStorage.alwaysRefreshES256`. When it's `true`, signing in with any ES256 passkey opens the refresh, even if its provider isn't on the refresh AAGUID list. This lets providers that aren't on the list yet test the flow.
- **`noTestAfterCreate`:** set `localStorage.noTestAfterCreate` to `true` (from the browser console) to have account creation go straight to My Account instead of asking for a test sign-in.
- **My Account:** shows the account details and a passkey list. Each passkey shows:
  - the provider name and icon, looked up by AAGUID
  - when it was created and last used
  - a Synced (BE=1) or Device-bound (BE=0) badge
  - its algorithm
  - **Test**, which signs in with only that credential allowed
  - **Delete**, which is blocked for your only passkey and calls `signalUnknownCredential` afterwards
- **Signing in with a replaced or unknown passkey:** the app rejects it and calls `signalUnknownCredential`. The audit log lets it tell the user when the passkey was replaced by a refresh.
- **Daily cron (03:00 UTC):** deletes passkeys and audit log entries older than 7 days, users left without passkeys, and expired sessions and ceremonies.

## Notes

- **AAGUID cache:** the list from [passkey-authenticator-aaguids](https://github.com/passkeydeveloper/passkey-authenticator-aaguids) is downloaded into D1 on the first API request. It's downloaded again only when a new passkey's AAGUID isn't in it or in the custom list. If the AAGUID is still missing after that, the passkey is stored with the all-zero AAGUID and shown as "Passkey location unknown".
- **Custom AAGUIDs:** add AAGUIDs that aren't in the community list to `src/worker/data/custom_aaguids.json`, keyed by lowercase AAGUID. `name` is required; `icon_light` and `icon_dark` are optional. The community list takes precedence, and the custom list is bundled with the worker, so edits take effect on the next build or dev reload.
