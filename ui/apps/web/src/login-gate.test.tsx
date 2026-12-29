import { SotunTransport } from "@sarbast/client-sotun";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { LoginGate } from "./sotun/LoginGate";

afterEach(cleanup);

/** The gate stands outside the app and its providers: anything here that needs them leaves a blank window. */
it("a signed-out person sees the sign-in page", async () => {
  const signedOut = async () =>
    new Response('{"code":"auth.required"}', { status: 401, headers: { "content-type": "application/json" } });
  render(
    <LoginGate transport={new SotunTransport({ fetch: signedOut })}>
      <p>the app</p>
    </LoginGate>,
  );
  expect(await screen.findByTestId("login-switch")).toBeTruthy();
  expect(screen.queryByText("the app")).toBeNull();
});
