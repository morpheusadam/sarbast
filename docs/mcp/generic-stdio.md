# Generic stdio client

Any MCP client that can launch a command works: Cursor, Zed, Continue, a script, or a small local agent.

Command: `<SARBAST_BIN> mcp --app sarbast --profile <minimal|entry|full> --tenant <TENANT>` with `SOTUN_TOKEN=<API_TOKEN>` in the environment. Transport: newline-delimited JSON-RPC 2.0, one message per line on stdin and stdout; logs go to stderr. Supported protocol versions: 2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05.

Typical JSON config (the key names differ per client, the three values are the same):

```json
{ "command": "<SARBAST_BIN>",
  "args": ["mcp", "--app", "sarbast", "--profile", "minimal", "--tenant", "<TENANT>"],
  "env": { "SOTUN_TOKEN": "<API_TOKEN>" } }
```

## Raw session

Each line below is one message. `>` is what the client sends, `<` the server reply (shortened).

```
> {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"demo","version":"0"}}}
< {"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"sotun-mcp"}}}
> {"jsonrpc":"2.0","method":"notifications/initialized"}
> {"jsonrpc":"2.0","id":2,"method":"tools/list"}
< {"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"sb_assist__text__parse", ...}]}}
> {"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"sb_assist__text__parse","arguments":{"text":"paid 50 for fuel","locale":"en"}}}
< {"jsonrpc":"2.0","id":3,"result":{"content":[{"type":"text","text":"expense, amount 5000, missing: none"}],"structuredContent":{"intent":"expense","fields":{"amount_minor":"5000"},"missing":[],"next_call":{"tool":"sb_assist.draft.create_expense"}}}}
> {"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"sb_assist__draft__create_expense","arguments":{"amount_minor":"5000","reason":"fuel"},"_meta":{"sotun/idempotency_key":"demo-0001"}}}
```

Every draft-creating call needs an idempotency key (`_meta["sotun/idempotency_key"]`); repeating the same key returns the same draft instead of making a second one.

## Errors and self-repair

A failed call returns `isError: true` and a structured body `{code, message, hint}`. Read `hint`, fix the one argument it names and retry once. After two failed retries stop and tell the user. `needs_human` is final: do not retry it, tell the user to confirm in the app. `missing` fields are never invented; ask the user.

## Limits

At most 6 tool steps per user message and a retry budget of 2 in the in-app agent; external clients should follow the same budget. Open drafts are capped at 200 per user. Results are capped at about 25k tokens with a `truncated` flag and `next_cursor`.
