import { useT } from "@sarbast/i18n";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, useViewFocus } from "@sarbast/ui-kit";
import { useSearch } from "@tanstack/react-router";
import { Code2 } from "lucide-react";
import { useShop } from "../shop";
import { Panel, Screen } from "../ui";

const OPENAPI_LABEL = "OpenAPI 3.1";
const ROUTE_SHAPE = "/api/v1/t/<workspace>/<app>/<model>";
const OPENAPI_PATH = "/api/openapi.json";
const HEALTH_PATH = "/healthz";
const MCP_PATH = "/mcp/<workspace>";
const ROWS = [
  ["lists", "GET", "ledger/unit, ledger/account, party/party, stock/item, stock/warehouse, money/cash_account"],
  ["tags", "GET", "gold/tag?filter=...&sort=...; _sync/changes for updated-since"],
  ["documents", "GET", "trade/invoice, money/payment, ledger/journal_entry; POST cap/sb_trade.* to create"],
  ["party_balance", "POST", "cap/sb_party.party.statement, cap/sb_gold.party.balance"],
  ["stock", "POST", "cap/sb_stock.report.stock_valuation, cap/sb_gold.report.stock_by_karat"],
  ["health", "GET", "/healthz"],
] as const;

/** Developer page: how websites, shops and other software reach the data through the HTTP API. */
export function DeveloperScreen() {
  const t = useT();
  const { view } = useSearch({ strict: false }) as { view?: string };
  useViewFocus(view, true);
  const shop = useShop();
  const rows = ROWS.filter(([, , path]) => !shop || !path.includes("gold"));
  const online = typeof navigator === "undefined" ? true : navigator.onLine;
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const curl = `curl -H "Authorization: Bearer <token>" ${origin}/api/v1/t/<workspace>/party/party?limit=20`;
  const mcpUrl = origin + MCP_PATH;
  const mcpConfig = JSON.stringify(
    { mcpServers: { sarbast: { type: "http", url: mcpUrl, headers: { Authorization: "Bearer <token>" } } } },
    null,
    2,
  );
  return (
    <Screen title={t("core.dev.title")} description={t("core.dev.description")} testId="developer">
      <div className="grid gap-4 xl:grid-cols-3">
        <div data-view="api" className="xl:col-span-1">
          <Panel title={t("core.dev.connect")}>
            <dl className="flex flex-col gap-2 text-small" dir="ltr">
              <div>
                <dt className="text-caption text-muted-foreground">{t("core.dev.base")}</dt>
                <dd className="font-mono">{origin + ROUTE_SHAPE}</dd>
              </div>
              <div>
                <dt className="text-caption text-muted-foreground">{OPENAPI_LABEL}</dt>
                <dd>
                  <a className="font-mono text-brand-text hover:underline" href={OPENAPI_PATH}>
                    {OPENAPI_PATH}
                  </a>
                </dd>
              </div>
              <div>
                <dt className="text-caption text-muted-foreground">{t("core.dev.example")}</dt>
                <dd className="break-all font-mono text-caption">{curl}</dd>
              </div>
            </dl>
            <p className="flex items-center gap-2 text-caption text-muted-foreground">
              <Code2 aria-hidden className="size-4" />
              {t("core.dev.auth_hint")}
            </p>
          </Panel>
        </div>
        <Panel title={t("core.dev.resources")} className="xl:col-span-2">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("core.dev.col_what")}</TableHead>
                <TableHead>{t("core.dev.col_method")}</TableHead>
                <TableHead>{t("core.dev.col_path")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(([id, method, path]) => (
                <TableRow key={id}>
                  <TableCell>{t(`core.dev.res.${id}`)}</TableCell>
                  <TableCell dir="ltr" className="font-mono">
                    {method}
                  </TableCell>
                  <TableCell dir="ltr" className="font-mono text-caption">
                    {path}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="text-caption text-muted-foreground">{t("core.dev.rest_hint")}</p>
        </Panel>
        <Panel title={t("core.dev.mcp_title")} className="xl:col-span-3">
          <dl className="flex flex-col gap-2 text-small" dir="ltr">
            <div>
              <dt className="text-caption text-muted-foreground">{t("core.dev.mcp_url")}</dt>
              <dd className="font-mono" data-testid="developer-mcp-url">
                {mcpUrl}
              </dd>
            </div>
            <div>
              <dt className="text-caption text-muted-foreground">{t("core.dev.mcp_client")}</dt>
              <dd>
                <pre className="overflow-x-auto rounded-md bg-muted p-2 font-mono text-caption">{mcpConfig}</pre>
              </dd>
            </div>
          </dl>
          <p className="text-caption text-muted-foreground">{t("core.dev.mcp_hint")}</p>
          <p className="text-caption text-muted-foreground">{t("core.dev.mcp_tip")}</p>
        </Panel>
        <div data-view="changes" className="xl:col-span-3">
          <Panel title={t("core.dev.changes_title")}>
            <p className="text-small">{t("core.dev.changes_body")}</p>
            <a className="font-mono text-caption text-brand-text hover:underline" href={OPENAPI_PATH} dir="ltr">
              {OPENAPI_PATH}
            </a>
          </Panel>
        </div>
        <div data-view="diagnostics" className="xl:col-span-3">
          <Panel title={t("core.dev.diag_title")}>
            <dl className="flex flex-col gap-2 text-small" dir="ltr">
              <div>
                <dt className="text-caption text-muted-foreground">{t("core.dev.diag_health")}</dt>
                <dd>
                  <a className="font-mono text-brand-text hover:underline" href={HEALTH_PATH}>
                    {HEALTH_PATH}
                  </a>
                </dd>
              </div>
              <div>
                <dt className="text-caption text-muted-foreground">{t("core.dev.diag_network")}</dt>
                <dd data-testid="developer-diag-network">
                  {t(online ? "core.dev.diag_online" : "core.dev.diag_offline")}
                </dd>
              </div>
              <div>
                <dt className="text-caption text-muted-foreground">{t("core.dev.diag_origin")}</dt>
                <dd className="font-mono">{origin}</dd>
              </div>
            </dl>
          </Panel>
        </div>
      </div>
    </Screen>
  );
}
