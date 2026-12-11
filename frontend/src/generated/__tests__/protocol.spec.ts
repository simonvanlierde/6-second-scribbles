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
