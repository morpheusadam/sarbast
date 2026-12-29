import { AttachmentsPanel } from "../attachments/attachments-panel";
import { decSum, intStr, isoDate, type Money, type Party, type PartyKind, toUserDecimal } from "@sarbast/client-core";
import { baseUnit, isMessageKey, useFormat, useT } from "@sarbast/i18n";
import { useModules } from "@sarbast/sdk";
import {
  Amount,
  Button,
  Checkbox,
  type DataColumn,
  DataTable,
  Kbd,
  matchKey,
  QueryState,
  StatusChip,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  PhotoField,
  TemplateMenu,
  useFormTemplates,
  useToast,
  useViewFocus,
  downloadCsv,
  lastOr,
  writeLast,
} from "@sarbast/ui-kit";
import type { PhotoUpload } from "@sotun/kit";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import {
  Download,
  ArrowLeft,
  HandCoins,
  Info,
  Layers,
  MapPin,
  MessageSquare,
  Phone,
  Plus,
  UserPlus,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  docPath,
  docStatusTone,
  docTypeKey,
  iqdOf,
  moneyTone,
  useCoreMutation,
  useDynamicT,
  useListNames,
  useCoreQuery,
  useErrorText,
  useFieldErrors,
  useMoney,
  todayIso,
  workingDate,
} from "../lib";
import { useShop, useExample } from "../shop";
import { amountError, Facts, FormDialog, Panel, Screen, SelectField, plainAmount, TextField, toMinor } from "../ui";
import { FxRateBlock, NO_FX, type FxState, useTypedBase } from "../fx";
import { PersonCard, PersonDocuments } from "./person-card";
import { PeopleList } from "./people-list";
import { MasterDialog } from "./master-lists";
import { PortalLinkButton } from "./portal-link";
import { PortalWaiting } from "./portal-waiting";
import { useAltT, useTemplateLabels } from "./template-hotkey";
import { MessageDialog } from "./messages";
import { AccountHintDialog } from "./party-hint";
import { PhonebookDialog } from "./phonebook";
import { CallLog, ClubPoints, profileForm, profileInput, ProfileFields, useProfileFacts } from "./party-profile";
import { SmsOptOut } from "./sms-optout";
import { foreignRows, statementUnits } from "./foreign-rows";
import { StatementTab } from "./statement";
import { useSeesCost } from "./staff";

const KINDS: readonly PartyKind[] = ["customer", "supplier", "both", "employee", "other"];

/** Role tags a contact can carry: the core ones plus those the enabled modules register (gold: lab). */
function usePartyRoleTags(): { tag: string; label: string }[] {
  const t = useT();
  const { enabled } = useModules();
  const core = ["colleague", "wholesaler"].map((tag) => ({ tag, labelKey: `core.party_role.${tag}` }));
  const extra = enabled.flatMap((m) => m.partyRoles ?? []);
  return [...core, ...extra].map(({ tag, labelKey }) => ({
    tag,
    label: isMessageKey(labelKey) ? t(labelKey) : tag,
  }));
}

/** Everything a party update needs, taken from the party as it is now. */
function inputOf(p: Party) {
  return {
    name: p.name,
    kind: p.kind,
    phone: p.phone,
    phone2: p.phone2,
    phone3: p.phone3,
    phone4: p.phone4,
    group: p.group,
    roles: p.roles ?? [],
    city: p.city,
    credit_limit_minor: p.credit_limit?.minor ?? null,
    tax_id: p.tax_id,
    address: p.address,
    notes: p.notes,
  };
}

/** «شهر ها» (TCITIES): the cities the contact form offers while typing. */
function CitiesDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const shop = useShop();
  return (
    <MasterDialog
      kind="city"
      title={t(shop ? "core.people.cities" : "gold.ppeople.city.title")}
      addTitle={t("gold.ppeople.city.add")}
      nameLabel={t("gold.ppeople.city.name")}
      deleteKey="F2"
      onClose={onClose}
      testId="cities"
    />
  );
}

/** «تعریف بخش ها» (TBAKHSH): the sections (departments, sellers) of the shop. */
function SectionsDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <MasterDialog
      kind="section"
      title={t("gold.ppeople.section.title")}
      addTitle={t("gold.ppeople.section.add")}
      nameLabel={t("gold.ppeople.section.name")}
      deleteKey="F2"
      onClose={onClose}
      testId="sections"
    />
  );
}

/** The opening-balance slot brings its own hook, and who fills it is only known once the profile has loaded. */
export function ContactDialog(props: { party?: Party; onClose: () => void }) {
  const slot = useModules().enabled.some((m) => m.partyOpening);
  return <ContactForm key={String(slot)} {...props} />;
}

/** New or edited contact, with client-side and server-side validation. */
function ContactForm({ party, onClose }: { party?: Party; onClose: () => void }) {
  const example = useExample();
  const t = useT();
  const cities = useListNames("city");
  const [citiesOpen, setCitiesOpen] = useState(false);
  const toast = useToast();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const create = useCoreMutation("core.party.create");
  const shop = useShop();
  // a seller adds customers only: no kind, credit limit, category or opening balance to choose
  const full = useSeesCost();
  const update = useCoreMutation("core.party.update");
  const fxCurrencies = (useCoreQuery("core.currency.list", {}).data ?? []).filter((c) => c.active && !c.base);
  const currencyOptions = [{ value: "", label: "—" }, ...fxCurrencies.map((c) => ({ value: c.code, label: c.code }))];
  const [fxRate, setFxRate] = useState<FxState>(NO_FX);
  const { typedBase, mayFill, changeFx } = useTypedBase(fxRate, setFxRate);
  const server = useFieldErrors(party ? update.error : create.error);
  const blank = {
    name: "",
    kind: "customer" as PartyKind,
    phone: "",
    phone2: "",
    phone3: "",
    phone4: "",
    group: "",
    roles: [] as string[],
    city: "",
    credit: "",
    tax_id: "",
    address: "",
    notes: "",
  };
  // groups already in use are offered while typing, so a typo does not start a new group (exam row 16)
  const knownParties = useCoreQuery("core.party.list", { kind: "all", staff: true });
  const roleTags = usePartyRoleTags();
  const knownGroups = [...new Set((knownParties.data ?? []).map((p) => p.group).filter(Boolean))].sort();
  const [form, setForm] = useState({
    name: party?.name ?? "",
    // a shop mostly adds customers: one supplier added must not turn the next person into one
    kind: party?.kind ?? (shop ? "customer" : (lastOr("contacts.kind", KINDS, "customer") as PartyKind)),
    phone: party?.phone ?? "",
    phone2: party?.phone2 ?? "",
    phone3: party?.phone3 ?? "",
    phone4: party?.phone4 ?? "",
    group: party?.group ?? "",
    roles: party?.roles ?? ([] as string[]),
    city: party?.city ?? "",
    credit: party?.credit_limit ? toUserDecimal(plainAmount(party.credit_limit)) : "",
    tax_id: party?.tax_id ?? "",
    address: party?.address ?? "",
    notes: party?.notes ?? "",
  });
  const nextCode = useCoreQuery("core.party.next_code", { kind: form.kind }, shop && !party).data?.code;
  const [profile, setProfile] = useState(() => profileForm(party));
  type ContactTemplate = Pick<typeof form, "kind" | "group" | "roles" | "city" | "credit" | "tax_id">;
  const tpl = useFormTemplates<ContactTemplate>("contact");
  const tplLabels = useTemplateLabels();
  useAltT("contact-templates");
  const openingSlot = useModules().enabled.find((m) => m.partyOpening)?.partyOpening;
  const goldPost = openingSlot?.usePost();
  const postOpening = useCoreMutation("core.opening.post");
  const blankOpen = {
    side: "owes_us" as "owes_us" | "we_owe",
    base: "",
    fx_unit: "",
    fx_amount: "",
    fx_base: "",
    gold: "",
  };
  const [open, setOpen] = useState(blankOpen);
  const [tried, setTried] = useState(false);
  const partyFields = useModules().enabled.find((m) => m.partyFields)?.partyFields;
  const setPartyPhoto = useCoreMutation("core.party.set_photo");
  const [photo, setPhoto] = useState<PhotoUpload | null>(null);
  const calls = useCoreQuery("core.party.calls", { id: party?.id ?? "" }, !!party);
  const setProfileKey = (k: string, v: string) => setProfile((pr) => ({ ...pr, [k]: v }));
  // a new contact starts with name, type and phone; the other 25 fields wait behind «More» (exam 89)
  const [more, setMore] = useState(!!party);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const creditKey = form.credit.trim() ? amountError(form.credit, baseUnit(), true) : null;
  const errors = {
    name: (tried && !form.name.trim() ? t("core.error.party.name_required") : null) ?? server.name ?? null,
    phone: tried && form.phone && !/^[+\d\s()-]{6,}$/.test(form.phone) ? t("core.validation.phone") : null,
    credit: tried && creditKey ? t(creditKey) : null,
  };
  const openBaseKey = open.base.trim() ? amountError(open.base, baseUnit(), true) : null;
  const fxUnit = open.fx_unit.trim().toUpperCase();
  const fxOk = !fxUnit || (!!toMinor(open.fx_amount, fxUnit) && !!toMinor(open.fx_base, baseUnit()));
  const openInvalid = !!openBaseKey || !fxOk;

  const submit = (again = false) => {
    setTried(true);
    if (!form.name.trim() || errors.phone || creditKey || openInvalid) return;
    const input = {
      name: form.name.trim(),
      kind: form.kind,
      phone: form.phone,
      phone2: form.phone2,
      phone3: form.phone3,
      phone4: form.phone4,
      group: form.group.trim(),
      roles: form.roles,
      city: form.city,
      credit_limit_minor: form.credit.trim() ? (toMinor(form.credit, baseUnit()) ?? intStr("0")) : null,
      tax_id: form.tax_id,
      address: form.address,
      notes: form.notes,
      profile: profileInput(profile),
    };
    const onError = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
    if (party) {
      update.mutate(
        { ...input, id: party.id },
        {
          onSuccess: (p) => {
            toast.add({ title: t("core.contact.updated_toast", { name: p.name }), type: "success" });
            onClose();
          },
          onError,
        },
      );
      return;
    }
    const saveOpening = async (partyId: string) => {
      const lines: {
        party_id: string;
        side: "owes_us" | "we_owe";
        amount_minor: ReturnType<typeof intStr>;
        unit?: string;
        base_minor?: ReturnType<typeof intStr>;
      }[] = [];
      const base = open.base.trim() ? toMinor(open.base, baseUnit()) : null;
      if (base && BigInt(base) > 0n) lines.push({ party_id: partyId, side: open.side, amount_minor: base });
      const fxAmount = fxUnit ? toMinor(open.fx_amount, fxUnit) : null;
      const fxBase = fxUnit ? toMinor(open.fx_base, baseUnit()) : null;
      if (fxUnit && fxAmount && fxBase && BigInt(fxAmount) > 0n)
        lines.push({ party_id: partyId, side: open.side, amount_minor: fxAmount, unit: fxUnit, base_minor: fxBase });
      if (lines.length > 0) await postOpening.mutateAsync({ date: isoDate(workingDate()), memo: "", lines });
      if (goldPost && open.gold.trim()) await goldPost(partyId, open.gold, open.side);
    };
    create.mutate(input, {
      onSuccess: async (p) => {
        writeLast("contacts.kind", input.kind);
        try {
          await saveOpening(p.id);
          if (photo) await setPartyPhoto.mutateAsync({ id: p.id, photo });
        } catch (e) {
          toast.add({ title: errorText(e), type: "error" });
        }
        toast.add({ title: t("core.contact.created_toast", { name: p.name }), type: "success" });
        if (again) {
          // «save and new»: a blank form for the next party, no round trip to the statement (exam 18)
          setForm(blank);
          setProfile(profileForm(undefined));
          setPhoto(null);
          setMore(false);
          setOpen(blankOpen);
          setTried(false);
          requestAnimationFrame(() =>
            document.querySelector<HTMLInputElement>('[data-testid="contact-name"]')?.focus(),
          );
          return;
        }
        onClose();
        navigate({ to: "/contacts/$id", params: { id: p.id } });
      },
      onError,
    });
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t(party ? "core.contact.edit" : "core.contact.new")}
      submitLabel={t("core.common.save")}
      pending={create.isPending || update.isPending}
      onSubmit={() => submit(false)}
      extraActions={
        party ? null : (
          <Button
            type="button"
            variant="secondary"
            disabled={create.isPending}
            onClick={() => submit(true)}
            data-testid="contact-save-new"
          >
            {t("core.contact.save_new")}
            <Kbd>Ctrl+Enter</Kbd>
          </Button>
        )
      }
      wide
      testId="contact-dialog"
    >
      {party ? null : (
        <div className="flex justify-end">
          <TemplateMenu<ContactTemplate>
            labels={tplLabels}
            templates={tpl.templates}
            today={todayIso()}
            canSave
            onApply={(x) => {
              tpl.touch(x.id, todayIso());
              set(x.payload);
              toast.add({ title: t("core.template.applied"), type: "info" });
            }}
            onSave={(name, every) =>
              tpl.save(
                name,
                {
                  kind: form.kind,
                  group: form.group,
                  roles: form.roles,
                  city: form.city,
                  credit: form.credit,
                  tax_id: form.tax_id,
                },
                every,
                todayIso(),
              )
            }
            onRemove={tpl.remove}
            testId="contact-templates"
          />
        </div>
      )}
      <div
        className="grid gap-4 md:grid-cols-2"
        onKeyDown={(e) => {
          if (!party && e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submit(true);
          }
        }}
      >
        <TextField
          example={t("core.example.person")}
          label={t("core.contact.name")}
          value={form.name}
          onChange={(v) => set({ name: v })}
          required
          error={errors.name}
          autoFocus
          testId="contact-name"
        />
        <TextField
          label={t("core.contact.code")}
          value={party?.code ?? nextCode ?? t("core.contact.code_auto")}
          onChange={() => undefined}
          disabled
          dir="ltr"
          testId="contact-code"
        />
        <TextField
          label={t("core.contact.group")}
          value={form.group}
          onChange={(v) => set({ group: v })}
          suggestions={knownGroups}
          example={t("core.cua.ex.group")}
        />
        {full ? (
          <SelectField
            label={t("core.profile.category")}
            value={profile.category}
            onChange={(v) => setProfileKey("category", v)}
            options={[
              { value: "", label: t("core.common.none") },
              { value: "cash_buyer", label: t("core.profile.cash_buyer") },
              ...(shop ? [] : [{ value: "stone_dealer", label: t("core.profile.stone_dealer") }]),
            ]}
          />
        ) : null}
        <div className="flex flex-col items-start gap-1">
          <TextField
            label={t("core.contact.city")}
            value={form.city}
            onChange={(v) => set({ city: v })}
            suggestions={cities}
            example={t("core.example.city")}
            className="w-full"
          />
          {full ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setCitiesOpen(true)}
              data-testid="contact-cities"
            >
              <MapPin aria-hidden className="size-3.5" />
              {t("gold.ppeople.city.manage")}
            </Button>
          ) : null}
          {citiesOpen ? <CitiesDialog onClose={() => setCitiesOpen(false)} /> : null}
        </div>
        {full ? (
          <SelectField
            label={t("core.contact.kind")}
            value={form.kind}
            onChange={(v) => set({ kind: v as PartyKind })}
            options={KINDS.map((k) => ({ value: k, label: t(`core.party_kind.${k}`) }))}
          />
        ) : null}
        <TextField
          label={t("core.contact.phone")}
          type="tel"
          value={form.phone}
          onChange={(v) => set({ phone: v })}
          hint={t("core.contact.sms_hint")}
          example={t("core.example.phone")}
          error={errors.phone}
        />
        <TextField
          label={t("core.contact.phone_n", { n: 2 })}
          type="tel"
          value={form.phone2}
          onChange={(v) => set({ phone2: v })}
          example={t("core.example.phone")}
        />
        <TextField
          label={t("core.contact.phone_n", { n: 3 })}
          type="tel"
          value={form.phone3}
          onChange={(v) => set({ phone3: v })}
          example={t("core.example.phone")}
        />
        <TextField
          label={t("core.profile.telegram_id")}
          value={profile.telegram_id}
          onChange={(v) => setProfileKey("telegram_id", v)}
          example={t("core.cua.ex.telegram")}
          dir="ltr"
        />
        <TextField
          className="md:col-span-2"
          label={t("core.contact.address")}
          value={form.address}
          onChange={(v) => set({ address: v })}
          example={example("address")}
        />
        <SelectField
          label={t("core.profile.currency2")}
          value={profile.currency2}
          onChange={(v) => setProfileKey("currency2", v)}
          options={currencyOptions}
          searchable
        />
        {partyFields ? (
          <partyFields.Main profile={profile} onChange={(p) => setProfile((pr) => ({ ...pr, ...p }))} />
        ) : null}
        {party || !full ? null : (
          <fieldset className="grid gap-3 md:col-span-2 md:grid-cols-2" data-testid="contact-opening">
            <legend className="text-small font-medium">{t("core.contact.opening")}</legend>
            <SelectField
              label={t("core.contact.opening_fx_unit")}
              value={open.fx_unit}
              onChange={(v) => {
                changeFx(NO_FX);
                setOpen((o) => ({ ...o, fx_unit: v, fx_amount: v ? o.fx_amount : "", fx_base: v ? o.fx_base : "" }));
              }}
              options={currencyOptions}
              searchable
            />
            <SelectField
              label={t("core.contact.opening_side")}
              value={open.side}
              onChange={(v) => setOpen((o) => ({ ...o, side: v as "owes_us" | "we_owe" }))}
              options={[
                { value: "owes_us", label: t("core.contact.filter.owes_us") },
                { value: "we_owe", label: t("core.contact.filter.we_owe") },
              ]}
            />
            {openingSlot ? (
              <openingSlot.Field value={open.gold} onChange={(v) => setOpen((o) => ({ ...o, gold: v }))} />
            ) : null}
            <TextField
              label={t("core.contact.opening_base", { unit: baseUnit() })}
              value={open.base}
              onChange={(v) => setOpen((o) => ({ ...o, base: v }))}
              inputMode="decimal"
              entry="money"
              example={t("core.cua.ex.amount")}
              dir="ltr"
              error={tried && openBaseKey ? t(openBaseKey) : null}
            />
            <TextField
              label={t("core.contact.opening_fx_amount")}
              value={open.fx_amount}
              onChange={(v) => setOpen((o) => ({ ...o, fx_amount: v }))}
              inputMode="decimal"
              entry="money"
              example={t("core.cua.ex.amount")}
              dir="ltr"
            />
            <TextField
              label={t("core.contact.opening_fx_base", { unit: baseUnit() })}
              value={open.fx_base}
              onChange={(v) => {
                typedBase(v);
                setOpen((o) => ({ ...o, fx_base: v }));
              }}
              inputMode="decimal"
              entry="money"
              example={t("core.cua.ex.amount")}
              dir="ltr"
              error={tried && !fxOk ? t("core.contact.opening_fx_invalid") : null}
            />
            {fxUnit ? (
              <FxRateBlock
                unit={fxUnit}
                date={isoDate(workingDate())}
                amount={open.fx_amount}
                value={fxRate}
                onChange={changeFx}
                onBase={(b) => {
                  if (b !== null && mayFill())
                    setOpen((o) => ({ ...o, fx_base: plainAmount({ unit: baseUnit(), minor: String(b) }) }));
                }}
              />
            ) : null}
          </fieldset>
        )}
        <fieldset className="md:col-span-2" data-testid="contact-photo">
          <legend className="text-small font-medium">{t("core.contact.photo")}</legend>
          {party ? (
            <PartyPhoto party={party} />
          ) : (
            <PhotoField
              url={photo ? `data:${photo.content_type};base64,${photo.data_base64}` : null}
              alt={form.name}
              onError={(e) => toast.add({ title: errorText(e), type: "error" })}
              onChange={setPhoto}
            />
          )}
        </fieldset>
        <div className="md:col-span-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setMore((m) => !m)}
            aria-expanded={more}
            data-testid="contact-more"
          >
            <Plus aria-hidden />
            {t("core.contact.more_fields")}
          </Button>
        </div>
        {more ? (
          <>
            <ProfileFields
              value={profile}
              onChange={setProfile}
              errors={server}
              callCount={party ? calls.data?.length : undefined}
            />
            <TextField
              label={t("core.contact.phone_n", { n: 4 })}
              type="tel"
              value={form.phone4}
              onChange={(v) => set({ phone4: v })}
              example={t("core.example.phone")}
            />
            {full ? (
              <TextField
                label={t("core.contact.credit_limit")}
                value={form.credit}
                onChange={(v) => set({ credit: v })}
                inputMode="decimal"
                entry="money"
                dir="ltr"
                example={t("core.cua.ex.amount")}
                hint={t("core.contact.credit_limit_hint")}
                error={errors.credit}
              />
            ) : null}
            <TextField
              label={t("core.contact.tax_id")}
              value={form.tax_id}
              onChange={(v) => set({ tax_id: v })}
              example={t("core.example.tax_id")}
              dir="ltr"
            />
            <TextField
              className="md:col-span-2"
              label={t("core.contact.notes")}
              value={form.notes}
              onChange={(v) => set({ notes: v })}
              example={t("core.cua.ex.notes")}
            />
            <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 md:col-span-2" data-testid="party-roles">
              <legend className="text-sm text-muted-foreground">{t("core.contact.roles")}</legend>
              {roleTags.map((r) => (
                <label key={r.tag} className="flex min-h-touch items-center gap-2">
                  <Checkbox
                    checked={form.roles.includes(r.tag)}
                    onCheckedChange={(on) =>
                      set({ roles: on === true ? [...form.roles, r.tag] : form.roles.filter((x) => x !== r.tag) })
                    }
                    data-testid={`party-role-${r.tag}`}
                  />
                  {r.label}
                </label>
              ))}
            </fieldset>
          </>
        ) : null}
      </div>
    </FormDialog>
  );
}

/** Foreign-currency balances of one party (empty when none). */
function ForeignCell({ partyId, bare = false }: { partyId: string; bare?: boolean }) {
  const money = useMoney();
  const q = useCoreQuery("core.party.foreign_balances", {});
  const rows = foreignRows(q.data, partyId);
  if (rows.length === 0) return bare ? null : <span className="text-muted-foreground">-</span>;
  return (
    <span
      className={`flex flex-col text-small tabular-nums ${bare ? "items-start" : "items-end"}`}
      data-testid={bare ? "party-card-foreign" : undefined}
    >
      {rows.map((m) => (
        <span key={m.unit}>
          <Amount value={money.amount(m)} tone={moneyTone(m)} /> {m.unit}
        </span>
      ))}
    </span>
  );
}
/** Set when F3 opens a party, so the statement takes focus once it is on screen. */
let wantStatement = false;

/** Rename, merge or dissolve the contact groups (TP-079, TP-080). */
function GroupsDialog({ parties, onClose }: { parties: readonly Party[]; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const rename = useCoreMutation("core.party.rename_group");
  const [names, setNames] = useState<Record<string, string>>({});
  const groups = [...new Set(parties.map((p) => p.group).filter(Boolean))].sort();
  const submit = async () => {
    try {
      for (const from of groups) {
        const to = names[from]?.trim();
        if (to !== undefined && to !== from) await rename.mutateAsync({ from, to });
      }
      toast.add({ title: t("core.groups.saved"), type: "success" });
      onClose();
    } catch (e) {
      toast.add({ title: errorText(e), type: "error" });
    }
  };
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("core.groups.title")}
      description={t("core.groups.hint")}
      submitLabel={t("core.common.save")}
      pending={rename.isPending}
      onSubmit={submit}
      testId="groups-dialog"
    >
      <div className="grid gap-3">
        {groups.map((g) => (
          <TextField
            noExample
            key={g}
            label={`${g} · ${t("core.groups.members", { count: parties.filter((p) => p.group === g).length })}`}
            value={names[g] ?? g}
            onChange={(v) => setNames((n) => ({ ...n, [g]: v }))}
          />
        ))}
      </div>
    </FormDialog>
  );
}

/** The list pane: search, kind and balance filters, one compact row per party. */
function PartyList({ activeId }: { activeId?: string }) {
  const full = useSeesCost();
  const t = useT();
  const money = useMoney();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const [showHidden, setShowHidden] = useState(false);
  /* Contacts menu leaves: ?open=groups opens the group editor, ?view=groups lists the groups, ?do=edit|delete
   * turns the next row pick into the edit / delete dialog of that contact. */
  const search = useSearch({ strict: false }) as { open?: string; view?: string; do?: string };
  const [editGroups, setEditGroups] = useState(search.open === "groups");
  const pickAction = search.do === "edit" || search.do === "delete" ? search.do : null;
  const list = useCoreQuery("core.party.list", { kind: "all", staff: true, all: showHidden });
  useViewFocus(search.view === "groups" ? "contact-groups-list" : undefined, !list.isPending);
  const groups = [...new Set((list.data ?? []).map((r) => r.group).filter(Boolean))].sort();

  const dt = useDynamicT();
  const extraColumns: DataColumn<Party>[] = useModules().enabled.flatMap((m) =>
    (m.partyColumns ?? []).map((c) => ({
      id: c.id,
      header: dt(c.headerKey),
      align: "end" as const,
      cell: (r: Party) => <c.cell partyId={r.id} />,
    })),
  );
  const columns: DataColumn<Party>[] = [
    {
      id: "name",
      header: t("core.contact.name"),
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-medium">{r.name}</span>
          {r.active ? null : <StatusChip tone="neutral">{t("core.contact.hidden")}</StatusChip>}
          <bdi dir="ltr" className="self-start text-caption text-muted-foreground">
            {r.code}
          </bdi>
        </span>
      ),
      sortValue: (r) => r.name,
    },
    {
      id: "balance",
      header: t("core.contact.balance"),
      align: "end",
      cell: (r) => {
        const minor = BigInt(r.balance.minor);
        return (
          <span className="inline-flex items-baseline gap-1.5">
            <Amount value={money.amount(r.balance)} tone={moneyTone(r.balance)} className="font-medium" />
            {minor !== 0n ? (
              <span className="text-caption text-muted-foreground">
                {t(minor > 0n ? "core.contact.filter.owes_us" : "core.contact.filter.we_owe")}
              </span>
            ) : null}
          </span>
        );
      },
      sortValue: (r) => money.key(r.balance),
    },
    {
      id: "foreign",
      header: t("core.contact.foreign_balance"),
      align: "end",
      cell: (r) => <ForeignCell partyId={r.id} />,
    },
    ...extraColumns,
  ];

  return (
    <QueryState
      pending={list.isPending}
      error={list.error ? errorText(list.error) : null}
      onRetry={() => list.refetch()}
      rows={8}
    >
      <div className="flex flex-col gap-2">
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          aria-pressed={showHidden}
          onClick={() => setShowHidden((v) => !v)}
        >
          {t(showHidden ? "core.contact.hide_hidden" : "core.contact.show_hidden")}
        </Button>
        {full && groups.length > 0 ? (
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            onClick={() => setEditGroups(true)}
            data-testid="contact-groups"
          >
            {t("core.groups.title")}
          </Button>
        ) : null}
        {pickAction ? (
          <p role="status" data-testid="contact-pick-action" className="rounded-md border border-dashed p-2 text-small">
            {t(pickAction === "edit" ? "core.contact.pick_edit" : "core.contact.pick_delete")}
          </p>
        ) : null}
        {search.view === "groups" ? (
          <div data-view="contact-groups-list" data-testid="contact-groups-list" className="flex flex-wrap gap-1.5">
            <span className="text-small font-medium">{t("core.groups.title")}:</span>
            {groups.length === 0 ? (
              <span className="text-small text-muted-foreground">{t("core.groups.none")}</span>
            ) : (
              groups.map((g) => (
                <StatusChip key={g} tone="neutral">
                  {g} ({(list.data ?? []).filter((r) => r.group === g).length})
                </StatusChip>
              ))
            )}
          </div>
        ) : null}
        {editGroups ? (
          <GroupsDialog
            parties={list.data ?? []}
            onClose={() => {
              setEditGroups(false);
              if (search.open) void navigate({ to: "/contacts", search: {}, replace: true });
            }}
          />
        ) : null}
        <DataTable
          testId="contact-table"
          viewKey="contacts"
          caption={t("core.contact.title")}
          columns={columns}
          rows={list.data ?? []}
          rowId={(r) => r.id}
          activeId={activeId}
          pageSize={50}
          searchText={(r) =>
            `${r.name} ${r.code} ${r.phone} ${r.phone2} ${r.phone3} ${r.phone4} ${r.group} ${(r.roles ?? []).join(" ")} ${r.city} ${r.card_id ?? ""}`
          }
          filters={[
            {
              id: "kind",
              label: t("core.contact.kind"),
              value: (r) => r.kind,
              options: KINDS.map((k) => ({ value: k, label: t(`core.party_kind.${k}`) })),
            },
            {
              id: "balance",
              label: t("core.contact.balance"),
              value: (r) =>
                BigInt(r.balance.minor) > 0n ? "owes_us" : BigInt(r.balance.minor) < 0n ? "we_owe" : "settled",
              options: (["owes_us", "we_owe", "settled"] as const).map((k) => ({
                value: k,
                label: t(`core.contact.filter.${k}`),
              })),
            },
            ...(groups.length > 0
              ? [
                  {
                    id: "group",
                    label: t("core.contact.group"),
                    value: (r: Party) => r.group,
                    options: groups.map((g) => ({ value: g, label: g })),
                  },
                ]
              : []),
          ]}
          initialSort={{ id: "name", desc: false }}
          onRowClick={(r) =>
            navigate({
              to: "/contacts/$id",
              params: { id: r.id },
              ...(pickAction ? { search: { do: pickAction } } : {}),
            })
          }
          rowMenu={(r) => [
            { label: t("core.common.open"), onRun: () => navigate({ to: "/contacts/$id", params: { id: r.id } }) },
            { label: t("core.common.copy_code"), onRun: () => void navigator.clipboard?.writeText(r.code) },
          ]}
          emptyText={t("core.contact.empty")}
        />
      </div>
    </QueryState>
  );
}

/** List and detail side by side; narrow screens show one of the two. */
function PartySplit({ activeId, children }: { activeId?: string; children: ReactNode }) {
  // the shop has its own full-width list, so a person's page is not split
  if (useShop()) return <div className="flex min-w-0 flex-col gap-4">{children}</div>;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <div className={activeId ? "hidden lg:block" : undefined}>
        <PartyList activeId={activeId} />
      </div>
      <div className={activeId ? "flex min-w-0 flex-col gap-4" : "hidden min-w-0 lg:block"}>{children}</div>
    </div>
  );
}

function NewContactButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <Button variant="outline" onClick={onClick} data-testid="contact-new">
      <UserPlus aria-hidden />
      {t("core.action.new_contact")}
    </Button>
  );
}

/** Every contact as a spreadsheet file; hidden ones are included, as the list shows them. */
function ExportContactsButton() {
  const t = useT();
  const list = useCoreQuery("core.party.list", { staff: true });
  const exportCsv = () =>
    downloadCsv("contacts", [
      [
        t("core.contact.code"),
        t("core.contact.name"),
        t("core.contact.kind"),
        t("core.contact.phone"),
        `${t("core.contact.phone")} 2`,
        `${t("core.contact.phone")} 3`,
        `${t("core.contact.phone")} 4`,
        t("core.contact.group"),
        t("core.contact.city"),
        t("core.contact.balance"),
        t("core.contact.credit_limit"),
        t("core.contact.tax_id"),
        t("core.contact.address"),
        t("core.contact.notes"),
      ],
      ...(list.data ?? []).map((p) => [
        p.code,
        p.name,
        t(`core.party_kind.${p.kind}`),
        p.phone,
        p.phone2,
        p.phone3,
        p.phone4,
        p.group,
        p.city,
        plainAmount(p.balance),
        p.credit_limit ? plainAmount(p.credit_limit) : "",
        p.tax_id,
        p.address,
        p.notes,
      ]),
    ]);

  return (
    <Button variant="outline" onClick={exportCsv} disabled={!list.data?.length} data-testid="contact-export">
      <Download aria-hidden />
      {t("core.report.export_csv")}
    </Button>
  );
}

/** Moves a balance from one party to another (a hawale between parties), in the base currency. */
function PartyTransferDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const transfer = useCoreMutation("core.party.transfer");
  const errors = useFieldErrors(transfer.error);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState<string>(workingDate());
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const unit = baseUnit();
  const required = t("core.validation.required");
  const badAmount = amountError(amount, unit);
  const options = (parties.data ?? []).map((p) => ({ value: p.id, label: p.name }));
  const submit = () => {
    setTried(true);
    if (!from || !to || from === to || badAmount) return;
    transfer.mutate(
      {
        from_party_id: from,
        to_party_id: to,
        amount_minor: toMinor(amount, unit)!,
        date: isoDate(date || todayIso()),
        reason: reason.trim() || undefined,
      },
      {
        onSuccess: () => {
          toast.add({ title: t("core.party.transfer_done"), type: "success" });
          onClose();
        },
      },
    );
  };
  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t("core.party.transfer")}
      description={t("core.party.transfer_hint")}
      submitLabel={t("core.common.save")}
      pending={transfer.isPending}
      onSubmit={submit}
      testId="party-transfer-dialog"
    >
      <div className="grid gap-4">
        <SelectField
          label={t("core.party.transfer_from")}
          value={from}
          onChange={setFrom}
          options={options}
          searchable
          placeholder="—"
          error={tried && !from ? required : errors.from_party_id}
          required
          testId="transfer-from"
        />
        <SelectField
          label={t("core.party.transfer_to")}
          value={to}
          onChange={setTo}
          options={options}
          searchable
          placeholder="—"
          error={tried && !to ? required : tried && from === to ? t("core.party.transfer_same") : errors.to_party_id}
          required
          testId="transfer-to"
        />
        <TextField
          label={`${t("core.money.amount")} (${unit})`}
          value={amount}
          onChange={setAmount}
          inputMode="decimal"
          entry="money"
          error={tried && badAmount ? t(badAmount) : errors.amount_minor}
          required
          testId="transfer-amount"
        />
        <TextField label={t("core.invoice.date")} value={date} onChange={setDate} warnDate type="date" />
        <TextField
          label={t("core.expense.reason")}
          value={reason}
          onChange={setReason}
          example={t("core.cua.ex.reason")}
        />
      </div>
      {transfer.error ? (
        <p role="alert" className="text-small text-destructive">
          {errorText(transfer.error)}
        </p>
      ) : null}
    </FormDialog>
  );
}
/** Customers and suppliers: the list, with the detail pane waiting for a pick. */
export function ContactsScreen() {
  const full = useSeesCost();
  const t = useT();
  const shop = useShop();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { new?: string; open?: string };
  const [creatingState, setCreating] = useState(false);
  const creating = creatingState || Boolean(search.new);
  const [transferring, setTransferring] = useState(false);
  const [phonebook, setPhonebook] = useState(search.open === "phonebook");
  const [cityList, setCityList] = useState(false);
  const [sectionList, setSectionList] = useState(false);

  const close = () => {
    setCreating(false);
    if (search.new) navigate({ to: "/contacts", search: {}, replace: true });
  };

  return (
    <Screen
      title={t("core.contact.title")}
      description={t("core.contact.description")}
      actions={
        <>
          {shop ? (
            <>
              {full ? (
                <>
                  <Button variant="outline" render={<Link to="/contacts/debts" />}>
                    {t("core.people.debts.title")}
                  </Button>
                  <Button variant="outline" render={<Link to="/contacts/follow-ups" />} data-testid="follow-open">
                    {t("core.people.follow.title")}
                  </Button>
                </>
              ) : null}
            </>
          ) : null}
          <ExportContactsButton />
          {full ? (
            <>
              <Button variant="outline" onClick={() => setPhonebook(true)} data-testid="phonebook-open">
                <Phone aria-hidden className="size-3.5" />
                {t("gold.ppeople.phonebook.open")}
              </Button>
              <Button variant="outline" onClick={() => setCityList(true)} data-testid="cities-open">
                <MapPin aria-hidden className="size-3.5" />
                {t(shop ? "core.people.cities" : "gold.ppeople.city.title")}
              </Button>
              <Button variant="outline" onClick={() => setSectionList(true)} data-testid="sections-open">
                <Layers aria-hidden className="size-3.5" />
                {t(shop ? "core.people.sections" : "gold.ppeople.section.open")}
              </Button>
              <Button variant="outline" onClick={() => setTransferring(true)} data-testid="party-transfer-open">
                {t("core.party.transfer")}
              </Button>
            </>
          ) : null}
          <NewContactButton onClick={() => setCreating(true)} />
        </>
      }
    >
      <PortalWaiting />
      {shop ? (
        <PeopleList />
      ) : (
        <PartySplit>
          <p className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">
            {t("core.contact.pick")}
          </p>
        </PartySplit>
      )}
      {creating ? <ContactDialog onClose={close} /> : null}
      {transferring ? <PartyTransferDialog onClose={() => setTransferring(false)} /> : null}
      {phonebook ? (
        <PhonebookDialog
          onClose={() => {
            setPhonebook(false);
            if (search.open) void navigate({ to: "/contacts", search: {}, replace: true });
          }}
        />
      ) : null}
      {cityList ? <CitiesDialog onClose={() => setCityList(false)} /> : null}
      {sectionList ? <SectionsDialog onClose={() => setSectionList(false)} /> : null}
    </Screen>
  );
}

/** Invoices, receipts and payments of one party. */
function usePartyDocuments(partyId: string, enabled = true) {
  const buys = useSeesCost();
  const sales = useCoreQuery("core.invoice.list", { kind: "sale" }, enabled);
  const purchases = useCoreQuery("core.invoice.list", { kind: "purchase" }, enabled && buys);
  const payments = useCoreQuery("core.money.list", {}, enabled);
  const queries = buys ? [sales, purchases, payments] : [sales, payments];
  const failed = queries.find((q) => q.error)?.error;

  const rows = [
    ...[...(sales.data ?? []), ...(purchases.data ?? [])]
      .filter((d) => d.party_id === partyId)
      .map((d) => ({
        id: d.id,
        number: d.number,
        type: d.kind === "sale" ? ("sale" as const) : ("purchase" as const),
        date: d.date,
        amount: d.total,
        status: d.status,
      })),
    ...(payments.data ?? [])
      .filter((d) => d.party_id === partyId)
      .map((d) => ({ id: d.id, number: d.number, type: d.kind, date: d.date, amount: d.amount, status: d.status })),
  ];
  return { queries, failed, rows };
}

/** Where the account stands: last paper, unfinished ones, cheques and instalments still open. */
function AccountStatus({ party }: { party: Party }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  // the shop asks the server for the two figures; the other editions count their whole lists
  const shop = useShop();
  const { rows } = usePartyDocuments(party.id, !shop);
  const newest = useCoreQuery("core.party.documents", { id: party.id, limit: 1 }, shop).data;
  const waiting = useCoreQuery("core.party.documents", { id: party.id, status: "draft", limit: 1 }, shop).data;
  const full = useSeesCost();
  const cheques = useCoreQuery("core.cheque.list", {}, full).data ?? [];
  const plans = useCoreQuery("core.instalment.list", {}).data ?? [];
  const dueAll = useCoreQuery("core.instalment.due", {
    party_id: party.id,
    days: 30,
    date: isoDate(workingDate()),
  }).data;
  const nextDue = [...(dueAll?.overdue ?? []), ...(dueAll?.upcoming ?? [])][0];

  const last = shop
    ? (newest?.rows[0] ?? null)
    : rows.reduce<(typeof rows)[number] | null>((a, b) => (!a || b.date > a.date ? b : a), null);
  const drafts = shop ? (waiting?.total ?? 0) : rows.filter((r) => r.status === "draft").length;
  // The cheque list carries the party by name only.
  const pending = cheques.filter(
    (c) => c.party_name === party.name && ["on_hand", "deposited", "issued"].includes(c.status),
  );
  const owed = plans
    .filter((p) => p.party_id === party.id && p.status === "active")
    .flatMap((p) => p.lines)
    .filter((l) => l.status === "open");
  if (!last && pending.length === 0 && owed.length === 0) return null;

  const counted = (amounts: readonly Money[]) =>
    amounts.length === 0 ? (
      t("core.common.none")
    ) : (
      <>
        {fmt.number(amounts.length)} · <Amount value={money.amount(iqdOf(decSum(amounts.map((a) => a.minor))))} />
      </>
    );

  return (
    <div data-testid="contact-account-status">
      <Facts
        items={[
          {
            label: t("core.contact.last_document"),
            value: last ? (
              <>
                <bdi dir="ltr">{last.number}</bdi> · {fmt.date(last.date)}
              </>
            ) : (
              t("core.common.none")
            ),
          },
          { label: t("core.contact.draft_documents"), value: fmt.number(drafts) },
          ...(full ? [{ label: t("core.contact.open_cheques"), value: counted(pending.map((c) => c.amount)) }] : []),
          { label: t("core.contact.open_instalments"), value: counted(owed.map((l) => l.amount)) },
          ...(nextDue
            ? [
                {
                  label: t("core.contact.next_instalment"),
                  value: (
                    <>
                      {fmt.date(nextDue.due_date)} · {money.full(nextDue.payable)}
                    </>
                  ),
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}

/** The party's papers, newest first. */
function PartyDocuments({ partyId }: { partyId: string }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const { queries, failed, rows } = usePartyDocuments(partyId);
  type Row = (typeof rows)[number];

  const columns: DataColumn<Row>[] = [
    { id: "date", header: t("core.invoice.date"), cell: (r) => fmt.date(r.date), sortValue: (r) => r.date },
    {
      id: "number",
      header: t("core.invoice.number"),
      cell: (r) => <bdi dir="ltr">{r.number}</bdi>,
      sortValue: (r) => r.number,
    },
    { id: "type", header: t("core.money.kind"), cell: (r) => t(docTypeKey(r.type)) },
    {
      id: "amount",
      header: t("core.money.amount"),
      align: "end",
      cell: (r) => <Amount value={money.amount(r.amount)} />,
      sortValue: (r) => money.key(r.amount),
    },
    {
      id: "status",
      header: t("core.invoice.status"),
      cell: (r) => <StatusChip tone={docStatusTone[r.status]}>{t(`core.status.${r.status}`)}</StatusChip>,
    },
  ];

  return (
    <QueryState
      pending={queries.some((q) => q.isPending)}
      error={failed ? errorText(failed) : null}
      onRetry={() => {
        for (const q of queries) q.refetch();
      }}
      rows={4}
    >
      <DataTable
        caption={t("core.contact.documents")}
        viewKey="contact-documents"
        columns={columns}
        rows={rows}
        rowId={(r) => r.id}
        initialSort={{ id: "date", desc: true }}
        onRowClick={(r) => {
          const path = docPath({ type: r.type, id: r.id });
          if (path) navigate({ to: path });
        }}
        emptyText={t("core.contact.documents_empty")}
      />
    </QueryState>
  );
}

/** What falls due by today, tomorrow and after; hidden while nothing is dated ahead. */
function SettlementDates({ partyId }: { partyId: string }) {
  const t = useT();
  const money = useMoney();
  const split = useCoreQuery("core.party.value_dates", { id: partyId, as_of: isoDate(todayIso()) }).data;
  if (!split || (split.tomorrow.minor === "0" && split.later.minor === "0")) return null;
  const value = (m: Money) => <bdi dir="ltr">{money.amount(m)}</bdi>;
  return (
    <div data-testid="contact-value-dates">
      <Facts
        items={[
          { label: t("core.contact.settle_today"), value: value(split.due) },
          { label: t("core.contact.settle_tomorrow"), value: value(split.tomorrow) },
          { label: t("core.contact.settle_later"), value: value(split.later) },
        ]}
      />
    </div>
  );
}

/** One party: balance in words, actions, module panels and the statement, documents and info tabs. */
export function ContactScreen() {
  const full = useSeesCost();
  const t = useT();
  const shop = useShop();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const registry = useModules();
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const [pick, setPick] = useState({ id: "", unit: "" });
  const statUnit = pick.id === id ? pick.unit : "";
  const st = useCoreQuery("core.party.statement", statUnit ? { id, unit: statUnit } : { id });
  const d = st.data;
  const panels = registry.enabled.flatMap((m) => m.partyPanels ?? []);
  const p = d?.party;
  const profileFacts = useProfileFacts(p);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(false);
  const [hinting, setHinting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const search = useSearch({ strict: false }) as { sms?: string; do?: string };
  const [writing, setWriting] = useState(search.sms === "1");
  useEffect(() => {
    if (search.sms) void navigate({ to: `/contacts/${id}`, search: {}, replace: true });
  }, [search.sms, id, navigate]);
  /* From the Contacts menu (?do=edit|delete): open that dialog once the contact has loaded, then drop the param. */
  const wanted = search.do;
  const [seenDo, setSeenDo] = useState<string | undefined>(undefined);
  if (!wanted && seenDo) setSeenDo(undefined);
  if (wanted && p && seenDo !== wanted) {
    setSeenDo(wanted);
    if (wanted === "edit") setEditing(true);
    if (wanted === "delete") setDeleting(true);
  }
  useEffect(() => {
    if (!wanted || !p) return;
    void navigate({ to: `/contacts/${id}`, search: {}, replace: true });
  }, [wanted, p, id, navigate]);
  const toast = useToast();
  const roleTags = usePartyRoleTags();
  const roleLabel = (tag: string) => roleTags.find((r) => r.tag === tag)?.label ?? tag;
  const update = useCoreMutation("core.party.update");
  const remove = useCoreMutation("core.party.delete");
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const toggleHidden = (party: Party) =>
    update.mutate(
      { ...inputOf(party), id: party.id, active: !party.active },
      {
        onSuccess: () =>
          toast.add({
            title: t(party.active ? "core.contact.hidden_toast" : "core.contact.shown_toast", { name: party.name }),
            type: "success",
          }),
        onError: fail,
      },
    );
  const [tab, setTab] = useState("statement");
  const statementRef = useRef<HTMLDivElement>(null);

  const focusStatement = () => {
    const root = statementRef.current;
    if (!root) return;
    (root.querySelector<HTMLElement>("[data-statement-row]") ?? root).focus();
  };

  // F3: open the focused party of the list on its statement, or jump to the statement of the open one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!matchKey(e, "party")) return;
      e.preventDefault();
      const row = document.activeElement?.closest<HTMLElement>("[data-testid=contact-table] [data-row-id]");
      const target = row?.dataset.rowId;
      setTab("statement");
      if (target && target !== id) {
        wantStatement = true;
        navigate({ to: "/contacts/$id", params: { id: target } });
      } else requestAnimationFrame(focusStatement);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [id, navigate]);

  useEffect(() => {
    if (!wantStatement || p?.id !== id) return;
    wantStatement = false;
    requestAnimationFrame(focusStatement);
  }, [p?.id, id]);

  const balance = p ? BigInt(p.balance.minor) : 0n;
  const word = balance > 0n ? "owes_us" : balance < 0n ? "we_owe" : "settled";

  return (
    <Screen
      title={p?.name ?? t("core.common.loading")}
      leading={p ? <StatusChip tone="neutral">{t(`core.party_kind.${p.kind}`)}</StatusChip> : null}
      actions={
        <>
          {p && (p.kind === "customer" || p.kind === "both") ? (
            <Button render={<Link to="/sales/new" />}>
              <Plus aria-hidden />
              {t("core.action.new_sale")}
            </Button>
          ) : null}
          {p && p.kind !== "employee" && p.kind !== "other" ? (
            <Button
              variant="outline"
              render={<Link to="/money" search={{ new: p.kind === "supplier" ? "payment" : "receipt", party: p.id }} />}
            >
              <HandCoins aria-hidden />
              {t(p.kind === "supplier" ? "core.action.pay" : "core.action.receive")}
            </Button>
          ) : null}
          {full && p && (p.kind === "customer" || p.kind === "both") ? <PortalLinkButton partyId={p.id} /> : null}
          <NewContactButton onClick={() => setCreating(true)} />
        </>
      }
    >
      <PartySplit activeId={id}>
        <Button
          variant="ghost"
          size="sm"
          className={shop ? "self-start" : "self-start lg:hidden"}
          render={<Link to="/contacts" />}
        >
          <ArrowLeft aria-hidden className="rtl:rotate-180" />
          {t("core.contact.back")}
        </Button>
        <QueryState
          pending={st.isPending}
          error={st.error ? errorText(st.error) : null}
          onRetry={() => st.refetch()}
          rows={6}
        >
          {d && p ? (
            <>
              <Panel>
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="flex flex-col gap-1">
                    <span className="text-small text-muted-foreground">{t(`core.contact.filter.${word}`)}</span>
                    <Amount
                      value={money.amount({
                        unit: p.balance.unit,
                        minor: intStr(balance < 0n ? -balance : balance),
                      })}
                      unit={fmt.currency(p.balance.unit)}
                      tone={moneyTone(p.balance)}
                      className="text-h3"
                    />
                    <ForeignCell partyId={p.id} bare />
                  </div>
                  {p.phone ? (
                    <a
                      href={`tel:${p.phone}`}
                      className="inline-flex items-center gap-1.5 text-brand-text hover:underline"
                    >
                      <Phone aria-hidden className="size-3.5" />
                      <bdi dir="ltr">{p.phone}</bdi>
                    </a>
                  ) : null}
                  {p.phone ? (
                    <Button variant="outline" onClick={() => setWriting(true)}>
                      <MessageSquare aria-hidden className="size-3.5" />
                      {t("core.sms.button")}
                    </Button>
                  ) : null}
                  <Button variant="outline" onClick={() => setHinting(true)} data-testid="account-hint-open">
                    <Info aria-hidden className="size-3.5" />
                    {t("gold.ppeople.hint.open")}
                  </Button>
                </div>
                <SettlementDates partyId={p.id} />
                {shop ? <PersonCard partyId={p.id} /> : null}
                <AccountStatus party={p} />
              </Panel>
              {panels.length > 0 ? (
                <div className="grid gap-4 md:grid-cols-2">
                  {panels.map((Panel_, n) => (
                    <Panel_ key={n} partyId={p.id} />
                  ))}
                </div>
              ) : null}
              <Tabs value={tab} onValueChange={(v) => setTab(String(v))}>
                <TabsList>
                  <TabsTrigger value="statement">{t("core.contact.statement")}</TabsTrigger>
                  <TabsTrigger value="documents">{t("core.contact.documents")}</TabsTrigger>
                  <TabsTrigger value="info">{t("core.contact.info")}</TabsTrigger>
                  <TabsTrigger value="calls">{t("core.calls.title")}</TabsTrigger>
                </TabsList>
                <TabsContent value="statement">
                  <div ref={statementRef} tabIndex={-1} className="outline-none">
                    <Panel testId="contact-statement">
                      <StatementTab
                        key={p.id}
                        statement={d}
                        units={(shop ? d.units : undefined) ?? statementUnits(baseUnit(), d.balances)}
                        onUnit={(u) => setPick({ id, unit: u === baseUnit() ? "" : u })}
                      />
                    </Panel>
                  </div>
                </TabsContent>
                <TabsContent value="documents">
                  {shop ? <PersonDocuments partyId={p.id} /> : <PartyDocuments partyId={p.id} />}
                  <AttachmentsPanel key={`att-${p.id}`} ownerKind="party" ownerId={p.id} />
                </TabsContent>
                <TabsContent value="calls">
                  <CallLog key={p.id} partyId={p.id} />
                  <ClubPoints key={`club-${p.id}`} partyId={p.id} />
                </TabsContent>
                <TabsContent value="info">
                  <Panel>
                    <PartyPhoto key={p.id} party={p} />
                    {full ? (
                      <>
                        <PartyCard key={`card-${p.id}`} party={p} />
                        <SmsOptOut key={`sms-${p.id}`} partyId={p.id} />
                      </>
                    ) : null}
                    <Facts
                      items={[
                        { label: t("core.contact.code"), value: <bdi dir="ltr">{p.code}</bdi> },
                        {
                          label: t("core.contact.phone"),
                          value: p.phone ? <bdi dir="ltr">{p.phone}</bdi> : t("core.common.none"),
                        },
                        {
                          label: t("core.contact.more_phones"),
                          value: [p.phone2, p.phone3, p.phone4].some(Boolean) ? (
                            <bdi dir="ltr">{[p.phone2, p.phone3, p.phone4].filter(Boolean).join(" · ")}</bdi>
                          ) : (
                            t("core.common.none")
                          ),
                        },
                        { label: t("core.contact.group"), value: p.group || t("core.common.none") },
                        {
                          label: t("core.contact.roles"),
                          value: (p.roles ?? []).map((r) => roleLabel(r)).join("، ") || t("core.common.none"),
                        },
                        { label: t("core.contact.city"), value: p.city || t("core.common.none") },
                        { label: t("core.contact.address"), value: p.address || t("core.common.none") },
                        { label: t("core.contact.tax_id"), value: p.tax_id || t("core.common.none") },
                        {
                          label: t("core.contact.credit_limit"),
                          value: p.credit_limit ? (
                            <Amount value={money.amount(p.credit_limit)} />
                          ) : (
                            t("core.contact.no_limit")
                          ),
                        },
                        { label: t("core.contact.notes"), value: p.notes || t("core.common.none") },
                        ...profileFacts,
                      ]}
                    />
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button variant="outline" onClick={() => setEditing(true)}>
                        {t("core.contact.edit")}
                      </Button>
                      <Button variant="outline" disabled={update.isPending} onClick={() => toggleHidden(p)}>
                        {t(p.active ? "core.contact.hide" : "core.contact.unhide")}
                      </Button>
                      {full ? (
                        <Button variant="ghost" onClick={() => setDeleting(true)}>
                          {t("core.contact.delete")}
                        </Button>
                      ) : null}
                    </div>
                  </Panel>
                </TabsContent>
              </Tabs>
            </>
          ) : null}
        </QueryState>
      </PartySplit>
      {creating ? <ContactDialog onClose={() => setCreating(false)} /> : null}
      {writing && p ? (
        <MessageDialog
          party={p}
          balance={`${money.full({ unit: p.balance.unit, minor: intStr(balance < 0n ? -balance : balance) })} (${t(`core.contact.filter.${word}`)})`}
          onClose={() => setWriting(false)}
        />
      ) : null}
      {editing && p ? <ContactDialog party={p} onClose={() => setEditing(false)} /> : null}
      {hinting && p ? (
        <AccountHintDialog
          party={p}
          onClose={() => setHinting(false)}
          onSms={() => setWriting(true)}
          onStatement={() => {
            setTab("statement");
            window.setTimeout(() => statementRef.current?.focus(), 0);
          }}
          onEdit={() => setEditing(true)}
        />
      ) : null}
      {deleting && p ? (
        <FormDialog
          open
          onOpenChange={setDeleting}
          title={t("core.contact.delete")}
          description={t("core.contact.delete_hint", { name: p.name })}
          submitLabel={t("core.contact.delete")}
          pending={remove.isPending}
          onSubmit={() =>
            remove.mutate(
              { id: p.id },
              {
                onSuccess: () => {
                  toast.add({ title: t("core.contact.deleted_toast", { name: p.name }), type: "success" });
                  setDeleting(false);
                  navigate({ to: "/contacts" });
                },
                onError: fail,
              },
            )
          }
        >
          {null}
        </FormDialog>
      ) : null}
    </Screen>
  );
}

function PartyPhoto({ party }: { party: Party }) {
  const toast = useToast();
  const errorText = useErrorText();
  const photo = useCoreQuery("core.party.photo", { id: party.id }, party.has_photo === true);
  const save = useCoreMutation("core.party.set_photo");
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  return (
    <div className="mb-4">
      <PhotoField
        url={party.has_photo ? photo.data?.data_url : null}
        alt={party.name}
        busy={save.isPending}
        onError={fail}
        onChange={(next) => save.mutate({ id: party.id, photo: next }, { onError: fail })}
      />
    </div>
  );
}

/** The contact's RFID card: a keyboard-mode reader types the id and presses Enter. */
function PartyCard({ party }: { party: Party }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const save = useCoreMutation("core.party.set_card");
  const [card, setCard] = useState(party.card_id ?? "");
  return (
    <form
      className="mb-4 flex max-w-md items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(
          { id: party.id, card_id: card.trim() },
          {
            onSuccess: (r) => {
              setCard(r.card_id);
              toast.add({ title: t("core.contact.card_saved"), type: "success" });
            },
            onError: (err) => toast.add({ title: errorText(err), type: "error" }),
          },
        );
      }}
    >
      <TextField
        example={t("core.example.card")}
        label={t("core.contact.card")}
        value={card}
        onChange={setCard}
        testId="contact-card"
      />
      <Button type="submit" variant="outline" disabled={save.isPending}>
        {t("core.common.save")}
      </Button>
    </form>
  );
}
