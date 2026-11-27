# 附录 B：会话事件类型索引（Session Event Index）

> **来源**：固定 Commit `bfdaceb1bfb9731d870e7c2572e53aed064e6bb1` 的 [`nodejs/src/generated/session-events.ts`](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts)（生成代码，645,905 字节）。共 **159** 种事件类型。
>
> **证据级别**：Verified（逐条解析生成代码中的 `Session event "<type>"` 注释与对应接口）。
>
> - 「持久化」列：`ephemeral` = 接口声明 `ephemeral: true`（瞬时事件，不写入磁盘事件日志，例如流式 delta）；`optional` = `ephemeral?` 可选；`persisted` = 未声明 ephemeral（会写入会话事件日志，可通过 `session.getEvents()` 回放）。
> - 「行号」为 `session-events.ts` 中事件注释所在行，点击即可跳转：`https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L<行号>`。
> - 描述保留英文原文摘要（截断），避免翻译失真。
> - 所有事件都共享信封字段：`id`、`timestamp`、`parentId`、`type`、`data`，以及可选的 `agentId`（子代理事件）、`ephemeral`、`checkpoint`、`occurredAt`。

## 按前缀分组统计

| 前缀 | 数量 |
|---|---|
| `abort.*` | 1 |
| `assistant.*` | 17 |
| `auto_mode_recovery.*` | 1 |
| `auto_mode_recovery_consent.*` | 2 |
| `auto_mode_switch.*` | 2 |
| `capabilities.*` | 1 |
| `command.*` | 3 |
| `commands.*` | 1 |
| `elicitation.*` | 2 |
| `exit_plan_mode.*` | 2 |
| `external_tool.*` | 2 |
| `hook.*` | 3 |
| `human_response.*` | 1 |
| `ide.*` | 4 |
| `instruction.*` | 1 |
| `mcp.*` | 8 |
| `mcp_app.*` | 1 |
| `model.*` | 2 |
| `pending_messages.*` | 1 |
| `permission.*` | 8 |
| `sampling.*` | 2 |
| `session.*` | 70 |
| `session_limits_exhausted.*` | 2 |
| `skill.*` | 1 |
| `subagent.*` | 6 |
| `system.*` | 2 |
| `tool.*` | 5 |
| `tool_search.*` | 1 |
| `ui.*` | 1 |
| `user.*` | 1 |
| `user_input.*` | 2 |
| `workflow.*` | 3 |

## `abort.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `abort` | `AbortEvent` | optional | [L10558](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10558) | Turn abort information including the reason for termination |

## `assistant.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `assistant.fusion_phase_activity` | `AssistantFusionPhaseActivityEvent` | ephemeral | [L8343](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L8343) | Experimental content-safe activity signal for a running HydraFusion phase. |
| `assistant.fusion_phase_completed` | `AssistantFusionPhaseCompletedEvent` | optional | [L8427](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L8427) | Experimental durable HydraFusion phase output and lossless replay checkpoint. |
| `assistant.fusion_phase_failed` | `AssistantFusionPhaseFailedEvent` | optional | [L8597](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L8597) | Experimental durable typed HydraFusion phase failure and degradation transition. |
| `assistant.fusion_phase_started` | `AssistantFusionPhaseStartedEvent` | ephemeral | [L8261](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L8261) | Experimental transient HydraFusion phase/model/role signal. |
| `assistant.idle` | `AssistantIdleEvent` | ephemeral | [L9582](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L9582) | Payload emitted whenever the main agent's processing loop goes idle, including while related background work (running agents or in-flight attached shell commands) is still pending and the session-level idle event is ther |
| `assistant.intent` | `AssistantIntentEvent` | ephemeral | [L8211](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L8211) | Agent intent description for current activity or plan |
| `assistant.message` | `AssistantMessageEvent` | optional | [L9015](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L9015) | Assistant response containing text content, optional tool requests, and interaction metadata |
| `assistant.message_delta` | `AssistantMessageDeltaEvent` | ephemeral | [L9464](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L9464) | Streaming assistant message delta for incremental response updates |
| `assistant.message_start` | `AssistantMessageStartEvent` | ephemeral | [L9404](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L9404) | Streaming assistant message start metadata |
| `assistant.reasoning` | `AssistantReasoningEvent` | optional | [L8757](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L8757) | Assistant reasoning content for timeline display with complete thinking text |
| `assistant.reasoning_delta` | `AssistantReasoningDeltaEvent` | ephemeral | [L8837](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L8837) | Streaming reasoning delta for incremental extended thinking updates |
| `assistant.server_tool_progress` | `AssistantServerToolProgressEvent` | ephemeral | [L8699](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L8699) | Live progress signal for a provider-hosted server tool (e.g. hosted web search) while it runs, before the finalized serverTools envelope lands on the terminal assistant.message |
| `assistant.streaming_delta` | `AssistantStreamingDeltaEvent` | ephemeral | [L8965](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L8965) | Streaming response progress with cumulative byte count |
| `assistant.tool_call_delta` | `AssistantToolCallDeltaEvent` | ephemeral | [L8897](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L8897) | Streaming tool-call input delta for incremental tool-call updates |
| `assistant.turn_end` | `AssistantTurnEndEvent` | optional | [L9524](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L9524) | Turn completion metadata including the turn identifier |
| `assistant.turn_start` | `AssistantTurnStartEvent` | optional | [L8145](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L8145) | Turn initialization metadata including identifier and interaction tracking |
| `assistant.usage` | `AssistantUsageEvent` | ephemeral | [L9632](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L9632) | LLM API call usage metrics including tokens, costs, quotas, and billing information |

## `auto_mode_recovery.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `auto_mode_recovery.outcome` | `AutoModeRecoveryOutcomeEvent` | ephemeral | [L16852](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L16852) | Authoritative final outcome of an active-request Auto recovery episode, not a retry-start notification or manual response regeneration. Normal response/error and session completion signals still settle the logical reques |

## `auto_mode_recovery_consent.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `auto_mode_recovery_consent.completed` | `AutoModeRecoveryConsentCompletedEvent` | ephemeral | [L16794](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L16794) | Recovery consent offer closed; clients must dismiss its UI. Completion does not imply consent or recovery success. Events belong to the originating live session; resume can invalidate an offer without this event. |
| `auto_mode_recovery_consent.requested` | `AutoModeRecoveryConsentRequestedEvent` | ephemeral | [L16720](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L16720) | Recovery consent for a still-active request. Respond using session.ui.handlePendingAutoModeSwitch. The offer has no timer. Entering Autopilot before recovery admission withdraws it. Dismiss it on auto_mode_recovery_conse |

## `auto_mode_switch.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `auto_mode_switch.completed` | `AutoModeSwitchCompletedEvent` | ephemeral | [L16666](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L16666) | Auto mode switch completion notification |
| `auto_mode_switch.requested` | `AutoModeSwitchRequestedEvent` | ephemeral | [L16608](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L16608) | Auto mode switch request notification requiring user approval |

## `capabilities.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `capabilities.changed` | `CapabilitiesChangedEvent` | ephemeral | [L17561](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L17561) | Session capability change notification |

## `command.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `command.completed` | `CommandCompletedEvent` | ephemeral | [L16558](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L16558) | Queued command completion notification signaling UI dismissal |
| `command.execute` | `CommandExecuteEvent` | ephemeral | [L16496](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L16496) | Registered command dispatch request routed to the owning client |
| `command.queued` | `CommandQueuedEvent` | ephemeral | [L16438](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L16438) | Queued slash command dispatch request for client execution |

## `commands.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `commands.changed` | `CommandsChangedEvent` | ephemeral | [L17498](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L17498) | Session command list change notification, for SDK command registration or built-in command availability; `session.commands.list` returns the full list |

## `elicitation.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `elicitation.completed` | `ElicitationCompletedEvent` | ephemeral | [L15600](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L15600) | Elicitation request completion with the user's response |
| `elicitation.requested` | `ElicitationRequestedEvent` | ephemeral | [L15497](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L15497) | Elicitation request; may be form-based (structured input) or URL-based (browser redirect) |

## `exit_plan_mode.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `exit_plan_mode.completed` | `ExitPlanModeCompletedEvent` | ephemeral | [L17702](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L17702) | Plan mode exit completion with the user's approval decision and optional feedback |
| `exit_plan_mode.requested` | `ExitPlanModeRequestedEvent` | ephemeral | [L17632](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L17632) | Plan approval request with plan content and available user actions |

## `external_tool.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `external_tool.completed` | `ExternalToolCompletedEvent` | optional | [L16388](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L16388) | External tool completion notification signaling UI dismissal |
| `external_tool.requested` | `ExternalToolRequestedEvent` | optional | [L16300](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L16300) | External tool invocation request for client-side tool execution |

## `hook.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `hook.end` | `HookEndEvent` | optional | [L12436](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L12436) | Hook invocation completion details including output, success status, and error information |
| `hook.progress` | `HookProgressEvent` | ephemeral | [L12523](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L12523) | Ephemeral progress update from a running hook process |
| `hook.start` | `HookStartEvent` | optional | [L12374](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L12374) | Hook invocation start details including type and input data |

## `human_response.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `human_response.recorded` | `HumanResponseRecordedEvent` | optional | [L17768](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L17768) | Durable request-correlated evidence for a typed response to a runtime-owned question or plan review. |

## `ide.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `ide.add_file_reference` | `IdeAddFileReferenceEvent` | ephemeral | [L2337](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2337) | An IDE request to attach a file or selection to the composer. |
| `ide.connection_changed` | `IdeConnectionChangedEvent` | ephemeral | [L2149](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2149) | Live IDE state. This state never restores a connection from session history. |
| `ide.elicitation_complete` | `IdeElicitationCompleteEvent` | ephemeral | [L2421](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2421) | An IDE elicitation completion notification. |
| `ide.selection_changed` | `IdeSelectionChangedEvent` | ephemeral | [L2287](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2287) | A validated selection from the live IDE, or an explicit clear. |

## `instruction.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `instruction.update` | `InstructionUpdateEvent` | optional | [L12756](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L12756) | An authoritative developer-instruction update. Event order defines instruction order. Persistent updates are durable and restore across replay, resume, rewind, fork, and compaction; turn-scoped updates must be emitted wi |

## `mcp.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `mcp.headers_refresh_completed` | `McpHeadersRefreshCompletedEvent` | ephemeral | [L16106](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L16106) | MCP headers refresh request completion notification |
| `mcp.headers_refresh_required` | `McpHeadersRefreshRequiredEvent` | ephemeral | [L16044](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L16044) | Dynamic headers refresh request for a remote MCP server |
| `mcp.oauth_completed` | `McpOauthCompletedEvent` | ephemeral | [L15932](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L15932) | MCP OAuth request completion notification |
| `mcp.oauth_recovery_completed` | `McpOauthRecoveryCompletedEvent` | optional | [L15986](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L15986) | Terminal outcome of a runtime-owned MCP OAuth recovery accepted through a runtimeRefresh handoff |
| `mcp.oauth_required` | `McpOauthRequiredEvent` | ephemeral | [L15778](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L15778) | OAuth authentication request for an MCP server |
| `mcp.prompts.list_changed` | `McpPromptsListChangedEvent` | ephemeral | [L18747](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L18747) | Payload identifying the MCP server associated with a list change. |
| `mcp.resources.list_changed` | `McpResourcesListChangedEvent` | ephemeral | [L18706](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L18706) | Payload identifying the MCP server associated with a list change. |
| `mcp.tools.list_changed` | `McpToolsListChangedEvent` | ephemeral | [L18656](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L18656) | Payload identifying the MCP server associated with a list change. |

## `mcp_app.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `mcp_app.tool_call_complete` | `McpAppToolCallCompleteEvent` | ephemeral | [L19349](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L19349) | MCP App view called a tool on a connected MCP server (SEP-1865) |

## `model.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `model.call_failure` | `ModelCallFailureEvent` | ephemeral | [L10175](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10175) | Failed LLM API call metadata for telemetry |
| `model.call_finished` | `ModelCallFinishedEvent` | ephemeral | [L10488](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10488) | Final lifecycle outcome for one logical model dispatch. A logical dispatch may include internal reconnect or fallback work, so event count is not provider HTTP-request count. |

## `pending_messages.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `pending_messages.modified` | `PendingMessagesModifiedEvent` | ephemeral | [L8100](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L8100) | Empty payload; the event signals that the pending message queue has changed |

## `permission.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `permission.assentDetected` | `PermissionAssentDetectedEvent` | optional | [L15176](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L15176) | Historical decode-only contextual-assent marker. Current runtimes do not project it into the conversation or permission flow. |
| `permission.carriedForward` | `PermissionCarriedForwardEvent` | optional | [L14888](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L14888) | Historical decode-only receipt from the retired Assisted Permissions authorization extractor. Current runtimes ignore it for permission decisions. |
| `permission.completed` | `PermissionCompletedEvent` | optional | [L14523](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L14523) | Permission request completion notification signaling UI dismissal |
| `permission.contextualAuthorization` | `PermissionContextualAuthorizationEvent` | optional | [L15236](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L15236) | Historical decode-only contextual authorization claim. Current runtimes preserve the payload but do not establish authority from it. |
| `permission.messageAuthorization` | `PermissionMessageAuthorizationEvent` | optional | [L14960](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L14960) | Historical decode-only claim from the retired Assisted Permissions authorization extractor. Current runtimes preserve the payload but do not establish authority from it. |
| `permission.messageAuthorizationDegraded` | `PermissionMessageAuthorizationDegradedEvent` | optional | [L15122](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L15122) | Historical decode-only degradation marker from the retired extractor. Current runtimes ignore it for permission decisions. |
| `permission.messageAuthorizationRead` | `PermissionMessageAuthorizationReadEvent` | optional | [L15062](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L15062) | Historical decode-only extractor progress marker. Current runtimes do not run or resume extraction from it. |
| `permission.requested` | `PermissionRequestedEvent` | optional | [L13106](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L13106) | Permission request notification requiring client approval with request details |

## `sampling.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `sampling.completed` | `SamplingCompletedEvent` | ephemeral | [L15728](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L15728) | Sampling request completion notification signaling UI dismissal |
| `sampling.requested` | `SamplingRequestedEvent` | ephemeral | [L15666](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L15666) | Sampling request from an MCP server; contains the server name and a requestId for correlation |

## `session.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `session.auto_mode_resolved` | `AutoModeResolvedEvent` | optional | [L17047](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L17047) | Auto or Fusion Single resolution: the concrete model the session settled on, with an optional explanation. Published when routing selects a model that differs from the one last published in the current selection; selecti |
| `session.auto_tier_recommendation` | `AutoTierRecommendationEvent` | ephemeral | [L3824](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L3824) | Live-only Auto preference recommendation from Copilot API after a successful Auto model call. |
| `session.auto_tier_switch_failed` | `AutoTierSwitchFailedEvent` | ephemeral | [L3876](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L3876) | A transient Auto preference failure emitted when the runtime cannot mint or accept a usable model and token pair. The previously effective preference remains active, so SDK clients can surface a non-blocking failure with |
| `session.autopilot_objective_changed` | `AutopilotObjectiveChangedEvent` | optional | [L3384](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L3384) | Autopilot objective state file operation details indicating what changed |
| `session.autopilot_stopped` | `AutopilotStoppedEvent` | ephemeral | [L3090](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L3090) | The runtime has stopped continuing one Autopilot request. Attached background work may remain active; this is not session-wide idle. |
| `session.background_tasks_changed` | `BackgroundTasksChangedEvent` | ephemeral | [L17880](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L17880) | Empty payload for `session.background_tasks_changed`, indicating background task state changed. |
| `session.binary_asset` | `BinaryAssetEvent` | optional | [L12577](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L12577) | Canonical bytes for a content-addressed binary asset shared by reference across events |
| `session.canvas.closed` | `CanvasClosedEvent` | ephemeral | [L19051](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L19051) | Payload of `session.canvas.closed` with the closed canvas instance ID, provider ID, and canvas ID. |
| `session.canvas.opened` | `CanvasOpenedEvent` | ephemeral | [L18859](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L18859) | Payload of `session.canvas.opened` with canvas instance and provider IDs plus optional icon, title, status, URL, and input. |
| `session.canvas.recorded` | `CanvasRecordedEvent` | optional | [L19171](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L19171) | Durable record that a canvas instance is open, used to restore open canvases on cold session resume. Intentionally omits the transient url and availability. |
| `session.canvas.registry_changed` | `CanvasRegistryChangedEvent` | ephemeral | [L18943](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L18943) | Payload of `session.canvas.registry_changed` listing the canvas declarations currently available. |
| `session.canvas.removed` | `CanvasRemovedEvent` | optional | [L19239](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L19239) | Durable record that a canvas instance was closed, superseding a prior instance_recorded during resume replay. |
| `session.canvas.unavailable` | `CanvasUnavailableEvent` | ephemeral | [L19111](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L19111) | Transient signal that an open canvas instance's provider has dropped (for example the extension is reloading mid-session). The host should keep the panel mounted and surface a reconnecting affordance rather than tearing  |
| `session.compaction_complete` | `CompactionCompleteEvent` | optional | [L5883](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L5883) | Conversation compaction results including success status, metrics, and optional error details |
| `session.compaction_start` | `CompactionStartEvent` | optional | [L5699](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L5699) | Context window breakdown at the start of LLM-powered conversation compaction |
| `session.compaction_summarized` | `CompactionSummarizedEvent` | ephemeral | [L5809](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L5809) | A background compaction's summarizer settled; its summary is not applied to the conversation yet. The matching session.compaction_complete follows once it is applied (or discarded) and remains authoritative. |
| `session.completion_receipt` | `CompletionReceiptEvent` | optional | [L6762](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L6762) | Behavior-neutral record of structured runtime facts present when an agent completion decision is accepted. |
| `session.context_changed` | `ContextChangedEvent` | optional | [L5530](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L5530) | Updated working directory and git context after the change |
| `session.context_cleared` | `ContextClearedEvent` | optional | [L5645](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L5645) | Context-cleared details emitted when the conversation is cleared (the session.history.clearContext RPC, or the runtime starting a fresh context window) |
| `session.custom_agents_updated` | `CustomAgentsUpdatedEvent` | ephemeral | [L18229](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L18229) | Payload of `session.custom_agents_updated` with loaded custom agents plus non-fatal warnings and fatal errors. |
| `session.custom_notification` | `CustomNotificationEvent` | ephemeral | [L16160](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L16160) | Opaque custom notification data. Consumers may branch on source and name, but payload semantics are source-defined. |
| `session.error` | `ErrorEvent` | optional | [L2926](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2926) | Session error details for timeline display. Request-correlated completion RPC failures carry the terminal error's same fields in their error data, with stack and completionEventId. errorCode is an optional runtime or Cop |
| `session.extensions.attachments_pushed` | `ExtensionsAttachmentsPushedEvent` | ephemeral | [L19299](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L19299) | Payload of `session.extensions.attachments_pushed` with extension-contributed attachments for the next send. |
| `session.extensions_loaded` | `ExtensionsLoadedEvent` | ephemeral | [L18788](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L18788) | Payload of `session.extensions_loaded` listing discovered extensions and their statuses. |
| `session.fusion_completed` | `FusionCompletedEvent` | optional | [L7269](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L7269) | Experimental durable aggregate outcome of a HydraFusion turn. Phase-free Single reports completed, failed, or cancelled; staged patterns emit this event only on successful or degraded completion. |
| `session.fusion_resolved` | `FusionResolvedEvent` | optional | [L7020](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L7020) | Experimental durable validated HydraFusion route and turn policy. An empty phase plan with pattern single runs an ordinary streaming turn, without phase or commit events. |
| `session.fusion_route_failed` | `FusionRouteFailedEvent` | optional | [L6940](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L6940) | Experimental durable HydraFusion routing failure and the deterministic concrete fallback selected for the turn. |
| `session.fusion_route_started` | `FusionRouteStartedEvent` | ephemeral | [L6876](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L6876) | Experimental transient signal that HydraFusion routing has started for an eligible turn. |
| `session.handoff` | `HandoffEvent` | optional | [L4311](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L4311) | Session handoff metadata including source, context, and repository information |
| `session.idle` | `IdleEvent` | ephemeral | [L3036](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L3036) | Payload indicating the session is idle with no background agents or attached shell commands in flight |
| `session.indexed_search` | `IndexedSearchEvent` | ephemeral | [L3533](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L3533) | Transient indexed-search status and diagnostics from the live runtime service. Never persisted or used to infer activation from session history. |
| `session.info` | `InfoEvent` | optional | [L3442](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L3442) | Informational message for timeline display with categorization |
| `session.journal_link` | `JournalLinkEvent` | optional | [L2471](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2471) | Links a standalone replay head to its complete preceding numbered journal archive. |
| `session.managed_plugin_progress` | `ManagedPluginProgressEvent` | ephemeral | [L17165](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L17165) | Experimental transient presentation-neutral progress for organization-required plugin preparation. Clients should localize the phase copy and display plugin specs without translating them. |
| `session.managed_settings_enforced` | `ManagedSettingsEnforcedEvent` | ephemeral | [L17430](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L17430) | Runtime enforcement of enterprise managed settings: fires when the session blocks or caps a runtime action because enterprise policy governs it, so SDK clients can explain *why* an action was governed. Unlike `session.ma |
| `session.managed_settings_resolved` | `ManagedSettingsResolvedEvent` | ephemeral | [L17221](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L17221) | Effective enterprise managed settings applied to the session and their contributing channels. Emitted whenever managed policy is applied or reapplied, including session start, resume, and account switch. This ephemeral l |
| `session.mcp_server_needs_reconnect` | `McpServerNeedsReconnectEvent` | ephemeral | [L18606](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L18606) | Payload of `session.mcp_server_needs_reconnect` identifying an MCP server whose connection must be re-established. |
| `session.mcp_server_removed` | `McpServerRemovedEvent` | ephemeral | [L18556](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L18556) | Payload of `session.mcp_server_removed` identifying an MCP server the graph no longer runs. |
| `session.mcp_server_status_changed` | `McpServerStatusChangedEvent` | ephemeral | [L18436](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L18436) | Payload of `session.mcp_server_status_changed` for one MCP server's status and optional failure error. |
| `session.mcp_server_tools_loaded` | `McpServerToolsLoadedEvent` | ephemeral | [L18502](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L18502) | Payload of `session.mcp_server_tools_loaded`, emitted once per connection when an MCP server's tools first become available from tools/list or a cached snapshot. A connected server is still loading tools if this event ha |
| `session.mcp_servers_loaded` | `McpServersLoadedEvent` | ephemeral | [L18336](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L18336) | Payload of `session.mcp_servers_loaded` listing MCP server status summaries. |
| `session.mode_changed` | `ModeChangedEvent` | optional | [L3934](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L3934) | Agent mode change details including previous and new modes |
| `session.mode_notice_delivered` | `ModeNoticeDeliveredEvent` | optional | [L3988](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L3988) | Records that a mode transition notice reached the model so cache-stable mode tools can remain offered across resume. |
| `session.model_change` | `ModelChangeEvent` | optional | [L3640](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L3640) | Model change details including previous and new model identifiers |
| `session.model_deselected` | `ModelDeselectedEvent` | optional | [L3770](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L3770) | The model the user had explicitly selected is no longer available, because the host that published it withdrew it, so the session no longer has an explicit selection. The next turn resolves a default as though the user h |
| `session.permission_recovery` | `PermissionRecoveryEvent` | optional | [L7419](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L7419) | Authoritative snapshot of an Autopilot permission-recovery episode |
| `session.permissions_changed` | `PermissionsChangedEvent` | optional | [L4096](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L4096) | Permission-mode transition details. |
| `session.plan_changed` | `PlanChangedEvent` | optional | [L4162](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L4162) | Plan file operation details indicating what changed |
| `session.quota_observation` | `ProviderQuotaObservationEvent` | ephemeral | [L5189](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L5189) | A provider-owned quota observation, distinct from per-call usage and charge accounting. |
| `session.remote_steerable_changed` | `RemoteSteerableChangedEvent` | optional | [L2876](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2876) | Notifies that the session's remote steering capability has changed |
| `session.resume` | `ResumeEvent` | optional | [L2738](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2738) | Session resume metadata including current context and event count |
| `session.sandbox_state_changed` | `SandboxStateChangedEvent` | ephemeral | [L2075](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2075) | Read-only sandbox state after a live session policy transition. |
| `session.schedule_cancelled` | `ScheduleCancelledEvent` | optional | [L3280](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L3280) | Scheduled prompt cancelled from the schedule manager dialog |
| `session.schedule_created` | `ScheduleCreatedEvent` | optional | [L3194](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L3194) | Scheduled prompt registered via /every or /after |
| `session.schedule_rearmed` | `ScheduleRearmedEvent` | optional | [L3330](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L3330) | Self-paced schedule re-armed for its next run |
| `session.sensitivity_label_observation` | `SensitivityLabelObservationEvent` | ephemeral | [L5410](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L5410) | A provider-reported sensitivity label observation for one model request. Each observation describes only its own request; it neither sets nor clears a session-level label. |
| `session.session_limits_changed` | `SessionLimitsChangedEvent` | optional | [L4046](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L4046) | Session limits update details. Null clears the limits. |
| `session.shutdown` | `ShutdownEvent` | optional | [L4542](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L4542) | Session termination metrics including usage statistics, code changes, and shutdown reason |
| `session.skills_loaded` | `SkillsLoadedEvent` | ephemeral | [L18113](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L18113) | Payload of `session.skills_loaded` listing resolved skill metadata. |
| `session.snapshot_rewind` | `SnapshotRewindEvent` | ephemeral | [L4484](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L4484) | Session rewind details including target event and count of removed events |
| `session.start` | `StartEvent` | optional | [L2529](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L2529) | Session initialization metadata including context and configuration |
| `session.task_complete` | `TaskCompleteEvent` | optional | [L6543](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L6543) | Task completion notification with summary from the agent |
| `session.title_changed` | `TitleChangedEvent` | ephemeral | [L3144](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L3144) | Session title change payload containing the new display title |
| `session.todos_changed` | `TodosChangedEvent` | ephemeral | [L4212](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L4212) | Signal-only event: the agent's todos or todo_deps table was written to. No payload — clients should call session.plan.readSqlTodosWithDependencies() to fetch the current state. Events arrive in order; clients can debounc |
| `session.tools_updated` | `ToolsUpdatedEvent` | ephemeral | [L17830](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L17830) | Payload of `session.tools_updated` identifying the model whose resolved tools were updated. |
| `session.truncation` | `TruncationEvent` | optional | [L4402](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L4402) | Conversation truncation statistics including token counts and removed content metrics |
| `session.usage_checkpoint` | `UsageCheckpointEvent` | optional | [L5071](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L5071) | Durable session usage checkpoint for reconstructing aggregate accounting on resume |
| `session.usage_info` | `UsageInfoEvent` | ephemeral | [L5571](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L5571) | Current context window usage statistics including token and message counts |
| `session.warning` | `WarningEvent` | optional | [L3574](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L3574) | Warning message for timeline display with categorization |
| `session.workspace_file_changed` | `WorkspaceFileChangedEvent` | optional | [L4257](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L4257) | Workspace file change details including path and operation type |

## `session_limits_exhausted.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `session_limits_exhausted.completed` | `SessionLimitsExhaustedCompletedEvent` | ephemeral | [L16976](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L16976) | Session limit exhaustion prompt completion notification. |
| `session_limits_exhausted.requested` | `SessionLimitsExhaustedRequestedEvent` | ephemeral | [L16918](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L16918) | Session limit exhaustion notification requiring user action. |

## `skill.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `skill.invoked` | `SkillInvokedEvent` | optional | [L11785](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L11785) | Skill invocation details including content, allowed tools, and plugin metadata |

## `subagent.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `subagent.completed` | `SubagentCompletedEvent` | optional | [L12051](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L12051) | Sub-agent completion details for successful execution |
| `subagent.configured` | `SubagentConfiguredEvent` | optional | [L11989](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L11989) | Resolved runtime configuration for a configured sub-agent |
| `subagent.deselected` | `SubagentDeselectedEvent` | optional | [L12329](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L12329) | Empty payload; the event signals that the custom agent was deselected, returning to the default agent |
| `subagent.failed` | `SubagentFailedEvent` | optional | [L12161](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L12161) | Sub-agent failure details including error message and agent information |
| `subagent.selected` | `SubagentSelectedEvent` | optional | [L12271](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L12271) | Custom agent selection details including name and available tools |
| `subagent.started` | `SubagentStartedEvent` | optional | [L11891](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L11891) | Sub-agent startup details including parent tool call and agent information |

## `system.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `system.message` | `SystemMessageEvent` | optional | [L12654](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L12654) | System/developer instruction content with role and optional template metadata |
| `system.notification` | `SystemNotificationEvent` | optional | [L12832](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L12832) | System-generated notification for runtime events like background task completion |

## `tool.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `tool.execution_complete` | `ToolExecutionCompleteEvent` | optional | [L10978](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10978) | Tool execution completion results including success status, detailed output, and error information |
| `tool.execution_progress` | `ToolExecutionProgressEvent` | ephemeral | [L10918](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10918) | Tool execution progress notification with status message |
| `tool.execution_start` | `ToolExecutionStartEvent` | optional | [L10666](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10666) | Tool execution startup details including MCP server information when applicable |
| `tool.shell_output` | `ToolShellOutputEvent` | ephemeral | [L10850](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10850) | Live, append-only shell output. Not persisted or replayed to late subscribers. Text is decoded and redacted per chunk; chunks need not contain complete lines. |
| `tool.user_requested` | `ToolUserRequestedEvent` | optional | [L10608](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L10608) | User-initiated tool invocation request with tool name and arguments |

## `tool_search.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `tool_search.activated` | `ToolSearchActivatedEvent` | optional | [L11731](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L11731) | Persisted generic client-side tool activations restored when a session resumes. |

## `ui.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `ui.ephemeral_query` | `UIEphemeralQueryEvent` | ephemeral | [L16232](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L16232) | Ordered output and terminal state for a transient query that does not modify conversation history. |

## `user.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `user.message` | `UserMessageEvent` | optional | [L7460](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L7460) | Payload of `user.message` with displayed and model-transformed content, attachments, source/delivery metadata, mode, and telemetry IDs. |

## `user_input.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `user_input.completed` | `UserInputCompletedEvent` | ephemeral | [L15408](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L15408) | User input request completion with the user's response |
| `user_input.requested` | `UserInputRequestedEvent` | ephemeral | [L15320](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L15320) | User input request notification with question and optional predefined choices |

## `workflow.*`

| 事件类型 | 接口 | 持久化 | 行号 | 描述 |
|---|---|---|---|---|
| `workflow.run_settled` | `WorkflowRunSettledEvent` | ephemeral | [L18041](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L18041) | Ephemeral signal that a workflow run reached a terminal status. |
| `workflow.run_started` | `WorkflowRunStartedEvent` | ephemeral | [L17981](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L17981) | Ephemeral signal that a workflow run attempt began executing. |
| `workflow.run_updated` | `WorkflowRunUpdatedEvent` | ephemeral | [L17925](https://github.com/microsoft/copilot-sdk/blob/bfdaceb1bfb9731d870e7c2572e53aed064e6bb1/nodejs/src/generated/session-events.ts#L17925) | Ephemeral invalidation signal for a changed workflow run. |

