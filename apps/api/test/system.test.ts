import { createPrismaClient } from "@lomi/db";
import { createQueue } from "@lomi/queue";
import { testQueueName } from "@lomi/test-utils";
import { describe, expect, it } from "vitest";
import { buildServer } from "#src/server.js";
import { createTestApp, json, onCleanup } from "./helpers.js";

describe("GET /health", () => {
  it("is 200 when Postgres and Redis answer", async () => {
    const { app } = await createTestApp();
    const response = await app.inject({ url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(json(response)).toEqual({ status: "ok", postgres: "ok", redis: "ok" });
  });

  it("is 503 and names Redis when Redis is down", async () => {
    const { app } = await createTestApp({ redisUrl: "redis://127.0.0.1:1", config: { dependencyTimeoutMs: 300 } });
    const response = await app.inject({ url: "/health" });
    expect(response.statusCode).toBe(503);
    expect(json(response)).toEqual({ status: "down", postgres: "ok", redis: "down" });
  });
});

describe("errors", () => {
  it("returns 503 { error, message } when Postgres is unreachable", async () => {
    const deadPrisma = createPrismaClient("postgresql://lomi:lomi@127.0.0.1:1/lomi_test");
    const queue = createQueue("redis://127.0.0.1:1", testQueueName());
    const app = await buildServer({ prisma: deadPrisma, queue }, { logger: false });
    onCleanup(async () => {
      await app.close();
      await deadPrisma.$disconnect();
      queue.disconnect().catch(() => undefined);
    });

    for (const url of ["/documents", "/documents/doc-1", "/documents/doc-1/progress"]) {
      const response = await app.inject({ url });
      expect(response.statusCode, url).toBe(503);
      expect(json(response)).toEqual({ error: "service_unavailable", message: expect.any(String) });
    }
    const health = await app.inject({ url: "/health" });
    expect(json(health)).toMatchObject({ postgres: "down" });
  });

  it("returns { error, message } for an unknown route", async () => {
    const { app } = await createTestApp();
    const response = await app.inject({ url: "/nope" });
    expect(response.statusCode).toBe(404);
    expect(json(response)).toEqual({ error: "not_found", message: expect.any(String) });
  });

  it("returns 400 for a malformed JSON body", async () => {
    const { app } = await createTestApp();
    const response = await app.inject({
      method: "POST",
      url: "/values/x/review",
      headers: { "content-type": "application/json" },
      payload: "{not json",
    });
    expect(response.statusCode).toBe(400);
    expect(json(response)).toEqual({ error: "validation_error", message: expect.any(String) });
  });

  it("allows CORS for the configured web origin only", async () => {
    const { app } = await createTestApp({ config: { webOrigin: "http://web.test" } });
    const allowed = await app.inject({ url: "/health", headers: { origin: "http://web.test" } });
    expect(allowed.headers["access-control-allow-origin"]).toBe("http://web.test");
    const other = await app.inject({ url: "/health", headers: { origin: "http://evil.test" } });
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
