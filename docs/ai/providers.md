# Hosted AI providers

Sarbast's assistant can answer through a chain of hosted models. Every hosted provider is **off by default**. You turn each one on yourself, after reading the data warning below. The assistant never posts ledger entries: it only prepares drafts that a person confirms.

Facts on this page were checked against the vendors' public documentation on 2026-12-21. Free-tier limits change often. Anything we could not confirm is marked **UNVERIFIED**; check the linked page before relying on it.

## Read this first: what leaves the computer

When a hosted provider is on, the text of your question, the figures the assistant looked up and the names in them are sent to that company's servers.

- Free plans may use what you send to train or improve their models. Paid API plans usually do not, but read each vendor's own terms.
- Turn on **Hide party names** to send stable placeholders (such as `PARTY_3FA91C07B2`) instead of customer and supplier names. The names are put back into the answer on your computer. This hides names only. Amounts, dates and item names still leave.
- Do not use a free hosted provider for data you are not allowed to share.
- A local model (Ollama) sends nothing off the computer.

Sarbast writes no key, prompt or answer text to its logs, exports, audit rows or database.

## How keys are stored

1. The OS keychain (Windows Credential Manager, macOS Keychain, Secret Service on Linux). Settings > AI assistant stores a pasted key there and never shows it again.
2. On a server without a keychain: the environment variable `<NAME>_API_KEY`, or `<NAME>_API_KEY_FILE` pointing at a file that holds the key. `<NAME>` is in the table below.

Settings shows only "a key is stored" or "the key comes from the environment". **Test connection** makes exactly one small real call, and only when you click it.

## Providers

| Provider | Id | `<NAME>` | Free? | Default model |
|---|---|---|---|---|
| Google Gemini | `gemini` | `GEMINI` | Free tier | `gemini-3.1-flash-lite` |
| OpenRouter | `openrouter` | `OPENROUTER` | `:free` models | `google/gemma-4-31b-it:free` |
| Groq | `groq` | `GROQ` | Free plan | `openai/gpt-oss-120b` |
| Cerebras | `cerebras` | `CEREBRAS` | Trial credit | `gpt-oss-120b` |
| GitHub Models | `github` | `GITHUB_MODELS` | Free, rate limited | `openai/gpt-4.1-mini` |
| Gemini (OpenAI-compatible) | `gemini_openai` | `GEMINI` | Free tier | `gemini-3.1-flash-lite` |
| Ollama (local) | `ollama` | none | Local | your model |
| Anthropic Claude | `anthropic` | `ANTHROPIC` | Paid | `claude-haiku-5-5` |
| OpenAI GPT | `openai` | `OPENAI` | Paid | `gpt-6-luna` |
| Mistral | `mistral` | `MISTRAL` | Paid | `mistral-small-latest` |
| DeepSeek | `deepseek` | `DEEPSEEK` | Paid | `deepseek-flash` |

Paid providers (Claude, GPT, Mistral, DeepSeek) stay off until you add a key and turn them on. Sarbast never enables anything paid by itself. Model names in the settings list are suggestions; you can type any other model id the vendor offers.

### Google Gemini (recommended first)

- Get a key: <https://aistudio.google.com/apikey> (sign in with a Google account, "Create API key"). No card needed for the free tier.
- Free tier covers the Flash-Lite models, with function calling and structured output (verified on <https://ai.google.dev/gemini-api/docs/pricing>): `gemini-3.1-flash-lite` (default), `gemini-3.5-flash-lite`, `gemini-3.8-flash`.
- Limits: the free-tier requests-per-minute and requests-per-day are shown only inside your own AI Studio rate-limit page (<https://aistudio.google.com/rate-limit>). **UNVERIFIED** here; read your own numbers.
- Wire format: native `generateContent` with the `x-goog-api-key` header. Safety blocks are reported as a clear error, not an empty answer.
- Free-tier prompts may be used to improve Google products.

### OpenRouter (free models)

- Get a key: <https://openrouter.ai/keys>.
- Free models end in `:free`. The public model list (<https://openrouter.ai/api/v1/models>) showed 14 of them on 2026-12-21, all with tool calling. Verified ids include `google/gemma-4-31b-it:free` (default), `google/gemma-4-26b-a4b-it:free`, `z-ai/glm-5.3:free`, `nvidia/nemotron-3-ultra-550b-a55b:free`, `nvidia/nemotron-3.5-super-vl:free`, `nvidia/nemotron-3.5-lightning:free`, `prime-intellect/intellect-4:free`, `scaledown/toolcall:free`, `scaledown/toolcall-fast:free`.
- **Free ids rotate.** If one disappears, pick another from the list or type it in the model box.
- Limits (<https://openrouter.ai/docs/api-reference/limits>): 50 free-model requests per day without purchased credits, 1000 per day once you have bought at least 10 credits.
- Some free models are served by providers that log prompts. Treat them as public.

### Groq

- Get a key: <https://console.groq.com/keys>.
- Free plan models we verified: `openai/gpt-oss-120b` (default), `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`. Limits shown for them: 10 requests per minute, 100 per day, 8K tokens per minute, 200K tokens per day (<https://console.groq.com/docs/rate-limits>). Groq sends a `retry-after` header when you hit a limit, and Sarbast waits for it.

### Cerebras

- Get a key: <https://cloud.cerebras.ai>.
- Models seen: `gpt-oss-120b` (default), `qwen-3.8-27b`, `inkling-2-small`.
- What is on offer today is a **trial credit of about 5 USD**, not a permanent free tier. Exact per-model request limits are **UNVERIFIED** (<https://inference-docs.cerebras.ai/support/rate-limits>).

### GitHub Models

- Get a key: a fine-grained personal access token with the "models" permission (<https://github.com/settings/personal-access-tokens>). Docs: <https://docs.github.com/en/github-models>.
- Endpoint `https://models.github.ai/inference`. The model catalog needs a signed-in call, so the model ids and the free limits are **UNVERIFIED**. The default `openai/gpt-4.1-mini` is a best guess; if it is refused, choose another id from your own catalog and type it in the model box.

### Gemini through the OpenAI-compatible endpoint

Same key and limits as Gemini above, sent as OpenAI-style chat completions to `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions`. Keep it as a second Gemini route if the native one is blocked on your network.

### Ollama (local)

Runs on your own computer or office server, nothing leaves it. Set the model and base URL in the AI settings (default `http://127.0.0.1:11434`). No key, no consent screen.

### Anthropic Claude, OpenAI GPT, Mistral, DeepSeek (paid)

- Keys: <https://console.anthropic.com/settings/keys>, <https://platform.openai.com/api-keys>, <https://console.mistral.ai/api-keys>, <https://platform.deepseek.com/api_keys>.
- Claude ids seen: `claude-haiku-5-5` (default), `claude-sonnet-5-5`, `claude-opus-5-5`. GPT ids seen: `gpt-6-luna` (default), `gpt-6.1-terra`, `gpt-6.2-sol`. Mistral ids: `mistral-small-latest`, `mistral-medium-latest`. DeepSeek ids: `deepseek-flash`, `deepseek-v4-pro`.
- Mistral's free mode does not include API use (the API answers HTTP 402), so it is listed as paid.
- Every call is billed to your account. Set a spend limit in the vendor's console.

## Recommended chain order

1. Gemini Flash-Lite (`gemini`)
2. OpenRouter free (`openrouter`)
3. Groq (`groq`)
4. Cerebras (`cerebras`)
5. Local Ollama (`ollama`)
6. Claude (`anthropic`), then GPT (`openai`), only if you added a key

Free providers first, local next, paid last. Move rows with the arrows (or drag them) in Settings > AI assistant. A provider that is off, or has no key, is skipped.

## How failover works

- The chain tries providers in order and uses the first one that answers.
- It moves to the next provider on: rate limit (429), quota or billing refusal (402), a key this provider rejects (401, 403), timeout (408), server error (5xx), a network error, an unreadable reply, or a spent daily token budget.
- It does **not** move on a validation error (400, 404, 422: the request itself is wrong and would fail everywhere) or when the model refuses on safety grounds. The error is shown instead.
- A provider that sent `Retry-After` rests for that long, then comes back. Settings shows "Resting for N s" on its row.
- The assistant shows "Answered by <provider>" under each reply.

## Wire-format references

Request and response shapes were written from the vendors' own API documentation and cross-checked against open-source clients (jeremychone/rust-genai, BerriAI/litellm, vercel/ai). No code was copied from them. See `THIRD-PARTY-NOTICES.md`.
