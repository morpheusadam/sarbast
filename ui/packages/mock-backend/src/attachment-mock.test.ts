import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
const t = () => new MockTransport({ latencyMs: 0 });
const add = (mt: MockTransport, owner: string, b64 = PNG, name = "slip.png") =>
  mt.call("core.attachment.add", {
    owner_kind: "invoice",
    owner_id: owner,
    name,
    content_type: "image/png",
    data_base64: b64,
  });

describe("mock attachments", () => {
  it("adds, lists and reads back a file", async () => {
    const mt = t();
    const r = await add(mt, "inv-1");
    expect(r.ok).toBe(true);
    const list = await mt.call("core.attachment.list", { owner_kind: "invoice", owner_id: "inv-1" });
    if (!list.ok) throw new Error(list.error.code);
    const v = list.value as { links: { id: string }[]; max_per_owner: number };
    expect(v.links).toHaveLength(1);
    expect(v.max_per_owner).toBe(10);
    const got = await mt.call("core.attachment.get", { link_id: v.links[0]!.id });
    expect(got.ok).toBe(true);
  });

  it("flags the same bytes on the same record as a duplicate", async () => {
    const mt = t();
    await add(mt, "inv-1");
    const again = await add(mt, "inv-1");
    if (!again.ok) throw new Error(again.error.code);
    expect((again.value as { duplicate: boolean }).duplicate).toBe(true);
  });

  it("refuses a file that is not an image or PDF", async () => {
    const r = await add(t(), "inv-1", btoa("hello world, not an image"), "x.png");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("attachment.type_not_allowed");
  });

  it("hides with a reason, keeps the file, and refuses a hide without one", async () => {
    const mt = t();
    await add(mt, "inv-2");
    const list = await mt.call("core.attachment.list", { owner_kind: "invoice", owner_id: "inv-2" });
    if (!list.ok) throw new Error("list");
    const id = (list.value as { links: { id: string }[] }).links[0]!.id;
    const bad = await mt.call("core.attachment.hide", { link_id: id, reason: " " });
    expect(bad.ok).toBe(false);
    const ok = await mt.call("core.attachment.hide", { link_id: id, reason: "wrong slip" });
    expect(ok.ok).toBe(true);
    const live = await mt.call("core.attachment.list", { owner_kind: "invoice", owner_id: "inv-2" });
    const all = await mt.call("core.attachment.list", {
      owner_kind: "invoice",
      owner_id: "inv-2",
      include_hidden: true,
    });
    if (!live.ok || !all.ok) throw new Error("list");
    expect((live.value as { links: unknown[] }).links).toHaveLength(0);
    expect((all.value as { links: unknown[] }).links).toHaveLength(1);
  });

  it("takes the file limits from Settings and rejects values outside 1..25 MB / 1..50 files", async () => {
    const mt = t();
    const bad = await mt.call("core.settings.save", { section: "attachments", value: { max_mb: 30, max_files: 2 } });
    expect(bad.ok).toBe(false);
    const ok = await mt.call("core.settings.save", { section: "attachments", value: { max_mb: 5, max_files: 1 } });
    expect(ok.ok).toBe(true);
    const list = await mt.call("core.attachment.list", { owner_kind: "invoice", owner_id: "inv-9" });
    if (!list.ok) throw new Error("list");
    expect(list.value).toMatchObject({ max_per_owner: 1, max_mb: 5 });
    await add(mt, "inv-9");
    const second = await add(mt, "inv-9", PNG.slice(0, -8) + "AAAAAAA=", "other.png");
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error.code).toBe("attachment.too_many");
  });

  it("never trusts the client closed-period flag: it comes from the record", async () => {
    const mt = t();
    const r = await mt.call("core.attachment.add", {
      owner_kind: "invoice",
      owner_id: "no-such-invoice",
      name: "slip.png",
      content_type: "image/png",
      data_base64: PNG,
      closed_period: true,
    });
    if (!r.ok) throw new Error(r.error.code);
    expect((r.value as { link: { closed_period: boolean } }).link.closed_period).toBe(false);
  });
});
