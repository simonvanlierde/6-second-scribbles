// The server refuses a name with no letter, number, punctuation mark or symbol, counting the
// Hangul fillers and the blank Braille pattern as blank (clean_player_name in
// backend/app/rooms/protocol.py). Spaces, zero-width and bidi characters alone are blank too.
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;
const BLANK_LETTERS = /[\u115f\u1160\u2800\u3164\uffa0]/gu;

export function hasVisibleName(name: string): boolean {
  return VISIBLE.test(name.replace(BLANK_LETTERS, ""));
}
