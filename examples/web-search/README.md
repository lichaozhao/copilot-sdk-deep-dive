# Web search example (Copilot SDK v2, Node.js)

Companion code for `07-web-search.md`. It builds a small research agent that:

- registers a custom `search_web` tool with a pluggable provider (Tavily, Brave Search API or a self-hosted SearXNG);
- or, with `--mcp`, uses the official Brave Search MCP server (`@brave/brave-search-mcp-server`) over stdio;
- keeps the built-in `web_fetch` tool but approves `url` permission requests only for allowlisted hosts;
- wraps web content in an "untrusted" envelope through `onPostToolUse`;
- prints model citations (`inference.enableCitations`) and any hosted web search activity (`assistant.server_tool_progress`, `serverTools`).

Nothing here depends on the runtime's hosted (native) web search, so it works with GitHub authentication **and** with BYOK.

## Files

| File | Purpose |
|---|---|
| `src/search-tool.ts` | `search_web` tool: providers, timeouts, trimming, de-duplication, numbered citation list, optional experimental `citableSources` |
| `src/fetch-policy.ts` | Permission handler (URL allowlist, secret check on search arguments, deny-by-default), `onPreToolUse` guard for `web_fetch`, `onPostToolUse` untrusted-content wrapper |
| `src/mcp-search.ts` | `MCPStdioServerConfig` for the Brave Search MCP server, restricted to `brave_web_search` |
| `src/run.ts` | Session wiring (`tools.availableTools`, `permissions.onRequest`, `hooks.handlers`, `mcp.servers`, optional BYOK) |

## Prerequisites

- Node.js `^20.19.0 || >=22.12.0`
- Copilot authentication: a logged-in Copilot CLI user, or `COPILOT_GITHUB_TOKEN`, or BYOK variables (below)
- One search backend:
  - `SEARCH_PROVIDER=tavily` + `TAVILY_API_KEY` (https://docs.tavily.com/documentation/api-reference/endpoint/search)
  - `SEARCH_PROVIDER=brave` + `BRAVE_API_KEY` (https://api-dashboard.search.brave.com/documentation/services/web-search)
  - `SEARCH_PROVIDER=searxng` + `SEARXNG_URL` pointing to your own instance with the `json` format enabled in `settings.yml` (https://docs.searxng.org/dev/search_api.html)
- For `--mcp`: `BRAVE_API_KEY` and `npx` on `PATH`

Keys are read from environment variables only. Do not commit them.

## Run

```bash
(cd ../.. && npm install)                               # shared deps for all examples live in the repo-root package.json; install once
export SEARCH_PROVIDER=tavily TAVILY_API_KEY=...        # or brave / searxng
export FETCH_ALLOWED_HOSTS="nodejs.org,*.nodejs.org,github.com"
npm start -- "What changed in the latest Node.js LTS? Cite sources."

# Brave Search MCP server instead of the custom tool
export BRAVE_API_KEY=...
npm run start:mcp -- "Latest TypeScript release notes"

# BYOK (no Copilot model routing; the custom search tool still works)
export BYOK_BASE_URL=https://<resource>.openai.azure.com/openai/v1/ BYOK_API_KEY=... BYOK_MODEL=<deployment> BYOK_WIRE_API=responses
npm start -- "..."
```

Optional: `SEARCH_EMIT_CITABLE_SOURCES=1` adds the experimental `citableSources` field to tool results. The Node `ToolResultObject` type does not declare it; runtime 1.0.95 dropped it in an offline probe, newer runtimes may keep it (see 07-web-search.md).

## Security notes

- The search API calls run in your Node.js process. They are **not** covered by the runtime's `web_fetch` loopback/private-address block or by `url` permission prompts. Keep `SEARXNG_URL` and provider endpoints fixed in configuration, never derived from model output.
- `web_fetch` URLs are checked twice: by `onPreToolUse` (before the call) and by the permission handler (including redirect targets, `redirectedFrom`).
- Search queries leave your network. The permission handler rejects arguments that look like credentials; extend `SECRET_PATTERNS` for your environment.
- Web content can contain prompt injection. The envelope plus least-privilege tools (`web_fetch` + search only, no shell/write) limit the blast radius; they do not make injection impossible.

## Type-check status

Type-checked against the pinned SDK source (`bfdaceb1`, SDK 2.0.3-preview.5) in the book's harness. It was not executed against a live runtime in the authoring environment (no network / no Copilot account).
