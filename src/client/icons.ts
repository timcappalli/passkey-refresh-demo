const svg = (body: string, viewBox = '0 0 24 24') =>
  `<svg viewBox="${viewBox}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const PASSKEY_GLYPH =
  '<circle cx="9" cy="7.5" r="3.5"/><path d="M3 20v-1.5A5.5 5.5 0 0 1 8.5 13h1"/><circle cx="17" cy="12.5" r="2.5"/><path d="M17 15v6l1.5-1.2L17 18.6"/>';

/** Generic passkey glyph: a person with a key. */
export const passkeyIcon = svg(PASSKEY_GLYPH);

/** noTestAfterCreate = false: test the passkey after creating it. */
export const testOnIcon = svg('<path d="M9 3h6"/><path d="M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3"/><path d="M7.5 15h9"/>');

/** noTestAfterCreate = true: skip straight to the account. */
export const testOffIcon = svg('<path d="M4 6l7 6-7 6z"/><path d="M13 6l7 6-7 6z"/>');

/**
 * Refresh arrows around a smaller passkey glyph. The arrows are mirrored so their heads sit top-right and
 * bottom-left, clear of the glyph's head (top-left) and key (bottom-right). Stroke widths are set per group so
 * both parts render at about the same weight after scaling.
 */
export const refreshIcon = svg(
  '<g transform="translate(12 12) scale(-1.2 1.2) translate(-12 -12)" stroke-width="1.25">' +
    '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 3v5h5"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 21v-5h-5"/>' +
    '</g>' +
    `<g transform="translate(12.5 10.7) scale(0.56) translate(-11.25 -12.5)" stroke-width="2.1">${PASSKEY_GLYPH}</g>`,
);
