export const AVATAR_COLORS = [
  "var(--avatar-1)",
  "var(--avatar-2)",
  "var(--avatar-3)",
  "var(--avatar-4)",
  "var(--avatar-5)",
  "var(--avatar-6)",
] as const;

export type AvatarColor = (typeof AVATAR_COLORS)[number];

/** i18n keys that name each avatar colour for screen readers. */
export const AVATAR_COLOR_NAMES: Record<AvatarColor, string> = {
  "var(--avatar-1)": "colors.coral",
  "var(--avatar-2)": "colors.green",
  "var(--avatar-3)": "colors.blue",
  "var(--avatar-4)": "colors.yellow",
  "var(--avatar-5)": "colors.lavender",
  "var(--avatar-6)": "colors.peach",
};

export function getAvatarInitial(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) return "?";
  return trimmed.charAt(0).toUpperCase();
}
