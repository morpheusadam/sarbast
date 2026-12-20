# Live provider adapters (skeletons)

Status: skeletons only. Nothing here talks to a real service. Every adapter sits behind the same
trait the fake provider uses, is OFF by default and refuses with a clear error until it is
configured.

| Area | Trait | Fake | Live skeletons | Doc |
|---|---|---|---|---|
| Card terminal | `sarbast_money::pos::PosTerminal` | `FakeTerminal` | `pos_live::LivePos` (sadad, behpardakht, pec) | [pos.md](pos.md) |
| Tax e-invoice | `sarbast_trade::moadian::MoadianGateway` | `FakeGateway` | `moadian_live::LiveMoadian` | [moadian.md](moadian.md) |
| SMS panel | `sarbast_party::smsgw::SmsProvider` | `FakeSms` | `smsgw_live::LiveSms` (kavenegar, smsir, melipayamak) | [sms.md](sms.md) |

## Rules (same for all)

1. Flag: `SARBAST_LIVE_<NAME>=1` (`SADAD`, `BEHPARDAKHT`, `PEC`, `MOADIAN`, `KAVENEGAR`, `SMSIR`,
   `MELIPAYAMAK`). Unset or anything else means OFF: error `provider.disabled`.
2. Keys: process environment only. For a secret kept in a file (keychain stand-in) set
   `<KEY>_FILE=/path/to/file`; the file content, trimmed, is the value. Keys are never stored in the
   repo, the database, the vault or logs (`LiveConfig` redacts values in `Debug`).
3. A missing key gives `provider.not_configured` naming the missing variables, never values.
4. No HTTP client is compiled in. Adapters use `sarbast_posting::providers::HttpTransport`. The
   default transport `NoNetwork` always fails with `provider.no_transport`; tests use `MockHttp`.
   Choosing a real transport (and adding its crate) is a go-live task, see each doc.
5. Fields marked **UNVERIFIED** in the docs come from third-party SDKs or guesses, not from the
   provider's own signed-in documentation. Confirm each one with the provider before go-live.

## Common go-live checklist

- [ ] Contract signed with the provider; sandbox/test credentials received (never production first).
- [ ] Every UNVERIFIED field in the provider doc confirmed or corrected; tests updated to match.
- [ ] Real `HttpTransport` added (TLS, timeouts, no redirects to other hosts, no body logging).
- [ ] Keys placed in the host's secret store; env flag set only on that host.
- [ ] Sandbox run with synthetic data; results compared with the fake's behaviour.
- [ ] Owner's explicit word before the first production call (money or messages leave the system).
