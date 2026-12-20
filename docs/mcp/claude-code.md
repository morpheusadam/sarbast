# Claude Code

Add the server with the CLI. The env value is read from your shell, so the token never lands in a file.

```bash
export SARBAST_API_TOKEN=<API_TOKEN>
claude mcp add sarbast --scope user \
  --env SOTUN_TOKEN="$SARBAST_API_TOKEN" \
  -- <SARBAST_BIN> mcp --app sarbast --profile entry --tenant <TENANT>
claude mcp list
```

`--scope project` writes a `.mcp.json` you can commit; keep the token out of it:

```json
{
  "mcpServers": {
    "sarbast": {
      "command": "<SARBAST_BIN>",
      "args": ["mcp", "--app", "sarbast", "--profile", "entry", "--tenant", "<TENANT>"],
      "env": { "SOTUN_TOKEN": "${SARBAST_API_TOKEN}" }
    }
  }
}
```

Inside Claude Code, `/mcp` shows the connection and the tools. Allow only the read and draft tools in permissions if you want no prompts:

```json
{ "permissions": { "allow": ["mcp__sarbast__sb_assist__text__parse", "mcp__sarbast__sb_assist__party__find", "mcp__sarbast__sb_assist__draft__preview"] } }
```

Leave the `draft__create_*` tools on "ask" so each draft is seen once, and never allow `draft__confirm`.

## Example session

```
> paid 120 for fuel yesterday from the till
```

1. `text.parse` returns intent `expense`, `fields.amount_minor` "12000", `fields.date` yesterday, `missing` empty.
2. `draft.create_expense` returns `{"draft_id": "...", "state": "open"}`.
3. `draft.preview` shows the lines. Claude Code stops and tells you to confirm in the app.

A missing field is asked back: for "paid Ali" the parse returns `missing: ["amount"]`, so Claude asks "How much?" instead of calling a create tool.
