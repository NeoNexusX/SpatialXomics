<script setup>
import ArchDiagram from '../../.vitepress/theme/ArchDiagram.vue'
</script>

# SXO-Harness Agent Architecture

SXO-Harness runs in the browser. Vue consumes the `ctx.agent` facade; Cordis plugins supply model transport, tools, skills, context compaction, and local persistence. The backend continues to own authentication, datasets, and processing jobs. This repository does not implement a separate server-side agent scheduler.

The production composition is `src/features/agent/bundles/base.ts`. For user operations, see [SXO-Harness Agent](../guide/sxo-harness); for verification, see [Testing and E2E](./testing).

<ArchDiagram name="agent.architecture" title="Agent architecture" />

## Entry and composition

`Navbar.vue` statically imports the lightweight `FloatingAgent.vue` shell for visibility, dragging, and resizing. The first time the panel opens, the shell loads `AgentWorkspace.vue` and the Anthropic SDK asynchronously. `whenAgentReady()` lazily creates and caches the module-level runtime singleton. Closing the panel does not dispose the runtime or stop its active turn.

`bootstrap.ts` creates a Cordis root context and installs the production bundle with `ctx.plugin()`. Row order is not dependency order: class plugins use `static inject`, and module plugins use `inject`. Readiness waits for every fiber to become active, reports failing plugin IDs, and disposes the root fiber during HMR.

<ArchDiagram name="cordis-relationships.architecture" title="Cordis and the project" />

| Layer | Modules | Responsibility |
| --- | --- | --- |
| Page bridge | `bridge/analysisContext.ts`, `datasetBinding.ts` | Dataset, ion, cluster, pixel, and annotation state without importing Cordis or plugins |
| UI | `components/`, `composables/` | Render service snapshots and invoke commands |
| Application facade | `plugins/agent` | Admission, session transitions, snapshots, instructions, cancellation |
| Turn driver | `plugins/agent-loop` | Implements `AgentDriver`; coordinates steps, attempts, and tool round trips |
| Facts and read models | `session`, `session-projection`, `session-transcript` | Commit events, maintain model-visible history, derive UI and statistics |
| Storage | `session-persistence`, `session-persistence-opfs`, `attachments`, `session-archive` | Storage contract, OPFS implementation, artifact references, ZIP migration |
| Models and policies | `connection`, `llm`, `llm-anthropic`, `model-catalog`, `llm-retry`, `token-meter`, `compaction` | Connection resolution, protocol isolation, vision probing, retries, budgets |
| Prompt and analysis binding | `system-prompt`, `persona`, `agent-instructions`, `analysis-binding` | Compose the system prompt and session instructions; capture and verify the dataset binding |
| Domain capabilities | `tools`, `tool-*`, `skill`, `skill-bundled` | Registration, execution pipeline, result archives, skill catalog and text |

## Facade and turn driver

`AgentRuntime` owns the active session and driver. UI consumers depend on the `Agent` contract. `AgentLoop` installs `LoopDriver` through `setDriverFactory()`, allowing execution strategies to change without moving loop responsibilities into UI or storage.

The lifecycle of `send(text, images)` is:

1. Reject empty input, concurrent admission, transitions, and disposed state. Capture the connection, dataset identity, and analysis selection.
2. Await restoration, reject read-only storage, save image artifacts, and build a `TurnPlan` with the system prompt.
3. Resolve the model and budget. Commit `turn/start`, the user message, and context supplied by `agent/pre-turn`. Only then acknowledge acceptance so the composer can clear its submitted draft.
4. Commit `step/start` and `request/context`, run pre-request policies, hydrate the selected uploads, commit `attempt/start`, and start streaming.
5. Overlay uncommitted text, reasoning, and tool arguments through `live`. Commit successful model messages; failed attempt output does not enter subsequent model history.
6. If tools were requested, commit the calls, execute them sequentially, archive results and image references, then begin another step. Finish the turn once the model stops calling tools.
7. Cancellation, invalid bindings, and errors close outstanding work. Late responses after cancellation cannot commit as successful messages.

There is no fixed step limit. Tool execution defaults to 15 seconds; the model stream idle timeout is 600 seconds. A turn ends when the model stops invoking tools, an unrecoverable error or context limit occurs, or the user stops it. Closing the panel and stopping a turn are separate operations.

Phases are `restoring`, `idle`, `preparing`, `generating`, `executing-tools`, `compacting`, `stopping`, `storage-error`, and `disposed`. Storage modes (`persistent`, `temporary`, `read-only`) are independent of phase: an idle read-only conversation still cannot send.

## Events and projections

`Session.commit()` is the write boundary for session facts. It assigns continuous sequence numbers, IDs, and timestamps, validates surface operations, and constructs a checksummed batch. Only after `storage.append()` succeeds does it publish the immutable log, model surface, projections, and subscriber notifications. Failed writes retain the exact batch for retry and expose `storage-error`.

| Representation | Source | Purpose |
| --- | --- | --- |
| Durable event log | `session.events` | Facts about turns, attempts, tools, compactions, and instructions; recovery and export |
| Model-visible surface | `Session.nodes` / `deriveMessages()` | Messages actually replayed to the model; regeneration and compaction can change this selection |
| UI and statistics | `sessionProjections` | Read models including `transcript`, `instructions`, `tokenUsage`, and `contextPressure` |

Plugins register pure `init/apply/view` projections. Restoration uses `reset()` to rebuild them; committed events use incremental `push()`. Live streaming overlays the transcript without becoming a durable fact prematurely. `useAgent()` initially displays the latest 100 UI messages; loading earlier adds 50. This does not truncate persisted or model-visible history.

Regeneration starts from the original turn's `baseSurface`, uses `surface/reset` to establish model history, and replaces the old turn in the visible transcript. Original events remain auditable. Compaction similarly changes the model surface while preserving the original conversation for display.

## Persistence and recovery

`session-persistence` defines storage and catalog contracts plus batch validation. `session-persistence-opfs` implements them:

- Sessions are scoped to a dataset, with at most three conversations per scope. Blank sessions can be reused or vacated for imports. With no dataset open, the empty dataset scope is used.
- OPFS stores a version header, `active.json`, segmented `events-N.jsonl`, and independent artifact files. Checksums detect corruption; they are not authentication signatures.
- Browser locks coordinate writers. A second tab opening an occupied conversation receives read-only storage and cannot send.
- Unavailable OPFS or required browser capabilities falls back to memory, with a reload-loss notice. Actual corruption must not silently become an empty conversation.
- Recovery validates batches, sequence numbers, and surface operations. Unfinished attempts, steps, compactions, and turns are marked interrupted. Outstanding tools receive `TOOL_NOT_STARTED` or `TOOL_OUTCOME_UNKNOWN`; potentially consequential actions are not automatically repeated.

`attachments` stores uploads and tool images, drafts included, as artifacts. Tool images longer than 3000 pixels are downscaled first. Images travel at their original positions, each after a metadata line: handle, caption, kind, size, m/z and tolerance, crop and marks, source tool, parent and turn. The system prompt contains static instructions. A request carries at most 100 images and 20 MiB of base64. Beyond that, the oldest images are offloaded in batches of 20 images or 10 MiB. The image limit, compaction, error recovery and unreadable image files append an `image/offload` event. Later requests keep the metadata line at that position with the label `metadata only here`. This local label stays accurate when a later result restores the image. When a request still fails after its retries, this turn's images are swapped for their metadata and the request is tried once more, once per turn. Authentication, key, quota and rate-limit errors are reported directly. Messages stay unchanged, and offloads persist across reopening or switching model or endpoint. Otherwise the history the model sees only grows at the end.

`list_figures` returns a paginated text catalog of tool images and uploads, filtered by keywords, m/z, kind, tool or parent figure. Each entry reports visibility at lookup time. An image is `[visible]` if any attachment in `session.nodes` has the same artifact ID and its position has no `image/offload` event. All other entries are `[metadata only]`. Messages removed by compaction or regeneration no longer count. Listing never reads image files.

`view_figures` applies the same check to `fig-N` and `upload-N`. It reads and attaches only missing images in request order, keeps the original handles and lists skipped handles in text. If all requested images are visible, the result contains only text. Subsequent calls skip a restored image until all its positions have been offloaded or removed from context. An unreadable file produces a tool error.

Usage aggregates cache reads over total input, preserving explicit zeroes.

`session-archive` lazily loads `fflate` to export logs and referenced artifacts as ZIP. Imports validate batches, continuity, surfaces, and attachment references in memory before writing.

## Analysis binding

Result pages register providers through the lightweight bridge and use `setAgentDataset()` / `markAgentDatasetReady()` to expose identity and loading generation. `analysis-binding` captures `datasetId`, `generation`, page state, and selection at submission, then contributes dataset prompt sections and turn context.

`agent/guard` checks dataset identity, generation, and readiness at turn start, each step, and before and after tools. Page tools read the snapshot captured when the question was submitted. Regeneration checks each tool’s dependencies on selected pixels, clusters, annotation weights and ranks. This includes the cluster summary and annotation preview in `get_page`. Dataset changes stop the turn and open the new dataset's latest conversation. Regeneration preserves selections on the same dataset while rebasing generation; a conversation imported from another dataset captures the current binding instead.

### Temporary ion views

The `operate_ion_view` tool redraws the workbench layers on a separate canvas. It leaves the live camera and ROIs unchanged. Use `trim` to fit the intersection of the acquisition and ROI masks. With neither mask, it fits the full matrix. Source `current` uses the visible matrix without panel margins. Use `source="viewport"` and `capture` without trim to inspect the original screen. Results include the valid normalized grid edges. Boxes use opposite corners and clip to the grid. A zero-area box or one entirely in a margin reports the action index and coordinates for correction. A call without an output action ends with a `capture`. Drafts from `capture` and results from `export` are both saved as session figures with handles. The view parameters and marks of every image are saved in the session log with it, so sources survive page reloads and conversation switches. A draft or exported figure, an image from an m/z or rank query, or a `get_ion`/`get_page` image can serve as `source`; a montage also needs `panel`. Page views with overlays or ROIs work only while those page layers are unchanged. TIC-normalized images and images from another dataset cannot be reopened.

#### operate_ion_view parameters

The only top-level fields are `source`, `panel` and `actions`. Both `source` and `actions` are required. Choose `current`, `viewport` or `fig-N` for `source` (no default). Only montages need a `panel` number, starting at 1. The `actions` array takes 1–24 ordered actions. Each action needs a `type` and holds its own fields. For invalid input, the tool suggests one correction at a time, e.g. `actions[0] (crop): Omit padding or use 0–1 (0.08 for 8%).`

Use `[left,top,right,bottom]` for `box`, `[x,y]` for `point` and `center`, and an array of coordinate pairs for `points`. The optional `padding` is a fraction from 0 to 1 per side.

| Action `type` | Parameters |
| --- | --- |
| `capture`, `export` | Optional `box` or `target`, with `padding` for crops. Set `width`, `name` (up to 80 characters) or `includeMarks` (default true). Only `export` accepts `mzs` (1–4 positive numbers) with an optional positive `tolerance` (half-window in Da). |
| `mark` | A `box` defaults to a rectangle. Use `shape:"ellipse"` for an ellipse. Use `points` for a polygon with 3–64 vertices. Supply a `label` to reuse the shape as a `target`. |
| `arrow`, `label` | For an arrow choose one of `point` (tip), `pixel` (zero-based matrix column and row) or `points` (tail and tip). Text needs `point` and `label`. Neither can serve as a `target`. |
| `crop`, `fit_region` | Supply either `box` or `target`. The former action crops to the region's aspect ratio and the latter zooms in the existing frame. The respective `padding` defaults are 0.08 and 0.15. |
| `trim` | Fit the acquired grid and ROI automatically. Only `padding` is optional and defaults to 0. |
| `select_ion` | Supply a single positive `mz` with optional `tolerance`. Switching to a raw ion removes page layers. |
| `zoom`, `pan` | Zoom takes `factor` (1–40) and optional `center`. Pan needs `dx` and `dy`. Positive values move right and down. |
| `set_display` | Set at least one of `colormap` (viridis, inferno, magma, hot, gray), `gamma` (0.1–5), `scale` (linear, log) or `range` (increasing intensity limits). |
| `clear_marks`, `reset` | No extra fields. Both clear marks and `reset` also restores the whole grid. |

Each view supports up to 16 marks. The `mark`, `arrow` and `label` actions share `label` (unique, up to 40 characters), `color` (`#RRGGBB`), `lineWidth` (1–8) and `dashed` (boolean). Results list reusable region labels under `available targets`.

Use `capture` for drafts and `export` for final figures. Both accept a `box` for coordinates or a `target` for a previously marked shape. Omit both to use the current frame. Use `crop` only when later actions need a new frame, for example to locate a feature and add an arrow in a detail view. Coordinates run from 0 to 1000 on each axis of the current frame from the top left, including margins. Arrows also accept a zero-based matrix column and row. Marks stay anchored to the matrix. Crops round outwards to whole cells with 8% padding per side by default, or zero for a tight crop. Cropping by label hides the target outline.

To compare raw ions in the same region, put the selection and `mzs` on a single `export` action. Each image uses the same region and shared p99 scale without workbench overlays. Replace the example coordinates and masses with observed values.

```json
{ "source": "fig-1", "actions": [{ "type": "export", "box": [100, 200, 700, 800], "mzs": [500, 600] }] }
```

Each call produces up to four images including drafts. PNG long edges range from 256 to 1536 pixels and default to 512 for drafts and 1024 for exports. A marked export saves a second clean PNG for toggling and downloading in the viewer, including in history. Use `capture` for drafts and annotation checks. The skills keep drafts and results apart, and answers cite exports only. Chat shows only figures referenced in the answer, once per attachment per turn. Successful operations and unused exports stay out of the transcript display.

## Connections and model transport

`connection` is the only runtime source for user settings and deployment defaults. A user key selects the user's address/key pair; without it, the deployment pair is selected. Credentials from one pair are never combined with the other address. User keys are plaintext in local `localStorage` and are not included in session ZIPs.

`llm` defines normalized messages, schemas, stream events, and failures. `llm-anthropic` is the only current protocol adapter. It posts to a normalized versioned base URL, defaulting to `https://api.anthropic.com/v1/messages`, and is the only plugin that imports `@anthropic-ai/sdk`. Chat, vision probes, and model discovery use the SDK defaults for Bearer authentication and API version. It calls `messages.create` with `stream: true`, maps native events into `StreamChunk`, and preserves thinking signatures and redacted blocks for replay. The SDK handles connection and stream idle timeouts. Its automatic retries are disabled. The agent loop owns chat retries. The transport preserves versioned gateway paths and accepts data-only SSE frames from compatible endpoints.

Chat, compaction and vision probes send `thinking: { type: 'adaptive', display: 'summarized' }` and `output_config.effort`. Effort is `low`, `high` (default), or `max`. Requesting a summary sets no manual thinking budget. Replay preserves original thinking text, same-source signatures and redacted blocks. Unsigned blocks stay unsigned. HTTP 400/422 parameter rejections report the model, status, upstream message and available request ID. No rejected configuration triggers a parameter change, signature substitution, model switch or learned compatibility rule. A vision probe uses up to 512 tokens. Users can explicitly adjust settings and retest.

Both development routes use `scripts/llmRelay.ts`. The relay cancels upstream requests on disconnect and filters browser cookies and upstream Set-Cookie headers. Deployment defaults use `/llm-proxy`; BYOK uses `/llm-relay` with the target origin in `x-llm-target`. Production uses the configured address, which may point at a deployment proxy. `model-catalog` lists models and probes vision using a green test image. Settings only save models that pass. The initial allowance is ten models, with four concurrent probes; users explicitly request further batches.

`llm-retry` applies the adapter's retry policy at step boundaries and resets its counter for each step. Permanent failures such as authentication errors end the turn. Retries for transport errors, rate limits and server errors preserve request parameters. After ordinary retries are exhausted, the driver applies the image recovery rules described above.

Deployment `VITE_LLM_*` keys enter the browser bundle. Exa search uses its own optional `VITE_EXA_API_KEY`, sent as `x-api-key` only to `https://mcp.exa.ai/mcp`; without it, search uses the anonymous allowance.

Web search has two tools, and the model switches between them as needed. `web_search` is a server tool: `tool-web-search` registers it with `ctx.tools.registerServer()`, the adapter declares it as `web_search_20250305` (up to 20 searches per turn), and the model endpoint runs it inside the request, outside the local execution pipeline. `server_tool_use` blocks, result blocks (with `encrypted_content`) and text citations (with `encrypted_index`) are stored verbatim in replay metadata and replayed only to the endpoint and model that produced them; after a change of endpoint or model the results are written as text (query, titles, links, dates, snippets). A server call that never got a result in a finished turn is not replayed; the loop resumes `pause_turn` by sending the reply back unchanged, at most 10 times in a row. `exa_web_search` (`tool-exa-search`) uses Exa's independent index.

## Budgets, compaction, and result archives

`token-meter` derives cumulative provider usage and context pressure from the same committed log. The context window uses the saved API address and model preference, then model metadata, then 1,048,576 tokens. Automatic output is 65,536 tokens or 131,072 at `max` effort, capped at half the window. Manual output can reach 393,216 tokens, subject to the declared model limit and available input space with an estimation margin. Settings and dispatch share validation. Retries, tool steps and summaries inherit the same turn settings. Summaries also respect the compaction budget. Estimation happens before image hydration and prices each retained image at ⌈width/28⌉×⌈height/28⌉ visual tokens, at most 1568. Provider usage calibrates it when available.

`compaction` attaches policy through events:

- Before requests, compact at `floor(min(0.8W, W − O − min(65536, floor(W/4), floor((W − O)/2))))` estimated input tokens, normally retaining `floor(0.16 × (W − O))` recent tokens.
- A confirmed endpoint context overflow permits one overflow recovery per turn. Manual compaction ignores the threshold.
- Compaction also offloads images still attached before the current turn, or all of them when manual. Images leaving the history are listed by metadata after the summary, up to 100; `list_figures` finds older ones.
- Regions preserve tool call/result pairs and protect the active turn. Summary requests use the system prompt, tools, text, and image metadata without image data, then append compaction instructions.
- Success replaces the old model surface region with a structured checkpoint. Summary failure keeps the original history; cancellation and storage failures retain their respective interruption and save semantics.

Separately, `tool-archive` persists successful tool text. Default result limits are 16,000 characters, commonly 48,000 for evidence tools. Truncated results carry a `read_archived_result` reference so the model can retrieve windows by offset. Archiving is independent of conversation compaction.

## Tool parameters and execution

Tool parameters are declared with the DSL in `plugins/tools/schema.ts`. Every value is a node: `string`, `number`, `integer`, `boolean`, `null`, `array`, `object`, the author-only `json` (any JSON value), or an exact-one `oneOf`. Objects must state `additionalProperties` explicitly, required properties are marked on the property (`required: true`), and arrays may carry `maxItems`. `defineTool()` compiles the DSL to JSON Schema at definition time and rejects malformed declarations, so the owning plugin fails to start; the model receives exactly the compiled schema, and argument types are inferred from the same declaration.

A call copies and freezes its arguments, runs the `tools/pre-execute` gate, executes with a timeout (strictly validating the arguments against the compiled schema first: no rounding, no truncation, and `null` is not the same as absent), renders and truncates the result, then runs `tools/post-execute` and `tools/result`. Every failure becomes an `Error: <message>` result for the model and the turn continues; `error.code` distinguishes `SERVER_TOOL` (an endpoint-run tool called as a local tool), `UNKNOWN_TOOL`, `INVALID_ARGS`, `DENIED`, `ABORTED`, `ABORTED_BEFORE_DISPATCH`, and `TOOL_TIMEOUT`. Argument errors list every violation with its path, such as `missing required property "questions[0].question"`.

## Asking the user

`ask_user_question` (`tool-ask-user`) suspends a tool call when the model needs a confirmation, a choice, or missing information; `ctx.userQuestions` from `user-questions` waits for the answer:

- Only one question waits at a time. The timer and drafts live in the service, so the deadline holds while the panel is closed. The wait defaults to 10 minutes (`timeoutMs` in the bundle row). When it runs out, the drafts are submitted: untouched questions take their recommended options (labels ending in `(Recommended)`) or are skipped when none is recommended, those answers carry `auto`, and the batch carries `timedOut`.
- The answer returns to the model as an ordinary tool result, `{"answers":[{"id","selected","custom"}]}`; an empty `selected` without `custom` means the user skipped that question.
- Stopping, reloading, or switching datasets interrupts the turn under the existing rules. The question is then recorded as unanswered and the user replies in the composer; it cannot be answered later.
- While waiting, `QuestionCard` (shadcn-vue Questionnaire) takes the composer's place. The `userQuestions` projection folds each question and its answers from the log, and answered questions appear in the conversation as a question-and-answer bubble.

## Extension points

| Event | Mode | Production use |
| --- | --- | --- |
| `agent/guard` | bail | Reject stale analysis bindings |
| `agent/pre-turn` | waterfall | Append context in the turn's initial commit |
| `agent/pre-request` | serial | Check pressure, compact, and refresh request snapshots |
| `agent/request-error` | waterfall | Overflow compaction, then retry policy; finally the driver swaps this turn's images and tries once more |
| `agent/tool-result` | waterfall | Archive full output and prepare model-visible content |
| `tools/pre-execute` | serial | Return `{ kind: 'deny' }` to reject execution; `exec.arguments` holds the frozen arguments, validated after the gate |
| `tools/post-execute` | waterfall | Transform results |
| `tools/result` | emit | Observe results |

Tool domains cover backend APIs, page context, ion images, chemistry, biology, literature, web search, and skill loading. Bundled `SKILL.md` files live under `plugins/skill-bundled/skills/`; a skill is an on-demand workflow instruction, not a separate execution process. Evidence tools include citation conventions in their schemas; Markdown links render through `MarkdownLink.vue` and `InlineCitation.vue`.

To add a tool, register a `defineTool()` definition in its domain plugin and add any new plugin to the bundle. Import the shared helpers from `plugins/tools`: `renderBatch` pages and truncates batch results, `mapLimit` limits concurrency, `getJson` requests JSON, `timeoutSignal` sets a timeout, and `textOrImagesOutput` declares text or image output. A new protocol implements `LlmAdapter`, registers with `ctx.llm`, and extends endpoint types and profiles. Prompt contributions use deterministic `ctx.systemPrompt.section()` keys and ordering to preserve stable bytes for endpoint caching.

ESLint enforces plugin public entry points, prohibits plugin-to-UI imports, isolates SDK imports to the adapter, and keeps the bridge runtime-free. Browser coverage is described in [Testing and E2E](./testing).
