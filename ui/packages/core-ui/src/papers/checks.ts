/** The same checks the server makes, told while typing. Empty is fine. */
const HOST = /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+(:\d+)?$/u;

export function badEmail(s: string | undefined): boolean {
  if (!s) return false;
  const [name, host, more] = s.split("@");
  return /\s/.test(s) || !name || !host || more !== undefined || !HOST.test(host);
}

export function badWebsite(s: string | undefined): boolean {
  if (!s) return false;
  const rest = s.replace(/^https?:\/\//, "");
  return /\s/.test(s) || rest.includes("://") || !HOST.test(rest.split(/[/?#]/)[0] ?? "");
}
