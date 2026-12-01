# Browser / computer-use example (Copilot SDK v2, Node.js)

Companion code for `08-browser-computer-use.md`.

The Copilot runtime has no built-in browser tool in its default tool set (tools.list, runtime 1.0.95). Bundled opt-in plugins `browser-use` and `computer-use` exist (docs/features/plugin-directories.md) but their tools are not a documented SDK surface. This example therefore shows the application-owned options:

| Mode | Command | What runs where |
|---|---|---|
| Local Playwright custom tools | `npm start -- "<task>"` | Chromium launched by **your** process; tools `browser_navigate`, `browser_read_page`, `browser_click`, `browser_type`, `browser_screenshot` |
| Cloud browser over CDP | `npm run start:cloud -- "<task>"` | Same tools; the browser runs at a provider (Browserless, Steel, Browserbase, ...) reached through `BROWSER_WS_ENDPOINT` |
| Playwright MCP server | `npm run start:mcp -- "<task>"` | The **runtime** spawns `npx @playwright/mcp@latest` per session; tools appear as `playwright-browser_*` |
| Bundled plugin inspection | `npm run inspect:builtin [-- --enable]` | Lists plugins, optionally enables `browser-use`, prints the tools a session actually exposes |
| Computer use (skeleton) | `src/computer-use-loop.ts` | Design sketch only: screenshot + action tools over a `DesktopDriver` you implement for an isolated VM |

## Files

| File | Purpose |
|---|---|
| `src/browser-manager.ts` | `BrowserManager`: one `BrowserContext` per session (or one remote browser per session), idle sweeper, capacity limit, route-level network policy (private literal IPs blocked, top-level navigation allowlist), popups closed |
| `src/browser-tools.ts` | Tools with numeric element refs (no model-written selectors/JS), untrusted-content envelope, password-field guard, JPEG screenshots as `binaryResultsForLlm` |
| `src/cloud-browser.ts` | `connectOverCDP` / `connect` to a remote endpoint from env, endpoint redaction, concurrency semaphore |
| `src/playwright-mcp.ts` | `MCPStdioServerConfig` for Playwright MCP (`--isolated`, `--allowed-origins`, `--output-dir`), safe tool subset, navigation guard hook, permission handler |
| `src/computer-use-loop.ts` | **Skeleton**: `DesktopDriver` interface, `PlaywrightPageDriver` stand-in, action budget, `ask` hook + approval handler |
| `src/builtin-browser-use.ts` | `client.rpc.plugins.list/enable`, `session.rpc.plugins.list`, `session.rpc.mcp.list`, `session.rpc.tools.getCurrentMetadata` |
| `src/run.ts` | Session wiring for the three runnable modes |

## Prerequisites

- Node.js `^20.19.0 || >=22.12.0`, Copilot authentication (logged-in user or `COPILOT_GITHUB_TOKEN`)
- Dependencies: run `npm install` once at the repo root (`(cd ../.. && npm install)`); all examples share the root `package.json`
- Local mode: `npm run setup:browsers` (downloads Chromium)
- Cloud mode: `BROWSER_WS_ENDPOINT=wss://...` from your provider (token inside the URL or `BROWSER_WS_HEADERS='{"Authorization":"..."}'`), optional `BROWSER_PROTOCOL=playwright` for Playwright-server endpoints
- MCP mode: `npx` on `PATH`; optional `PLAYWRIGHT_MCP_CDP_ENDPOINT` to drive a remote Chromium
- Screenshots reach the model only if the model declares vision support; for BYOK set `inference.capabilities.supports.vision` (see `run.ts`)

`BROWSER_ALLOWED_HOSTS` (default `playwright.dev,*.playwright.dev,github.com`) controls where the agent may navigate.

## Security notes

- Treat every page as hostile input (prompt injection). Tools wrap page text in `<page_content>` and the system message forbids following page instructions; this reduces, not removes, risk.
- Navigation and click/type keep the default permission prompt; `read_page` and `screenshot` use `skipPermission` because they only read the current tab.
- Literal private/loopback IPs are blocked in the browser context. Hostnames that resolve to private addresses are **not** detected here; enforce egress at the network layer (container network policy, proxy, sandbox).
- Never put cloud tokens in logs or tool output; `redactEndpoint` strips them from errors.
- Run `computer-use-loop.ts` only against a disposable VM.

## Type-check status

Type-checked against the pinned SDK source (`bfdaceb1`, SDK 2.0.3-preview.5) and Playwright 1.58 types. Not executed against a live runtime or real browser provider in the authoring environment.
