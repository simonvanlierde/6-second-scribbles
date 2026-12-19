import { describe, expect, it } from "vitest";

import { hasVisibleName } from "@/shared/playerName";

describe("hasVisibleName", () => {
  it.each([
    ["", false],
    ["   ", false],
    ["\u200b\u200c\u200d\ufeff", false],
    ["\u202e\u2066", false],
    ["\u3164\u3164", false],
    ["\u2800", false],
    ["\u0301\u0301", false],
    ["Sam", true],
    ["\u202eSam", true],
    ["김민준", true],
    ["🎨", true],
    ["!", true],
  ])("%j has a visible character: %s", (name, expected) => {
    expect(hasVisibleName(name)).toBe(expected);
  });
});
