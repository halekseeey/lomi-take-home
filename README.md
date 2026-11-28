# Lomi take-home

PDFs go in. A worker parses each PDF, asks an LLM for the expected fields with a quote for each value, and checks every quote against the document text. A reviewer approves or corrects each value. When a new version of a document arrives, reviews of values that did not change are carried over.

## 1. How to run it and what to click first

### Requirements

- Docker Desktop
- An Anthropic API key

```sh
cp .env.example .env
# set ANTHROPIC_API_KEY in .env
docker compose up --build
```

The worker checks its LLM settings at boot. If `ANTHROPIC_API_KEY` is empty, it exits with an error and Docker keeps restarting it.

### What starts

| Service | What it does | URL |
| --- | --- | --- |
| `postgres` | Database (`lomi` for the app, `lomi_test` for tests) | `localhost:5432` |
| `redis` | Job queue (BullMQ) | `localhost:6379` |
| `migrate` | Runs once at startup: migrations and seed of the 3 sample documents, then exits | |
| `api` | HTTP API (Fastify) | http://localhost:3000 |
| `worker` | Processes extraction jobs | |
| `web` | Review UI, a client-side React app | http://localhost:8080 |

`api` and `worker` wait for `migrate` to finish. The seed only adds the documents as `queued` rows in Postgres and puts nothing into Redis. The worker's reconciler finds them on start and extracts them, the same way it recovers the queue after a Redis flush.

### What to click first

1. Open http://localhost:8080. The list shows the 3 seeded documents: an invoice, a lease excerpt and a market report excerpt. A row shows "Queued" or "Extracting · attempt 1" until its version is extracted, then what still needs review.
2. Open the invoice. Each of its 5 values has a quote. Click a quote ("Show in document") to see it highlighted in the parsed text. Approve every value, or correct one and add a note.
3. Click "Upload new version" and pick `fixtures/documents/invoice-001.v2.pdf`. While v2 is queued and extracting, the page keeps showing v1 with a banner. When v2 is extracted, the page switches to it.
4. On v2, exactly 2 values need review again: `due_date` and `total_amount`. Each shows "changed since v1" with the old value and its review. The other 3 show "Carried over from v1". A v1 value you left unreviewed shows up on v2 as pending with "Same as v1".
5. Open the market report. `median_household_income` is not in the document, so it is a gap with a reason. "Confirm missing" approves the gap and "Enter value" corrects it.

### Start from scratch

```sh
docker compose down -v && docker compose up
```

### Local development

```sh
docker compose down                       # stop the full stack if it runs, it uses the same ports
pnpm install                              # install dependencies for all packages
pnpm turbo build                          # build the shared packages, the apps import them from dist
docker compose up -d postgres redis       # start only the database and the queue
pnpm --filter @lomi/db db:migrate:deploy  # create the tables
pnpm --filter @lomi/db db:seed            # add the 3 sample documents as queued v1
pnpm --filter @lomi/worker dev            # terminal 1: worker, extracts the queued documents
pnpm --filter @lomi/api dev               # terminal 2: API on http://localhost:3000
pnpm --filter @lomi/web dev               # terminal 3: UI on http://localhost:5173
```

### Run the tests

```sh
docker compose up -d postgres redis   # integration tests need them
pnpm turbo typecheck lint test        # unit and integration tests
pnpm test:e2e                         # failure tests on a full Docker stack, a few minutes
```

Unit tests cover the quote checks and carry-over on the real document text. Integration tests cover the worker and every API endpoint against Postgres and Redis, with a fake LLM. Integration tests use a separate database, `lomi_test`; if it is missing, run `docker compose down -v` once.

## 2. How the monorepo is laid out and why

pnpm workspaces and Turborepo, TypeScript, Node 24. Apps run processes and do IO. Packages hold the logic the apps share.

| Path | What it is |
| --- | --- |
| `apps/api` | HTTP API (Fastify) |
| `apps/worker` | Background worker: takes jobs from the queue and runs the extraction for each version |
| `apps/web` | Review UI (React) |
| `packages/core` | The rules: checking LLM values against the document, carry-over between versions, shared API types. No IO |
| `packages/db` | Prisma schema, migrations and seed |
| `packages/extraction` | PDF text parsing and the LLM client, used by the worker |
| `packages/queue` | The job queue definition shared by api and worker |
| `packages/test-utils` | Test helpers, dev only |
| `packages/tsconfig`, `packages/eslint-config` | Shared configs |
| `e2e` | End-to-end failure tests against the Docker stack |
| `fixtures` | Sample documents from the assignment |

Why this split:
- Apps are what runs and becomes a Docker image. Packages are shared code the apps import.
- The API and the worker are separate processes, so the worker can crash, restart or scale on its own without affecting the API.
- `core` holds the rules used by the API, the worker and the UI, with no database or network, so they are tested in milliseconds.
- `extraction` hides the LLM provider behind one interface, so it can be swapped and replaced by a fake in tests. The API does not depend on the LLM SDK.
- `queue` defines the job once, so the API and the worker cannot disagree on it.
- `db` gives everyone one schema and one set of migrations.

### Turbo pipeline

| Task | What it does | Cached |
| --- | --- | --- |
| `build` | Generates the Prisma client, then compiles each package to `dist` | yes |
| `lint` | ESLint, including the package boundary rules | yes |
| `typecheck` | `tsc --noEmit` | yes |
| `test` | Unit and integration tests | yes, except tests that use the database |
| `test:e2e` | Failure tests against a full Docker stack, a few minutes | no |


## 3. Schema and why

Five tables. The full schema is in `packages/db/prisma/schema.prisma`.

```mermaid
flowchart TD
  D["Document"] --> V["DocumentVersion<br/>v1, v2, …"]
  V --> A["ExtractionAttempt<br/>one per run"]
  V --> E["ExtractedValue<br/>one per field"]
  E --> R["Review<br/>append-only history"]
```

| Table | Key fields |
| --- | --- |
| `Document` | id, type (invoice, lease, market_report), title |
| `DocumentVersion` | version number, PDF bytes, parsed text, status (queued, extracting, extracted, failed), attempts, lease (until when a worker holds it) |
| `ExtractedValue` | field, value (null for a gap), evidence quote, gap reason, carry state, review state. One row per field per version |
| `Review` | action (approve, correct), corrected value, note, carried from review |
| `ExtractionAttempt` | attempt number, model, prompt, raw LLM response, outcome, error |

A document's status is the status of its latest version.

- **Corrections live beside the value.** The value is what the LLM returned and never changes. A correction is stored in the review. The value shown is the latest correction, or the LLM value when there is none. So the history shows what the model said and what the reviewer changed.
- **Reviews are append-only.** A new review is a new row, never an edit. When a review is carried over to a new version, it is copied and points to the original.
- **Each version keeps its own parsed text.** Quotes of v1 can still be checked and shown after v2 exists.
- **Attempt numbers are never reused.** A manual retry continues the count (4, 5, 6), so every attempt keeps its own row.

## 4. How extraction is coordinated

Postgres is the source of truth and Redis only delivers jobs. A job carries just the version id, so losing Redis loses nothing.

```mermaid
flowchart TD
  A["API saves the version as queued"] --> B["API adds a job to Redis: versionId"]
  B --> C["Worker takes the job"]
  C --> D["Worker claims the version: extracting, attempt +1, 60 s lease"]
  D --> E["Worker sends the document text to the LLM"]
  E --> F["Worker checks the values and saves them: extracted"]
  R["Reconciler, every 15 s: finds queued or abandoned versions in Postgres"] -. "adds the job again" .-> C
```

- **Claim.** One conditional update in Postgres. It fails if the version is already taken, done, or waiting for an earlier version of the same document, so a duplicate job does nothing.
- **Lease.** The worker extends it every 20 s. If the worker dies, the lease runs out and the version can be taken again.
- **Save.** Values and status are saved in one transaction, and only if the attempt number is still the worker's own.
- **Reconciler.** On start and every 15 s it re-adds jobs for queued and abandoned versions, and marks a version `failed` after 3 attempts.

### What happens when things break

| Event | Result |
| --- | --- |
| Worker killed mid-extraction | The lease runs out, the reconciler re-adds the job, attempt 2 finishes |
| `docker compose restart` | The worker finishes current jobs first; on start the reconciler re-adds queued versions |
| `FLUSHALL` on Redis | The reconciler rebuilds the queue from Postgres |
| The same job runs twice | The second claim fails; one value per field per version is enforced by the database |
| A slow worker wakes up after another took over | Its save is rejected |
| LLM error or timeout | Retried after 5 s and 20 s, then `failed` with the error and a Retry button |
| New version while the previous one is extracting | Waits as `queued`, then runs and is compared with the previous one |

### Checking LLM values

1. The worker gets the text out of the PDF with the unpdf library.
2. The worker sends this text to the LLM with a list of fields to find. For each field the LLM returns the value and the exact sentence it took it from (the quote).
3. The worker checks every answer. The quote must really be in the document text, and the value must match the quote.
4. If a check fails, or the LLM says the field is not in the document, the field is saved as a **gap** with the reason. A value that cannot be proven by the document is never saved.

### Carry-over between versions

When a new version is uploaded, each field is compared with the previous version. If the value is the same and its old quote is still in the new document, the field keeps its review. Otherwise it goes back for review, and the reviewer sees the old value next to the new one.

Known limit: if the old sentence stays in the document but another sentence changes its meaning, the field still keeps its review.

## 5. Open decisions

The brief left these choices open. What I picked and why:

| Question in the brief | Choice | Why |
| --- | --- | --- |
| Does a correction replace the value or live beside it? | Beside it. The LLM value stays, the correction is stored in the review | The history shows what the model said and what the reviewer changed |
| What happens when a new version arrives while the previous one is extracting? | It waits in the queue, then runs and is compared with the previous one | Every version gets extracted and kept. Rejecting would make the client retry; replacing would need to cancel a running job |
| What does "unchanged" mean between versions? | Same value, and the old quote is still in the new text | Works even when lines are added and when the LLM quotes a bit differently |
| Store the parsed text or parse again? | Store it once per version | Old quotes stay checkable after a new version, and a retry sees the same text |
| Should the UI poll, stream or refresh? | Poll every 2 s while something is processing, every 15 s otherwise | Simple and keeps working through every restart; streaming would need a connection that survives restarts |

## 6. What I cut and what I'd do next

Cut:

- No live deploy. The project runs locally with docker compose.

Next:

- **Discard a version uploaded by mistake.** Today a wrong upload becomes the base for the next version, so carry-over compares against it. A discarded version would stay in the history, and the next upload would be compared with the version before it.
- **Ask the LLM again for missing quotes.** Today a field whose quote is not found stays a gap until a reviewer fills it. The worker could ask once more for only those fields and check the answer the same way.
- **Detect the document type from the content.** Today the uploader picks the type, so a wrong pick extracts the wrong fields. The app could suggest the type from the text and ask the uploader to confirm.
- **Warn about duplicate documents.** Uploading the same file as a new document creates a second document. The app could match the file hash and offer to open the existing document or add it as a new version instead.

## 7. What I'd change at 10,000 documents

- **Move PDFs out of Postgres** into object storage (S3 or GCS) and keep only the file key in the database. The parsed text can stay.
- **Paginate the document list.** Today it loads every document at once. Add pages, filters ("needs review", "failed") and a "next document to review" button.
- **Poll less.** Today the list reloads everything every 2 s while anything is processing, and with steady uploads something always is. Poll only the visible page, or push updates from the server.
- **Lighter reconciler.** Today it re-adds every queued version every 15 s. With thousands in the queue it should work in batches.
- **More workers and an LLM rate limit.** The claim and lease already let many workers run safely. Add worker instances, and limit calls to the LLM API, because its limits will be hit before the database's.
- **Monitoring.** Queue size, failed attempts, expired leases and LLM response time. The attempt rows already store the data for each run.
