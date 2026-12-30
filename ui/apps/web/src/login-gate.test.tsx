import { SotunTransport } from "@sarbast/client-sotun";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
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

it("the desktop program's very first screen makes an account; later ones ask for it", async () => {
  const signedOut = async () =>
    new Response('{"code":"auth.required"}', { status: 401, headers: { "content-type": "application/json" } });
  const gate = () =>
    render(
      <LoginGate transport={new SotunTransport({ fetch: signedOut })}>
        <p>the app</p>
      </LoginGate>,
    );
  vi.stubGlobal("__SARBAST_DESKTOP__", {
    invoke: async () => ({ version: "9.9.9", notes: "" }),
    listen: async () => () => {},
  });
  localStorage.clear();
  gate();
  await screen.findByTestId("login-switch");
  expect(document.querySelector("#login-name")).toBeTruthy();
  // the update note is offered here too, before anybody signs in
  expect(await screen.findByTestId("desktop-update")).toBeTruthy();
  cleanup();
  localStorage.setItem("sarbast.sotun.seen", "1");
  gate();
  await screen.findByTestId("login-switch");
  expect(document.querySelector("#login-name")).toBeNull();
  vi.unstubAllGlobals();
});

it("with a site, new people go there and a site account opens a shop here", async () => {
  const sent: [string, unknown][] = [];
  let signedIn = false;
  const server = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    sent.push([url, init?.body ? JSON.parse(String(init.body)) : null]);
    const say = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.endsWith("/v1/site")) return say(200, { url: "http://site.test" });
    if (url.endsWith("/v1/site/login")) return say(200, { username: "shop_one" });
    if (url.endsWith("/v1/auth/signup")) {
      signedIn = true;
      return say(200, {});
    }
    if (!signedIn) return say(401, { code: "auth.required" });
    if (url.endsWith("/v1/tenants")) return say(200, { tenant: { id: "t1", slug: "s", name: "n" }, roles: ["owner"] });
    return say(200, {});
  };
  render(
    <LoginGate transport={new SotunTransport({ fetch: server })}>
      <p>the app</p>
    </LoginGate>,
  );
  const link = await screen.findByTestId("site-signup");
  expect(link.getAttribute("href")).toBe("http://site.test/signup");
  expect(screen.queryByTestId("login-switch")).toBeNull();
  fireEvent.change(document.querySelector("#login-email") as Element, { target: { value: "Shop_One" } });
  fireEvent.change(document.querySelector("#login-password") as Element, { target: { value: "long enough" } });
  fireEvent.submit(document.querySelector("form") as HTMLFormElement);
  await waitFor(() => expect(sent.some(([u, b]) => u.endsWith("/v1/tenants") && b !== null)).toBe(true));
  const made = sent.find(([u]) => u.endsWith("/v1/auth/signup"))?.[1];
  expect(made).toMatchObject({ email: "shop_one@site.sarbast.invalid", display_name: "Shop_One" });
});

it("the company chooser still takes an invite code", async () => {
  const sent: string[] = [];
  const member = async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    sent.push(url);
    const company = (n: number) => ({ tenant: { id: `t${n}`, slug: `c${n}`, name: `Company ${n}` }, roles: ["owner"] });
    const body = url.includes("/v1/auth/me")
      ? { user: { id: "u1", display_name: "Test", email: "test@example.test" } }
      : url.endsWith("/v1/tenants")
        ? { items: [company(1), company(2)] }
        : url.includes("/v1/invites/accept")
          ? { tenant: company(3).tenant }
          : {};
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  };
  render(
    <LoginGate transport={new SotunTransport({ fetch: member })}>
      <p>the app</p>
    </LoginGate>,
  );
  fireEvent.click(await screen.findByTestId("invite-open"));
  const field = document.querySelector<HTMLInputElement>("#invite-token") as HTMLInputElement;
  fireEvent.change(field, { target: { value: "code-1" } });
  fireEvent.submit(field.closest("form") as HTMLFormElement);
  await waitFor(() => expect(sent.some((u) => u.includes("/v1/invites/accept"))).toBe(true));
});
