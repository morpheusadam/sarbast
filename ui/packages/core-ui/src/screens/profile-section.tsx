import type { SessionMe } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, FormField, Input, useToast } from "@sarbast/ui-kit";
import { type FormEvent, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { useShop } from "../shop";
import { Panel } from "../ui";

/** Your own name and e-mail; absent when the backend cannot change them. */
export function ProfileSection() {
  const me = useCoreQuery("core.session.me", {}).data;
  return useShop() && me?.can_edit_profile ? <ProfileForm key={`${me.display_name}:${me.email}`} me={me} /> : null;
}

function ProfileForm({ me }: { me: SessionMe }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const save = useCoreMutation("core.account.profile");
  const [name, setName] = useState(me.display_name);
  const [email, setEmail] = useState(me.email);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const changed = name.trim() !== me.display_name || email.trim() !== me.email;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    void save.mutateAsync({ display_name: name.trim(), email: email.trim(), current_password: password }).then(
      () => {
        setPassword("");
        toast.add({ title: t("core.access.profile.saved"), type: "success" });
      },
      (err: unknown) => setError(errorText(err)),
    );
  };
  return (
    <Panel title={t("core.access.profile.title")}>
      <form className="flex max-w-md flex-col gap-3" onSubmit={submit} data-testid="profile-form">
        <FormField label={t("core.access.profile.name")} htmlFor="profile-name" required>
          <Input
            id="profile-name"
            required
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </FormField>
        <FormField label={t("core.access.profile.email")} htmlFor="profile-email" required>
          <Input
            id="profile-email"
            type="email"
            dir="ltr"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </FormField>
        <FormField
          label={t("core.access.profile.password")}
          hint={t("core.access.profile.password_hint")}
          htmlFor="profile-password"
          required
        >
          <Input
            id="profile-password"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </FormField>
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" className="min-h-11" disabled={!changed || save.isPending}>
          {t("core.access.profile.save")}
        </Button>
      </form>
    </Panel>
  );
}
