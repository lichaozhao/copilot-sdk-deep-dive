// rpc-tap.js —— 仅用于调试：夹在 SDK 与 copilot-runtime 之间，原样转发 stdio，
// 并把双向 JSON-RPC 字节流（含 Content-Length 帧头）追加写入日志文件。
// 文件名以 .js 结尾：SDK 会用当前 node 可执行文件运行它（见 client.ts startCLIServer）。
// 使用 async IIFE + 动态 import()，所在包无论是 CommonJS 还是 ESM 都能加载。
(async () => {
    const { spawn } = await import("node:child_process");
    const { createWriteStream } = await import("node:fs");
    const target = process.env.COPILOT_TAP_TARGET;
    if (!target) {
        process.stderr.write("rpc-tap: set COPILOT_TAP_TARGET to the real copilot-runtime path\n");
        process.exit(2);
    }
    const log = createWriteStream(process.env.COPILOT_TAP_LOG ?? "rpc-tap.log", { flags: "a" });
    const child = spawn(target, process.argv.slice(2), { stdio: ["pipe", "pipe", "inherit"] });
    const tee = (direction) => (chunk) => {
        log.write(`\n--- ${direction} ${new Date().toISOString()} ${chunk.length}B ---\n`);
        log.write(chunk);
    };
    process.stdin.on("data", tee("SDK->runtime"));
    child.stdout.on("data", tee("runtime->SDK"));
    process.stdin.pipe(child.stdin);
    child.stdout.pipe(process.stdout);
    child.on("error", (error) => {
        process.stderr.write(`rpc-tap: ${error.message}\n`);
        process.exit(1);
    });
    child.on("exit", (code, signal) => {
        log.end(() => process.exit(code ?? (signal ? 1 : 0)));
    });
    for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
})();
