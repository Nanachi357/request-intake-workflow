# CI acceptance

The [acceptance workflow](../.github/workflows/ci.yml) runs on pull requests, pushes to `main` and manual dispatch. It uses an Ubuntu runner with Node.js 24 and Docker Compose v2. [View GitHub Actions runs](https://github.com/Nanachi357/request-intake-workflow/actions/workflows/ci.yml).

The current candidate's storage correction and comparison are documented under [Inline body-storage correction](#inline-body-storage-correction). Earlier investigation/readiness statements below describe earlier candidates and retain their original failed observations.

## Run locally

Requires Git, Node.js 22+, Docker with Compose v2 and free localhost ports **5614 / 5615**. Run acceptance attempts sequentially. From the repository root:

```powershell
node scripts/ci.mjs
```

This wraps the shared `verify-clean.mjs` and `audit-secrets.mjs` checks. It copies the current tracked and nonignored untracked candidate, including a new workflow and uncommitted scripts, into a fresh ignored workspace. A separate clone retains the available Git history for the audit. `.env` and `.local/` are never copied. New credentials, an attempt-specific Compose project/network/volumes and ports 5614/5615 belong only to the nested test. The main demonstration and its historical evidence files are preserved.

The eight shared stages remain:

Before these stages, the clean verifier runs `node scripts/verify-workflow-exports.mjs`. It rebuilds both exports in an OS temporary directory, compares their complete parsed content except the random top-level `versionId`, and removes its temporary files. Drift or a failed build fails acceptance before starting Docker services. Edit `scripts/build-workflows.mjs`, regenerate using the procedure in [operations](OPERATIONS.md), then verify the exports; editing only an exported Code node will fail this check.

1. Fresh setup.
2. Real W1–W3.
3. HTTP contract and journal outage.
4. Real W4–W6.
5. Classification, credential and revision boundaries.
6. Setup rerun.
7. Delivery after setup rerun.
8. Recovery of a demo process interrupted after 202.

The W5 test creates an issue in real Gitea, drops the successful response, checks `needs_review` after one attempt, then verifies and attaches that same issue. Its current-run record includes the before-decision snapshot; the summary requires one forwarded/successful/dropped response, one matching issue, one delivery attempt and an audited `done` result. An old JSON record cannot substitute for this run.

## Find the first failure

The command exits nonzero for a failed check, missing/invalid fresh report, failed credential scan or failed cleanup. Later successful steps do not clear that failure. The summary lists all eight stages as PASS, FAIL or NOT_RUN and identifies the first failing stage. An interrupted stage is reported as failed.

For local diagnosis, `.local/ci/current.json` points to the current attempt's `state.json`. That state identifies the ignored workspace. Raw subprocess output stays in private `*-private.log` / nested failure-log files. These files can contain credentials and must not be shared. Start a new complete attempt with `node scripts/ci.mjs`; do not reuse a previous state as a new result.

The workflow uses the same CLI as separate `prepare`, `run`, `cleanup` and `summary` commands. GitHub passes the state path from this attempt through step outputs. If prepare or verification is interrupted, `always()` cleanup uses the registered exact project name and checks its containers, volumes and network. It does not use global Docker pruning. This is best-effort cleanup while the runner remains available; it cannot guarantee cleanup after a runner is forcibly shut down.

## Safe reporting

Only an allowlisted Markdown summary is written to `GITHUB_STEP_SUMMARY`: fixed stage names/statuses, the first failure code, cleanup/audit status, W5 status and the reproduction command. It is checked against the actual nested credentials before output. No artifact is uploaded. Raw logs, full JSON journals, environment files, tokens, authorization headers and workspaces are excluded from hosted output. Repository history is audited as fetched (`fetch-depth: 0`); local history is limited to the objects available in the local repository.

The job uses only `contents: read`, SHA-pinned official checkout/setup actions, checkout credential persistence disabled, an Ubuntu hosted runner and bounded execution time. It does not use owner keys, `pull_request_target` or a self-hosted runner.

The installation-free employer route remains [lost response recovery](DEMO.md#lost-response-recovery), using the unchanged historical request and issue. CI uses dynamic IDs in its own fresh stack.

## Local validation — 16 December 2026

All eight stages passed in two complete isolated runs: Windows with Node.js 24.24.0 and a local Linux container with Node.js 22.24.0, both using real Linux Docker services. Each started with fresh database volumes. Both passed the live W5 checks, credential audit and primary/fallback cleanup. The Linux run also reached localhost ports 5614/5615 from Linux and preserved the executable initialization script. This was a local Linux test, not an Ubuntu GitHub-hosted run.

A controlled negative test changed only the disposable copy's W1–W3 script: setup passed, W1–W3 failed, the remaining six stages and W5 were NOT_RUN, verification and summary exited 1, and cleanup passed. Ten fresh credential values were absent from the visible output; the test change was restored. Separate controls rejected missing attempt state, a zero-exit verifier without a fresh report, and a failed cleanup despite eight passing stages.

Static checks passed: actionlint 1.7.12, syntax checks for the changed scripts, Compose validation using `.env.example`, and all 66 local Markdown links/anchors. The final candidate/history credential scan reported no findings in its documented scope. Historical evidence and screenshots remained unchanged.

One earlier Windows attempt failed the concurrent-repeat assertion in `post-rerun`. Its original private log remains preserved; it did not contain the ten response bodies, so the exact historical response cannot be recovered. This was a real failure, separate from the deliberately injected CI failures.

## Concurrent-repeat investigation — 17 December 2026

A fixed twelve-case isolated baseline series used fresh request IDs, four cases per setup and two setup reruns. 2/12 complete cases failed. One failure reproduced the ten-repeat assertion immediately after the second setup rerun: five responses were HTTP 400 `invalid_json`, while five were HTTP 200 with the correct issue URL. The journal was `done`, delivery attempts remained one, and Gitea contained exactly one matching issue. The other failed case passed all ten repeats but failed the concurrent-first-intake assertion (eight HTTP 200 responses instead of nine; the remaining response was not captured). Both failures and their private logs are retained.

An inline rawBody experiment was rejected: malformed JSON returned 422 before workflow validation, violating the required 400/401 contract. The original binary webhook path is retained. The observed failure is localized to body reading/parsing, but the exact internal cause remains unconfirmed and no fix is claimed. The parser now emits only a binary-present flag and error class with the INTAKE_BODY_FAILURE marker, without request content or credentials. No delivery retry, assertion relaxation or extra delay was added.

The strengthened W1–W3 check waits for actual delivery, reads the real Gitea issue, gathers all ten concurrent outcomes with `Promise.allSettled`, and checks response state/ID/URL, journal state/issue number/URL and the paginated exact-marker issue count. Before asserting success it saves `.local/repeat-observation.json` inside the tested workspace and prints the observation into the private stage log. Transport/non-JSON failures are recorded with status `0`, not retried. On a recurrence inspect that observation and `post-rerun-failure.log` in the nested workspace identified by the current CI state. Do not share raw logs before checking credentials.

The final diagnostic version passed a second fixed twelve-case series with 0/12 failures and 120/120 HTTP 200 repeat responses. Across both series there were 24 fresh request IDs, six first-after-setup cases (four after setup reruns), 235 HTTP 200 and five HTTP 400 repeat responses. All 24 captured journal snapshots were `done` after one delivery attempt, with matching issue number/URL and exactly one real matching issue. These successful follow-up cases do not establish a fix for the intermittent input failure. Concurrent first-intake responses are now also recorded before their assertions in `.local/race-observation.json`.

Final complete isolated acceptance passed all eight stages on Windows (Node.js 24.24.0) and local Linux (Node.js 22.24.0), including live W5 with one issue, setup rerun, post-rerun delivery, interrupted-demo recovery, credential scanning and both cleanup paths. The controlled W1–W3 failure was repeated on the final version: exit 1, later stages NOT_RUN, no stale W5 PASS, no fresh-credential leakage and scoped cleanup PASS. Missing-report and failed-summary-cleanup controls passed. An actual cleanup command was also forced to fail using an unreachable loopback Docker endpoint against an already-cleaned own attempt; both cleanup and summary exited nonzero, and the original successful state was restored. Static checks, all 66 local links and the candidate/history credential audit passed again. Historical evidence and the stopped main demo were preserved; only owned test resources were removed.

The intermittent input rejection remains unresolved despite these passing final runs. Local acceptance results do not justify claiming that defect fixed or GitHub-hosted acceptance complete. Private baseline/follow-up observations, original failure logs, final summaries and negative-control results are retained under `.local/review-20261217/` and the individual ignored CI workspaces.

The subsequent regeneration review synchronized the generator and exports. Body diagnostics now distinguish `binary_read` from `json_parse` with the `INTAKE_BODY_FAILURE` marker and a binary-present flag, without exception messages, payloads, tokens or headers. Concurrent first intake now also uses `Promise.allSettled` and records rejected operations as status `0` before assertions, preserving failures instead of retrying them. The known input-rejection risk remains open until a causal explanation and a verified fix exist.

`CODE_ENABLE_STDOUT=true` enables these Code-node markers in the private n8n container logs; [n8n's logging configuration](https://github.com/n8n-io/n8n-docs/blob/main/docs/deploy/host-n8n/configure-n8n/basic-configuration/use-environment-variables/logs.md) documents this setting. Inspect `docker compose logs --no-color n8n` for the marker in the isolated workspace before cleanup. Raw service logs are still excluded from CI output and uploads.

The regeneration follow-up ran two new fixed twelve-case series, each with a fresh stack, three setups and two setup reruns. The first had 1/12 failures: concurrent first intake returned 1×202, 8×200 and 1×400 `invalid_json`; all 120 normalized-repeat responses were 200. The second, with stdout diagnostics enabled, also had 1/12 failures: normalized repeats returned nine 200 and one 400, while the performed concurrent-first-intake batches returned 11×202 and 99×200. The failed repeat case stopped before its first-intake batch; it was not retried. Its container log identified `binary_read` with `binary_present: true`, before JSON parsing. This localizes that failure to `getBinaryDataBuffer`; the underlying n8n failure mechanism and a causal fix remain unproven.

Read-only snapshots verified all 47 actually created request IDs across both series: `done`, attempts = 1, matching journal/issue number and URL, exactly one matching Gitea issue. No transport errors were observed; their recording path is retained via `allSettled`. Six deliberate empty/malformed-body controls, run after the correct-request groups, returned 400 and produced three `binary_read/false` and three `json_parse/true` markers. They have separate labeled timestamps and are excluded from the natural-failure counts. The extra `binary_read/true` marker coincides with the naturally failed repeat batch.

Final Windows (Node.js 24.24.0) and local Linux (Node.js 22.24.0) acceptance passed all eight stages with the synchronized generator, export preflight and stdout diagnostics. W5, cleanup, negative failure, missing report and cleanup-failure controls passed. Independent deliberate content drift in **each** export failed the regeneration check; changing only `versionId` passed. Original errors and this follow-up's private evidence are retained under `.local/review-regeneration-1797635670689/`, including `stdout-enabled/`. These passing acceptance runs do not clear the reproduced input defect: stable publication readiness remains blocked, and GitHub-hosted acceptance has not run.

## Inline body-storage correction

The pinned [n8n filesystem manager](https://github.com/n8n-io/n8n/blob/n8n%402.10.4/packages/core/src/binary-data/file-system.manager.ts) initially stores bodies under a workflow's shared `executions/temp` directory. Renaming one body's files into its execution directory removes that entire temporary directory. An installed-library probe with two synthetic bodies confirmed the interleaving: both were readable, renaming the first made the second unreadable with `FileNotFoundError`. The probe used an independent temporary directory and no request content.

The correction keeps the same webhook and strict JSON/authentication contract, but sets `N8N_DEFAULT_BINARY_DATA_MODE=default`. In pinned [2.10.4 configuration](https://github.com/n8n-io/n8n/blob/n8n%402.10.4/packages/core/src/binary-data/binary-data.config.ts) and [binary service](https://github.com/n8n-io/n8n/blob/n8n%402.10.4/packages/core/src/binary-data/binary-data.service.ts), this stores the body inline and reads its buffer without the shared filesystem ID/lifecycle. It adds no HTTP retry, concurrency limit, extra delay or relaxed assertion. Memory usage replaces temporary-file storage for these small JSON bodies; this is a version-specific mitigation, not a patch to n8n itself.

The [binary webhook](https://github.com/n8n-io/n8n/blob/n8n%402.10.4/packages/nodes-base/nodes/Webhook/Webhook.node.ts) still streams each HTTP body through its own temporary spool, copies it into binary data and then cleans that spool. Inline storage changes the destination of that copy: the later validation buffer no longer depends on the shared binary-store directory. This correction does not remove all per-request disk I/O.

`verify.mjs` now requires one delivery attempt and matching issue metadata for both race types. The boundaries stage checks the actual running storage mode, preventing a silent return to the faulty filesystem path. `verify-contract.mjs` adds empty/whitespace body and unauthorized-empty-body cases; workflow validation stays 400/401, conflicting content stays 409, and a separate direct Gitea API check verifies its 422 validation response creates no issue. See the [reproducible comparison commands](OPERATIONS.md).

The new comparison used the same pinned images, concurrent batches, two fresh stacks per mode, three setups per stack and four cases per setup. Each mode included six first cases immediately after setup, four of those after a setup rerun. No failed HTTP request was resent to obtain success.

| Storage mode | Cases / failed cases | Normalized-repeat responses | Performed first-intake responses | Verified journal rows |
| --- | --- | --- | --- | --- |
| Filesystem baseline | 24 / 4 | 229×200, 11×400 | 20×202, 180×200 | 44, all done / attempts 1 / one matching issue |
| Inline `default` | 24 / 0 | 240×200 | 24×202, 216×200 | 48, all done / attempts 1 / one matching issue |

Four baseline cases stopped at their failed repeat assertion before submitting their planned first-intake batch. Those unperformed batches are not counted as passed. Both modes retain all performed outcomes via `allSettled`; there were no recorded transport errors. The current baseline reproduced repeat failures, while the previously captured first-intake 400 remains preserved in the earlier evidence. The installed-library probe proves shared-temp deletion and `FileNotFoundError`; natural Code/RPC failures arrive as serialized objects, so their original exception class and a single common cause for every historical failure cannot be claimed from those objects alone. The correction removes that filesystem dependency for **both** race types rather than relying on that stronger unproven claim.

Reports: `.local/body-races/20261219T180309515Z-before/result.json` and `.local/body-races/20261219T175419378Z-after/result.json`. Installed-library lifecycle probes are under `.local/body-fix-review-1797702882985/`. The filesystem probe showed the second synthetic body disappearing after the first body's rename; the inline probe showed a readable body with no filesystem ID even after deleting its source file. An earlier inline probe interrupted by setup's container stop (137) is retained separately; it is not a natural HTTP failure or a successful probe.

The final inline candidate passed complete isolated Windows (Node.js 24.24.0) and local Linux (Node.js 22.24.0) acceptance: export regeneration, all eight stages, real W5 lost-response recovery with one issue, restored configuration and primary/fallback cleanup. The final HTTP contract checks passed, including empty/malformed bodies, authentication priority, conflicts, downstream Gitea validation and journal outage. Controlled CI failure, missing report, failed cleanup and independent drift in both exports were rejected correctly. Syntax, actionlint, Compose, 69 local Markdown links/anchors, candidate/history secret scanning and `git diff --check` passed. Historical evidence, screenshots and the stopped main demonstration remained unchanged; owned test containers, volumes and networks were removed. Final acceptance and control records are in `.local/body-fix-review-1797702882985/`.

Local acceptance is ready for review in this tested scope. The observed storage-lifecycle failure is avoided by the inline path; this is not a guarantee of unlimited-load or future-version behavior. Recheck memory capacity and storage configuration for larger bodies or an n8n upgrade. A common original exception for every historical 400 remains unproven across the RPC boundary, and the first-intake baseline batches skipped after earlier failed assertions remain untested in this particular comparison. All 24 first-intake batches passed on the corrected path. The results above describe local runs only.

## Verify a GitHub Actions run

Select the run for the published commit SHA. In the job summary, check all eight stages, W5 recovery, the credential scan and both cleanup results. The logs should contain only the public summary and setup information.
