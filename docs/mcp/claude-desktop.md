# Claude Desktop

Claude Desktop starts MCP servers as child processes and talks JSON-RPC over stdin/stdout. No network port is opened.

1. Create an API token in Sarbast: Settings, AI, MCP, "Create token". It carries your own roles, nothing more.
2. Open Claude Desktop, Settings, Developer, Edit Config. This opens `claude_desktop_config.json`.
3. Add the server:

```json
{
  "mcpServers": {
    "sarbast": {
      "command": "<SARBAST_BIN>",
      "args": ["mcp", "--app", "sarbast", "--profile", "entry", "--tenant", "<TENANT>"],
      "env": {
        "SOTUN_TOKEN": "<API_TOKEN>"
      }
    }
  }
}
```

4. Quit Claude Desktop fully and start it again. The hammer icon in the chat box lists the `sb_assist__*` tools.

The Settings screen has a "Copy stdio command" button that prints the exact command and arguments for your install; use it if the flags above differ.

## Example session

You: `Received 500,000 from Ali today in cash.`

Claude calls, in order:

1. `sb_assist__text__parse` with `{"text": "Received 500,000 from Ali today in cash.", "locale": "en"}`. Result: intent `receipt`, `fields.party` "Ali", `fields.amount_minor` "500000", `fields.date` today, `missing` empty, `next_call` `sb_assist.draft.create_receipt_payment`.
2. `sb_assist__party__find` with `{"query": "Ali"}`. If several match, Claude asks you which one.
3. `sb_assist__draft__create_receipt_payment` with the parsed args and the chosen `party_id`.
4. `sb_assist__draft__preview` with the draft id.

Claude replies with the preview ("Draft receipt: Ali, 500,000, cash, <date>") and tells you to confirm it in Sarbast under Drafts. If `ai.allow_confirm` is off (the default), `sb_assist__draft__confirm` returns `needs_human`; Claude must not retry it.

Use a profile of `minimal` for small models and `full` only when you want balance and report tools in the same session.
