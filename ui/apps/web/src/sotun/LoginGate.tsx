/**
 * Sign-in, first account and company choice for the `sotun` build mode (a real backend).
 * It shows nothing of its own once a session and a company are chosen: the shell is rendered as is.
 * The mock, web and tauri builds never import this file (see composition.ts).
 */
import { isLocked, setLocked, windowDesktopBridge } from "@sarbast/client-core";
import { SotunTransport, type WorkspaceEntry } from "@sarbast/client-sotun";
import { dirOf, isMessageKey, type Locale, locales, setAppLocale, useLocale, useT } from "@sarbast/i18n";
import type { Transport } from "@sarbast/sdk";
import {
  BrandGlyph,
  BrandMark,
  FrontDoorUpdateCard,
  EyeIcon,
  EyeOffIcon,
  MoonIcon,
  SunIcon,
  usePrefs,
} from "@sarbast/shell";
import { Button, FormField, Input, NativeSelect } from "@sarbast/ui-kit";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";

interface Company {
  entry: WorkspaceEntry;
  name: string;
}

type Phase =
  | { kind: "loading" }
  | { kind: "anon"; site: string | null }
  | { kind: "start" }
  | { kind: "pick"; list: Company[] }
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

interface Hello {
  company_name?: string;
  setup_done?: boolean;
}

/** What the selected company says about itself; an empty answer when it cannot. */
async function hello(transport: SotunTransport): Promise<Hello> {
  const r = await transport.call("sb_setup.system.hello", {});
  return r.ok ? (r.value as Hello) : {};
}

/** Open a company; a brand-new one of its owner starts in the setup wizard. */
async function open(transport: SotunTransport, entry: WorkspaceEntry): Promise<Phase> {
  transport.session.select(entry.workspace);
  if (window.location.pathname === "/") {
    const about = await hello(transport);
    if (about.setup_done === false && !about.company_name && entry.roles.includes("owner"))
      window.history.replaceState(null, "", "/setup");
  }
  // a locked screen stays locked over a reload
  if (isLocked()) window.history.replaceState(null, "", "/lock");
  return { kind: "ready" };
}

/**
 * The company record behind a new account. Its technical short name is made here and its real
 * name comes from the setup wizard, so nobody is asked for either.
 */
async function createCompany(transport: SotunTransport, name: string) {
  const random = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0"));
  return transport.session.createWorkspace(`shop-${random.join("")}`, name);
}

const SEEN_KEY = "sarbast.sotun.seen";

/** The desktop program starts with no accounts at all, so its first screen makes one instead of asking for one. */
function firstRun(transport: SotunTransport): boolean {
  return (
    windowDesktopBridge() !== null &&
    localStorage.getItem(SEEN_KEY) === null &&
    transport.session.rememberedSlug() === null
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
    if (!me.ok) {
      if (me.error.code !== "auth_required") return { kind: "failed", code: me.error.code };
      setLocked(false);
      return { kind: "anon", site: await session.site() };
    }
    localStorage.setItem(SEEN_KEY, "1");
    const list = await session.workspaces();
    if (!list.ok) return { kind: "failed", code: list.error.code };
    const remembered = session.rememberedSlug();
    const hit =
      list.value.find((w) => w.workspace.slug === remembered) ?? (list.value.length === 1 ? list.value[0] : undefined);
    if (hit) return open(transport, hit);
    if (list.value.length === 0) return { kind: "start" };
    // each company's own name, asked one at a time because the answer is per company
    const companies: Company[] = [];
    for (const entry of list.value) {
      session.select(entry.workspace, false);
      companies.push({ entry, name: (await hello(transport)).company_name || entry.workspace.name });
    }
    session.select(null, false);
    return { kind: "pick", list: companies };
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
  const signOut = async () => {
    await transport.session.logout();
    setLocked(false);
    refresh();
  };

  switch (phase.kind) {
    case "ready":
      return <>{children}</>;
    case "loading":
      return (
        <Frame title={t("shell.app.name")}>
          <p role="status" className="text-center text-muted-foreground">
            {t("shell.login.loading")}
          </p>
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
      return <AuthForm transport={transport} site={phase.site} errorText={errorText} onDone={refresh} />;
    case "start":
      return <StartCompany transport={transport} errorText={errorText} onDone={refresh} onSignOut={signOut} />;
    case "pick":
      return (
        <CompanyChooser
          transport={transport}
          errorText={errorText}
          onDone={refresh}
          list={phase.list}
          onPick={(entry) => void open(transport, entry).then(setPhase)}
          onSignOut={signOut}
        />
      );
  }
}

/** The front door's frame: the same brand panel, form column and controls on every step, light or dark. */
function Frame({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  const t = useT();
  const locale = useLocale();
  const theme = usePrefs((s) => s.theme);
  const setTheme = usePrefs((s) => s.setTheme);
  const dark = theme === "dark";

  useEffect(() => {
    const root = document.documentElement;
    root.lang = locale;
    root.dir = dirOf(locale);
    root.dataset.theme = theme;
  }, [locale, theme]);

  return (
    <main className="grid min-h-dvh bg-card text-foreground lg:grid-cols-2">
      <aside className="hidden flex-col items-center justify-center gap-8 bg-(--navy-800) p-12 text-center text-(--white) lg:flex">
        <BrandGlyph className="w-full max-w-72 text-(--gold-300)" />
        <div className="flex flex-col gap-3">
          <p className="text-display font-bold">{t("shell.app.name")}</p>
          <p className="max-w-sm text-h3 text-balance opacity-85">{t("shell.login.lead")}</p>
        </div>
      </aside>
      <div className="flex flex-col items-center gap-6 p-6">
        <div className="my-auto flex w-full max-w-sm flex-col gap-6 py-6">
          <div className="flex flex-col gap-2">
            <BrandMark className="mb-2 size-12 lg:hidden" />
            <h1 className="text-h1 font-bold">{title}</h1>
            {subtitle ? <p className="text-muted-foreground">{subtitle}</p> : null}
          </div>
          {children}
        </div>
        <div className="flex items-center gap-2">
          <NativeSelect
            aria-label={t("shell.prefs.language")}
            className="min-h-11"
            value={locale}
            onChange={(e) => setAppLocale(e.target.value as Locale)}
          >
            {locales.map((l) => (
              <option key={l} value={l}>
                {t(`shell.lang.${l}`)}
              </option>
            ))}
          </NativeSelect>
          <Button
            type="button"
            variant="ghost"
            className="size-11"
            aria-label={dark ? t("shell.login.theme_light") : t("shell.login.theme_dark")}
            onClick={() => setTheme(dark ? "light" : "dark")}
          >
            {dark ? <SunIcon aria-hidden className="size-5" /> : <MoonIcon aria-hidden className="size-5" />}
          </Button>
        </div>
      </div>
      <FrontDoorUpdateCard />
    </main>
  );
}

const PASSWORD_MIN = 8;

/** 0 too short, 1 weak, 2 fair, 3 strong. Length counts most; a mix of kinds helps. */
function strength(password: string): 0 | 1 | 2 | 3 {
  if (password.length < PASSWORD_MIN) return 0;
  const kinds = [/\p{Ll}|\p{Lo}/u, /\p{Lu}/u, /\p{N}/u, /[^\p{L}\p{N}]/u].filter((k) => k.test(password)).length;
  if (password.length >= 12 && kinds >= 2) return 3;
  return kinds >= 2 ? 2 : 1;
}

const STRENGTH = ["short", "weak", "fair", "strong"] as const;

function PasswordField({ signup }: { signup: boolean }) {
  const t = useT();
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  const level = strength(value);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor="login-password" className="text-small font-medium">
        {t("shell.login.password")}
      </label>
      {/* always left to right, like the password itself, so the eye never covers the text */}
      <div className="relative" dir="ltr">
        <Input
          id="login-password"
          name="password"
          type={shown ? "text" : "password"}
          dir="ltr"
          className="min-h-12 pe-12"
          autoComplete={signup ? "new-password" : "current-password"}
          minLength={signup ? PASSWORD_MIN : undefined}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          required
        />
        <Button
          type="button"
          variant="ghost"
          className="absolute inset-y-0 end-0 h-full w-12 text-muted-foreground"
          aria-label={shown ? t("shell.login.password_hide") : t("shell.login.password_show")}
          aria-pressed={shown}
          onClick={() => setShown(!shown)}
        >
          {shown ? <EyeOffIcon aria-hidden className="size-5" /> : <EyeIcon aria-hidden className="size-5" />}
        </Button>
      </div>
      {signup ? (
        <p className="text-small text-muted-foreground" aria-live="polite" data-testid="password-strength">
          {value ? t(`shell.login.strength_${STRENGTH[level]}`) : t("shell.login.password_hint")}
        </p>
      ) : null}
    </div>
  );
}

/** The invitation code stays out of the way until somebody says they have one. */
function InviteCode({ open: shown, onOpen }: { open: boolean; onOpen: () => void }) {
  const t = useT();
  if (!shown)
    return (
      <Button type="button" variant="link" className="min-h-11" data-testid="invite-open" onClick={onOpen}>
        {t("shell.login.invite_have")}
      </Button>
    );
  return (
    <FormField label={t("shell.login.invite_code")} htmlFor="invite-token">
      <Input id="invite-token" name="token" dir="ltr" className="min-h-11" autoComplete="off" autoFocus />
    </FormField>
  );
}

/** A site account's address on this server. It is only a name here: nothing is ever sent to it. */
const siteEmail = (username: string) => `${username.toLowerCase()}@site.sarbast.invalid`;

/**
 * Sign in with a site account. This server is asked first, so the shop opens without internet; the
 * site is asked when the account is new here, and then the account is made here too.
 */
async function siteSignIn(session: SotunTransport["session"], username: string, password: string, totp: string) {
  const email = siteEmail(username);
  const here = await session.login(email, password, totp);
  const reason = here.ok ? undefined : here.error.params?.backend_code;
  if (here.ok || here.error.code !== "auth_required" || String(reason).startsWith("auth.totp"))
    return { result: here, isNew: false };
  const there = await session.siteLogin(username, password);
  if (!there.ok) return { result: there, isNew: false };
  return { result: await session.signup(email, password, username), isNew: true };
}

function AuthForm({
  transport,
  site,
  errorText,
  onDone,
}: {
  transport: SotunTransport;
  /** Where accounts are made, when not here. */
  site: string | null;
  errorText: (code: string) => string;
  onDone: () => void;
}) {
  const t = useT();
  const [signup, setSignup] = useState(() => site === null && firstRun(transport));
  const [askCode, setAskCode] = useState(false);
  const [invited, setInvited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? "").trim();
    const email = field("email");
    const password = String(form.get("password") ?? "");
    const name = field("display_name") || email;
    const token = field("token");
    const { session } = transport;
    setBusy(true);
    setError(null);
    // accounts from before the site keep signing in with their email
    const bySite = site !== null && !email.includes("@");
    const { result: r, isNew } = bySite
      ? await siteSignIn(session, email, password, field("totp"))
      : signup
        ? { result: await session.signup(email, password, name), isNew: true }
        : { result: await session.login(email, password, field("totp")), isNew: false };
    if (!r.ok) {
      setBusy(false);
      const reason = r.error.params?.backend_code;
      if (reason === "auth.totp_required" || reason === "auth.totp_wrong") {
        setAskCode(true);
        setError(reason === "auth.totp_wrong" ? t("core.error.auth.totp_wrong") : null);
        return;
      }
      if (reason === "site.unreachable") {
        setError(t("shell.login.site_down"));
        return;
      }
      setError(
        !signup && r.error.code === "auth_required" ? t("shell.login.bad_credentials") : errorText(r.error.code),
      );
      return;
    }
    // an invited person joins that company; everybody else who is new gets their own
    let made = null;
    if (token) made = await session.acceptInvite(token);
    else if (isNew) made = await createCompany(transport, name);
    if (made?.ok) session.select(made.value.workspace);
    setBusy(false);
    if (made && !made.ok && token) {
      // signed in, but the code was refused: say so and let them try again without losing the account
      setError(errorText(made.error.code));
      setSignup(false);
      return;
    }
    onDone();
  };

  return (
    <Frame
      title={signup ? t("shell.login.signup_title") : t("shell.login.title")}
      subtitle={signup ? t("shell.login.signup_lead") : undefined}
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
        {signup ? (
          <FormField label={t("shell.login.display_name")} htmlFor="login-name">
            <Input id="login-name" name="display_name" className="min-h-12" autoComplete="name" required />
          </FormField>
        ) : null}
        <FormField label={t(site ? "shell.login.username" : "shell.login.email")} htmlFor="login-email">
          <Input
            id="login-email"
            name="email"
            type={site ? "text" : "email"}
            dir="ltr"
            className="min-h-12"
            autoComplete={site ? "username" : "email"}
            autoCapitalize="none"
            required
          />
        </FormField>
        <PasswordField signup={signup} />
        {askCode && !signup ? (
          <FormField label={t("shell.login.totp")} hint={t("shell.login.totp_hint")} htmlFor="login-totp" required>
            <Input
              id="login-totp"
              name="totp"
              autoComplete="one-time-code"
              dir="ltr"
              className="min-h-12"
              autoFocus
              required
            />
          </FormField>
        ) : null}
        {invited ? <InviteCode open onOpen={() => {}} /> : null}
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" className="mt-2 min-h-12 text-body font-semibold" disabled={busy}>
          {signup ? t("shell.login.signup_submit") : t("shell.login.submit")}
        </Button>
      </form>
      <div className="flex flex-col gap-2 border-t pt-6">
        {site ? (
          <Button
            variant="outline"
            className="min-h-12"
            data-testid="site-signup"
            render={<a href={`${site}/signup`} target="_blank" rel="noreferrer noopener" />}
          >
            {t("shell.login.to_signup")}
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            className="min-h-12"
            data-testid="login-switch"
            onClick={() => {
              setSignup(!signup);
              setError(null);
            }}
          >
            {signup ? t("shell.login.to_login") : t("shell.login.to_signup")}
          </Button>
        )}
        {invited ? null : <InviteCode open={false} onOpen={() => setInvited(true)} />}
      </div>
    </Frame>
  );
}

/** Signed in but in no company yet: make one with one press, or join with a code. */
function StartCompany({
  transport,
  errorText,
  onDone,
  onSignOut,
}: {
  transport: SotunTransport;
  errorText: (code: string) => string;
  onDone: () => void;
  onSignOut: () => void;
}) {
  const t = useT();
  const [invited, setInvited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const token = String(new FormData(event.currentTarget).get("token") ?? "").trim();
    setBusy(true);
    setError(null);
    const me = await transport.session.me();
    const name = me.ok ? me.value.user.display_name : t("shell.app.name");
    const r = token ? await transport.session.acceptInvite(token) : await createCompany(transport, name);
    setBusy(false);
    if (!r.ok) {
      setError(errorText(r.error.code));
      return;
    }
    transport.session.select(r.value.workspace);
    onDone();
  };

  return (
    <Frame title={t("shell.login.start_title")} subtitle={t("shell.login.start_lead")}>
      <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)}>
        <InviteCode open={invited} onOpen={() => setInvited(true)} />
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" className="min-h-11" disabled={busy} data-testid="start-company">
          {invited ? t("shell.login.invite_submit") : t("shell.login.start_submit")}
        </Button>
      </form>
      <Button type="button" variant="link" className="min-h-11" onClick={onSignOut}>
        {t("shell.login.logout")}
      </Button>
    </Frame>
  );
}

function CompanyChooser({
  transport,
  errorText,
  onDone,
  list,
  onPick,
  onSignOut,
}: {
  transport: SotunTransport;
  errorText: (code: string) => string;
  onDone: () => void;
  list: Company[];
  onPick: (entry: WorkspaceEntry) => void;
  onSignOut: () => void;
}) {
  const t = useT();
  const [invited, setInvited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const join = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const token = String(new FormData(event.currentTarget).get("token") ?? "").trim();
    if (!token) return;
    setBusy(true);
    setError(null);
    const r = await transport.session.acceptInvite(token);
    setBusy(false);
    if (!r.ok) {
      setError(errorText(r.error.code));
      return;
    }
    transport.session.select(r.value.workspace);
    onDone();
  };

  return (
    <Frame title={t("shell.login.workspace_title")}>
      <ul className="flex flex-col gap-2" data-testid="company-list">
        {list.map(({ entry, name }) => (
          <li key={entry.workspace.id}>
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-14 w-full justify-between gap-3 whitespace-normal text-start"
              onClick={() => onPick(entry)}
            >
              <span className="font-semibold">{name}</span>
              <span className="shrink-0 text-small text-muted-foreground">
                {entry.roles.includes("owner") ? t("shell.user.role_owner") : t("shell.login.role_staff")}
              </span>
            </Button>
          </li>
        ))}
      </ul>
      <form className="flex flex-col gap-3" onSubmit={(e) => void join(e)}>
        <InviteCode open={invited} onOpen={() => setInvited(true)} />
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        {invited ? (
          <Button type="submit" className="min-h-11" disabled={busy}>
            {t("shell.login.invite_submit")}
          </Button>
        ) : null}
      </form>
      <Button type="button" variant="link" className="min-h-11" onClick={onSignOut}>
        {t("shell.login.logout")}
      </Button>
    </Frame>
  );
}
