# Third-party notices

Sarbast uses only free, permissively licensed material. npm dependencies keep their own licence files in `node_modules`; this file records design references, copied component sources and bundled assets.

## Layout reference (no code copied)

### satnaing/shadcn-admin

- Source: <https://github.com/satnaing/shadcn-admin>
- Licence: MIT
- Copyright (c) 2024 Sat Naing
- Use: layout patterns only (grouped sidebar with icon rail, top header with search and user menu, command palette, settings page with a section list, dense data tables with toolbar and pagination). Re-implemented from scratch on Base UI with logical CSS properties for full RTL. No source files were copied.

```
MIT License

Copyright (c) 2024 Sat Naing

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Copied component sources

### shadcn/ui (Base UI variant)

- Source: <https://ui.shadcn.com>, <https://github.com/shadcn-ui/ui>
- Licence: MIT, Copyright (c) 2023 shadcn
- Use: component files in `ui/packages/ui-kit/src/components/ui/` were generated from the shadcn registry for Base UI and then adapted (project tokens, logical properties, RTL portals).

## Block sources

No blocks from kibo-ui (MIT), shadcn-ui-blocks.com (MIT + Commons Clause) or shadcnspace.com are used in UI v0.1. If a free block is added later, record its source URL, licence and copyright here. Blocks under MIT + Commons Clause must keep their copyright and licence and must never be redistributed as a kit.

## Libraries with notable licences

| Package | Licence | Copyright |
|---|---|---|
| `@base-ui/react` | MIT | Copyright (c) 2019 Material-UI SAS |
| `lucide-react` | ISC | Copyright (c) 2026 Lucide Icons and Contributors |

## Fonts (self-hosted through Fontsource)

| Font | Licence | Copyright |
|---|---|---|
| Vazirmatn | SIL Open Font License 1.1 | Copyright 2015 The Vazirmatn Project Authors |
| Inter | SIL Open Font License 1.1 | Copyright 2016 The Inter Project Authors |
| Noto Sans Arabic | SIL Open Font License 1.1 | Copyright 2022 The Noto Project Authors |

## Rust dependencies

| Crate | Licence | Copyright |
|---|---|---|
| `keyring` | MIT OR Apache-2.0 | Copyright (c) the keyring-rs contributors |

`keyring` (<https://github.com/open-source-cooperative/keyring-rs>) stores hosted-AI provider keys in the operating system keychain.

## Wire-format references for hosted AI providers (no code copied)

The Gemini, Anthropic and OpenAI-compatible request and response shapes were written from the vendors' own API documentation and cross-checked against these open-source clients. Nothing from them was copied into Sarbast.

- jeremychone/rust-genai (MIT OR Apache-2.0)
- BerriAI/litellm (MIT)
- vercel/ai (Apache-2.0)

