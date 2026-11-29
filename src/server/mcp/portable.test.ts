import { describe, expect, it } from "vitest";
import { z } from "zod";
import { portable, splitTypeUnions } from "./portable";

describe("splitTypeUnions (#204)", () => {
  it("makes anyOf branches of a type array", () => {
    expect(
      splitTypeUnions({
        type: "object",
        properties: {
          section: {
            type: ["string", "null"],
            description: "The section",
            minLength: 1,
          },
          list: { type: "array", items: { type: ["integer", "null"] } },
        },
      }),
    ).toEqual({
      type: "object",
      properties: {
        section: {
          description: "The section",
          anyOf: [{ type: "string", minLength: 1 }, { type: "null" }],
        },
        list: {
          type: "array",
          items: { anyOf: [{ type: "integer" }, { type: "null" }] },
        },
      },
    });
  });

  it("does not change a schema with no type array", () => {
    const schema = {
      anyOf: [{ type: "string", format: "date-time" }, { type: "null" }],
    };
    expect(splitTypeUnions(schema)).toEqual(schema);
  });
});

describe("portable (#204)", () => {
  const schema = z.object({ section: z.string().nullable() });

  it("writes no type array in the JSON Schema", () => {
    const json = portable(schema)["~standard"].jsonSchema.output({
      target: "draft-2020-12",
    });
    expect(JSON.stringify(json)).not.toMatch(/"type":\[/);
    expect(json.properties).toEqual({
      section: { anyOf: [{ type: "string" }, { type: "null" }] },
    });
  });

  it("validates as the zod schema does", async () => {
    const std = portable(schema)["~standard"];
    expect(await std.validate({ section: null })).toEqual({
      value: { section: null },
    });
    expect(await std.validate({ section: 1 })).toHaveProperty("issues");
  });
});
