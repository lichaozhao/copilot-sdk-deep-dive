/**
 * Assembles the custom tools registered through `tools.definitions`.
 *
 * File operations and shell execution are NOT re-implemented here: in "coding-agent" mode the
 * runtime already provides view/create/edit/glob/grep/bash/web_fetch/... as built-in tools, and
 * this prototype governs them through permissions, hooks and tools.availableTools/excludedTools.
 */
import type { AgentConfig } from "../config.js";
import { BrowserManager, createBrowserTools } from "./browser.js";
import { createCalculatorTool } from "./calculator.js";
import { createHttpTool } from "./http.js";
import { UrlPolicy } from "./url-policy.js";
import { createWebSearchTool } from "./web-search.js";

export interface CustomToolKit {
    /** Inferred union of the concrete Tool<Args> types; assignable to SessionToolOptions.definitions. */
    definitions: ReturnType<typeof buildDefinitions>;
    names: ReadonlySet<string>;
    browser: BrowserManager | undefined;
}

function buildDefinitions(config: AgentConfig, browser: BrowserManager | undefined, env: NodeJS.ProcessEnv) {
    const httpPolicy = new UrlPolicy({ allowedHosts: config.http.allowedHosts, allowPrivateNetwork: config.http.allowPrivateNetwork });
    const browserPolicy = new UrlPolicy({
        allowedHosts: config.browser.allowedHosts,
        allowPrivateNetwork: config.browser.allowPrivateNetwork,
    });
    return [
        createCalculatorTool(),
        createHttpTool(httpPolicy, config.http),
        ...(config.search.enabled ? [createWebSearchTool(config.search, env)] : []),
        ...(browser ? createBrowserTools(browser, browserPolicy) : []),
    ];
}

export function createCustomTools(config: AgentConfig, env: NodeJS.ProcessEnv = process.env): CustomToolKit {
    const browser = config.browser.enabled
        ? new BrowserManager(
              config.browser,
              new UrlPolicy({ allowedHosts: config.browser.allowedHosts, allowPrivateNetwork: config.browser.allowPrivateNetwork })
          )
        : undefined;
    const definitions = buildDefinitions(config, browser, env);
    return { definitions, names: new Set(definitions.map((tool) => tool.name)), browser };
}
