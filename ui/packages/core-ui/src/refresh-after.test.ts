import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { expect, it } from "vitest";
import { refreshAfter } from "./lib";

it("a save during a list's first load is not hidden by the older answer", async () => {
  const client = new QueryClient();
  const answers: ((rows: string[]) => void)[] = [];
  const list = new QueryObserver<string[]>(client, {
    queryKey: ["cap", "core.money.accounts", {}],
    queryFn: () => new Promise((done) => answers.push(done)),
  });
  const stop = list.subscribe(() => {});

  const refreshed = refreshAfter(client, "core.money.account_save");
  // the first load was asked before the save, so its answer misses the new box
  answers[0]?.(["Cash"]);
  await new Promise((r) => setTimeout(r, 10));
  answers[1]?.(["Cash", "Spare box"]);
  await refreshed;

  expect(list.getCurrentResult().data).toEqual(["Cash", "Spare box"]);
  stop();
});
