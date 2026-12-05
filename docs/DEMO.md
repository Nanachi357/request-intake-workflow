# Request intake: evidence and interview demo

**[Start here: lost response recovery](#lost-response-recovery).** This Markdown page and its linked images/JSON can be read on GitHub without Docker, a local server or an author account. The screenshots were captured on **3 December 2026**; their Gitea UI follows the browser's Ukrainian locale. They are historical evidence, not live service links.

## Lost response recovery

**One request: `REQ-796330083555`. One issue: #13.** The synthetic request asks to replace a label printer. Gitea created the issue, but n8n lost the response. A blind retry could have created another issue. Instead, the workflow stopped for review; an operator verified and attached the existing issue, with an audited decision and **one matching issue before and after recovery**.

Source archive: [`20261203T203443552Z`](../evidence/demo/20261203T203443552Z/session.json). This is the screenshot run, separate from clean-room acceptance runs.

### 1. Gitea created the issue

The partner first received **202 / queued** after the request was committed. A separate delivery workflow sent a POST to Gitea through a test-only fault proxy. The proxy forwarded **one** POST, read Gitea's **201** response, then dropped the connection before n8n received the result. Its counters were `forwarded=1`, `successful=1`, `dropped=1`.

**Actual Gitea UI screenshot:** issue #13 exists, with the correct printer description and the final nonempty body line `External-Request-ID: REQ-796330083555`.

![Actual Gitea UI: issue 13 exists for REQ-796330083555](screenshots/02-gitea-existing-issue.jpg)

[Open the issue screenshot at full size](screenshots/02-gitea-existing-issue.jpg) · [Source JSON: request, 202, issue body and proxy counters](../evidence/demo/20261203T203443552Z/uncertain.json)

### 2. n8n lost the response and stopped

At the same time, the PostgreSQL journal had no confirmed issue URL. It recorded the connection reset and stopped after **one attempt**, rather than sending a second POST:

```json
{
  "request_id": "REQ-796330083555",
  "state": "needs_review",
  "attempts": 1,
  "revision": 2,
  "issue_url": null,
  "last_reason": "Transport result uncertain (ECONNRESET); inspect Gitea before retry"
}
```

**Captured-journal visualization:** the following is a rendering of the actual recorded JSON, not a live operator console or an n8n editor screenshot.

![Recorded journal before recovery: needs_review and one attempt](screenshots/03-journal-needs-review.jpg)

[Open the before-recovery image at full size](screenshots/03-journal-needs-review.jpg) · [Primary before-recovery JSON](../evidence/demo/20261203T203443552Z/uncertain.json)

### 3. The operator confirmed the existing issue

The operator CLI fetched issue #13 through the configured repository's API, verified its external marker and attached it using **revision 2**. The journal became **done / revision 3**, pointing to that same issue. Delivery attempts remained **one**; recovery did not send another creation POST.

```json
{
  "request_id": "REQ-796330083555",
  "state": "done",
  "revision": 3,
  "attempts": 1,
  "issue_number": 13
}
```

The decision audit records `decision: attach`, `actor: intake_operator`, `old_revision: 2`, `new_revision: 3`, and the reason:

> Portfolio demo: verified exact external marker and target repository; attach existing issue

**Captured-journal visualization after the decision:**

![Recorded journal after recovery: done, same issue 13 and operator audit](screenshots/04-journal-recovered.jpg)

[Open the recovered image at full size](screenshots/04-journal-recovered.jpg) · [Primary recovery JSON: before, decision, after and issue_count=1](../evidence/demo/20261203T203443552Z/recovered.json) · [Timestamped transcript](../evidence/demo/20261203T203443552Z/transcript.jsonl)

| Same request, same issue | Before the decision | After the decision |
| --- | --- | --- |
| Journal state | `needs_review` | `done` |
| Revision | 2 | 3 |
| Delivery attempts | 1 | 1 |
| Journal issue URL | null | Points to issue #13 |
| Independently verified matching issues | 1 | 1 |
| Operator audit | No decision yet | Verified `attach`, reason and actor recorded |

### Why the workflow did not retry

A **confirmed failure before sending** can be retried automatically, with a three-attempt budget and delays of 5/20 seconds. A lost response is different: Gitea may already have committed the issue, while PostgreSQL has no confirmation. The two systems do not share a transaction. Repeating the POST blindly can create a duplicate.

This evidence demonstrates a concrete recovery without a duplicate. It does not promise exactly-once creation across both systems. If the operator cannot establish the result, the request stays in `needs_review`; manual requeue requires an absence check covering open **and closed** issues.

## Live interview order

From the repository root, run these phases **in sequence**, stopping to inspect the evidence between uncertain and recover. Use the **new IDs and URLs printed by this run**, rather than the archived ID/issue #13 above.

```powershell
node scripts/setup.mjs
node scripts/demo.mjs success
node scripts/demo.mjs uncertain
node scripts/operator.mjs list
```

1. After `success`, show 202, the identical repeat's 200, the same issue URL and an issue count of one. This is a separate request from the failure scenario.
2. After `uncertain`, select its request ID from the output or `operator.mjs list`. Inspect it with `node scripts/operator.mjs show REQ-<current-id>` (replace the placeholder). Expect `needs_review`, `attempts=1`, `issue_url=null`, and an ECONNRESET reason.
3. Open the **current** Gitea issue URL printed by the uncertain phase. Compare its final external-ID marker with that current request ID, and confirm there is only one matching issue. Explain why a successful creation can coexist with an uncertain journal.
4. Only then run the recovery phase:

```powershell
node scripts/demo.mjs recover
```

5. Show `done`, the same issue URL, the revision change and the recorded operator reason. Reopen `node scripts/operator.mjs show REQ-<current-id>` and verify that delivery attempts and matching issue count remain one.

`demo.mjs recover` performs an **operator decision through the CLI**, verifying and attaching the existing issue. It is not an automatic background retry. Each run has its own evidence directory; it does not overwrite this screenshot archive. Do not run acceptance scripts concurrently with the live demo. A roughly three-minute narration is a suggested presentation order, not a measured usability result.

Local endpoints for a running live demo: [n8n](http://localhost:5611) and [Gitea](http://localhost:5612/demo/service-requests). [Operator commands and recovery rules](OPERATIONS.md#delivery-and-operator-recovery).

## Ordinary successful delivery

This separate example uses **REQ-796330083554 / issue #12**. The partner received 202 after commit; the worker created one issue, and an identical repeat returned 200 with the same URL. The captured command took 0.97 seconds on a warmed local stack, a single observation rather than a benchmark.

![Actual Gitea UI: ordinary successful delivery for the separate request](screenshots/01-gitea-success.jpg)

![Captured partner responses and successful journal for the separate request](screenshots/05-journal-success.jpg)

[Successful-delivery source JSON](../evidence/demo/20261203T203443552Z/success.json).

## Manual baseline

The coordinator opened New issue, entered a title, entered a body including priority/details, and submitted it: **four observed UI operations**, excluding login and initial repository navigation. The baseline was replayed in the actual browser UI and created a separate issue #14; it is not a webhook request or a human time study.

![Actual Gitea UI: separate manual baseline issue](screenshots/00-manual-baseline.jpg)

[Timestamped baseline action log](../evidence/demo/manual-baseline.json).

| Scope | Manual baseline | Automated success |
| --- | --- | --- |
| Partner submission | 1 operation | 1 operation |
| Coordinator issue creation | 4 observed UI operations | 0 operations |
| Failure review and decision | Outside this success comparison | Still requires operator inspection and decision |

No production time saving or organization-wide efficiency percentage is claimed.

## Optional local evidence viewer

The [HTML snapshot document](evidence.html) is a convenience for local viewing. The primary proof above is Markdown, images and source JSON, so no HTML server is needed to review it on GitHub. To preview locally from the repository root:

```powershell
node scripts/preview-docs.mjs
```

Open [localhost:5613](http://localhost:5613); stop with Ctrl+C. To render the latest local demo's snapshots, use `node scripts/render-demo.mjs`. This does not replace the archived screenshot run's JSON.

## If a live demo is interrupted

From a new shell at the repository root, restore the normal containers without deleting data:

```powershell
docker compose up -d --no-deps --force-recreate gitea n8n
docker compose --profile faults stop fault-proxy
node scripts/operator.mjs list
```

The demo persists its uncertain request ID before any possible POST. Inspect the current request and existing issues; use `demo.mjs recover` only when it is in `needs_review` and exactly one issue exists. It can discover the issue even if interruption prevented saving its number. Never blindly requeue an uncertain request. [Full operator runbook](OPERATIONS.md).
