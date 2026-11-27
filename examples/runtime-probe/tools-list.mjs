// Ask a Copilot runtime which built-in tools it offers, without any authentication.
//
// Usage:
//   node tools-list.mjs <path-to-copilot-runtime> [model ...]
//
// Examples of where the runtime wrapper lives:
//   - v2 SDK install:  node_modules/@microsoft/copilot-sdk-<platform>/prebuilds/<platform>/copilot-runtime
//   - Copilot CLI (observed on Linux after running `copilot --version` once):
//       ~/.cache/copilot/pkg/linux-x64/<version>/prebuilds/linux-x64/copilot-runtime
//
// What it does: connect handshake -> status.get -> auth.getStatus -> tools.list (once per model).
// It never creates a session and never contacts a model.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startRuntime } from "./rpcclient.mjs";

const [runtimePath, ...models] = process.argv.slice(2);
if (!runtimePath) {
    console.error("usage: node tools-list.mjs <path-to-copilot-runtime> [model ...]");
    process.exit(2);
}

// Isolated home so the probe never touches your real ~/.copilot state.
const home = mkdtempSync(join(tmpdir(), "copilot-probe-"));
const runtime = startRuntime(runtimePath, ["--headless", "--no-auto-update", "--stdio", "--no-auto-login"], {
    HOME: home,
    COPILOT_HOME: join(home, ".copilot"),
});

try {
    let connect;
    try {
        connect = await runtime.request("connect", { supportedTaskKinds: ["agent", "client", "shell"] }, 60_000);
    } catch {
        // Older runtimes only answer `ping`.
        connect = await runtime.request("ping", { message: "probe" }, 60_000);
    }
    console.log("connect:", JSON.stringify(connect));
    console.log("status.get:", JSON.stringify(await runtime.request("status.get", {})));
    console.log("auth.getStatus:", JSON.stringify(await runtime.request("auth.getStatus", {})));

    for (const model of models.length > 0 ? models : [undefined]) {
        const result = await runtime.request("tools.list", model ? { model } : {});
        const rows = result.tools.map((tool) => ({
            name: tool.name,
            params: Object.keys(tool.parameters?.properties ?? {}).join(", "),
            summary: (tool.description ?? "").split("\n")[0].slice(0, 90),
        }));
        console.log(`\n# tools.list ${model ? `(model: ${model})` : "(default)"} — ${rows.length} tools`);
        console.table(rows);
    }
} catch (error) {
    console.error("probe failed:", error);
    if (runtime.stderr) console.error(runtime.stderr.slice(0, 2000));
    process.exitCode = 1;
} finally {
    runtime.close();
}
