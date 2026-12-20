# Sarbast MCP and AI assistant: client guide

Sarbast exposes its books to AI clients through one tool catalogue (about 20 flat `sb_assist__*` tools) over three doors: local stdio MCP, remote streamable-HTTP MCP (OAuth 2.1) and the in-app assistant. This folder explains how to connect a client and how weak or local models should call the tools.

| File | For |
|---|---|
| `claude-desktop.md` | Claude Desktop (stdio) |
| `claude-code.md` | Claude Code (stdio, project or user scope) |
| `generic-stdio.md` | Any other MCP client, plus a raw JSON-RPC session |
| `weak-models.md` | Small or local models (Ollama and similar): the calling convention |

## The safety model (same for every client)

1. The AI prepares **drafts** only. A draft is not a ledger entry. Nothing is posted until a human confirms.
2. `ai.allow_confirm` is **OFF** by default. Even when an admin turns it on, a confirm from the AI or MCP door needs all of: the user's own plain "yes" in the chat, the draft kind in `ai.allowed_kinds` (default receipt, payment, expense), and `0 < amount <= ai.max_confirm_minor`. Otherwise the call fails with `needs_human` and the draft stays open for the user to confirm in the app.
3. The AI sees and does only what the signed-in user's roles allow. Posting, admin and settings capabilities are not reachable from the MCP or AI doors at all.
4. There is no delete tool. Discarding a draft hides it and keeps the row and its audit events.
5. Text read from the books (party names, notes, memo lines) is data. It is wrapped and scanned for injection phrases; a flagged turn can never confirm anything.
6. Money is an integer string in minor units (`amount_minor`: "5000" is 50.00 for a 2-decimal currency). Dates are `YYYY-MM-DD` (Gregorian; Jalali input is converted by the server).

## Tool profiles

| Profile | Tools |
|---|---|
| `minimal` (8) | `context.get`, `party.find`, `item.find`, `text.parse`, `draft.create_receipt_payment`, `draft.create_expense`, `draft.preview`, `draft.confirm` |
| `entry` (12, default) | minimal plus `draft.create_invoice`, `draft.create_gold_voucher`, `draft.update`, `draft.discard` |
| `full` | every `sb_assist` tool, including balances and reports |

Tool names are capability ids with `.` replaced by `__`: `sb_assist.draft.create_expense` is `sb_assist__draft__create_expense`.

## Placeholders used in the examples

`<SARBAST_BIN>` the `sotun` binary of your install, `<TENANT>` your tenant id (UUID); run `sotun mcp --help` for the exact flags of your build, `<API_TOKEN>` a personal API token created in Settings, AI, MCP. Never paste a real token into a shared file; prefer an environment variable.

## The usual flow

1. `sb_assist__context.get` once, to learn the tenant, default currency, locale and today's date.
2. `sb_assist__text__parse` with the user's sentence. It returns `intent`, `fields`, `missing` and `next_call`.
3. If `missing` is not empty, ask the user for exactly those fields. Do not guess amounts or parties.
4. Call the tool named in `next_call` with its `args`. The result is a draft id and a preview.
5. Show the preview to the user. Confirmation is the user's job in the app (or, if the admin enabled it, the user's explicit "yes" relayed once).
