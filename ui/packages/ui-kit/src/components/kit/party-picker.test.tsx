import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PartyPicker, type PartyPickerApi, type PartyPickerHit } from "./party-picker";

const hit = (n: number, name: string): PartyPickerHit => ({ id: `p${n}`, code: `C${n}`, name, phone: `07${n}` });
const texts = {
  typeMore: (n: number) => `type ${n} more`,
  searching: "searching",
  failed: "failed",
  empty: "no one",
  name: "Name",
  phone: "Phone",
  balance: "Balance",
};
const flush = () => act(async () => vi.advanceTimersByTimeAsync(400));

function setup(total: number, items: PartyPickerHit[], extra: Partial<Parameters<typeof PartyPicker>[0]> = {}) {
  const search = vi.fn(async () => ({ items, total_matches: items.length, total: items.length }));
  const api = { search, count: vi.fn(async () => ({ total })) } as unknown as PartyPickerApi<PartyPickerHit, object>;
  const onSelect = vi.fn();
  const onNext = vi.fn();
  render(
    <PartyPicker
      api={api}
      filter={{}}
      texts={texts}
      value=""
      label="Customer"
      testId="pp"
      onSelect={onSelect}
      onNext={onNext}
      {...(extra as object)}
    />,
  );
  return { search, onSelect, onNext, input: screen.getByTestId("pp") as HTMLInputElement };
}

describe("PartyPicker", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    localStorage.clear();
  });

  it("shows the recent people when the empty box gets focus", async () => {
    const { input, search } = setup(50, [hit(1, "Ali"), hit(2, "Omar")]);
    await flush();
    fireEvent.focus(input);
    fireEvent.click(input);
    await flush();
    expect(search).toHaveBeenCalled();
    expect(screen.getAllByRole("option")).toHaveLength(2);
  });

  it("Arrow + Enter picks the second row", async () => {
    const { input, onSelect } = setup(50, [hit(1, "Ali"), hit(2, "Omar")]);
    await flush();
    fireEvent.focus(input);
    fireEvent.click(input);
    await flush();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]?.[0]).toBe("p2");
  });

  it("Enter right after typing waits for that text, not the rows of the text before", async () => {
    const api = {
      search: async ({ q }: { q: string }) => ({ items: [q ? hit(2, "Omar") : hit(1, "Ali")], total_matches: 1 }),
      count: async () => ({ total: 50 }),
    } as unknown as PartyPickerApi<PartyPickerHit, object>;
    const onSelect = vi.fn();
    render(<PartyPicker api={api} filter={{}} texts={texts} value="" label="C" testId="pp" onSelect={onSelect} />);
    await flush();
    const input = screen.getByTestId("pp");
    fireEvent.focus(input);
    fireEvent.click(input);
    await flush();
    fireEvent.change(input, { target: { value: "Oma" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelect).not.toHaveBeenCalled();
    await flush();
    expect(onSelect.mock.calls.map((c) => c[0])).toEqual(["p2"]);
  });

  async function openPeople(extra: object = {}) {
    const api = {
      search: async ({ q }: { q: string }) => ({
        items: q === "" ? [hit(1, "Ali")] : q === "Oma" ? [hit(2, "Omar")] : [],
        total_matches: 0,
      }),
      count: async () => ({ total: 50 }),
    } as unknown as PartyPickerApi<PartyPickerHit, object>;
    const onSelect = vi.fn();
    render(
      <PartyPicker api={api} filter={{}} texts={texts} value="" label="C" testId="pp" onSelect={onSelect} {...extra} />,
    );
    await flush();
    const input = screen.getByTestId("pp");
    fireEvent.focus(input);
    fireEvent.click(input);
    await flush();
    const typeAndEnter = (value: string) => {
      fireEvent.change(input, { target: { value } });
      fireEvent.keyDown(input, { key: "Enter" });
    };
    const comeBack = async () => {
      fireEvent.blur(input);
      fireEvent.focus(input);
      fireEvent.click(input);
      await flush();
    };
    return { onSelect, typeAndEnter, comeBack };
  }

  it("Enter on a name nobody has picks no one, also after coming back to the box", async () => {
    const { onSelect, typeAndEnter, comeBack } = await openPeople();
    typeAndEnter("Nobody");
    await flush();
    await comeBack();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("an Enter still waiting is dropped when the box is opened again", async () => {
    const { onSelect, typeAndEnter, comeBack } = await openPeople();
    typeAndEnter("Oma");
    await comeBack();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("a waiting Enter takes the match, never a row that is always shown", async () => {
    const extra = [{ id: "walk-in", label: "Walk-in", cells: ["Walk-in"] }];
    const { onSelect, typeAndEnter } = await openPeople({ extra });
    typeAndEnter("Nobody");
    await flush();
    expect(onSelect).not.toHaveBeenCalled();
    typeAndEnter("Oma");
    await flush();
    expect(onSelect.mock.calls.map((c) => c[0])).toEqual(["p2"]);
  });

  it("Tab picks the highlighted row and moves on", async () => {
    const { input, onSelect } = setup(50, [hit(1, "Ali")]);
    await flush();
    fireEvent.focus(input);
    fireEvent.click(input);
    await flush();
    fireEvent.change(input, { target: { value: "Al" } });
    await flush();
    fireEvent.keyDown(input, { key: "Tab" });
    expect(onSelect).toHaveBeenCalled();
  });

  it("Esc closes the list and picks nothing", async () => {
    const { input, onSelect } = setup(50, [hit(1, "Ali")]);
    await flush();
    fireEvent.focus(input);
    fireEvent.click(input);
    await flush();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("asks for more letters on a big list and does not search", async () => {
    const { input, search } = setup(1500, [hit(1, "Ali")]);
    await flush();
    search.mockClear();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "3" } });
    await flush();
    expect(search).not.toHaveBeenCalled();
    expect(screen.getByText("type 3 more")).toBeTruthy();
    fireEvent.change(input, { target: { value: "300" } });
    await flush();
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("shows the empty state", async () => {
    const { input } = setup(50, []);
    await flush();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "zzz" } });
    await flush();
    expect(screen.getByText("no one")).toBeTruthy();
  });

  it("shows the error state", async () => {
    const search = vi.fn(async () => Promise.reject(new Error("x")));
    const api = { search, count: async () => ({ total: 50 }) } as unknown as PartyPickerApi<PartyPickerHit, object>;
    render(<PartyPicker api={api} filter={{}} texts={texts} value="" label="C" testId="pp" onSelect={() => {}} />);
    await flush();
    const input = screen.getByTestId("pp");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "ali" } });
    await flush();
    expect(screen.getByText("failed")).toBeTruthy();
  });

  it("runs the inline create action with the typed text", async () => {
    const onRun = vi.fn();
    const { input } = setup(50, [], { action: { label: "New", onRun } });
    await flush();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "Newguy" } });
    await flush();
    fireEvent.click(screen.getByText("New"));
    expect(onRun).toHaveBeenCalledWith("Newguy");
  });
});
