# Card terminals: Sadad, Behpardakht (Mellat), PEC (Parsian)

Code: `server/crates/sarbast-money/src/pos_live.rs` (`LivePos`), trait `PosTerminal`
(`begin`, `poll`, `cancel`). The terminal row's `adapter` value (`sadad`, `behpardakht`, `pec`)
selects the live skeleton; `fake` still selects `FakeTerminal`. Without the flag and keys every
call returns an error string (`provider.disabled` / `provider.not_configured` /
`provider.no_transport`) and the attempt log records it like any adapter error.

## Honest status

None of the three banks publishes its terminal (PC-POS) protocol openly. What public sources show:

- PEC/Parsian PC-POS: tag-length-value frames over TCP (LAN, example port 7020) or serial 19200 8N1;
  amount in rial as `AM` + 3-digit length + digits; other tags `PR`, `CU`, `R1`, `R2`, `T1`, `T2`,
  `TM` (terminal id in answers). Source: https://github.com/rnetis/pec-pcpos (reverse engineered
  from the vendor's Windows service). A second project drives the vendor service with a
  `TransAction.txt` file instead of raw TCP: https://github.com/jvdi/rahkar-pcpos
- Sadad: integrations use a vendor-supplied "Sadad PCPOS Rest Service" running beside the till (same
  rahkar-pcpos project). No public spec found.
- Behpardakht/Mellat: only the online gateway (web IPG) is public
  (https://pkg.go.dev/github.com/aamirmousavi/iran-bank-gateway/behpardakht); no terminal protocol found.

So `LivePos` is a bridge-shaped skeleton: it assumes a small local service (the vendor's, or ours)
that exposes HTTP JSON, and builds the request around it. The real wire format must come from the
bank's integration document at contract time.

## What each needs

| Bank | Flag | Env keys |
|---|---|---|
| Sadad | `SARBAST_LIVE_SADAD=1` | `SARBAST_SADAD_BRIDGE_URL`, `SARBAST_SADAD_MERCHANT_ID` |
| Behpardakht | `SARBAST_LIVE_BEHPARDAKHT=1` | `SARBAST_BEHPARDAKHT_BRIDGE_URL`, `SARBAST_BEHPARDAKHT_MERCHANT_ID` |
| PEC | `SARBAST_LIVE_PEC=1` | `SARBAST_PEC_BRIDGE_URL`, `SARBAST_PEC_MERCHANT_ID` |

Also: PC-POS enabled on the physical terminal by the PSP, terminal IP/port or serial port (already
stored on the terminal row: `host`, `port`, `serial_port`, `terminal_id`).

## Shapes (ALL UNVERIFIED, invented bridge contract)

- `POST {BRIDGE_URL}/sale`, `/status`, `/cancel` with JSON
  `{"merchant_id","terminal_id","trace_no","amount":"<rial>","reference":"<attempt uuid>"}`; PEC adds
  `"tlv":"AM006125000"` (example for 125000 rial).
- Answer: `{"status":"waiting|approved|declined|timeout|cancelled","rrn","trace_no","masked_card","terminal_id","reason"}`;
  unknown or missing status is treated as `waiting`. Card numbers must arrive already masked.

## Go-live checklist (plus the common one in README.md)
- [ ] PSP contract and the terminal's PC-POS document in hand; replace the invented bridge contract
      with the real one per bank (one adapter per bank, tests rewritten from the document's samples).
- [ ] Decide transport: HTTP bridge, raw TCP TLV, or serial; add it behind `HttpTransport` or a sibling trait.
- [ ] Amount unit confirmed (rial vs toman) against `amount_minor` and the company currency.
- [ ] Timeouts and "unknown state after network error" handling (never auto-retry a sale; poll first).
- [ ] RRN, trace number and masked card checked against the settlement report; only last four digits stored.
- [ ] Reversal/cancel after approval policy decided (void vs refund) and tested on the terminal.
