# SMS panels: Kavenegar, IPPanel, SMS.ir, Melipayamak

Code: `server/crates/sarbast-party/src/smsgw_live.rs` (request shapes and sending), `sms_config.rs`
(panel account), `sms_events.rs` (automatic messages and the log). The Sales & Inventory edition sends
through the panel the owner sets up in Settings > Text messages; it is off by default. The key lives in
a private file under the server's data folder, never in the database, the API or a backup. The other
editions keep the fake provider.

Errors: `sms.not_configured`, `sms.bad_phone`; a failed message records `offline`, `no_answer` or
`rejected` with the panel's answer (secrets masked).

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

### IPPanel (Edge API)
- `POST https://edge.ippanel.com/v1/api/send`, header `Authorization: <token>`, JSON. Pattern:
  `{"sending_type":"pattern","from_number":"+98...","code":"<pattern>","recipients":["+989..."],"params":{}}`.
  Plain: `{"sending_type":"webservice","from_number":"+98...","message":"...","params":{"recipients":["+989..."]}}`.
- Success = `meta.status == true`; receipt = `data.message_outbox_ids[0]`.
- Source: https://docs.ippanel.com/

## Go-live checklist (plus the common one in README.md)
- [ ] Line/sender number approved by the panel and the operators (Iran requires an approved line).
- [ ] One real message per panel, checked by the owner: no request shape above has been tried on a live account.
- [ ] Body length / Unicode segment rules checked.
- [ ] Delivery reports (not built).
