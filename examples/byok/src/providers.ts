/**
 * Typed BYOK (bring your own key) connection + model definitions for the Copilot SDK v2.
 *
 * v2 shape (no v1 `provider:` option):
 *   createSession({
 *     model: "<connection-name>/<model-id>",          // provider-qualified selection id
 *     github: { capi: { enabled: false } },             // BYOK-only catalog (optional)
 *     inference: { providers: NamedProviderConfig[], models: ProviderModelConfig[] },
 *   })
 *
 * Every credential and endpoint is read from the environment. Nothing here is a secret.
 * Credentials are not persisted by the runtime: build the same selection again on resume.
 */
import type {
    BearerTokenProvider,
    CreateSessionOptions,
    NamedProviderConfig,
    ProviderModelConfig,
} from "@microsoft/copilot-sdk";

/** Everything a session needs to route to one BYOK model. */
export interface ByokSelection {
    /** Provider-qualified selection id for the session `model` option, e.g. "openai/gpt". */
    model: string;
    providers: NamedProviderConfig[];
    models: ProviderModelConfig[];
}

export type ProviderKind =
    | "openai"
    | "azure-openai"
    | "anthropic"
    | "ollama"
    | "foundry-local"
    | "foundry-entra"
    | "gateway";

function requireEnv(name: string): string {
    const value = process.env[name]?.trim();
    if (!value) {
        throw new Error(`Environment variable ${name} is required for this provider`);
    }
    return value;
}

function optionalEnv(name: string): string | undefined {
    const value = process.env[name]?.trim();
    return value ? value : undefined;
}

function optionalInt(name: string): number | undefined {
    const value = optionalEnv(name);
    if (value === undefined) return undefined;
    const n = Number.parseInt(value, 10);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive integer`);
    return n;
}

/** Model ids are provider-local and become `<connection>/<id>`; keep them free of "/". */
function localId(wireModel: string): string {
    return wireModel.replace(/[^A-Za-z0-9._-]/g, "_");
}

function select(connection: NamedProviderConfig, model: ProviderModelConfig): ByokSelection {
    return { model: `${connection.name}/${model.id}`, providers: [connection], models: [model] };
}

/**
 * OpenAI (or any OpenAI-compatible API). baseUrl includes the version path, e.g. /v1.
 * Env: OPENAI_API_KEY, OPENAI_MODEL, optional OPENAI_BASE_URL, OPENAI_WIRE_API=responses|completions.
 */
export function openAI(): ByokSelection {
    const wireModel = requireEnv("OPENAI_MODEL");
    return select(
        {
            name: "openai",
            type: "openai",
            baseUrl: optionalEnv("OPENAI_BASE_URL") ?? "https://api.openai.com/v1",
            apiKey: requireEnv("OPENAI_API_KEY"),
            // SDK default is "completions"; the docs recommend "responses" for GPT-5 series models.
            wireApi: optionalEnv("OPENAI_WIRE_API") === "responses" ? "responses" : "completions",
        },
        { provider: "openai", id: localId(wireModel), wireModel }
    );
}

/**
 * Native Azure OpenAI endpoint (type "azure"). baseUrl is the resource host (or a full
 * project URL); do not append /openai/v1 — the runtime builds the path. Omit the API
 * version to use the GA versionless v1 route.
 * Env: AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_API_KEY, AZURE_OPENAI_DEPLOYMENT,
 *      optional AZURE_OPENAI_API_VERSION, AZURE_OPENAI_BASE_MODEL (well-known model id).
 */
export function azureOpenAI(): ByokSelection {
    const deployment = requireEnv("AZURE_OPENAI_DEPLOYMENT");
    const apiVersion = optionalEnv("AZURE_OPENAI_API_VERSION");
    return select(
        {
            name: "azure",
            type: "azure",
            baseUrl: requireEnv("AZURE_OPENAI_ENDPOINT"),
            apiKey: requireEnv("AZURE_OPENAI_API_KEY"),
            ...(apiVersion ? { azure: { apiVersion } } : {}),
        },
        {
            provider: "azure",
            id: localId(deployment),
            // The deployment name is what Azure expects on the wire; modelId selects
            // the runtime's behavior/limits for a known base model.
            wireModel: deployment,
            modelId: optionalEnv("AZURE_OPENAI_BASE_MODEL"),
        }
    );
}

/**
 * Anthropic Messages API (wireApi does not apply).
 * Env: ANTHROPIC_API_KEY, ANTHROPIC_MODEL, optional ANTHROPIC_BASE_URL.
 */
export function anthropic(): ByokSelection {
    const wireModel = requireEnv("ANTHROPIC_MODEL");
    return select(
        {
            name: "anthropic",
            type: "anthropic",
            baseUrl: optionalEnv("ANTHROPIC_BASE_URL") ?? "https://api.anthropic.com",
            apiKey: requireEnv("ANTHROPIC_API_KEY"),
        },
        { provider: "anthropic", id: localId(wireModel), wireModel }
    );
}

/**
 * Ollama through its OpenAI-compatible API; no API key. Local models often have small
 * context windows, so allow explicit limits and capability overrides.
 * Env: OLLAMA_MODEL, optional OLLAMA_BASE_URL, OLLAMA_MAX_PROMPT_TOKENS, OLLAMA_MAX_OUTPUT_TOKENS,
 *      OLLAMA_SUPPORTS_TOOLS=false to declare a model without tool calling.
 */
export function ollama(): ByokSelection {
    const wireModel = requireEnv("OLLAMA_MODEL");
    return select(
        {
            name: "ollama",
            type: "openai",
            baseUrl: optionalEnv("OLLAMA_BASE_URL") ?? "http://localhost:11434/v1",
            modelProvider: "ollama", // telemetry attribution only
        },
        {
            provider: "ollama",
            id: localId(wireModel),
            wireModel,
            maxPromptTokens: optionalInt("OLLAMA_MAX_PROMPT_TOKENS"),
            maxOutputTokens: optionalInt("OLLAMA_MAX_OUTPUT_TOKENS"),
            ...(optionalEnv("OLLAMA_SUPPORTS_TOOLS") === "false"
                ? { capabilities: { supports: { toolCalls: false } } }
                : {}),
        }
    );
}

/**
 * Microsoft Foundry Local: OpenAI-compatible, listens on a dynamic port
 * (check `foundry service status`). Env: FOUNDRY_LOCAL_BASE_URL (e.g. http://localhost:<port>/v1),
 * FOUNDRY_LOCAL_MODEL.
 */
export function foundryLocal(): ByokSelection {
    const wireModel = requireEnv("FOUNDRY_LOCAL_MODEL");
    return select(
        {
            name: "foundry-local",
            type: "openai",
            baseUrl: requireEnv("FOUNDRY_LOCAL_BASE_URL"),
            modelProvider: "foundry_local",
        },
        { provider: "foundry-local", id: localId(wireModel), wireModel }
    );
}

/**
 * Structural subset of `@azure/identity`'s TokenCredential, so this file does not depend on
 * the Azure SDK. `new DefaultAzureCredential()` (or ManagedIdentityCredential) satisfies it.
 */
export interface TokenCredentialLike {
    getToken(scopes: string | string[]): Promise<{ token: string; expiresOnTimestamp: number } | null>;
}

/**
 * Wraps a credential as a BearerTokenProvider. The runtime calls the provider before every
 * outbound model request and caches nothing, so cache here: reuse a token until five minutes
 * before expiry and share one in-flight acquisition between concurrent sessions.
 */
export function cachedBearerTokenProvider(
    credential: TokenCredentialLike,
    scope = "https://ai.azure.com/.default"
): BearerTokenProvider {
    let cached: { token: string; expiresOnTimestamp: number } | undefined;
    let inflight: Promise<string> | undefined;
    const refreshMarginMs = 5 * 60 * 1000;
    return async () => {
        if (cached && cached.expiresOnTimestamp - refreshMarginMs > Date.now()) {
            return cached.token;
        }
        inflight ??= credential
            .getToken(scope)
            .then((accessToken) => {
                if (!accessToken) throw new Error(`No token returned for scope ${scope}`);
                cached = accessToken;
                return accessToken.token; // raw token, without the "Bearer " prefix
            })
            .finally(() => {
                inflight = undefined;
            });
        return inflight;
    };
}

/**
 * Microsoft Foundry (OpenAI-compatible /openai/v1/ endpoint) with Microsoft Entra ID bearer
 * tokens, e.g. a managed identity. bearerTokenProvider takes precedence over apiKey,
 * apiKeyCommand and bearerToken; a failing callback fails the request (no fallback).
 * Env: FOUNDRY_RESOURCE_URL (https://<resource>.openai.azure.com), FOUNDRY_MODEL.
 *
 * Usage with @azure/identity (not a dependency of this example):
 *   import { DefaultAzureCredential } from "@azure/identity";
 *   const selection = foundryWithEntra(new DefaultAzureCredential());
 */
export function foundryWithEntra(credential: TokenCredentialLike): ByokSelection {
    const resource = requireEnv("FOUNDRY_RESOURCE_URL").replace(/\/+$/, "");
    const wireModel = requireEnv("FOUNDRY_MODEL");
    return select(
        {
            name: "foundry",
            type: "openai",
            baseUrl: `${resource}/openai/v1/`,
            wireApi: "responses",
            bearerTokenProvider: cachedBearerTokenProvider(credential),
        },
        { provider: "foundry", id: localId(wireModel), wireModel }
    );
}

/**
 * OpenAI-compatible gateway (LiteLLM, vLLM, an internal proxy) that needs extra headers,
 * e.g. a tenant id for routing/quota. Headers go to this provider only.
 * Env: GATEWAY_BASE_URL, GATEWAY_MODEL, optional GATEWAY_API_KEY.
 */
export function gateway(tenantId: string): ByokSelection {
    const wireModel = requireEnv("GATEWAY_MODEL");
    return select(
        {
            name: "gateway",
            type: "openai",
            baseUrl: requireEnv("GATEWAY_BASE_URL"),
            apiKey: optionalEnv("GATEWAY_API_KEY"),
            headers: { "X-Tenant-Id": tenantId },
        },
        { provider: "gateway", id: localId(wireModel), wireModel }
    );
}

/** Builds the BYOK part of create/resume options for one selection. */
export function byokSessionOptions(
    selection: ByokSelection
): Pick<CreateSessionOptions, "model" | "github" | "inference"> {
    return {
        model: selection.model,
        // Keep the catalog BYOK-only. GitHub identity (if any) and the GitHub MCP server are
        // controlled separately; capi.enabled=false only removes Copilot API models.
        github: { capi: { enabled: false } },
        inference: { providers: selection.providers, models: selection.models },
    };
}

/** Resolves a provider by name, e.g. from BYOK_PROVIDER. */
export function selectionFor(kind: ProviderKind, credential?: TokenCredentialLike): ByokSelection {
    switch (kind) {
        case "openai":
            return openAI();
        case "azure-openai":
            return azureOpenAI();
        case "anthropic":
            return anthropic();
        case "ollama":
            return ollama();
        case "foundry-local":
            return foundryLocal();
        case "foundry-entra":
            if (!credential) throw new Error("foundry-entra needs a TokenCredential (e.g. DefaultAzureCredential)");
            return foundryWithEntra(credential);
        case "gateway":
            return gateway(optionalEnv("GATEWAY_TENANT_ID") ?? "default");
    }
}
