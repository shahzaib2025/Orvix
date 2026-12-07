# OpenCode Loop Parity

**Status:** Phase 0/1 implemented, plus the optional OpenCode-style agent step limit and normal-path prompt cleanup. The normal Orvix run loop follows OpenCode's single tool-driven loop.

## Behavior contract

- A user request starts one session loop.
- The model requests tools. Orvix executes those tools and returns the observed results.
- The loop continues only when the model requests another tool.
- The loop ends when the model returns no tool calls.
- No automatic acceptance, design, verification, completion, claim-audit, repair, or status-prompt stage runs after the model stops.
- Verification and review remain available as explicit tools or explicit user-requested work. They are not automatic finalization gates.
- Context compaction and tool-output truncation remain active.
- Tool permissions and access modes remain active.

## What was removed from the automatic path

- task-level acceptance preflight
- design construction/review feedback loop
- automatic project verification
- verification repair and rollback loops
- completion review and proof grouping
- unsupported-claim filtering
- unlinked-verification prompt
- synthetic `Step N task status` messages after tool batches
- automatic correction/retry turns after a final answer

## What remains

- the normal model/tool/session loop
- direct and native execution paths
- tool execution and recorded evidence
- Plan, Controlled, and Full access permissions
- background-command waiting
- context compaction
- explicit user/model-requested tools

## Trade-off

This is exact OpenCode-style loop behavior, not a hybrid. Orvix no longer guarantees that a completed reply was independently verified, visually reviewed, or claim-audited. If the model stops while work is incomplete, Orvix returns the model's final text as-is.

## Prompt cleanup

The normal direct and native prompts no longer require testing notices, self-healing turns, pre-completion verification gates, zero-exception mandates, final visual captures, package final-state checks, or final-report approval. Verification, preview, and project checks are described as optional tools; when called, their observed results must still be reported truthfully. Design and skill guidance may still recommend a design brief or a browser check for relevant work, but those tools do not gate file writes or turn completion.

## Browser-first visual inspection

The model-facing visual surface is the `browser` tool. It can open a local
project directory through the task-managed preview server, navigate, snapshot,
interact, collect browser evidence and take targeted screenshots.

`preview` and `preview_server` are hidden from direct and native model tool
lists. Their implementation remains internal for compatibility, local-server
management and design-capture plumbing; they are not advertised or callable by
the normal model surface. Browser screenshots feed the existing design evidence
store, so visual review does not need a second preview tool.

This is a tool-surface reduction, not a new autonomous review loop. The browser
can reuse one live session, and the existing bounded review/revision policy
still applies.

## Optional agent steps

`steps` is optional. When absent, Orvix has no finite default step cap.

When a positive integer is supplied:

- the direct loop counts model steps for that user input;
- the final step removes tools and appends the OpenCode maximum-steps instruction;
- the model must return a text summary, and any returned tool call is ignored;
- a resumed run retains its allowance; a new user input resets it;
- the native path writes the limit into `agent.build.steps` for the bundled OpenCode runtime, which applies the same final-summary behavior.

`ORVIX_MAX_STEPS` remains an explicit diagnostic override and uses the same final-summary path instead of a separate synthetic “step budget” response.

## Stalled-work guard

There is no finite default step cap and no V1-style `doom_loop` guard. There is,
however, a bounded progress guard:

- the third identical tool call with the same arguments and unchanged output
  injects a recovery note;
- the fourth identical call stops the run with a text summary instead of
  another provider round;
- for a request that explicitly requires source edits, a default window of
  24 tool steps without a file mutation also stops the run with a summary;
- a real file change resets the progress window, so a legitimate re-read after
  an edit is not treated as a loop;
- read-only research/planning requests do not receive the no-mutation stop;
- the stop is recorded as `stalled`, not as verified completion.

The bundled V1 runtime still asks for its legacy guard internally; Orvix accepts
that internal permission so behavior matches V2. See
[`opencode-convergence-research.md`](opencode-convergence-research.md).

## Version note

This baseline follows current OpenCode V2 behavior: the single loop and optional per-agent step limit. The legacy v1.19 `doom_loop` permission check is not part of this phase.
