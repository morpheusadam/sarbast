import type { AttachmentAddInput } from "@sarbast/client-core";
import { describe, expect, it } from "vitest";
import { bytesToBase64, sha256Hex } from "./hash";
import { createUploadQueue, memoryStore } from "./queue";

const input = (name = "slip.jpg"): AttachmentAddInput => ({
  owner_kind: "invoice",
  owner_id: "inv-1",
  name,
  content_type: "image/jpeg",
  data_base64: "AAAA",
});
const classify = (e: unknown) => (e instanceof Error && e.message === "offline" ? "retry" : "refuse");

describe("upload queue", () => {
  it("sends at once and leaves nothing behind", async () => {
    const sent: string[] = [];
    const q = createUploadQueue(memoryStore(), async (_i, key) => void sent.push(key), classify);
    expect((await q.enqueue(input())).state).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(await q.list()).toHaveLength(0);
  });

  it("keeps a file while offline and sends it once with the same key later", async () => {
    let online = false;
    const keys: string[] = [];
    const q = createUploadQueue(
      memoryStore(),
      async (_i, key) => {
        keys.push(key);
        if (!online) throw new Error("offline");
      },
      classify,
    );
    expect((await q.enqueue(input())).state).toBe("queued");
    expect((await q.enqueue(input("b.jpg"))).state).toBe("queued");
    expect(await q.list()).toHaveLength(2);
    online = true;
    const r = await q.flush();
    expect(r.sent).toBe(2);
    expect(await q.list()).toHaveLength(0);
    // the first item was tried offline, then online, under the same idempotency key
    expect(keys.filter((k) => k === keys[0]).length).toBeGreaterThanOrEqual(2);
  });

  it("keeps a refused file visible and does not retry it by itself", async () => {
    let calls = 0;
    const q = createUploadQueue(
      memoryStore(),
      async () => {
        calls++;
        throw new Error("attachment.type_not_allowed");
      },
      classify,
    );
    const r = await q.enqueue(input());
    expect(r.state).toBe("refused");
    await q.flush();
    expect(calls).toBe(1);
    const [item] = await q.list();
    expect(item?.error).toBeTruthy();
    await q.retry(item!.id);
    await q.flush();
    expect(calls).toBe(2);
    await q.discard(item!.id);
    expect(await q.list()).toHaveLength(0);
  });
});

describe("hash helpers", () => {
  it("hashes like sha-256 and encodes base64", async () => {
    const bytes = new TextEncoder().encode("abc");
    expect(await sha256Hex(bytes)).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(bytesToBase64(bytes)).toBe("YWJj");
  });
});
