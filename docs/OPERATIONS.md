# Request intake workflow

Local service-request automation: partner → n8n intake → PostgreSQL journal → n8n delivery → Gitea issue. Synthetic data only. Includes durable intake, safe retries, uncertain-delivery quarantine and operator recovery. Actual acceptance evidence is saved under `evidence/`.

## Requirements

- Docker Desktop with Linux containers and Docker Compose v2.
- Node.js 22 or newer. No npm dependencies.
- Free localhost ports 5611 (n8n) and 5612 (Gitea).
- First setup downloads pinned public images: `n8nio/n8n:2.10.4`, `gitea/gitea:1.25.2`, `postgres:16.11-alpine`.

## Start

From the repository root:

```powershell
node scripts/setup.mjs
node scripts/client.mjs submit
node scripts/client.mjs status REQ-1042
```

Wait a few seconds for `done`, then repeat `submit`: it returns 200 and the same issue URL. The CLI reads the ignored local partner key; it never prints it. Requests are persisted as JSON files so a retry reuses the same request ID. The setup script is rerunnable, imports both workflows, attaches credentials and publishes them. No n8n UI clicks are required for API processing. Optional editor access: open http://localhost:5611 and complete the owner-account form once; this account is independent of the partner key and Gitea account.

The setup also creates and closes one separately marked `[API-SMOKE]` issue to verify the direct Gitea Issues API before workflow delivery. It does not count as a partner request.

## Verify against real services

```powershell
node scripts/verify.mjs
```

Uses a fresh persisted request ID per run, checks intake/delivery, ten simultaneous first requests, ten simultaneous normalized repeats, conflict, invalid key, empty subject, journal row count and real issue content/count. It also verifies that an empty queue creates no issues. Sanitized results are written to `evidence/latest.json`. `--canonical` uses REQ-1042 and requires that ID not to have been submitted yet. See [validation evidence](VALIDATION.md).

Run reliability acceptance W4–W6 on this demo stack:

```powershell
node scripts/verify-reliability.mjs
node scripts/verify-boundaries.mjs
```

Allow several minutes. This stops the real Gitea web process, restarts/kills this stack's n8n, forwards one real POST through a response-dropping proxy, and verifies journal history and real issue counts. It restores direct delivery, default timing and the normal Gitea container in `finally`. Run verification scripts sequentially. `verify-boundaries.mjs` additionally checks classification boundaries, operator privileges and restored default configuration. Results: `evidence/reliability.json`, `evidence/boundaries.json`. For interrupted demos see [recovery instructions](DEMO.md#if-a-live-demo-is-interrupted).

The test-only `compose.faults.yaml` replaces Gitea's supervisor finish hook so stopping its web process keeps its network endpoint alive. This produces a real `ECONNREFUSED`. Stopping the stock entire container can produce a timeout instead, which must remain uncertain. The `fault-proxy` profile uses `node:24.22.1-bookworm-slim` and has no published port. Normal delivery calls Gitea directly; the proxy is enabled only for W5.

## Verify a clean publication candidate

From the repository root, run these commands sequentially:

```powershell
node scripts/verify-clean.mjs
node scripts/audit-secrets.mjs
```

The first command uses fresh credentials, a separate project/network/volumes and ports 5614/5615, runs W1–W6 plus contract and interrupted-demo checks, then removes its own Docker resources. It preserves the main demo, including when that demo is stopped. [Latest clean-room result](../evidence/final-review/latest.json) · [Credential scan](../evidence/final-review/secrets.json). The [installation-free walkthrough](DEMO.md#lost-response-recovery) uses its separate, immutable screenshot archive; new acceptance IDs do not replace those records.

## API contract

Review hardening: malformed JSON returns 400, authentication is checked first, request IDs cannot end in a newline, and text with NUL or unpaired Unicode surrogates returns 400 rather than a misleading journal-outage response. The intake webhook reads binary/raw input and parses JSON inside its validation node so these responses remain under workflow control.

For pinned n8n 2.10.4, `N8N_DEFAULT_BINARY_DATA_MODE=default` keeps these small JSON bodies inline in execution memory. This avoids the filesystem manager's shared temporary-directory lifecycle under concurrent webhooks; the webhook remains in binary-input mode and still parses JSON inside validation. Do not substitute `rawBody`, which changes malformed-JSON/authentication responses before workflow validation. Review this version-specific storage setting when upgrading n8n; inline bodies consume memory rather than shared temporary binary files.

Reproduce the body-race comparison on separate fresh isolated stacks (free ports 5614/5615, run sequentially):

```powershell
node scripts/verify-body-races.mjs --baseline-filesystem
node scripts/verify-body-races.mjs
```

Each command runs two fresh series, each with three setups and four cases per setup. Every performed case uses ten simultaneous normalized repeats and ten simultaneous first-intake requests with fresh IDs; failed cases stay failed and are not resubmitted. The baseline changes storage only in its disposable copy and may exit nonzero. Reports, all captured outcomes, journal/issue verification, filtered body markers and private logs are under `.local/body-races/<attempt>/`. This command never starts the main demo. During coordinated local work, take the shared Docker lock around the whole command and its cleanup.

`POST /webhook/service-requests`, `X-Partner-Key`, `Content-Type: application/json`. See `fixtures/request.json` and `fixtures/expected-responses.json`. Only the four documented fields are allowed; subject/details are trimmed before storage/comparison. A first request returns 202 only after the database node finishes its committed transaction. An identical repeat returns 200, changed content with the same ID returns 409. Invalid key/body return 401/400. Database errors return 503.

`GET /webhook/request-status?request_id=REQ-1042` uses the same header. Returns 200 with `request_id`, `state`, `issue_url`, or 404 for an unknown ID.

## Credentials and isolation

`setup.mjs` generates `.env` and `.local/credentials.json` (ignored by Git). Keep both private. Workflow exports contain credential IDs and names only:

| Name | Purpose |
| --- | --- |
| Journal PostgreSQL | Dedicated `journal` database and account |
| Gitea demo issue token | `write:issue` token for an account owning only the demo repository |
| PARTNER_KEY | Shared partner secret, passed through the container environment |
| OPERATOR_DB_PASSWORD | Separate `intake_operator` database login; only snapshot/decision functions are granted |
| .local/operator-token | Separate `read:issue` token for operator-side API verification |

n8n metadata and Gitea use separate PostgreSQL databases/accounts. No database port is published. HTTP services bind to loopback only. Execution payload saving is disabled to avoid persisting partner headers. Owner UI credentials, Gitea login, and partner access are independent. The local Gitea login is `demo`; its generated password is `GITEA_ADMIN_PASSWORD` in `.env` (the account is not an administrator).

Set `N8N_PORT` / `GITEA_PORT` in `.env` before setup to override host ports. Compose uses its own project, default network and named volumes. These images are pinned reproducible versions, not a claim to be the newest releases.

## Delivery and operator recovery

- `workflows/intake.json`: POST/status webhooks, validation, parameterized SQL, HTTP response. `db/schema.sql` resolves concurrent insert conflicts using a primary key and normalized content comparison.
- `workflows/delivery.json`: two-second schedule, stale-claim quarantine, atomic `FOR UPDATE SKIP LOCKED` claim, direct Gitea POST, conditional result commit using the attempt UUID. The HTTP node has a five-second timeout and no implicit retries.
- `db/reliability.sql`: append-only attempt identities/history, atomic claim/finish/quarantine functions, series budgets, request revisions and operator audit. Setup applies this idempotent migration to existing data as well as fresh stacks.
- Confirmed `ECONNREFUSED`, `ENOTFOUND` and `EAI_AGAIN` transport failures can be retried: at most three attempts per series, delays 5 and 20 seconds. The actual error object is classified; arbitrary text is never treated as proof of safety. A timeout, response reset, unknown error or 5xx is uncertain and goes to `needs_review` with no automatic second POST. Configuration/auth rejection also requires review.
- A stale `sending` claim is quarantined after 60 seconds. Every POST has a current-attempt lease check; a resumed old test pause cannot deliver a newer series. Finish updates are conditional on the sending state and attempt UUID.
- This local demonstration has one partner and repository. Do not expose it to the Internet without deployment hardening.

List review items or inspect one request (including attempts, revision and decision audit):

```powershell
node scripts/operator.mjs list
node scripts/operator.mjs show REQ-1042
```

For a request in `needs_review`, replace the example ID, issue number and revision with the observed values:

```powershell
node scripts/operator.mjs attach REQ-5001 --issue 42 --revision 2 --reason "Verified external marker and target repository"
node scripts/operator.mjs requeue REQ-5002 --revision 6 --reason "Verified absence in open and closed issues; target restored" --confirmed-absent
```

`attach` fetches the issue through the known repository API and checks its exact external-marker footer and URL. The footer is the final nonempty body line, as appended by the workflow; marker-looking text within partner details is not authoritative. Closed issues can be attached too. `requeue` requires a human absence confirmation and scans **all pages of open and closed issues**; an existing marker or failed/incomplete scan blocks requeue. It opens a new three-attempt series and preserves old history. Both commands require a nonempty reason and update only the expected current revision in `needs_review`. Concurrent or stale decisions are rejected. All decisions are audited under the independent operator database login.

Residual risk: a person can overlook an issue whose marker was manually altered, or an issue can appear/change after the API scan. Gitea does not provide an idempotency key or a transaction shared with this journal. If absence is uncertain, leave the request in review; do not requeue.

Optional environment settings (defaults shown): `RETRY_DELAY_1=5`, `RETRY_DELAY_2=20`, `STALE_SECONDS=60`, `CLAIM_PAUSE_SECONDS=0`. The claim pause is a test-only Wait node; the suite uses 30 seconds with an 8-second stale threshold for W6. `DELIVERY_URL` defaults to `http://gitea:3000/api/v1/repos/demo/service-requests/issues`. Recreate n8n after changing environment settings. Keep normal claim pause at zero.

Rebuild exports after changing the generator, then rerun setup:

```powershell
node scripts/build-workflows.mjs
node scripts/verify-workflow-exports.mjs
node scripts/setup.mjs
```

Stop/resume without deleting data:

```powershell
docker compose stop
docker compose up -d
```

To reset **only this entire demo stack**, run `docker compose down --volumes` from this directory, then remove `.local` (including the old token) and rerun setup. This deletes demo requests, issues and n8n metadata. Do not use a global Docker prune. `.env` can be retained for a reset or removed to generate new secrets.

## Official references

- [n8n Server CLI](https://docs.n8n.io/hosting/cli-commands/)
- [n8n PostgreSQL node](https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.postgres/)
- [Gitea Docker installation](https://docs.gitea.com/installation/install-with-docker/)
