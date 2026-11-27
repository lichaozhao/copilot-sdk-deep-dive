/**
 * CopilotClient factory.
 *
 * - mode: "coding-agent" (CLI-like defaults for a local, single-user agent) unless the config
 *   explicitly selects "empty".
 * - runtime: in-process FFI (default), spawned stdio child, or attach to an existing
 *   `copilot-runtime --server` over TCP. An attached runtime owns its own startup options, so
 *   github.*, observability.logLevel and baseDirectory must not be passed (the SDK throws).
 * - auth: GitHub identity (stored login / env tokens / explicit token) or BYOK. BYOK provider
 *   connections are session options (inference.providers) and are re-supplied on every resume
 *   because API keys are never persisted by the runtime.
 */
import {
    CopilotClient,
    RuntimeConnection,
    type ClientGitHubOptions,
    type CopilotClientOptions,
    type Model,
    type NamedProviderConfig,
    type SessionGitHubOptions,
    type SessionInferenceOptions,
} from "@microsoft/copilot-sdk";
import { ConfigError, type AgentConfig, type ByokConfig } from "./config.js";

export const APP_NAME = "copilot-agent-prototype";
export const APP_VERSION = "0.1.0";

export function buildRuntimeConnection(config: AgentConfig, env: NodeJS.ProcessEnv = process.env): RuntimeConnection {
    const owned = {
        baseDirectory: config.runtime.baseDirectory,
        sessionIdleTimeoutSeconds: config.runtime.sessionIdleTimeoutSeconds,
    };
    switch (config.runtime.connection) {
        case "inprocess":
            return RuntimeConnection.forInProcess(owned);
        case "stdio":
            // path undefined → bundled @microsoft/copilot-sdk-<platform> runtime, or COPILOT_CLI_PATH.
            return RuntimeConnection.forSpawnedStdio({ ...owned, path: config.runtime.cliPath });
        case "tcp": {
            const tcp = config.runtime.tcp;
            if (!tcp) throw new ConfigError('runtime.connection "tcp" requires runtime.tcp');
            const connectionToken = tcp.connectionTokenEnv ? env[tcp.connectionTokenEnv] : undefined;
            return RuntimeConnection.forTcp(tcp.host, tcp.port, connectionToken ? { connectionToken } : {});
        }
        default:
            // Honors COPILOT_SDK_DEFAULT_CONNECTION=inprocess|stdio; in-process when unset.
            return RuntimeConnection.forDefault(owned);
    }
}

function githubClientOptions(config: AgentConfig, env: NodeJS.ProcessEnv): ClientGitHubOptions {
    const github = config.provider.github;
    if (config.provider.kind === "byok") {
        // A BYOK agent should not silently fall back to ambient GitHub credentials.
        return { useLoggedInUser: github.useLoggedInUser ?? false };
    }
    if (github.tokenEnv) {
        const token = env[github.tokenEnv];
        if (!token) throw new ConfigError(`provider.github.tokenEnv is "${github.tokenEnv}" but that variable is empty`);
        return { token };
    }
    // Stored `copilot login` credentials, COPILOT_GITHUB_TOKEN / GH_TOKEN / GITHUB_TOKEN, gh CLI.
    return { useLoggedInUser: github.useLoggedInUser ?? true };
}

/** Model rows for client.listModels() in BYOK mode (shape from docs/auth/byok.md "Custom model listing"). */
function byokModelList(config: AgentConfig, byok: ByokConfig): Model[] {
    const ids = [...new Set([config.model, ...byok.models].filter((id): id is string => Boolean(id)))];
    return ids.map((id) => ({
        id,
        name: `${id} (BYOK: ${byok.name})`,
        capabilities: {
            supports: { vision: byok.vision ?? false, reasoningEffort: false },
            limits: { max_context_window_tokens: byok.contextWindowTokens },
        },
    }));
}

export function createCopilotClient(config: AgentConfig, env: NodeJS.ProcessEnv = process.env): CopilotClient {
    const runtime = buildRuntimeConnection(config, env);
    const options: CopilotClientOptions = {
        mode: config.mode,
        runtime,
        clientInfo: { applicationName: APP_NAME, applicationVersion: APP_VERSION },
    };
    if (runtime.kind !== "tcp") {
        options.github = githubClientOptions(config, env);
        if (config.runtime.logLevel) options.observability = { logLevel: config.runtime.logLevel };
    }
    const byok = config.provider.kind === "byok" ? config.provider.byok : undefined;
    if (byok) {
        const models = byokModelList(config, byok);
        options.models = { onListModels: () => models };
    }
    return new CopilotClient(options);
}

function isLocalUrl(url: string): boolean {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
}

export interface ProviderSessionOptions {
    model?: string;
    inference: SessionInferenceOptions;
    github?: SessionGitHubOptions;
}

/**
 * Session-level model/provider options, shared by createSession and resumeSession.
 * BYOK follows the README pattern: named provider + defaultProvider + CAPI disabled + explicit model.
 */
export function buildProviderSessionOptions(config: AgentConfig, env: NodeJS.ProcessEnv = process.env): ProviderSessionOptions {
    const inference: SessionInferenceOptions = {};
    if (config.reasoningEffort) inference.reasoningEffort = config.reasoningEffort;
    if (config.provider.kind !== "byok") return { model: config.model, inference };

    const byok = config.provider.byok;
    if (!byok) throw new ConfigError('provider.kind "byok" requires provider.byok');
    const apiKey = byok.apiKeyEnv ? env[byok.apiKeyEnv] : undefined;
    const bearerToken = byok.bearerTokenEnv ? env[byok.bearerTokenEnv] : undefined;
    if (byok.apiKeyEnv && !apiKey && !isLocalUrl(byok.baseUrl)) {
        throw new ConfigError(`provider.byok.apiKeyEnv is "${byok.apiKeyEnv}" but that variable is empty`);
    }
    const provider: NamedProviderConfig = {
        name: byok.name,
        type: byok.type,
        baseUrl: byok.baseUrl,
        ...(apiKey ? { apiKey } : {}),
        ...(bearerToken ? { bearerToken } : {}),
        ...(byok.wireApi ? { wireApi: byok.wireApi } : {}),
        ...(byok.azureApiVersion ? { azure: { apiVersion: byok.azureApiVersion } } : {}),
    };
    return {
        model: config.model,
        github: { capi: { enabled: false } },
        inference: {
            ...inference,
            providers: [provider],
            defaultProvider: byok.name,
            // Without a known vision capability the runtime does not forward tool-result images.
            ...(byok.vision ? { capabilities: { supports: { vision: true } } } : {}),
        },
    };
}
