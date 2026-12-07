# Subagent runtime

Orvix subagents are child agent sessions owned by a normal parent task. The feature is built on Orvix's own engine and session store; it does not use an OpenCode subagent runtime.

## Built-in and custom profiles

| Agent | Access | Tools | Purpose |
|---|---|---|---|
| `general` | Full access | Normal project tools minus account, cross-session and delegation tools | Bounded implementation, repair or multi-step work |
| `explore` | Plan / read-only | Read, search, maps, browser, web research, image inspection | Investigation that returns evidence without editing |

Custom profiles are stored in `subagent-profiles.json` in the Orvix user-data directory and can be managed in Settings → Subagent profiles. A profile defines a label, description, role prompt, access mode, allowed tools, optional model/thinking/temperature overrides and a colour. The parent’s `subagent` tool exposes the active profile IDs automatically; General and Explore remain reserved built-ins.

## Parent assignment only

- Only the parent model can spawn a child through the `subagent` tool.
- Children cannot be steered by the user from their session view.
- Children cannot spawn more children.
- `subagent` is visible only when the parent session is Full access.
- A child cannot escalate above the parent's access mode.

## Session lifecycle

1. The parent selects an agent, a short description and a complete prompt.
2. The child inherits the parent's active workspace. If the parent has no workspace, the child runs without one and can still do independent research or other workspace-free work. A `staging` child receives an isolated copy of that workspace instead.
3. A new child session ID (`sub-<uuid>`) and request ID are created.
4. The child inherits the parent's model and thinking variant unless its profile overrides the model, thinking variant or temperature.
5. For `general` with a workspace, a write lease is acquired for the assigned workspace. Without a workspace, no lease is created and file-writing tools remain unavailable.
6. The child starts immediately in the background and runs in its own context and session while the parent can continue independent work.
7. The parent cannot finalize the turn while a child from the turn is still running.
8. The runtime waits for the children, injects their compact handoffs into the same parent turn, and then asks the parent to write the combined report.
9. The full child transcript remains available in the child session.

A parent activity message states that a child started, and another states when the parent is waiting for the handoff.

## Isolated staging workspaces

A child can run in `staging` isolation instead of sharing the live workspace. Orvix copies the approved source workspace into a private staging directory and assigns that copy to the child. This gives multiple file-writing children separate physical files and avoids the single workspace lease.

- `shared` is the default and preserves the existing one-writer behavior.
- `staging` is available through a custom profile's Isolation setting or the `subagent` tool's `isolation` argument.
- Staging children are file-only: shell, host command, verify and preview-server tools are denied in this mode.
- The child cannot see changes made by the parent after the copy begins.
- When it completes, the child's changed files are compared with the copy baseline. The parent can inspect the isolated status and call `merge_subagent` (or use the Merge control in the child view).
- A merge checks every destination file before writing. If the source changed since the child started, or a new file already exists, the merge is refused without writing anything and the staging copy is retained for review.
- A clean/empty staging copy is removed; changed staging copies are retained until merged or the parent task is deleted.

Staging is a workspace-level isolation boundary, not a process sandbox. Do not enable shell tools for an isolated child unless you add a separate execution sandbox.

## Partial handoffs and resume

If a child is stopped or fails before its final answer, Orvix saves the last useful child text and recent tool actions as a **partial handoff**. The parent receives the partial handoff, its caveat and the child transcript instead of an empty result.

Stopped, failed or partial children can be resumed from the saved child session. The child reopens with its existing history, retains its profile/model and returns a new final handoff. If Orvix closes while a child is running, startup marks that child interrupted and resumable instead of leaving it stuck in a running state.

## Durable child trace

Child thinking, tool calls, tool outputs, status notes and stream text are saved to `agent-subagent-traces` as they run. The child view loads that trace after an app restart, so the saved transcript includes its reasoning and tool history rather than only the final message.

## Write ownership

- One writer per workspace.
- A `general` child with an assigned workspace holds the lease for the entire child run.
- Parent writes in that workspace return an error while the lease is held.
- Parent reads and searches remain available.
- A failed or cancelled child releases the lease.
- `explore` never acquires a lease.

## Limits

- Child time limit: none
- Child model-step limit: none
- Concurrent child limit: none
- Max subagent metadata: 2 MB

The parent still owns access control, the workspace write lease and cancellation. A cancelled parent cancels its running child. Children start immediately; the parent cannot opt out of the final wait before its report.

## Events and IPC

The runtime emits parent-scoped `subagent` events and exposes:

- `getAgentSubagents(taskId)`
- `getAgentSubagentSession(taskId, childId)` (record, session and persisted trace)
- `cancelAgentSubagent(taskId, childId)`
- `resumeAgentSubagent(taskId, childId, prompt?)`
- `mergeAgentSubagent(taskId, childId)`
- `getAgentSubagentProfiles()` / `saveAgentSubagentProfile(input)` / `deleteAgentSubagentProfile(id)`

The child session's full transcript and saved trace are available through these endpoints; the parent receives only the compact handoff.

## Dashboard integration

The Agent Dashboard now fetches child records for the active task, subscribes to parent-scoped `subagent` events, lists child sessions under the parent entry, and opens a live read-only child view with:

- full child transcript snapshots
- model, thinking, temperature, access and workspace metadata
- status, elapsed time, lease and isolation state
- isolated staging and merge status
- cancel, resume, merge and sibling navigation
- no composer

The running child transcript is refreshed from the session store while the child is active, and the persisted trace restores child thinking, tool activity and stream text after an app restart.

## Current boundary

The child has Full access for `general` and no approval dialogs, as configured for this build. That is host authority, not a sandbox. The built-in account tools are blocked, but shell can still reach the network. A separate VM or restricted shell is required for a hard external-action boundary.
