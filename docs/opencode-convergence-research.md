# OpenCode V2 Convergence Research

## Question

What should make Orvix's normal loop stop, and does OpenCode V2 have a repeated-tool-call guard that Orvix must preserve?

## Primary evidence

### Optional step limit

The current OpenCode agent documentation defines `steps` as an optional positive maximum number of model steps. On the final step, OpenCode removes tools and asks the model to summarize in text. A new user input resets the allowance.

Source: <https://opencode.ai/docs/agents/#steps>

The local bundled OpenCode runtime also accepts `agent.build.steps`; querying `debug agent build` with the isolated Orvix config showed the value loaded as:

```json
"steps": 8
```

The V2 session runner uses the same model without tools for that final step, adds the `CRITICAL - MAXIMUM STEPS REACHED` instruction, and ignores attempts to execute tools after the limit.

### No V2 doom-loop permission

The current OpenCode permissions documentation states:

> `doom_loop` and `lsp` are not current V2 Core permission actions.

Source: <https://opencode.ai/docs/permissions/#actions>

### Bundled runtime compatibility

Orvix still ships the legacy OpenCode V1.19 runtime. Its default `build` agent still includes a `doom_loop` permission request for repeated identical tool calls. That is a runtime compatibility behavior, not part of the V2 baseline.

Orvix therefore accepts the internal `doom_loop` permission without showing an approval prompt or stopping the turn. Real Orvix permissions remain enforced by the normal permission handler.

## Conclusion

- The normal loop stops when the model returns no tool calls.
- A narrow stalled-work guard stops four identical tool calls with unchanged output, or an edit task with no file mutation after 24 tool steps, with a text summary.
- It is not a general step cap and does not restore V1's prompting or automatic behavior.
- The only fixed step stop is an explicitly configured `steps` limit, which produces the OpenCode text-only final summary.
- Context compaction, cancellation, background-command waiting and provider recovery remain available.

## Rollout checks

- Direct engine: diverse tool work continues without a fixed cap; four identical calls stop with a stalled summary, and a source-free edit task stops after 24 tool steps.
- Direct engine: a configured limit removes tools on the final step.
- Native path: `agent.build.steps` propagates to the worker.
- Native path: the V1 `doom_loop` permission is auto-allowed internally for V2 parity.
- Regression suites: `check:agent`, `check:orvix-runtime` (apart from the known stale design-preview UI selector), and `build`.

### Live five-file task

`npm run check:agent-loop:live` ran a real task with `opencode/mimo-v2.6-flash-free`:

- 120 seconds, 15 tool events, 5 completed write operations.
- All five requested files were created in the selected workspace.
- 0 approval prompts.
- Final verification status: `not_needed`.
- The model returned the final summary directly; no design brief, verification, review, claim-audit or repair stage ran.

A second live run used `opencode/hy4-flash-free`:

- 92 seconds, 19 tool events, 6 completed write operations.
- All five requested files were created in the selected workspace.
- 0 approval prompts.
- Final verification status: `not_needed`.
- No design brief, verification, review, claim-audit or repair stage ran.

The first live attempt exposed a workspace-selection bug: a request saying “this project” selected the Orvix process cwd before the already opened workspace, causing files to be written into the Orvix repository. `selectInitialWorkspace` now prefers an explicitly opened workspace over cwd. A regression test covers this case.
