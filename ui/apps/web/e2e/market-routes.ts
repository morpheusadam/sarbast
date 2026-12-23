import type { Page } from "@playwright/test";

const PRICE_HOST =
  /^https?:\/\/(api\.gold-api\.com|open\.er-api\.com|cdn\.jsdelivr\.net|data-api\.binance\.vision|api\.binance\.com|api\.coingecko\.com|pro-api\.coingecko\.com|api\.metals\.dev|api\.metalpriceapi\.com|www\.goldapi\.io|v6\.exchangerate-api\.com|api\.navasan\.tech|latest\.currency-api\.pages\.dev|www\.cloudflare\.com|timeapi\.io)\b/;

/** True for a request to an external live-price provider (network noise the app tolerates). */
export function isPriceHost(url: string): boolean {
  return PRICE_HOST.test(url);
}

/** Keep price widgets deterministic: every external price host fails fast. */
export async function blockPriceHosts(page: Page): Promise<void> {
  await page.route(PRICE_HOST, (route) => route.abort());
}
