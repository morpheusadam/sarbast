import { cookieFetch } from "./jar.ts";
import { freshAccount, startServer } from "./server.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type J = any;
export interface Ctx {
  call(id: string, input?: J): Promise<J>;
  try(id: string, input?: J): Promise<{ ok: boolean; v: J }>;
  origin: string;
  slug: string;
  stop(): Promise<void>;
  crud(app: string, model: string, body: J): Promise<J>;
  list(app: string, model: string): Promise<J>;
}

export async function boot(suffix: string): Promise<Ctx> {
  const server = await startServer({ suffix });
  const f = cookieFetch(server.origin);
  const post = async (path: string, body: J, method = "POST") => {
    const r = await f(`${server.origin}/api${path}`, {
      method,
      headers: { "content-type": "application/json", "x-sotun": "1", accept: "application/json" },
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    });
    const t = await r.text();
    let v: J;
    try {
      v = JSON.parse(t);
    } catch {
      v = t;
    }
    return { ok: r.ok, v };
  };
  try {
    const a = freshAccount("exr");
    let r = await post("/v1/auth/signup", { email: a.email, password: a.password, display_name: a.name });
    if (!r.ok) throw new Error("signup " + JSON.stringify(r.v).slice(0, 200));
    r = await post("/v1/tenants", { slug: a.slug, name: "Zarnegar replay" });
    if (!r.ok) throw new Error("tenant " + JSON.stringify(r.v).slice(0, 200));
    const base = `/v1/t/${a.slug}`;
    const ctx: Ctx = {
      origin: server.origin,
      slug: a.slug,
      stop: server.stop,
      try: (id, input) => post(`${base}/cap/${id}`, input ?? {}),
      call: async (id, input) => {
        const x = await post(`${base}/cap/${id}`, input ?? {});
        if (!x.ok)
          throw new Error(`${id} ${JSON.stringify(input).slice(0, 160)} -> ${JSON.stringify(x.v).slice(0, 300)}`);
        return x.v;
      },
      crud: async (app, model, body) => {
        const x = await post(`${base}/${app}/${model}`, body);
        if (!x.ok) throw new Error(`${app}.${model} -> ${JSON.stringify(x.v).slice(0, 300)}`);
        return x.v;
      },
      list: async (app, model) => (await post(`${base}/${app}/${model}?limit=500`, {}, "GET")).v,
    };
    return ctx;
  } catch (e) {
    await server.stop();
    throw e;
  }
}
