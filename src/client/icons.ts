const svg = (body: string, viewBox = '0 0 24 24') =>
  `<svg viewBox="${viewBox}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const PASSKEY_GLYPH =
  '<circle cx="9" cy="7.5" r="3.5"/><path d="M3 20v-1.5A5.5 5.5 0 0 1 8.5 13h1"/><circle cx="17" cy="12.5" r="2.5"/><path d="M17 15v6l1.5-1.2L17 18.6"/>';

/** Generic passkey glyph: a person with a key. */
export const passkeyIcon = svg(PASSKEY_GLYPH);

/**
 * Refresh arrows around a smaller passkey glyph. The arrows are mirrored so their heads sit top-right and
 * bottom-left, clear of the glyph's head (top-left) and key (bottom-right). Stroke widths are set per group so
 * both parts render at about the same weight after scaling.
 */
const REFRESH_GLYPH =
  '<g transform="translate(12 12) scale(-1.2 1.2) translate(-12 -12)" stroke-width="1.25">' +
  '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 3v5h5"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 21v-5h-5"/>' +
  '</g>' +
  `<g transform="translate(12.5 10.7) scale(0.56) translate(-11.25 -12.5)" stroke-width="2.1">${PASSKEY_GLYPH}</g>`;

export const refreshIcon = svg(REFRESH_GLYPH);

/** The refresh icon with a slash through it, for "off". The glyph is masked along the slash so it reads clearly. */
export const refreshOffIcon = svg(
  '<defs><mask id="refresh-off-mask"><rect width="24" height="24" fill="#fff"/>' +
    '<path d="M2.5 2.5l19 19" stroke="#000" stroke-width="4.5"/></mask></defs>' +
    `<g mask="url(#refresh-off-mask)">${REFRESH_GLYPH}</g>` +
    '<path d="M2.5 2.5l19 19"/>',
);
