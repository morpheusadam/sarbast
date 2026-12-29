import { STAFF_ROLES, staffReach, type StaffRole, staffRole, type User } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useToast,
} from "@sarbast/ui-kit";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";

/** The shop's way to give access: one job per person, each said in plain words. */
export function StaffRolePicker({
  roles,
  onChange,
  idPrefix,
}: {
  roles: string[];
  onChange: (roles: string[]) => void;
  idPrefix: string;
}) {
  const t = useT();
  const current = staffRole(roles);
  return (
    <fieldset className="flex flex-col gap-2" data-testid={`${idPrefix}-roles`}>
      <legend className="pb-1 text-small font-semibold">{t("core.access.staff.job")}</legend>
      {current === "custom" ? (
        <p className="text-small text-muted-foreground">{t("core.access.staff.custom_hint")}</p>
      ) : null}
      {(Object.keys(STAFF_ROLES) as StaffRole[]).map((role) => (
        <label
          key={role}
          className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 has-checked:border-primary has-checked:bg-accent"
        >
          <input
            type="radio"
            name={`${idPrefix}-job`}
            value={role}
            className="mt-1 size-4 accent-primary"
            checked={current === role}
            onChange={() => onChange([...STAFF_ROLES[role]])}
          />
          <span className="flex flex-col">
            <span className="font-medium">{t(`shell.user.role_${role}`)}</span>
            <span className="text-small text-muted-foreground">{t(`core.access.staff.can_${role}`)}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Take a person out of this company, after asking once. */
export function RemoveStaff({ user, onRemoved }: { user: User; onRemoved: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const remove = useCoreMutation("core.member.remove");
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        data-testid="remove-staff"
        onClick={() => setAsking(true)}
      >
        {t("core.access.staff.remove")}
      </Button>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("core.access.staff.remove_title", { name: user.name })}</DialogTitle>
            <DialogDescription>{t("core.access.staff.remove_body")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setAsking(false)}>
              {t("core.access.cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="min-h-11"
              data-testid="remove-staff-confirm"
              disabled={remove.isPending}
              onClick={() =>
                void remove.mutateAsync({ user_id: user.id }).then(
                  () => {
                    setAsking(false);
                    onRemoved();
                  },
                  (error: unknown) => toast.add({ title: errorText(error), type: "error" }),
                )
              }
            >
              {t("core.access.staff.remove")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** What the signed-in seller or storekeeper may open; `null` for everybody who may open everything. */
export function useStaffReach() {
  return staffReach(useCoreQuery("core.session.me", {}).data?.roles ?? []);
}

/** False for a seller and a storekeeper: the server sends them no cost, so screens show none. */
export function useSeesCost(): boolean {
  return useStaffReach() === null;
}
