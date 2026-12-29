import type { CompanyArt } from "@sarbast/client-core";
import type { CoreHandlers } from "./core-handlers";

/** The company pictures of one mock store, kept beside it. */
const pictures = new WeakMap<object, CompanyArt>();

export function artHandlers(
  store: object,
  fail: (code: string, field: string) => never,
): Pick<CoreHandlers, "core.art.get" | "core.art.save"> {
  const art = () => {
    let a = pictures.get(store);
    if (!a) pictures.set(store, (a = { logo: "", signature: "", stamp: "" }));
    return a;
  };
  return {
    "core.art.get": () => ({ ...art() }),
    "core.art.save": ({ kind, data }) => {
      if (data && !/^data:image\/(png|jpeg|webp);base64,/.test(data)) fail("validation", "data");
      art()[kind] = data;
      return { ok: true };
    },
  };
}
