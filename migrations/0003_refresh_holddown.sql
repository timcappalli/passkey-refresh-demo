-- When the user chooses "Not now" on the refresh interstitial, the refresh isn't offered again
-- for this passkey until this time (ms since epoch). NULL means no holddown.
ALTER TABLE passkeys ADD COLUMN refresh_snoozed_until INTEGER;
