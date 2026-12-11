import { describe, expect, it } from "vitest";
import { ClientEventSchema, ServerEventSchema } from "@/generated/protocol";

describe.each([
  ["server", ServerEventSchema],
  ["client", ClientEventSchema],
] as const)("%s event schema", (_direction, schema) => {
  it("picks the variant by its type", () => {
    expect(schema.def.discriminator).toBe("type");
  });

  it("refuses an unknown type", () => {
    // The first parse builds the type → variant map, and throws on a variant whose
    // type is not a literal or repeats another variant's type.
    const result = schema.safeParse({ type: "no_such_event" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({ code: "invalid_union", path: ["type"] });
  });
});

// A tab opened before a deploy runs the old schemas against the new server. A field the server
// added since must be dropped, not make the tab throw the whole message away.
describe("server event schema", () => {
  const types = ServerEventSchema.options.map((option) => option.shape.type.value);

  it.each(types)("accepts a field it does not know on %s", (type) => {
    const result = ServerEventSchema.safeParse({ type, addedInALaterRelease: 1 });
    expect(result.error?.issues ?? []).not.toContainEqual(expect.objectContaining({ code: "unrecognized_keys" }));
  });

  it("keeps a round_complete with new fields, nested ones included, and drops them", () => {
    const result = ServerEventSchema.parse({
      type: "round_complete",
      results: [
        {
          playerId: "p1",
          targetPlayerId: "p2",
          correctGuesses: 1,
          totalItems: 3,
          pointsEarned: 10,
          guessedAt: 1,
        },
      ],
      scores: { p1: 10 },
      futureField: [{ playerId: "p2", label: "x" }],
    });

    expect(result).not.toHaveProperty("futureField");
    expect(result.type === "round_complete" && result.results[0]).not.toHaveProperty("guessedAt");
  });
});

describe("client event schema", () => {
  it("drops a field the server does not know before sending", () => {
    expect(ClientEventSchema.parse({ type: "player_ready", playerId: "p1", junk: 1 })).toEqual({
      type: "player_ready",
      playerId: "p1",
    });
  });
});
