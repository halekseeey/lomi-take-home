# Lomi take-home: PDF extraction with human review

PDFs go in, an LLM extracts the expected fields with a quote for each value, and a reviewer approves or corrects every value. When a new version of a document arrives, reviews whose evidence did not change are carried over.

Design, schema and decisions are in [docs/PLAN.md](docs/PLAN.md).

## Run it

You need Docker Desktop and an Anthropic API key.

```sh
cp .env.example .env
# put your key into ANTHROPIC_API_KEY in .env
docker compose up --build
```

This starts Postgres, Redis, a one-shot `migrate` service (migrations and seed), the API, the worker and the web app. The seed adds version 1 of the three sample documents, and the worker extracts them right away.

`DELETE /documents/:id` (the Delete button in the UI) removes a document with all its versions, values, reviews and attempts. It answers 409 while a version is queued or extracting. The files in `fixtures/` are never modified, so a deleted sample document comes back as a fresh queued v1 the next time you run `docker compose up` (the seed recreates missing documents).

| Service | URL |
| --- | --- |
| Web | http://localhost:8080 |
| API | http://localhost:3000 (also at http://localhost:8080/api) |

Images build one at a time by default (`COMPOSE_PARALLEL_LIMIT=1` in `.env`), because parallel builds can run out of memory when Docker has less than about 8 GB. Raise it if your Docker has more.

## Try the main flow with curl

```sh
# all documents with status and review progress
curl -s localhost:3000/documents

# approve every value of the invoice (version 1)
for id in $(curl -s localhost:3000/documents/doc-invoice-001 | python3 -c "import sys,json; print(' '.join(v['id'] for v in json.load(sys.stdin)['values']))"); do
  curl -s -X POST localhost:3000/values/$id/review -H 'content-type: application/json' -d '{"action":"approve"}' > /dev/null
done

# upload the revised invoice as version 2
curl -s -F file=@fixtures/documents/invoice-001.v2.pdf localhost:3000/documents/doc-invoice-001/versions

# after a few seconds: 2 values to review again, 3 carried over
curl -s localhost:3000/documents/doc-invoice-001/progress
```

## Local development

```sh
pnpm install
docker compose up -d postgres redis
pnpm --filter @lomi/db db:migrate:deploy
pnpm --filter @lomi/db db:seed
pnpm --filter @lomi/worker dev   # terminal 1
pnpm --filter @lomi/api dev      # terminal 2
pnpm --filter @lomi/web dev      # terminal 3
```

Build, lint, typecheck and test the whole repo through Turborepo:

```sh
pnpm turbo build lint typecheck test
```

Integration tests run against the Postgres and Redis from docker compose (database `lomi_test`) and use a fake LLM, so they make no API calls.
## End-to-end checks

```sh
pnpm test:e2e
```

This needs Docker and no Anthropic key. It starts its own compose project, `lomi-e2e` (`docker-compose.yml` plus `e2e/docker-compose.e2e.yml`), with the API on port 13000 and the web app on 18080, and no host ports for Postgres and Redis, so it does not collide with a running dev stack. The worker uses `LLM_PROVIDER=fake`, which answers every field with a gap after a fixed 10 second delay, so there is time to break things mid-extraction. The stack is built from scratch and removed with its volumes when the run ends. It prints a progress line for every phase and wait, and the worker logs when a test fails. It is not part of `pnpm turbo test`, and a run takes a few minutes.

It covers:

- An upload returns in under 1 second with status `queued`.
- A worker killed mid-extraction and started again: the version ends `extracted` with `attempts = 2`.
- Two versions of one document uploaded back to back (one extracting, one queued), then `FLUSHALL`, a killed worker and `docker compose restart`: the queue is rebuilt from Postgres. Both versions end `extracted` (the first with `attempts = 2`, the second with 1) and nothing stays `queued` or `extracting`.
- The same file uploaded twice returns the same version.
- No `(versionId, field)` pair appears twice in `ExtractedValue`.
- Retry: a worker with an invalid Anthropic key fails a version after 3 attempts; with the fake worker back, `POST /documents/:id/retry` ends in `extracted` as attempt 4.
