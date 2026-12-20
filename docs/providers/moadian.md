# Moadian live (Iran tax e-invoice)

Code: `server/crates/sarbast-trade/src/moadian_live.rs` (`LiveMoadian`), trait `MoadianGateway`
(`submit(payload) -> Reply`, `inquire(reference) -> Reply`). The invoice payload and queue/event
log already exist (fake gateway, G1/M3). `LiveMoadian::submit` stops after the configuration check
with `moadian.signing_not_implemented`: signing and encryption are not built. `inquire` works
against a mock transport only.

## What it needs

- Flag `SARBAST_LIVE_MOADIAN=1`.
- Env keys: `SARBAST_MOADIAN_FISCAL_ID` (taxpayer memory id / fiscal id), `SARBAST_MOADIAN_PRIVATE_KEY`
  (PEM; use `SARBAST_MOADIAN_PRIVATE_KEY_FILE`), `SARBAST_MOADIAN_TOKEN` (session token), `SARBAST_MOADIAN_BASE_URL`.
- Business side: registered taxpayer, unique fiscal id, signed certificate (public key registered
  in the tax "Karpooshe" portal), economic code.
- Setting: the company's e-invoice test mode must be turned off. Until `do_send` is wired to
  `LiveMoadian` (go-live step) the app keeps answering `einvoice.live_unavailable`.

## Shapes (all UNVERIFIED unless a source is given)

- Base URL seen in a public SDK: `https://tp.tax.gov.ir/requestsmanager/api/v2/` (Packagist
  `shahkochaki/moadian`). Another SDK uses `https://api.tax.gov.ir` (Amir-hl/moadianSDK). The
  adapter takes the base URL from env so the correct one can be set after confirmation.
- Flow in public SDKs: get server information and public key, get a token (nonce + signed request),
  sign the invoice packet as JWS (RS256), encrypt as JWE (RSA-OAEP-256 + A256GCM) with the server
  key, send, then inquire by reference number or uid. Sources:
  https://github.com/arjavand/moadian , https://github.com/kiankamgar/php-moadian ,
  https://github.com/Jooyeshgar/moadian , https://github.com/Snapp-Market-Pro/moadian ,
  https://packagist.org/packages/shahkochaki/moadian
- Tax id (`taxid`) uses a Verhoeff-style check digit in public SDKs: verify against the existing
  `einvoice` tax id generator before go-live.
- Inquiry request (guess): `GET {base}/inquiry-by-reference-id?referenceIds=<ref>` with
  `Authorization: Bearer <token>`. UNVERIFIED.
- Inquiry answer (guess): list or object `{"status":"SUCCESS|FAILED|IN_PROGRESS","data":{"error":[{"code","message"}]}}`.
  UNVERIFIED. Mapping used: SUCCESS to Accepted, FAILED to Rejected, IN_PROGRESS to Pending,
  anything else to Transport.
- Roxira's public notes: never retry rejected, validation-failed or duplicate invoices
  (matches Sarbast review e from M3).

## Go-live checklist (plus the common one in README.md)
- [ ] Official Moadian developer document obtained and every UNVERIFIED line above checked.
- [ ] JWS/JWE crates chosen and reviewed (no home-made crypto); signing tested against the sandbox.
- [ ] Sandbox ("test") environment used first; real tax ids only after sign-off.
- [ ] Rate limits and the 48h/inquiry polling policy decided; retry only on transport errors.
- [ ] Corrections (ins=2), cancellations and returns tested live in the sandbox.
- [ ] `do_send` chooses `LiveMoadian` only when test mode is off AND `check()` passes.
