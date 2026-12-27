import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

const t = () => new MockTransport({ latencyMs: 0 });
const devices = async (mt: MockTransport) => {
  const r = await mt.call("core.settings.get", {});
  if (!r.ok) throw new Error(r.error.code);
  return (r.value as { devices: { id: string; current: boolean }[] }).devices;
};

describe("mock device sign-out", () => {
  it("removes another device and refuses the current one or an unknown id", async () => {
    const mt = t();
    const before = await devices(mt);
    const other = before.find((d) => !d.current)!;
    const cur = before.find((d) => d.current)!;
    expect((await mt.call("core.device.revoke", { id: other.id })).ok).toBe(true);
    expect((await devices(mt)).map((d) => d.id)).not.toContain(other.id);
    expect((await mt.call("core.device.revoke", { id: cur.id })).ok).toBe(false);
    const gone = await mt.call("core.device.revoke", { id: other.id });
    expect(gone.ok).toBe(false);
    if (!gone.ok) expect(gone.error.code).toBe("auth.session_not_found");
  });
});
