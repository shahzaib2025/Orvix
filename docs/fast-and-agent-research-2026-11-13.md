# Fast mode and Orvix Agent: current-code research and verification

Reviewed November 13, 2026 (Asia/Dhaka). Scope: the active Fast voice path and the desktop Agent path. This is a research and verification report; no application code was changed.

## Bottom line

| System | Current state | Evidence |
| --- | --- | --- |
| Fast voice | The current `SimpleFastVoiceSession` is substantially more mature than the older `fastVoice.ts` reports describe. Focused current suites are green except for one real controller crash, one stale Explorer baseline, one prepared-clip coverage gap, and one timing-sensitive browser deadline test. | 75/75 core Fast tests; 81/81 research-context tests; 33/33 Fast file/window tests; 15/16 incident tests; 14/15 acknowledgment tests. |
| Orvix Agent | The Agent has a strong layered safety and recovery design, but its own core gate is not green: 112/126 tests pass. Several failures are stale fixtures, but at least four are current behavior defects: broken grouped reads, missing atomic patch batching, unsafe verification command quoting, and an undeclared shared `answer` variable. | 112/126 core Agent tests; 32/33 long-running/recovery tests. |

Neither system should be called "perfect" yet. Fast is close on its focused paths; Agent needs a test-gate refresh plus targeted repairs.

## Method and limits

- Read the current source rather than relying on earlier research documents. The active Fast path is `src/liveVoice.ts` -> `src/simpleFastVoice.ts`; the older `src/fastVoice.ts` is not the runtime Fast controller.
- Ran focused Node test suites directly with Node 26.12.0 on Windows. The PowerShell `npm` shim is broken in this environment (`npm` resolves to `npm.ps1`, which fails with an MZ/`node.exe` parse error). `npm.cmd` works, and direct `node --test` was used for reliability.
- No live Gemini/OpenCode/provider calls, no physical microphone or speakers, no packaged Electron build, no native OpenCode worker, and no Windows Sandbox execution were performed. Those remain necessary acceptance steps.
- Test counts below are observed results, not a claim that the whole repository is covered.

## Part 1: Fast mode

### 1.1 Current architecture

```text
App.tsx (saved history, callbacks)
  -> liveVoice.ts (profile facade)
     -> simpleFastVoice.ts (SimpleFastVoiceSession)
        -> electron/live-auth.cjs (temporary token; gemini-3.8-live by default)
        -> Gemini Live (audio out, transcriptions, resumption, sliding-window compression)
        -> controller queue: understand -> acknowledge -> one tool -> check -> next/report
        -> electron/fast-work.cjs + fast-ledger.cjs (PC/browser execution and verification)
        -> fastProgressVoice.ts / fastNarrator.ts / fastPreparedAcknowledgment.ts (speech)
```

Key properties:

- **Model/auth:** `electron/live-auth.cjs:2` defaults Fast to `gemini-3.8-live`, overridable with `GEMINI_FAST_MODEL`. The renderer receives a short-lived token, not the raw key (`src/simpleFastVoice.ts:321`, `334`).
- **Tool scheduling:** every declaration is `Behavior.NON_BLOCKING` (`simpleFastVoice.ts:330`), but the controller executes only the first call in a batch and returns the rest as `deferred` (`simpleFastVoice.ts:1100-1113`, `1179-1189`). The model must reconsider and reissue a single call.
- **Acknowledgments:** dispatch releases on audible onset, not generation or playback completion (`simpleFastVoice.ts:1413-1421`, `1929-1934`). Search/page reads can submit results during acknowledgment with `WHEN_IDLE` (`1609-1621`); other work waits for playback to drain.
- **History:** a fresh connection sends up to 24 text turns, each truncated to 6,000 characters (`simpleFastVoice.ts:241-242`, `351-353`). This fixed an older reported gap.
- **Barge-in:** microphone PCM is forwarded even while speech/tools are active (`402-421`), and the Live config uses `START_OF_ACTIVITY_INTERRUPTS` (`340`). The provider can interrupt generation, but local playback cancellation is only partial (see 1.3).
- **Completion:** there is no separate provider answer reviewer on this path. `deliverReport` uses local guards, required-source forcing, weather/file/window checks, claim filtering, and one plan nudge (`1631-1865`).
- **Recovery:** one reconnect attempt, retained results, retained interrupted outcomes, and a final interrupted transcript instead of silent success (`359-381`, `2126-2143`).

### 1.2 Verified working behavior

The following are supported by current source and passing focused tests:

- Typed and spoken requests, routing for conversation/lookup/action/planning/local facts.
- One-tool-at-a-time execution with deferred extra calls.
- Audible acknowledgment onset before search/read dispatch, with playback drain before results.
- Stop/cancel paths, approval retention, declined approvals, quota disconnects, and late-effect retention.
- Text-history restoration on a fresh connection.
- Research guards: failed reads cannot strengthen claims, missing retrieval is not proof of absence, scoped comparisons, required catalog/direct reads, source URLs.
- Fast file/window opening, positioning, restore, reuse, identity checks, and verified native state.
- Weather multi-city collection with coverage checks.
- Explorer opening and verification, with duplicate protection.

Current focused evidence:

| Suite | Result |
| --- | --- |
| `check_fast_instant` + required-search-ack + progress deadline + research claims | 75/75 pass |
| `check_fast_research_context` group (6 scripts) | 81/81 pass |
| `check_fast_file_windows` | 33/33 pass |
| `check_fast_explorer` | 21/22 pass (one stale Thinking baseline assertion) |
| `check_fast_incident_20261010` | 15/16 pass (one real controller crash) |
| `check_fast_every_tool_ack` | 14/15 pass (prepared-clip coverage gap) |
| `check_browser_phase_deadlines` | 0/1 (40 ms inventory deadline missed on this machine) |

### 1.3 Confirmed Fast defects and gaps

#### F1. `manage_window` result without a handle can crash the controller — confirmed

`fastFiles.ts:55-58` enters the `manage_window` branch when `result.handle === previous?.handle`. If both are `undefined`, it treats the result as matching and dereferences `previous!.state`. That throws:

```text
TypeError: Cannot read properties of undefined (reading 'state')
```

`check_fast_incident_20261010.cjs:161` reproduces this with a verified minimize result that has no `handle` and no previously tracked file window. `retainToolResult` calls `fileWindowFromResult` for every result (`simpleFastVoice.ts:1488`), so the failure can abort tool retention rather than merely mis-report a window.

Fix direction: require a real previous window and a defined matching handle before entering that branch; otherwise return `undefined`.

#### F2. Barge-in is only partially handled — confirmed in code, physical behavior unverified

- Microphone frames are forwarded during speech/tools, which is necessary for barge-in.
- On a provider `interrupted` event, the controller resets output but does not clear local playback (`simpleFastVoice.ts:886`).
- `pauseProviderResponse` only clears playback when `!this.speaking` (`510-518`). During controller-generated acknowledgment or final speech, `this.speaking` is true.
- A finalized replacement transcript while a task is active calls `interruptCurrent("provider")` and cancels the whole task rather than only barge-in (`946-960`).

This is a design-level gap: the model may hear the interruption, but the audible controller speech can continue, and a spoken correction can discard more work than the user intended. Real microphone/speaker testing is still required.

#### F3. Fresh-session restoration is text-only — confirmed

`simpleFastVoice.ts:353` restores only user/assistant text. It does not restore:

- tool receipts and retained research evidence,
- the current plan,
- `presentedSourceUrls` / `selectedSourceUrl`,
- `lastSourceUrls`,
- weather/file/window task state.

Consequences: "open the second one" or "reread the previous sources" cannot reliably resolve after reopening a saved conversation. `reconnectConversation` in `fastConversation.ts` contains richer logic but is not used by the current Fast controller.

Also, `sessionResumptionUpdate.resumable === false` is ignored (`simpleFastVoice.ts:660`), and `goAway` is only logged (`661-662`). A stale resume handle can prevent the text-history fallback without clearing itself.

#### F4. Desktop context is still a connect-time snapshot — confirmed

`getPcSnapshot()` is called once during `connect()` (`simpleFastVoice.ts:321`) and embedded in the system instruction (`331`). `get_pc_status` fetches a fresh snapshot only when the controller explicitly selects it (`1547-1556`). Foreground/document/media changes during a long session do not refresh the prompt. `pcContext.ts:73-74` still says "CURRENT PC STATE ... ANSWER INSTANTLY WITHOUT TOOLS", which is fragile for a stale snapshot even though the instruction later warns against treating it as current proof.

#### F5. Comparison-specific instruction is appended to every web result — confirmed

`submitResults` appends this to every `web_search` / `read_web_page` result (`simpleFastVoice.ts:1617`):

> "For model comparisons, name the exact model version in each capability sentence... Do not replace these names with Google, OpenAI, a family..."

`researchClaimInstruction` is also appended to every request (`1169`). This is not conditional on a model-comparison task and can bias unrelated research. The model should receive comparison rules only when the request actually asks for a comparison.

#### F6. Plan completion matches tool names, not subjects — confirmed

`fastPlan.ts:51-71` marks a part done when any receipt with a matching tool name has `stepCheck.verified === true`. It does not compare arguments, city, query, URL, or subject. A `get_weather` result for one city can satisfy a different weather part if ordering falls that way; a search for one subject can satisfy another.

#### F7. `FastProgressPreview` is dead work — confirmed

The preview is created during interim listening (`simpleFastVoice.ts:645-655`), but `activeProgressPreview` is never assigned outside `stop()`, `.attach()` is never called, and `acknowledge()` discards the preview before generation (`1923`). This can waste a progress-voice generation and create abort/connection races.

#### F8. Requested reads can count a truncated page as satisfied — confirmed

`missingRequestedSources()` (`simpleFastVoice.ts:1595-1599`) checks `status === "ok"`, `source === "direct_page"`, and URL match. It does not check content length, truncation, or offset coverage. A short/truncated direct read satisfies the required-source gate even if the requested detail is absent.

#### F9. Stale provider call IDs can survive across tasks — confirmed

`received` and `cancelledIds` are cleared on `start()` (`simpleFastVoice.ts:297`) but not in `beginTask()` (`547-633`). If the provider reuses a call ID, the controller can return a cached receipt from a previous task. IDs are generally unique, but the invariant is not enforced per task.

#### F10. Prompt/controller acknowledgment policy is inconsistent — confirmed

`simpleFastFlow.ts:68` says focus/minimize/maximize should be proposed without an opening acknowledgment. `runTool` always enters the acknowledgment path (`simpleFastVoice.ts:1413-1421`), and `taskAckPending` can add an opening acknowledgment (`625-627`). The extra speech is usually harmless, but the contract and the prompt disagree.

#### F11. Prepared-clip coverage is incomplete — confirmed by test

`check_fast_every_tool_ack` expects `generations === 0` for five tool categories with the provider offline; it observed `2`. The bundled `fastAckClips.json` (about 6.4 MB) does not cover every category, so the fallback generation path runs. The current behavior still produces onset through fallback, but the "all prepared clips" claim is not true for every operation.

#### F12. Timing-sensitive browser test fails — environment-sensitive, not confirmed product defect

`check_browser_phase_deadlines` gives the inventory phase only 40 ms. It timed out on this machine even in isolation. The test is useful for deadline separation, but the threshold is too tight for reliable CI. It should be retried or raised, not treated as proof that browser inventory is broken.

## Part 2: Orvix Agent

### 2.1 Current architecture

```text
AgentDashboard / PersistentAgentPage
  -> preload.cjs -> main.cjs (orvix:agent-run)
     -> electron/agent/engine.cjs (createAgentEngine)
        -> native OpenCode path: opencode-agent.cjs -> opencode-model.cjs -> per-task headless server
        -> generic path: model-client.cjs + provider-registry.cjs (API providers, opencode-go, Kilo, Antigravity)
        -> tools.cjs (definitions, approvals, edits, shell, verification)
        -> decision-planning.cjs (interpret, acceptance, check, finish)
        -> verification.cjs + change-store.cjs + run-state.cjs + run-journal.cjs
```

- **Two engines:** `opencode/*` models use the native OpenCode worker; `opencode-go/*`, API providers, Kilo, and Antigravity use Orvix's own step loop. Both share approvals, evidence, task memory, and the UI event stream.
- **Access modes:** Controlled asks for non-workspace actions; Plan allows read-only research; Full access auto-approves host actions but keeps credential/path guards. Legacy "Full access" without `accessModeVersion: 2` is downgraded to Controlled (`access-mode.cjs`).
- **Planning/verification:** independent interpret/acceptance/check/finish reviews plus deterministic fallbacks. Mutations are blocked if the acceptance plan is unavailable. `verify()` runs project scripts, syntax checks, standalone HTML/CSS checks, and optional web runtime/structure audits.
- **Recovery:** run journal checkpoints, retained results, change checkpoints (20), interrupted-tool detection, native session resume, and task reconciliation.
- **Streaming:** `main.cjs` forwards agent events over `orvix:agent-event`; the UI also contains a direct-daemon SSE path, but the desktop server currently reports no agent port and never starts the standalone daemon (`main.cjs:159-170`), so IPC is the active transport.

### 2.2 Verified working behavior

Passing tests cover:

- Task contracts, continuation/resume metadata, memory, image request shapes, prompt isolation, stale verification, unsupported-claim removal, access-mode normalization.
- Evidence pagination/checksums, run-state records, execution dependencies, research support, progress recovery, project maps, task storage.
- Generic engine runs with injected model/reviewer, real temp files, real shell checks, compaction, journal resume.
- Workspace protections, Plan-mode mutation blocking, approvals/denials, Windows Sandbox selection in the generic shell path.
- OpenCode recovery, runtime lease encryption, native session checkpoints, revocation/quota classification.
- Agent task presentation and completion-evidence UI logic.

### 2.3 Confirmed Agent defects and gaps

#### A1. `apply_patch_batch` is advertised but not exposed — confirmed

The README and launch playbook promote atomic 16-file patch batching. The active tool catalog does not define it:

```text
$ node -e "... createTools(...).definitions().map(x => x.name) ..."
edit, write, delete_file, semantic_rename, ...
```

`apply_patch_batch` appears in engine guard lists and execution branches (`engine.cjs:163,1756,1821`), but there is no tool specification in `tools.cjs`, and it is not in any tool pack. `check_agent_foundation.cjs:146` demonstrates the user-facing result: `Error: Tool unavailable in this access mode.` Unless another hidden catalog is loaded in production, the feature cannot be called by the model.

#### A2. `read_file_ranges` is broken by normalization — confirmed

`resolveToolName` maps `read_file_ranges` to `read`, and `normalizeToolInput` collapses a `ranges` array to only its first range (`tools.cjs:143-156`). `call` then invokes the normalized name (`2101`), so the dedicated `if (name === 'read_file_ranges')` batch branch (`1026-1045`) is unreachable. The `read` schema does not expose a `ranges` array. `check_agent_precision.cjs:97` calls the tool and fails with `Unexpected non-whitespace character after JSON at position 1`.

This means grouped reads with per-file hashes/errors are not usable through the current tool contract; the alias silently reads only the first range.

#### A3. Verification command quoting breaks shell-sensitive filenames — confirmed

`verification.cjs:126-131` quotes a relative path only when it contains a space on Windows. A filename such as `odd$note's.js` is emitted unquoted:

```text
node --check odd$note's.js
```

PowerShell then fails with `The string is missing the terminator: '`. `check_agent_verification_flow.cjs:89` reproduces this. Syntax verification for legitimate project filenames containing apostrophes, `$`, or other shell metacharacters is unreliable.

#### A4. Undeclared shared `answer` variable — confirmed

In `engine.cjs`, `answer` is assigned without a declaration at `1315` and read at `1235`:

```js
finalText = (finalText || answer?.text || memory.lastReply || ...)
...
answer = await requestModel({ ... })
```

The file is CommonJS without `'use strict'`, so this creates a process-global `answer` shared across concurrent tasks. With `ORVIX_MAX_STEPS` set, the step-budget branch can read another task's answer or throw if no assignment has occurred. The default `Infinity` step budget masks it today.

#### A5. Approvals and clarifications can wait forever — confirmed

`approve()` (`engine.cjs:363-372`) and `clarify()` (`871-884`) create pending Promises with no timeout. They resolve only on `decide`/`answerQuestion` or abort. If the renderer is closed, wedged, or loses the event, the run remains "running" indefinitely. The 10-second heartbeat republishes state but does not abort. Rehydration exists, but it does not bound the wait.

#### A6. Native OpenCode approvals lose sandbox and deletion semantics — confirmed

In the native path:

- Sensitive shell commands request `host_command` (`opencode-agent.cjs:849`).
- All other non-workspace approvals request `host_command` (`880-883`).
- `deletionCommand` is checked for steering constraints (`855-869`), but not mapped to a `delete` approval kind.

The UI only shows Windows Sandbox choices for `kind === 'command'` / destructive command (`AgentApprovalDialog.tsx:121-141`). A native OpenCode user therefore cannot choose the sandbox for a command, and a native deletion shows the generic "Run this local action?" dialog instead of the destructive deletion review. This conflicts with the Controlled-mode prompt's sandbox promise (`model-client.cjs:63`).

#### A7. First workspace can auto-open without the approval callback — confirmed

`workspace-manager.cjs:171-206`: if a task has no open roots, `assert()` searches Desktop/Documents/Downloads for a first-level folder, creates it if needed, saves it, and returns success without calling the approval callback. The behavior is intentional and tested, but it means a direct first read/write can establish a workspace without the "Allow folder" dialog. It also silently drops missing roots in `list()`, which can cause a later auto-open or denial mid-task.

#### A8. Sensitive-file policy differs by tool and route — confirmed

- Generic simple `read`/`write` allows `.env`/credential files in Full access (`tools.cjs:1535-1537`, `1610-1612`).
- Generic `read_file_ranges` hard-denies them in every mode (`1036`).
- Native OpenCode denies them even in Full access (`opencode-agent.cjs:761-779`, `844`).

The same project can therefore have different credential rules depending on which model and which read tool is used.

#### A9. Run and retry limits are effectively unbounded — confirmed

- `MAX_AUTONOMOUS_STEPS` defaults to `Infinity` unless `ORVIX_MAX_STEPS` is set (`engine.cjs:1224-1225`).
- Builder requests without a `purpose` get `retryLimit = Infinity` (`model-retry.cjs:14-16`); only purpose-bound reviews are capped at 2.
- There is no whole-task deadline; `runState.lastProgressAt` is recorded but not used to abort a hung run.

A provider that repeatedly returns transient failures or a stalled socket can keep a task alive until the user stops it.

#### A10. Provider base-URL override is ignored — confirmed

`engine.cjs:278` passes a base-URL override to `providerFor(model, credentials.getBaseUrl?.(...))`, but `provider-registry.cjs:35` defines `providerFor(model)` and ignores the second argument. Today Nara is hard-coded and happens to match, but any future per-key/custom endpoint override will be silently ignored.

#### A11. The standalone Agent daemon/SSE path is dead in desktop — confirmed

`main.cjs:159-170` always reports `agent.port: null` and `isServerRunning: false`. Desktop `main.cjs` never calls `createAgentDaemonServer`; the daemon is only used by the standalone `scripts/start-agent-daemon.cjs`. `AgentDashboard.tsx:2489-2517` only starts direct SSE when a port exists, so it falls back to IPC. The daemon code and its headless test are real, but the desktop direct-stream path is dormant.

#### A12. Coalesced persistence creates a durability/test divergence — confirmed

`run-state.cjs:75` uses `coalescedWrite`, which defers disk writes up to 2 seconds (`durable-store.cjs:45-75`). `finish()` flushes, but `begin()` and `tool()` do not. Tests that read `<attempt>.json` immediately after `begin`/`tool` now fail with `ENOENT`:

- `check_agent_long_running.cjs:32`
- `check_agent_precision.cjs:75`
- `check_agent_responsiveness.cjs:78`

This is an intentional performance trade-off with a crash-loss window, not necessarily a runtime bug, but the tests and the documented durability contract need to agree.

#### A13. Journal has an uncaught 8 MB cap — confirmed

`run-journal.cjs:42` throws when the checkpoint is too large. `engine.cjs:1064-1071` does not catch it. Context compaction reduces the likelihood, but a sufficiently large history/context/observed-check set can fail the turn instead of degrading gracefully.

#### A14. Resume heuristics differ between UI and engine — confirmed

- UI exact continuation set: `continue|resume|go on|carry on|keep going|finish` (`AgentDashboard.tsx:3086-3087`).
- Engine set adds `proceed` and `finish it` (`engine.cjs:501-506`).

Typing "proceed" can make the engine resume a safe journal while the UI treated the turn as fresh and cleared its checkpoint. The engine revalidates request/model/mode, but the two contracts have already diverged.

#### A15. Progress recovery is logged but not shown as an activity event — confirmed

`engine.cjs:1939` logs `Reconsidering the approach.` only to the console. `check_agent_reliability.cjs:261` expects an `activity` event with that message and fails. The recovery still works internally, but the user does not see the strategy change in the UI.

#### A16. First pending approval only; checkpoints capped — confirmed

`engine.cjs:2160` returns only the first pending approval for a task. The sequential loop normally guarantees one, but a future parallel mutation path would hide later approvals. `change-store.cjs:569-570` keeps only 20 checkpoints, which can drop older clean baselines during long repair histories.

### 2.4 Agent test-gate status

Core suite (12 scripts): **126 tests, 112 pass, 14 fail**.

Failure classification:

| Failure | Classification |
| --- | --- |
| `foundation:146` — `apply_patch_batch` unavailable | Current feature gap (A1) |
| `precision:75` — null run record after `begin` | Coalesced persistence test drift (A12) |
| `precision:97` — grouped-read JSON parse | Current defect (A2) |
| `reliability:37` — evidence unavailable | Needs isolated triage; may be test-order/environment |
| `reliability:164` — EPERM on temp evidence cleanup | Windows temp-dir permission/environment |
| `reliability:261` — missing "Reconsidering" activity | Current UI-event gap (A15) |
| `responsiveness:78` — immediate run-state file read | Coalesced persistence test drift (A12) |
| `understanding:216` — saved evidence absent from next-turn context | Current behavior mismatch; needs triage |
| `verification_flow:42/58` — extra oxlint/web checks vs one expected check | Stale test expectations after verification expansion |
| `verification_flow:75` — command unquoted vs quoted expectation | Stale expectation; relates to A3 |
| `verification_flow:89` — shell-sensitive filename fails | Current defect (A3) |
| `verification_flow:143` — planner schema message differs | Stale test expectation after planner changes |
| `verification_flow:281` — `apply_edit` not in first-step tool list | Stale expectation; active name is `edit` |
| `long_running:32` — archived record ENOENT | Coalesced persistence test drift (A12) |

Long-running/recovery group: **33 tests, 32 pass, 1 fail** (the same `long_running:32` persistence issue).

The important conclusion is not "14 unrelated bugs." Most failures cluster around three recent architectural changes: coalesced writes, verification expansion, and tool-name normalization. But the gate is not currently capable of certifying the Agent, and the current defects A1-A3 are serious enough to fix before claiming the Agent is fully operational.

## 3. Priority recommendations

### Fast

1. **P0:** Guard `fileWindowFromResult` against a missing previous window/handle (A/F1). This is a real controller crash and a failing current test.
2. **P1:** Complete barge-in: clear local playback on provider interruption during controller speech, and distinguish "stop speaking" from "cancel the task."
3. **P1:** Restore task-side state on a fresh session, or explicitly document that only text history survives. At minimum restore presented sources, retained research, and the active plan.
4. **P1:** Make desktop context refreshable per turn or on meaningful foreground/document changes; soften the "answer instantly from CURRENT PC STATE" prompt.
5. **P1:** Scope comparison-specific instructions to comparison requests only.
6. **P1:** Match plan parts by arguments/subjects, not tool name alone.
7. **P2:** Remove or wire up `FastProgressPreview`; fix stale call-ID/resumption invariants; require non-truncated required reads; align acknowledgment policy; fill prepared-clip coverage.

### Agent

1. **P0:** Decide whether atomic patch batching is still a product feature. If yes, define `apply_patch_batch` in the tool catalog and wire it end to end. If no, remove the claim from README/launch material and the dead engine branches.
2. **P0:** Fix `read_file_ranges` normalization/dispatch, or remove the tool and its tests. Grouped reads are currently unusable.
3. **P0:** Make `answer` a declared local variable and add a regression test with `ORVIX_MAX_STEPS` set.
4. **P1:** Add bounded approval/clarification waits with clear cancellation and rehydration behavior.
5. **P1:** Give native OpenCode approvals the same `command`/`delete`/sandbox semantics as the generic path.
6. **P1:** Fix verification command quoting for Windows shell metacharacters; quote and escape every path passed to `node --check`.
7. **P1:** Review the workspace auto-open policy and the route-dependent sensitive-file rules; make one credential policy authoritative.
8. **P1:** Add an overall run deadline or explicit no-progress abort while preserving the "unbounded for temporary failures" intent.
9. **P2:** Honor provider base-URL overrides; remove or activate the dead daemon/SSE path; resolve the coalesced-write test/durability contract; catch journal overflow; unify resume phrase sets; emit progress-recovery activity events.

## 4. What remains unverified

- Real Gemini Live audio: microphone quality, echo/barge-in, audible playback, acknowledgment timing.
- Real provider sessions for Fast research and Agent runs, including quota/403/1011 behavior.
- Real OpenCode native worker, Antigravity RPC/CLI, Kilo, and API-key providers.
- Packaged Electron preload/main wiring and installer behavior.
- Windows Sandbox execution.
- Physical Windows native file/window actions after the latest changes.
- Long-duration soak/uptime and cross-session recovery.

Until those are run, the correct statement is: **Fast's focused local behavior is largely verified; the Agent's local core is partially verified and its gate is red. Neither is proven production-complete.**
