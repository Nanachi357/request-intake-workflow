# Request intake workflow

A service request can succeed in Gitea while its delivery looks failed to n8n. Sending the same POST again could create a duplicate issue.

**[See one request recovered without a duplicate — no installation required](docs/DEMO.md#lost-response-recovery).**

Gitea created issue **#13** for **REQ-796330083555**, but n8n lost the response. The workflow stopped after one attempt. An operator verified the request ID on the existing issue and linked it to the request. The journal recorded the decision, and Gitea still contained **one matching issue**. All data is synthetic.

| Issue exists | Response lost | Existing issue attached |
| --- | --- | --- |
| ![Actual Gitea UI: issue 13 for REQ-796330083555](docs/screenshots/02-gitea-existing-issue.jpg) | ![Captured journal: needs_review, one attempt](docs/screenshots/03-journal-needs-review.jpg) | ![Captured journal: done, audited attach, same issue 13](docs/screenshots/04-journal-recovered.jpg) |
| Screenshot of the real Gitea UI | Visualization of the recorded journal, not a live console | Visualization of the recorded journal, not a live console |

[Before recovery — source JSON](evidence/demo/20261203T203443552Z/uncertain.json) · [After recovery — source JSON](evidence/demo/20261203T203443552Z/recovered.json) · [Live interview order](docs/DEMO.md#live-interview-order)

[Ordinary successful delivery](docs/DEMO.md#ordinary-successful-delivery) and the [manual baseline](docs/DEMO.md#manual-baseline) are separate examples. The main story above uses a single request and a single issue throughout.

## Run the demo

Requires Docker Desktop with Linux containers, Docker Compose v2, Node.js 22+, and free localhost ports **5611 / 5612**. No npm install. First setup downloads the pinned images below.

From the repository root:

```powershell
node scripts/setup.mjs
node scripts/demo.mjs success
node scripts/demo.mjs uncertain
node scripts/demo.mjs recover
```

`success` submits and repeats one request, verifying one real issue. `uncertain` forwards a POST to Gitea, drops its successful response and captures `needs_review`. It restores direct delivery before returning. `recover` verifies the existing marker through the API and attaches that issue, preserving a count of one.

Each run keeps its requests, responses, timestamps and database snapshots in a separate `evidence/demo/<run>/` directory. [latest.json](evidence/demo/latest.json) identifies the most recent run. Demo phases also print the actual IDs and URLs. See the walkthrough for interruption recovery.

n8n: [localhost:5611](http://localhost:5611) · Gitea: [demo repository](http://localhost:5612/demo/service-requests). Workflow import, credentials and activation require **zero UI clicks**. Opening the editor for the first time optionally requires completing its owner-account form once.

## Captured results

| Evidence from the screenshot run | Observed result |
| --- | --- |
| [Successful delivery](evidence/demo/20261203T203443552Z/success.json) | First POST 202; repeat 200; one [issue #12 — screenshot](docs/screenshots/01-gitea-success.jpg) |
| [Uncertain delivery, before recovery](evidence/demo/20261203T203443552Z/uncertain.json) | One forwarded POST, one Gitea 201, one dropped response; `needs_review`, one attempt, one issue |
| [Operator recovery](evidence/demo/20261203T203443552Z/recovered.json) | Verified attach → `done`; still one [issue #13 — screenshot](docs/screenshots/02-gitea-existing-issue.jpg) |
| [Observed manual baseline](evidence/demo/manual-baseline.json) | Four coordinator UI operations to create an issue; zero coordinator issue-creation operations on the automated success path |

The baseline is an observed UI replay, excluding login and initial repository navigation. Partner submission is one operation in both paths. It is **not** a human time study or a measured production saving. Screenshots of journal excerpts are explicitly labeled captured evidence; the underlying JSON files contain the full records.

## Verify W1–W6

[CI acceptance guide](docs/CI.md): a local/hosted wrapper for all eight shared stages, isolated credentials and safe failure summaries. See [GitHub Actions runs](https://github.com/Nanachi357/request-intake-workflow/actions/workflows/ci.yml) for the result on each commit tested.

```powershell
node scripts/ci.mjs
```

```powershell
node scripts/verify.mjs
node scripts/verify-reliability.mjs
node scripts/verify-boundaries.mjs
```

Run sequentially. W1–W3 check real intake/delivery, concurrent repeats, conflicts and invalid inputs. W4–W6 stop the real Gitea process, restart/kill n8n, drop a real successful response, and verify recovery and issue counts. The reliability suite takes several minutes and restores the normal stack. Evidence: [W1–W3](evidence/latest.json), [W4–W6](evidence/reliability.json), [classification / permissions](evidence/boundaries.json).

For a publication review, run the isolated clean-room check and credential scan:

```powershell
node scripts/verify-clean.mjs
node scripts/audit-secrets.mjs
```

The clean-room check copies only publication-candidate files, generates fresh credentials, uses its own project/volumes on **5614/5615**, runs W1–W6 plus contract/outage and interrupted-demo recovery checks, reruns setup, then removes only its own Docker resources. The current demo is preserved. [Validation summary and reports](docs/VALIDATION.md) · [Reproducible verification guide](docs/OPERATIONS.md#verify-a-clean-publication-candidate).

## How it works

```mermaid
flowchart LR
  P[Partner CLI] --> I[n8n intake]
  I -->|commit before 202| DB[(PostgreSQL journal)]
  DB -->|atomic claim| W[n8n delivery]
  W -->|direct POST| G[Gitea Issues]
  W -->|conditional result| DB
  O[Operator CLI] -->|verify issue through API| G
  O -->|attach or requeue with revision| DB
```

- [Intake workflow](workflows/intake.json): validate, normalize, deduplicate and expose authenticated status.
- [Delivery workflow](workflows/delivery.json): claim before POST; maximum three automatic attempts, delays 5/20 seconds only for confirmed pre-send failures. Timeout/reset/unknown 5xx → `needs_review`, without an automatic second POST.
- [Atomic database transitions](db/reliability.sql): current attempt UUID, 60-second stale threshold, series budgets, revisions and operator audit.
- [Operator CLI](scripts/operator.mjs): separate credentials; exact marker/repository verification; open **and closed** issue scan before manual requeue. Concurrent stale decisions fail.

Malformed JSON returns 400 from the workflow rather than n8n's parser. Text must be well-formed Unicode without NUL (PostgreSQL text cannot store NUL). The authoritative external marker is the final nonempty body line; marker-looking text inside partner details cannot identify another request.

HTTP timeout is 5 seconds; implicit HTTP retries are disabled. The W5 proxy is test-only. If an issue's absence remains uncertain, leave the request in review: PostgreSQL and Gitea do not share an idempotent transaction.

## Versions and local configuration

| Component | Pinned image |
| --- | --- |
| n8n | `n8nio/n8n:2.10.4` |
| Gitea | `gitea/gitea:1.25.2` |
| PostgreSQL | `postgres:16.11-alpine` |
| W5 fault injector only | `node:24.22.1-bookworm-slim` |

Setup generates `.env` and ignored `.local/` credentials. Generated secrets must remain 48 hexadecimal characters; setup rejects missing/invalid values before starting containers. No secrets are embedded in workflow exports or evidence. The stack has its own project/network/volumes; HTTP binds to loopback and PostgreSQL has no published port. Override ports through `.env`. [Full configuration, credentials and operator commands](docs/OPERATIONS.md).

To stop/resume: `docker compose stop`, then `docker compose up -d`.

## Reset only this demo stack

From this repository directory, the following deletes this demo's requests, issues and n8n metadata, including any optional owner account. Other Compose projects are unaffected. Captured evidence and screenshots remain historical files; their old issue URLs may no longer exist after reset.

```powershell
docker compose -p request-intake-workflow down --volumes
Remove-Item -LiteralPath .local/gitea-token,.local/operator-token,.local/credentials.json,.local/api-smoke.json,.local/demo-session.json -ErrorAction SilentlyContinue
node scripts/setup.mjs
```

Retain `.env` to reuse local passwords, or remove it before setup to generate new ones. Do not use a global Docker prune.

Scope: one partner, one repository, create-only integration. [Operator runbook](docs/OPERATIONS.md). An [optional HTML snapshot viewer](docs/evidence.html) is also available for local use; the Markdown walkthrough and source JSON are the installation-free proof.
