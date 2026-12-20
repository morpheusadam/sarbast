# SMS panels: Kavenegar, SMS.ir, Melipayamak

Code: `server/crates/sarbast-party/src/smsgw_live.rs` (`LiveSms`). Trait `SmsProvider::send(to, body)`
returns the provider receipt. Default provider stays `FakeSms`; nothing selects `LiveSms` yet
(wiring `smsgw::provider()` to a configured live provider is a go-live step).

## What each needs

| Provider | Flag | Env keys |
|---|---|---|
| Kavenegar | `SARBAST_LIVE_KAVENEGAR=1` | `SARBAST_KAVENEGAR_API_KEY`, `SARBAST_KAVENEGAR_SENDER` |
| SMS.ir | `SARBAST_LIVE_SMSIR=1` | `SARBAST_SMSIR_API_KEY`, `SARBAST_SMSIR_LINE_NUMBER` |
| Melipayamak | `SARBAST_LIVE_MELIPAYAMAK=1` | `SARBAST_MELIPAYAMAK_USERNAME`, `SARBAST_MELIPAYAMAK_PASSWORD`, `SARBAST_MELIPAYAMAK_FROM` |

Each key also accepts `<KEY>_FILE`. Errors: `sms.not_configured` (wrapping `provider.disabled` or
`provider.not_configured`), `sms.transport`, `sms.rejected`.

## Request and response shapes

### Kavenegar
- `POST https://api.kavenegar.com/v1/{API-KEY}/sms/send.json`, form fields `receptor`, `sender`, `message`
  (optional `tag`). Several receptors are comma separated.
- Answer: `{"return":{"status":200,"message":"..."},"entries":[{"messageid":8792343,"status":1,"statustext":"...","sender":"...","receptor":"...","date":1466091791,"cost":130}]}`.
  `entries` may be one object for single-recipient helper calls; the adapter accepts both.
- Receipt = `entries[0].messageid`. Success = `return.status == 200`.
- Sources: https://kavenegar.com/rest.html , https://kavenegar.github.io/kavenegar_en/ ,
  https://github.com/kavenegar/kavenegar-examples-node
- UNVERIFIED: form-vs-query parameter passing on POST, the status code table, behaviour of Persian text length limits.

### SMS.ir
- `POST https://api.sms.ir/v1/send/bulk`, headers `X-API-KEY`, `Content-Type: application/json`,
  body `{"lineNumber":<int>,"messageText":"...","mobiles":["..."],"sendDateTime":null}`; up to 100 mobiles per call (per SDKs).
- Answer (inferred from SDK field names): `{"status":1,"message":"...","data":{"packId":"<guid>","messageIds":[...],"cost":...}}`.
  Receipt = `data.packId`. Success = `status == 1`.
- Sources: https://apidocs.sms.ir/ , https://github.com/IPeCompany/smsir-php ,
  https://github.com/IPeCompany/SmsPanelV2.nodejs , https://pkg.go.dev/github.com/finomix-ir/sms-ir-sdk-go
- UNVERIFIED: the raw answer JSON (no SDK shows it), mobile format (`9120000000` vs `0912...`), `status` meanings.

### Melipayamak
- `POST https://rest.payamak-panel.com/api/SendSMS/SendSMS`, form fields `username`, `password`,
  `to`, `from`, `text`, `isFlash`.
- Answer: `{"Value":"<RecId or error number>","RetStatus":1,"StrRetStatus":"Ok"}`. Receipt = `Value`.
  Success = `RetStatus == 1`.
- Sources: https://github.com/Melipayamak/melipayamak-python/blob/master/melipayamak/sms/rest.py ,
  https://github.com/Melipayamak/melipayamak-php , https://github.com/nosratiz/Payamak-Panel
- UNVERIFIED: the `RetStatus` code table, whether the password is sent in the body or a token is preferred.

## Go-live checklist (plus the common one in README.md)
- [ ] Line/sender number approved by the panel and the operators (Iran requires an approved line).
- [ ] Recipient phone format agreed (`09...` vs `+989...`) and normalised before `send`.
- [ ] Body length / Unicode segment rules checked; opt-out wording for club messages decided.
- [ ] Real transport added; webhook/delivery-report handling decided (not built).
- [ ] `smsgw::provider()` switched by a settings value, fake remains the default.
