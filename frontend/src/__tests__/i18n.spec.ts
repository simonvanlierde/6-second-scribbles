// cspell:ignore dans joueur joueurs salon gracz gracze graczy pokoju punkt punkty sekund sekunda sekundy Została Zostało Zostały
import { afterEach, describe, expect, it, vi } from "vitest";

import { i18n, setLocale, t } from "@/i18n";
import en from "@/locales/en.json";
import { SUPPORTED_LOCALES } from "@/shared/locales";

// The Korean chunk fails to load, as it does offline or after a deploy replaced it.
vi.mock("@/locales/ko.json?lingui", () => {
  throw new Error("chunk failed");
});

const localeFiles = import.meta.glob<{ default: Record<string, unknown> }>("@/locales/*.json", { eager: true });

function flatKeys(messages: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(messages).flatMap(([key, value]) =>
    value && typeof value === "object"
      ? flatKeys(value as Record<string, unknown>, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  );
}

function closingBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return i;
  }
  throw new Error(`unbalanced braces in "${text}"`);
}

// What a translation must keep from the English message: every argument name at any depth, each
// select's branch keys, and an `other` branch in each plural. A locale may add a plural where
// English has none (Polish `phase.timeLow`), so the plural's own branch keys are not compared.
// NOTE: ignores ICU apostrophe quoting, which no message uses yet.
function icuShape(message: string, shape = new Set<string>()): Set<string> {
  for (let i = message.indexOf("{"); i !== -1; i = message.indexOf("{", i + 1)) {
    const end = closingBrace(message, i);
    const [rawName, rawType, ...rest] = message.slice(i + 1, end).split(",");
    const name = rawName.trim();
    shape.add(name);
    if (rawType !== undefined) {
      const branches = rest.join(",");
      const keys: string[] = [];
      let from = 0;
      for (let open = branches.indexOf("{"); open !== -1; open = branches.indexOf("{", from)) {
        const close = closingBrace(branches, open);
        keys.push(branches.slice(from, open).trim());
        icuShape(branches.slice(open + 1, close), shape);
        from = close + 1;
      }
      const type = rawType.trim();
      if (type === "select") shape.add(`${name} select: ${keys.toSorted((a, b) => a.localeCompare(b)).join(" ")}`);
      if (type === "plural" && !keys.includes("other")) shape.add(`${name} plural without other`);
    }
    i = end;
  }
  return shape;
}

const shapeOf = (message: string) => [...icuShape(message)].toSorted((a, b) => a.localeCompare(b));

describe("locale files", () => {
  const enKeys = flatKeys(en);
  const enMessages = en as Record<string, string>;

  it("writes English UI copy in sentence case", () => {
    // Proper nouns: the product name, the original game, its designer and publisher, the author.
    const names = new Set(["home.title", "home.footerText", "home.inspiredBy", "about.madeBy"]);
    const titleCase = Object.entries(enMessages).filter(([key, value]) => {
      if (names.has(key)) return false;
      const words = value.split(/\s+/);
      // A capital after a full stop, colon or the footer's middle dot starts a new sentence.
      return words.some((word, i) => i > 0 && /^\p{Lu}\p{Ll}/u.test(word) && !/[.!?:…·]$/.test(words[i - 1]));
    });
    expect(titleCase).toEqual([]);
  });

  it.each(SUPPORTED_LOCALES.filter((l) => l !== "en"))("%s keeps the placeholders of en.json", (locale) => {
    const file = Object.entries(localeFiles).find(([path]) => path.endsWith(`/${locale}.json`));
    const messages = (file?.[1].default ?? {}) as Record<string, string>;
    const mismatched = enKeys
      .filter((key) => key in messages)
      .map((key) => ({ key, en: shapeOf(enMessages[key]), [locale]: shapeOf(messages[key]) }))
      .filter((row) => JSON.stringify(row.en) !== JSON.stringify(row[locale]));
    expect(mismatched).toEqual([]);
  });

  it("reads placeholders inside plural branches and flags a plural without other", () => {
    expect(shapeOf("{count, plural, one {Została {count} sekunda} other {{name} {count}}}")).toEqual(["count", "name"]);
    expect([...icuShape("{count, plural, one {# punkt}}")]).toContain("count plural without other");
    expect([...icuShape("{who, select, host {{name} hosts} other {{name}}}")]).toContain("who select: host other");
  });

  it.each(SUPPORTED_LOCALES.filter((l) => l !== "en"))("%s has exactly the keys in en.json", (locale) => {
    const file = Object.entries(localeFiles).find(([path]) => path.endsWith(`/${locale}.json`));
    expect(file, `missing locales/${locale}.json`).toBeDefined();
    const keys = new Set(flatKeys(file?.[1].default ?? {}));
    expect(
      enKeys.filter((key) => !keys.has(key)),
      "missing keys",
    ).toEqual([]);
    // A key en.json dropped but a locale still carries is dead text nobody maintains.
    expect(
      [...keys].filter((key) => !enKeys.includes(key)),
      "keys en.json no longer has",
    ).toEqual([]);
  });
});

describe("setLocale", () => {
  afterEach(async () => {
    await setLocale("en");
  });

  it("sets the document language to the chosen locale", async () => {
    await setLocale("de");
    expect(i18n.locale).toBe("de");
    expect(document.documentElement.lang).toBe("de");
  });

  it("keeps the current language when the chunk fails to load", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await setLocale("de");
    await expect(setLocale("ko")).resolves.toBeUndefined();
    expect(i18n.locale).toBe("de");
    expect(document.documentElement.lang).toBe("de");
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it("leaves the document language alone for an unsupported locale", async () => {
    await setLocale("fr");
    await setLocale("xx");
    expect(document.documentElement.lang).toBe("fr");
  });
});

describe("plurals", () => {
  afterEach(async () => {
    await setLocale("en");
  });

  const players = (count: number) => t("roomEntry.playersInRoom", { count });

  it("uses the three Polish forms: 1, 2-4 (not 12-14), and the rest", async () => {
    await setLocale("pl");
    expect([0, 1, 2, 5, 12, 22, 25].map(players)).toEqual([
      "0 graczy w pokoju",
      "1 gracz w pokoju",
      "2 gracze w pokoju",
      "5 graczy w pokoju",
      "12 graczy w pokoju",
      "22 gracze w pokoju",
      "25 graczy w pokoju",
    ]);
  });

  it("declines the Polish time-left announcement too", async () => {
    await setLocale("pl");
    const left = (count: number) => t("phase.timeLow", { count });
    expect([10, 3, 1].map(left)).toEqual(["Zostało 10 sekund", "Zostały 3 sekundy", "Została 1 sekunda"]);
  });

  it("counts zero in the French singular", async () => {
    await setLocale("fr");
    expect([0, 1, 2].map(players)).toEqual([
      "0 joueur dans le salon",
      "1 joueur dans le salon",
      "2 joueurs dans le salon",
    ]);
  });

  it("keeps the two English forms", () => {
    expect([0, 1, 2].map(players)).toEqual(["0 players in room", "1 player in room", "2 players in room"]);
  });

  it("still picks singular and plural when a Polish string has only two forms", async () => {
    await setLocale("pl");
    i18n.load("pl", { twoFormTest: ["", ["count", "plural", { one: ["#", " punkt"], other: ["#", " punkty"] }]] });
    const points = (count: number) => t("twoFormTest", { count });
    expect([1, 2, 5].map(points)).toEqual(["1 punkt", "2 punkty", "5 punkty"]);
  });
});
