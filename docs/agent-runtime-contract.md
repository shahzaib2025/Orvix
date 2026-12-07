# Agent Runtime Contract — Phase 0/1

This document freezes the native Orvix runtime vocabulary and compatibility
rules before the tool surface is simplified. It does not rename tools, hide
the execution-map tools, or change verification behavior. Those are later
phases.

## Ownership

Orvix owns the personal-agent runtime:

- the agent loop
- task state and checkpoints
- context and compaction
- tool execution and permissions
- domain integrations
- evidence, acceptance, and delivery
- personal memory, identity, and voice

OpenCode is not the runtime. It is a design reference only. No task is handed
to an OpenCode worker or native OpenCode session by this contract.

The existing native OpenCode route for `opencode/` model IDs is a legacy
provider path. It is not removed in Phase 1. It must not be expanded into a
second task runtime.

## Task status

Terminal statuses:

- `completed`
- `failed`
- `cancelled`
- `interrupted`

Non-terminal status is `running`.

## Task phases

- `starting`
- `planning`
- `thinking`
- `tool`
- `verifying`
- `repairing`
- `recovering`
- `waiting for provider`
- `waiting for tool`
- `blocked`
- terminal phases mirror the task status

Phases are observability and lifecycle labels. They are not step budgets.

## Step policy

The default native loop has **no finite step cap**.

An optional positive per-agent `steps` value may be supplied. On the final
model step, tools are removed and the model is asked for a text-only summary.
A new user input resets the allowance; a resumed run retains it.

`ORVIX_MAX_STEPS` is an explicit diagnostic override and uses the same final
summary behavior. A finite cap must not be introduced as a hidden default.

There is no finite default step cap, but stalled-work protection is active:
the third identical tool call with unchanged output warns, the fourth stops
with a text summary, and an edit task that produces no file mutation for 24 tool steps also stops with a summary. A real file change resets the progress
window. This is not a normal-work step budget and does not restore the V1
`doom_loop` prompt. The bundled V1 runtime's legacy `doom_loop` permission is
accepted internally as an OpenCode V2 compatibility boundary; it must not
prompt the user.

## Progress signals

Meaningful progress includes:

- a source file changed
- a finding was resolved
- an affected check passed
- new evidence was recorded
- a planned action completed
- a provider recovered and work continued

Repeated exploration, repeated identical failures, unchanged output, and
unchanged source state are not progress.

Progress recovery may change the strategy and emit a visible activity message.
It must not terminate the task or silently discard completed work.

## Error taxonomy

Every failure must eventually be classified before it can affect repair or
completion:

- `provider` — rate limit, timeout, outage, authentication, quota
- `invocation` — command quoting, missing executable, malformed tool call
- `environment` — missing runtime capability, unavailable database/service
- `source` — the changed source actually behaves incorrectly
- `permission` — declined or unauthorized action
- `verification` — the check or evidence is invalid or insufficient
- `delivery` — packaging, cleanup, secret, or upload readiness

Only `source` failures are eligible for source repair. Provider and invocation
failures do not consume source-repair attempts.

Phase 4 now applies these rules to verification:

- command quoting and inline-code errors are `invocation`
- missing drivers, database connectivity, and permission failures are
  `environment` or `blocked`
- only `source` failures enter source repair
- environment/invocation failures produce a blocked verification summary
- a blocked summary is not a pass and does not trigger source edits
- `verify` accepts one command per check; top-level `;`, `&&` and `||`
  chains are rejected before execution

Requirement kinds are now explicit:

- `focused`, `typecheck`, `regression`, `build`, `user_flow`, `layout`,
  `accessibility`, `performance`, `research`
- `integration` for real database, service, persistence, or dependency
  round trips
- `environment` for required runtime/database prerequisites
- `delivery` for upload, packaging, cleanup, or production readiness

A source inspection or syntax check cannot satisfy an `integration`,
`environment`, or `delivery` requirement. Arbitrary check removal remains
later work.

## Verification evidence

Required distinctions for later phases:

- source inspection is not runtime evidence
- runtime execution is not integration evidence
- integration evidence requires the actual dependency
- missing environment prerequisites are `blocked`, not `passed`
- a model-authored check is not automatically authoritative

## Execution map

The execution map remains internal task state. It is the backbone of:

- requirement IDs
- acceptance coverage
- evidence links
- stale-check detection
- completion gating
- unsupported-claim detection
- the execution panel

`read_execution_map` and `update_execution_map` are hidden from the normal
model tool surface. They remain callable internally for compatibility and
advanced recovery, but the model is not asked to manage the map.

Instead, Orvix injects a compact status block containing:

- objective
- unchecked requirement IDs and text
- verified/supported requirements
- pending action IDs
- acceptance criteria IDs and descriptions
- expected behavior

The store, evidence links, execution panel, and claim auditing remain intact.

## Tool compatibility

The canonical coding surface is:

| Canonical | Compatibility aliases |
| --- | --- |
| `read` | `read_file`, `read_file_range`, `list_directory` |
| `write` | `write_file` |
| `edit` | `apply_edit`, `edit_file`, `str_replace_editor` |
| `glob` | `search_files`, `list_files`, `find_files` |
| `grep` | `search_content`, `search`, `find_text` |
| `shell` | `run_command`, `bash`, `exec`, `execute_command` |

The model sees the canonical names. Old names still resolve internally so
existing prompts, tests, skills, and callers continue to work.

Common OpenCode-style input aliases are accepted where the canonical property
exists:

- `path` → `file` for file tools, or `directory` for search/workspace tools
- `pattern` → `query` for search tools
- `workdir` → `directory` for shell and workspace tools
- `oldString` / `newString` → `old_text` / `new_text`
- `CommandLine` / `cmd` → `command`

Multi-file patch behavior remains in the existing internal patch path. No new
tool was added for it in this phase.

Hidden compatibility tools remain callable by internal callers and tests but
are not advertised to the model:

- `read_execution_map`
- `update_execution_map`
- `apply_patch_batch`
- `read_file_ranges`
- `preview` (internal capture compatibility only)
- `preview_server` (internal local-server compatibility only)

Domain tools keep their current names and behavior:

- browser and visual inspection (the model-facing visual tool)
- project map and workspace tools
- device tools
- email and WhatsApp
- memory and session tools
- execution/evidence tools

Skills keep their current IDs and instructions. Any future alias migration must
work without editing skills.

## Repair lifecycle

Repair limits are per finding, not per task:

- a stable finding key gets at most two repair attempts
- a resolved finding no longer consumes attempts
- a new finding gets its own attempt budget
- two rounds without a resolved finding or a reduced finding count stop as
  `no_progress`
- provider, invocation, environment, and blocked failures do not consume
  source-repair attempts
- stopped repairs are recorded as resumable rather than silently abandoned
- the tracker and pending repair are checkpointed with the run journal

## Delivery safety

Changed-file delivery scanning warns about:

- database credentials assigned in source
- API-key and private-key patterns
- cookie jars and command artifacts such as `-b`
- temporary and backup files

Warnings never print the secret value and never turn a successful verification
into a pass; they are attached to the final reply for review.

## Command quoting

Generated `node --check` and `php -l` checks quote each path as one literal
argument. On Windows, commands containing single-quoted arguments are routed
through PowerShell instead of `cmd.exe`, so spaces, `$`, and apostrophes remain
literal. This applies to syntax checks, oxlint, and generated test commands.

## Streamed claims

Assistant deltas are line-buffered and passed through the same unsupported-claim
audit before they reach the UI. A fabricated passing count or completion claim
is not shown even briefly. The final reply is still re-audited and emitted with
a stream reset after completion review.

## Restart durability

Evidence entry metadata is flushed when a new evidence store is created, so a
read immediately after an in-process restart does not miss a just-recorded
entry. The blob and append-only event journal remain synchronous. Attempt
`begin` is a synchronous recovery boundary; progress heartbeats remain
coalesced so they do not rewrite the journal on every output chunk.

Context compaction records a pre-compaction checkpoint in the evidence store on
both the normal pre-step path and the end-of-step path.

Automatic summary compaction follows OpenCode V2, using the context window the
selected model actually advertises (for example 500k or 1M tokens) rather than
a fixed 128k/256k ceiling. It starts at 90% of that window, asks the model for
the structured Objective / Requirements / Decisions / Work State / Next Move /
Relevant Files / Important Context summary, keeps the newest 15k tokens of
conversation verbatim, and replays the result as one conversation checkpoint
followed by live Orvix task state. The native worker reserves the same 10% as
its compaction buffer.

The direct engine prepares that summary in the background while the current
step is still running, then applies it at the next safe boundary. A prepared
summary is reused only if the summarized prefix still matches; a changed
user/assistant message rejects it, while pruning a tool-result body does not.
The 97% emergency band waits for compaction instead of starting another step.
A failed summary falls back to the byte-based memory compaction.

The direct engine persists a bounded continuing session per task in
`agent-sessions/<task>.json`. A normal follow-up turn restores the previous
history, context segments, summary checkpoint, compaction counters and
provider-reported input usage, then appends only the new user message. It does
not rebuild from the UI's last-19-message window and does not re-summarize an
already compacted session unless the restored context actually grows past its
threshold. The session file is retained across successful turns; task deletion
removes it together with task memory. This makes compaction occasional and
threshold-driven instead of a per-turn reset.

Saved evidence from earlier turns is included in retrieved context with its
evidence ID, source request ID, excerpt, and `read_args`. The model can call
`read_evidence` for the full source without rerunning the original tool.

## Finding identity

Repair findings are keyed by phase, directory, command, label, and the first
real diagnostic line. Generic command banners, separators, exit headers, and
console-summary headers are skipped so two different failures from the same
test command do not collapse into one finding.

## Subagents

Child agent sessions, write leases, background behavior, limits and the `general` / `explore` profiles are documented in [subagents.md](subagents.md). The parent remains the task owner and only one writer may hold a workspace lease.

## Continuation and cross-session context

A bare `continue`, `resume`, or `go on` is only a continuation of the current
task when that task already has a goal, contract, checkpoint, or workspace.
A new task with no such context receives a continuation guard and must ask the
user which task to continue instead of scanning other sessions.

`list_sessions` and `query_session` are blocked for that ambiguous new-task
continuation. Cross-session lookup is allowed only when the user explicitly
names a session or asks for earlier-session context.

## Credential redaction

Credential literals in tool text are redacted before they enter model context,
task activity, or evidence. This includes PHP `define()` values and common
password, API-key, token, and setup-key assignments. Existing historical task
records are not retroactively rewritten; rotate any credentials that were
already recorded.

## Native loop invariants

Phase 1 requires:

1. One authoritative loop for the engine.
2. Provider retries retain completed tool results and do not replay mutations.
3. Progress recovery survives checkpoints.
4. Context compaction remains available.
5. Checkpoints are written between safe operations.
6. Cancel and steer remain available.
7. No hidden finite step budget is introduced.
8. No-progress recovery changes strategy instead of ending the task.
9. Run state exposes progress/recovery observability.
10. All existing domain tools, skills, and workspace behavior continue to work.

## Phase 1 non-goals

- renaming or hiding tools
- changing execution-map behavior
- removing `verify`
- changing verification planning
- changing repair budgets
- removing the legacy native OpenCode provider route
- copying OpenCode source into the runtime
