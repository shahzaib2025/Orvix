# SVG Pilot Test Harness

Status: test-only; not product code.

These scripts run the current Orvix agent against the pilot fixtures and inspect the generated page with the existing preview pipeline.

## Commands

Run one fixture:

```text
node benchmarks/svg-pilot/harness/run-one.cjs <fixture-id> [model-id] [timeout-ms]
```

Example:

```text
node benchmarks/svg-pilot/harness/run-one.cjs icon-basic opencode-go/hy4-flash-free 600000
```

Inspect the latest run for a fixture:

```text
node benchmarks/svg-pilot/harness/inspect-one.cjs <fixture-id> [run-directory]
```

The inspection uses the existing `previewWebsite` path and captures Chromium screenshots at 390 × 844 and 1440 × 900.

## Outputs

Each run writes under `benchmarks/svg-pilot/results/runs/<fixture>-<timestamp>/`:

- `project/` — generated files;
- `prompt.txt` — exact prompt used;
- `result.json` — agent result, usage, verification, changes;
- `events.json` — tool/activity events;
- `inspection.json` — preview metrics, errors, screenshots and image paths;
- `inspection-data/` — captured images.

## Boundaries

- The harness does not modify product source.
- It opens the generated project directly and does not inherit the user's active Orvix task.
- It changes the harness process working directory to the generated project before running. This did **not** reliably prevent the agent from running `npm run build` in the parent repository: hero, organic, and ambient runs all rebuilt generated `dist`/`build` artifacts during verification. This needs a tool/workspace-level restriction, not a harness-only fix.
- It uses the selected model from the command line; the default is the current free model.
- It auto-approves only workspace opening inside the generated project. Other approvals are denied.
- It does not replace the Phase 2 validator or Phase 4 motion probe.
- It does not prove Firefox/Safari behavior, motion smoothness, or full accessibility.
