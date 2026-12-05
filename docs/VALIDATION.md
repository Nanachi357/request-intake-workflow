# Publication reading and validation

Verified on **5 December 2026**. This preparation changes the reading route and documentation; it does not change the implementation or rewrite historical demo evidence.

## Installation-free evidence route

The direct section to share is **[`docs/DEMO.md#lost-response-recovery`](DEMO.md#lost-response-recovery)**. Public URL: [Lost response recovery on GitHub](https://github.com/Nanachi357/request-intake-workflow/blob/main/docs/DEMO.md#lost-response-recovery).

The route covers **REQ-796330083555 / issue #13** throughout:

1. [Real Gitea screenshot](screenshots/02-gitea-existing-issue.jpg): issue exists with the matching external-ID footer.
2. [Before-recovery JSON](../evidence/demo/20261203T203443552Z/uncertain.json) and [journal visualization](screenshots/03-journal-needs-review.jpg): one forwarded POST, one 201 and one dropped response; `needs_review`, one attempt, no confirmed journal URL.
3. [Recovery JSON](../evidence/demo/20261203T203443552Z/recovered.json) and [journal visualization](screenshots/04-journal-recovered.jpg): verified operator attach, revision 2 → 3, `done`, the same issue and a matching issue count of one.

These are static repository files. They require no local services or author account. Original JSON retains its actual local addresses; the public story links to repository files instead of those addresses. The ordinary-success and manual-baseline examples are separate sections below the primary story.

All six original JPEGs were inspected at their full 1021 × 804 resolution. They show synthetic Gitea content and explicitly identified journal renderings, without credential forms or personal contact details. Local targets, case-sensitive filenames, Markdown heading anchors and image references were checked. The screenshot archive and its images retain their original SHA-256 values.

## Fresh acceptance run

Commands actually executed sequentially from the repository root:

```powershell
node scripts/verify-clean.mjs
node scripts/audit-secrets.mjs
```

Clean run **20261205T142352598Z**: **PASS**, all eight steps:

| Step | Result |
| --- | --- |
| Fresh setup, independent credentials and volumes | PASS |
| Real W1–W3 | PASS |
| Contract and journal-outage checks | PASS |
| Real W4–W6 | PASS |
| Classification, credentials and revision boundaries | PASS |
| Idempotent setup rerun | PASS |
| Delivery after the rerun | PASS |
| Demo interrupted after 202, then recovered | PASS |

[Full result and source hashes](../evidence/final-review/20261205T142352598Z/result.json) · [W5 and other reliability records](../evidence/final-review/20261205T142352598Z/reliability.json) · [Credential scan](../evidence/final-review/secrets.json).

This acceptance W5 used a **new** request (`REQ-796480690478`), not the screenshot request. It recorded `forwarded/successful/dropped = 1/1/1`, ECONNRESET, one attempt, one issue and successful audited attachment. Its test services on 5614/5615 have been removed; URLs in those records are historical. The main project's pre-existing containers and volumes were preserved, and its stopped state was retained.

The 28 implementation/configuration/fixture files still match the prior reviewed manifest. The fresh run also verified that executable sources did not change during acceptance. Documentation can be finalized afterward without changing tested runtime code.

## Publication set

[publication-check.json](../evidence/publication-check.json) lists the curated publication filenames and local reading checks. Files are enumerated with `git ls-files --cached --others --exclude-standard` before committing.

The set retains reproducible source scripts, SQL, fixtures, Compose files, n8n exports, the placeholder configuration example, README/runbook/walkthrough, screenshots, the optional local HTML viewer and source evidence. Internal handover notes, superseded review archives and repetitive raw setup logs are excluded from publication. Their local originals are retained privately; the latest structured acceptance records and screenshot-run evidence remain public.

`.env`, `.local/`, plaintext bootstrap credentials, local tokens and common operating-system temporary files remain outside this set. The credential scan checks known local values, selected credential patterns and reachable Git history. The exact public-file enumeration is recorded separately from the private local working files.

To verify the published reading route, open the direct walkthrough URL without signing in and follow its image and primary-JSON links. Local target/anchor checks and screenshot inspection are recorded separately from this public-access check.
