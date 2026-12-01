# Multimodal example (Copilot SDK v2, Node.js)

Companion code for `09-multimodal.md`. Four runnable scripts, one per layer:

| Script | Layer | What it shows |
|---|---|---|
| `src/image-input.ts` | SDK message protocol + model-native vision | `file` and `blob` attachments, format sniffing (PNG/JPEG/WebP/GIF), checking `capabilities.supports.vision` and `capabilities.limits.vision.*` via `client.listModels()` |
| `src/image-tool-result.ts` | Runtime tool support | Custom tools returning images through `binaryResultsForLlm` and `convertMcpCallToolResult`; reading persisted binary results (inline / omitted / asset reference) from `tool.execution_complete` |
| `src/builtin-image-gen.ts` | Runtime built-in tool (experimental) | `tools.imageGeneration: { enabled, watermark, saveToDisk }`, tracking `image_generation` calls and `saved_to:` lines; GitHub authentication only |
| `src/external-image-gen.ts` | External image-generation API | `generate_image` custom tool calling the OpenAI Images API or Azure OpenAI (GPT image deployments), saving PNGs, per-session budget, error mapping; works with BYOK sessions |
| `src/png.ts` | helper | Dependency-free PNG encoder (bar charts for tests) and image magic-byte sniffing |

## Prerequisites

- Node.js `^20.19.0 || >=22.12.0`
- Copilot authentication (logged-in user or `COPILOT_GITHUB_TOKEN`); `COPILOT_MODEL` should name a vision-capable model for the image scripts
- `external-image-gen.ts`:
  - OpenAI: `IMAGE_PROVIDER=openai`, `OPENAI_API_KEY`, optional `OPENAI_IMAGE_MODEL` (the API reference lists `gpt-image-1` as shut down on 2026-10-23; default here is `gpt-image-2.5-flare`, override as needed)
  - Azure OpenAI: `IMAGE_PROVIDER=azure`, `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_IMAGE_DEPLOYMENT`, optional `AZURE_OPENAI_API_VERSION` (default `2025-04-01-preview`)
  - optional `IMAGE_OUTPUT_DIR` (default `out/images`), `RETURN_IMAGE_TO_MODEL=1`

## Run

```bash
(cd ../.. && npm install)                 # shared deps for all examples live in the repo-root package.json; install once
npm run image-input                       # generates out/sample-chart.png and sends it as file + blob
npm run image-input -- ./photo.jpg
DECLARE_VISION=1 npm run tool-result      # DECLARE_VISION adds inference.capabilities.supports.vision (BYOK)
npm run builtin-image -- "a watercolor fox"
IMAGE_PROVIDER=openai OPENAI_API_KEY=... npm run external-image -- "a lighthouse at dusk, flat style"
```

## Notes

- Images reach the model only if the model supports vision. In an offline probe (runtime 1.0.95, BYOK) a tool-result image was dropped while vision was unknown and forwarded once the session declared vision.
- The built-in image tool is not supported for BYOK; in the same probe, a BYOK session with image generation requested exposed no `image_generation` tool. Use the external tool in that case.
- Keys are read from environment variables only and are never logged. Generated images are stored locally; add provenance (C2PA, labels) yourself if you need it (see `docs/features/content-provenance.md`).

## Type-check status

Type-checked against the pinned SDK source (`bfdaceb1`, SDK 2.0.3-preview.5). Not executed against a live runtime or paid image API in the authoring environment.
