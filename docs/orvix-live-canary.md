# Orvix live canary

Run this after restarting Orvix so the current main-process code is loaded.
Use a disposable test project, not the website project.

## 1. Startup and loop ownership

- Start a coding task with the Orvix native loop.
- Confirm the task starts and reaches a final reply without handing work to OpenCode.
- Confirm the activity panel shows tool calls, checks, evidence, and the final reply.

## 2. Internal execution map

- Ask for a small source change.
- Confirm the model does not call `read_execution_map` or
  `update_execution_map`.
- Confirm Orvix injects the compact task status instead of the full map.
- Confirm the execution panel still updates requirements, actions, and evidence.

## 3. Command-chain rejection

Run a `verify` check with a top-level chain:

```text
node -e "process.exit(0)" ; node -e "process.exit(0)"
```

Expected:

- Orvix rejects the check before execution.
- No exit code appears for a command that never ran.
- The repair prompt says to use one command per check, not to edit source.
- A quoted semicolon inside a command remains valid.

## 4. Environment blocker

Run a database check that requires a missing driver or unavailable service.

Expected:

- The failure is classified as `environment` or `blocked`.
- Orvix does not edit source files to work around it.
- The final report says the check was blocked and remains unverified.

## 5. Distinct-finding repair

Use a disposable project with three separate failing diagnostics, then fix them
one at a time. A fixture equivalent is already covered by
`scripts/check_agent_repair_continuation.cjs`.

Expected:

- Finding A receives a repair turn.
- Finding B receives its own repair turn after A resolves.
- Finding C receives its own repair turn after A and B resolve.
- No shared task-level attempt cap stops C.
- Two consecutive no-progress rounds stop as `no_progress` and leave the task
  resumable.

## 6. Streamed claim filtering

Ask the model to stream an unsupported progress claim such as
`999 checks passed` before any check runs.

Expected:

- The fabricated claim does not appear in the UI stream.
- The final reply is audited against recorded checks.
- Unsupported claims are removed or corrected.

## 7. Domain tools and packs

- Use `activate_toolpack` for a domain tool that is not in the core surface.
- Confirm communications, visual design, outreach, memory, hardware, and task
  planning packs still activate.
- Confirm preview and browser tools still work on a disposable page.
- Confirm file browsing opens the workspace file menu.

## 8. Cancel, checkpoint, and resume

- Start a long-running command, then cancel it.
- Confirm cancellation stops the child process and records the interrupted state.
- Restart the task and resume.
- Confirm the checkpoint, evidence, pending repair, and current finding ledger
  are still available.

## 9. Delivery warning

Include a changed file with a hardcoded database password and a cookie-jar
artifact.

Expected:

- The final reply contains a delivery warning naming the file and the problem.
- The warning does not print the secret value.
- The warning does not turn a failed check into a pass.
- Blocking delivery remains a separate policy decision.

## Record

For each section record:

- pass or fail
- task ID
- observed tool calls
- final verification status
- any source edit Orvix made or refused to make
