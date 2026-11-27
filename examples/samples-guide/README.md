# samples-guide 示例（对应 11-samples-guide.md 11.8.3）

- `lsp.ts`：从 `nodejs/examples/lsp.ts`（固定 Commit bfdaceb）复制，仅把 `"../src/index.js"` 改为 `"@microsoft/copilot-sdk"`；版权归 Microsoft（MIT）。
- `run-library-example.ts`：运行“库函数式”样例的最小驱动，并演示用 `Parameters<...>` 推导生成类型以替代 deep import。

运行（在已 `npm install @microsoft/copilot-sdk tsx` 的项目中）：`npx tsx run-library-example.ts`。
类型检查：已在固定源码上 `tsc --noEmit`（strict）通过；复制的 `lsp.ts` 在本手册的类型检查环境中会因 `rpc.*` 被推断为宽松类型而出现 2 处 implicit any（环境限制，见 17-source-reference.md 17.7.7）。
