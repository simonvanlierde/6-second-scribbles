import { describe, expect, it } from "vitest";

import { AVATAR_COLORS, getAvatarInitial } from "@/composables/useAvatar";

describe("useAvatar", () => {
  it("exposes 6 token colors", () => {
    expect(AVATAR_COLORS).toHaveLength(6);
    for (const c of AVATAR_COLORS) {
      expect(c).toMatch(/^var\(--avatar-\d\)$/);
    }
  });

  it("returns the uppercased first non-whitespace character of a name", () => {
    expect(getAvatarInitial("simon")).toBe("S");
    expect(getAvatarInitial("  jules ")).toBe("J");
  });

  it("returns ? for an empty name", () => {
    expect(getAvatarInitial("")).toBe("?");
    expect(getAvatarInitial("   ")).toBe("?");
  });
});
