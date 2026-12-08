/** A minimal cookie jar around fetch, so Node tests behave like a browser with `credentials: "include"`. */
import type { FetchLike } from "../src/http";

export function cookieFetch(origin: string): FetchLike {
  const jar = new Map<string, string>();
  return async (input, init) => {
    const url = input.startsWith("http") ? input : `${origin}${input}`;
    const headers = new Headers(init?.headers);
    if (jar.size > 0) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
    const res = await fetch(url, { ...init, headers });
    for (const line of res.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const eq = pair.indexOf("=");
      if (eq < 1) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (value === "" || /max-age=0/i.test(line)) jar.delete(name);
      else jar.set(name, value);
    }
    return res;
  };
}
