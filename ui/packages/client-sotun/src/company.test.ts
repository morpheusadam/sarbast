import { describe, expect, it } from "vitest";
import { adapters, companySlug } from "./adapters/setup";

describe("companySlug", () => {
  it("keeps latin words and adds a lowercase tail", () => {
    expect(companySlug("Test Company!", () => 0)).toBe("test-company-00000");
  });

  it("falls back for names without latin letters", () => {
    expect(companySlug("شرکت آزمایشی", () => 0.5)).toMatch(/^company-[0-9a-z]{5}$/);
  });

  it("always satisfies the workspace id pattern", () => {
    for (const name of ["  --  ", "A".repeat(80), "ä ö ü"]) {
      expect(companySlug(name)).toMatch(/^[a-z0-9][a-z0-9-]*$/);
    }
  });
});

describe("company archive flag", () => {
  const calls: { id: string; slug?: string; input: unknown }[] = [];
  const flags: Record<string, boolean> = { a: false, b: true };
  const api = {
    workspace: () => ({ id: "1", slug: "a", name: "A" }),
    rest: async () => ({
      items: [{ tenant: { id: "1", slug: "a", name: "A" } }, { tenant: { id: "2", slug: "b", name: "B" } }],
    }),
    cap: async (id: string, input: Record<string, unknown>, o?: { workspace?: string }) => {
      calls.push({ id, slug: o?.workspace, input });
      const slug = o?.workspace ?? "a";
      if (id === "sb_setup.settings.get") return { company: { name: slug, archived: flags[slug] } };
      const v = (input.value as { archived: boolean }).archived;
      flags[slug] = v;
      return { ok: true };
    },
  } as never;

  it("reads the flag from each company's settings on the server", async () => {
    const list = adapters["core.company.list"] as unknown as (i: unknown, a: never) => Promise<{ slug: string }[]>;
    expect((await list(undefined, api)).map((c) => c.slug)).toEqual(["a"]);
    expect((await list({ include_archived: true }, api)).map((c) => c.slug)).toEqual(["a", "b"]);
  });

  it("writes the flag into that company's settings, not into the device", async () => {
    const archive = adapters["core.company.archive"] as unknown as (i: unknown, a: never) => Promise<unknown>;
    await expect(archive({ slug: "a", archived: true }, api)).rejects.toThrow();
    await archive({ slug: "b", archived: false }, api);
    expect(flags.b).toBe(false);
    expect(calls.at(-1)?.slug).toBe("b");
  });
});

describe("company details", () => {
  const calls: { id: string; slug?: string; input: unknown }[] = [];
  const api = (failing = false) =>
    ({
      workspace: () => ({ id: "1", slug: "a", name: "A" }),
      rest: async (_path: string, body?: { slug: string; name: string }) =>
        body ? { tenant: { id: "2", ...body } } : { items: [{ tenant: { id: "1", slug: "a", name: "A" } }] },
      cap: async (id: string, input: unknown, o?: { workspace?: string }) => {
        calls.push({ id, slug: o?.workspace, input });
        if (failing) throw new Error("refused");
        return id === "sb_party.party.next_code" ? { code: "C-0004" } : { company: { email: "a@example.test" } };
      },
    }) as never;
  const run = (id: string, input: unknown, a = api()) =>
    (adapters[id] as unknown as (i: unknown, a: never) => Promise<unknown>)(input, a);

  it("lists each company with its contact and state", async () => {
    expect(await run("core.company.list", {})).toEqual([
      { slug: "a", name: "A", current: true, archived: false, status: "active", email: "a@example.test", phone: "" },
    ]);
  });

  it("saves the filled fields in the new company, not in the open one", async () => {
    calls.length = 0;
    const made = (await run("core.company.create", {
      name: " New ",
      registration_no: "R-1",
      email: "",
      fiscal_start: "04-01",
    })) as { slug: string };
    expect(calls).toEqual([
      {
        id: "sb_setup.settings.save",
        slug: made.slug,
        input: { section: "company", value: { name: "New", registration_number: "R-1", fiscal_year_start: "04-01" } },
      },
    ]);
  });

  it("still answers with the company when only its details were refused", async () => {
    expect(await run("core.company.create", { name: "New", phone: "1" }, api(true))).toMatchObject({ name: "New" });
  });

  it("asks the contacts for a contact's number", async () => {
    expect(await run("core.shop.next_number", { kind: "party" })).toEqual({ number: "C-0004" });
  });
});
