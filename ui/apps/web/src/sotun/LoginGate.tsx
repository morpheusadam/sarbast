/**
 * Minimal sign-in and company gate for the `sotun` build mode (a real backend).
 * It shows nothing of its own once a session and a company are chosen: the shell is rendered as is.
 * The mock, web and tauri builds never import this file (see composition.ts).
 */
import { SotunTransport, type WorkspaceEntry } from "@sarbast/client-sotun";
import type { Transport } from "@sarbast/sdk";
import { isMessageKey, useT } from "@sarbast/i18n";
import { Button, FormField, Input } from "@sarbast/ui-kit";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";

type Phase =
  | { kind: "loading" }
  | { kind: "anon" }
  | { kind: "pick"; list: WorkspaceEntry[] }
  | { kind: "ready" }
  | { kind: "failed"; code: string };

interface GateProps {
  transport: Transport;
  children: ReactNode;
}

export function LoginGate({ transport, children }: GateProps) {
  if (!(transport instanceof SotunTransport)) return <>{children}</>;
  return <Gate transport={transport}>{children}</Gate>;
}

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-4 p-6">
      <h1 className="text-title font-semibold">{title}</h1>
      {children}
    </main>
  );
}

function Gate({ transport, children }: { transport: SotunTransport; children: ReactNode }) {
  const t = useT();
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  const errorText = useCallback(
    (code: string): string => {
      const key = `core.error.${code}`;
      return isMessageKey(key) ? t(key) : t("core.error.generic");
    },
    [t],
  );

  const resolve = useCallback(async (): Promise<Phase> => {
    const session = transport.session;
    const me = await session.me();
    if (!me.ok) return me.error.code === "auth_required" ? { kind: "anon" } : { kind: "failed", code: me.error.code };
    const list = await session.workspaces();
    if (!list.ok) return { kind: "failed", code: list.error.code };
    const remembered = session.rememberedSlug();
    const hit =
      list.value.find((w) => w.workspace.slug === remembered) ?? (list.value.length === 1 ? list.value[0] : undefined);
    if (hit) {
      session.select(hit.workspace);
      return { kind: "ready" };
    }
    return { kind: "pick", list: list.value };
  }, [transport]);

  useEffect(() => {
    let live = true;
    void resolve().then((next) => {
      if (live) setPhase(next);
    });
    return () => {
      live = false;
    };
  }, [resolve, attempt]);

  const refresh = () => {
    setPhase({ kind: "loading" });
    setAttempt((n) => n + 1);
  };

  switch (phase.kind) {
    case "ready":
      return <>{children}</>;
    case "loading":
      return (
        <Frame title={t("shell.app.name")}>
          <p role="status">{t("shell.login.loading")}</p>
        </Frame>
      );
    case "failed":
      return (
        <Frame title={t("shell.app.name")}>
          <p role="alert" className="text-destructive">
            {errorText(phase.code)}
          </p>
          <Button type="button" onClick={refresh}>
            {t("shell.login.retry")}
          </Button>
        </Frame>
      );
    case "anon":
      return <AuthForm transport={transport} errorText={errorText} onDone={refresh} />;
    case "pick":
      return (
        <WorkspacePicker
          transport={transport}
          list={phase.list}
          errorText={errorText}
          onPicked={() => setPhase({ kind: "ready" })}
          onSignedOut={refresh}
        />
      );
  }
}

function AuthForm({
  transport,
  errorText,
  onDone,
}: {
  transport: SotunTransport;
  errorText: (code: string) => string;
  onDone: () => void;
}) {
  const t = useT();
  const [signup, setSignup] = useState(false);
  const [askCode, setAskCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const name = String(form.get("display_name") ?? "").trim();
    setBusy(true);
    setError(null);
    const r = signup
      ? await transport.session.signup(email, password, name || email)
      : await transport.session.login(email, password, String(form.get("totp") ?? "").trim());
    setBusy(false);
    if (r.ok) {
      onDone();
      return;
    }
    const reason = r.error.params?.backend_code;
    if (reason === "auth.totp_required" || reason === "auth.totp_wrong") {
      setAskCode(true);
      setError(reason === "auth.totp_wrong" ? t("core.error.auth.totp_wrong") : null);
      return;
    }
    setError(!signup && r.error.code === "auth_required" ? t("shell.login.bad_credentials") : errorText(r.error.code));
  };

  return (
    <Frame title={signup ? t("shell.login.signup_title") : t("shell.login.title")}>
      <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)}>
        {signup ? (
          <FormField label={t("shell.login.display_name")} htmlFor="login-name">
            <Input id="login-name" name="display_name" autoComplete="name" />
          </FormField>
        ) : null}
        <FormField label={t("shell.login.email")} htmlFor="login-email" required>
          <Input id="login-email" name="email" type="email" autoComplete="email" required />
        </FormField>
        <FormField label={t("shell.login.password")} htmlFor="login-password" required>
          <Input
            id="login-password"
            name="password"
            type="password"
            autoComplete={signup ? "new-password" : "current-password"}
            required
          />
        </FormField>
        {askCode && !signup ? (
          <FormField label={t("shell.login.totp")} hint={t("shell.login.totp_hint")} htmlFor="login-totp" required>
            <Input id="login-totp" name="totp" autoComplete="one-time-code" dir="ltr" autoFocus required />
          </FormField>
        ) : null}
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" disabled={busy}>
          {signup ? t("shell.login.signup_submit") : t("shell.login.submit")}
        </Button>
      </form>
      <Button
        type="button"
        variant="link"
        onClick={() => {
          setSignup(!signup);
          setError(null);
        }}
      >
        {signup ? t("shell.login.to_login") : t("shell.login.to_signup")}
      </Button>
    </Frame>
  );
}

function WorkspacePicker({
  transport,
  list,
  errorText,
  onPicked,
  onSignedOut,
}: {
  transport: SotunTransport;
  list: WorkspaceEntry[];
  errorText: (code: string) => string;
  onPicked: () => void;
  onSignedOut: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = (entry: WorkspaceEntry) => {
    transport.session.select(entry.workspace);
    onPicked();
  };

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    const r = await transport.session.createWorkspace(
      String(form.get("slug") ?? "").trim(),
      String(form.get("name") ?? "").trim(),
    );
    setBusy(false);
    if (r.ok) pick(r.value);
    else setError(errorText(r.error.code));
  };

  const join = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const token = String(new FormData(event.currentTarget).get("token") ?? "").trim();
    setBusy(true);
    setError(null);
    const r = await transport.session.acceptInvite(token);
    setBusy(false);
    if (r.ok) pick(r.value);
    else setError(errorText(r.error.code));
  };
  const signOut = async () => {
    await transport.session.logout();
    onSignedOut();
  };

  return (
    <Frame title={list.length > 0 ? t("shell.login.workspace_title") : t("shell.login.workspace_create_title")}>
      {list.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {list.map((entry) => (
            <li key={entry.workspace.id}>
              <Button type="button" variant="outline" className="w-full" onClick={() => pick(entry)}>
                {entry.workspace.name}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <form className="flex flex-col gap-3" onSubmit={(e) => void create(e)}>
        {list.length > 0 ? <h2 className="text-body font-medium">{t("shell.login.workspace_create_title")}</h2> : null}
        <FormField label={t("shell.login.workspace_name")} htmlFor="ws-name" required>
          <Input id="ws-name" name="name" required />
        </FormField>
        <FormField label={t("shell.login.workspace_slug")} htmlFor="ws-slug" required>
          <Input id="ws-slug" name="slug" required pattern="[a-z0-9][a-z0-9-]*" />
        </FormField>
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" disabled={busy}>
          {t("shell.login.workspace_submit")}
        </Button>
      </form>
      <form className="flex flex-col gap-3 border-t pt-3" onSubmit={(e) => void join(e)}>
        <h2 className="font-semibold">{t("shell.login.invite_title")}</h2>
        <FormField label={t("shell.login.invite_code")} htmlFor="invite-token" required>
          <Input id="invite-token" name="token" dir="ltr" autoComplete="off" required />
        </FormField>
        <Button type="submit" variant="outline" disabled={busy}>
          {t("shell.login.invite_submit")}
        </Button>
      </form>
      <Button type="button" variant="link" onClick={() => void signOut()}>
        {t("shell.login.logout")}
      </Button>
    </Frame>
  );
}
