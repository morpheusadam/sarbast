/**
 * Every field a screen may send, checked against the input schema the server enforces.
 *
 * The strict check (SB-67) refuses a field the schema does not list, so a field missing from a schema
 * breaks a screen that every mock test calls fine. Here each adapter is run on a sample input holding
 * every key of its UI contract type, what it would send is caught, and the keys are compared.
 */
import { REPORT_ROUTES } from "../src/report-routes.ts";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { adapters } from "../src/adapters/index.ts";
import type { Api } from "../src/registry.ts";

type Schema = {
  properties?: Record<string, Schema>;
  additionalProperties?: unknown;
  items?: Schema;
};

const HERE = dirname(fileURLToPath(import.meta.url));
const TABLES = [
  [join(HERE, "../../client-core/src/draft/core.ts"), "CoreCapabilityTable"],
  [join(HERE, "../../client-gold/src/draft/index.ts"), "GoldCapabilityTable"],
] as const;

/** A value of the type with every optional key present; a union of objects gives the keys of all. */
function sample(checker: ts.TypeChecker, type: ts.Type, at: ts.Node, depth = 0): unknown {
  if (depth > 6) return null;
  const parts = (type.isUnion() ? type.types : [type]).filter(
    (t) => !(t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)),
  );
  const first = parts[0];
  if (!first) return null;
  if (first.isStringLiteral() || first.isNumberLiteral()) return first.value;
  if (first.flags & ts.TypeFlags.StringLike) return "1";
  if (first.flags & ts.TypeFlags.NumberLike) return 1;
  if (first.flags & ts.TypeFlags.BooleanLike) return true;
  if (checker.isArrayType(first) || checker.isTupleType(first)) {
    const item = checker.getTypeArguments(first as ts.TypeReference)[0];
    return item ? [sample(checker, item, at, depth + 1)] : [];
  }
  // a branded string is an intersection with a string in it
  if (first.isIntersection() && first.types.some((t) => t.flags & ts.TypeFlags.StringLike)) return "1";
  const out: Record<string, unknown> = {};
  for (const part of parts)
    for (const p of checker.getPropertiesOfType(part))
      out[p.name] ??= sample(checker, checker.getTypeOfSymbolAtLocation(p, at), at, depth + 1);
  return out;
}

/** UI capability id -> a full sample of its input. */
function samples(): Map<string, unknown> {
  const program = ts.createProgram(
    TABLES.map(([file]) => file),
    {
      strict: true,
      skipLibCheck: true,
      noEmit: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      allowImportingTsExtensions: true,
      types: [],
    },
  );
  const checker = program.getTypeChecker();
  const out = new Map<string, unknown>();
  for (const [file, name] of TABLES) {
    const source = program.getSourceFile(file);
    const table = source?.statements.find(
      (s): s is ts.InterfaceDeclaration | ts.TypeAliasDeclaration =>
        (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) && s.name.text === name,
    );
    if (!table) throw new Error(`${name} is not in ${file}`);
    for (const cap of checker.getPropertiesOfType(checker.getTypeAtLocation(table))) {
      const spec = checker.getTypeOfSymbolAtLocation(cap, table);
      const input = spec.getProperty("input");
      if (!input) throw new Error(`${cap.name} has no input type`);
      out.set(cap.name, sample(checker, checker.getTypeOfSymbolAtLocation(input, table), table));
    }
  }
  return out;
}

function unknownKeys(schema: Schema | undefined, value: unknown, path = ""): string[] {
  if (!schema) return [];
  if (Array.isArray(value)) return value.flatMap((v) => unknownKeys(schema.items, v, `${path}[]`));
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([k, v]) => {
    if (v === undefined) return []; // JSON drops it
    const here = path ? `${path}.${k}` : k;
    const sub = schema.properties?.[k];
    if (sub) return unknownKeys(sub, v, here);
    return schema.additionalProperties === false ? [here] : [];
  });
}

export interface ContractReport {
  /** `ui id -> server id: fields the server would refuse` */
  refused: string[];
  /** how many server calls were compared */
  compared: number;
  /** UI ids whose adapter made no capability call on the sample */
  silent: string[];
}

export async function compareContract(openapi: {
  paths: Record<string, { post?: { requestBody?: { content?: Record<string, { schema?: Schema }> } } }>;
}): Promise<ContractReport> {
  const schemas = new Map<string, Schema>();
  for (const [path, item] of Object.entries(openapi.paths)) {
    const id = path.split("/cap/")[1];
    const schema = item.post?.requestBody?.content?.["application/json"]?.schema;
    if (id && schema) schemas.set(id, schema);
  }
  const report: ContractReport = { refused: [], compared: 0, silent: [] };
  const inputs = [...samples()].flatMap(([ui, input]) =>
    // one UI call, one server capability per report
    ui === "core.report.run"
      ? Object.keys(REPORT_ROUTES).map((id) => [ui, { ...(input as object), id }] as const)
      : [[ui, input] as const],
  );
  for (const [ui, input] of inputs) {
    const adapter = (adapters as Record<string, ((i: unknown, api: Api) => Promise<unknown>) | undefined>)[ui];
    if (!adapter) continue;
    const calls: [string, unknown][] = [];
    const none = async () => ({ items: [] });
    const api = {
      cap: async (id: string, body?: unknown) => {
        calls.push([id, body ?? {}]);
        return {};
      },
      crud: () => ({ list: none, get: none, create: none, update: none, delete: none }),
      rest: none,
      select: () => undefined,
      workspace: () => ({ id: "1", slug: "s", name: "S" }),
    } as unknown as Api;
    // the answer is a stub, so an adapter may fail after its call; only what it sent matters
    await Promise.resolve()
      .then(() => adapter(input, api))
      .catch(() => undefined);
    if (calls.length === 0) report.silent.push(ui);
    for (const [id, body] of calls) {
      const schema = schemas.get(id);
      if (!schema) {
        report.refused.push(`${ui} -> ${id}: no such capability`);
        continue;
      }
      report.compared += 1;
      const extra = unknownKeys(schema, body);
      if (extra.length) report.refused.push(`${ui} -> ${id}: ${extra.join(", ")}`);
    }
  }
  return report;
}
