import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import { errorResponseSchema } from "@lomi/core";
import Fastify, { type FastifyInstance } from "fastify";
import { DEFAULT_CONFIG, MAX_PDF_BYTES, type ApiConfig, type ApiDeps } from "#src/deps.js";
import { mapError } from "#src/errors.js";
import { registerDocumentRoutes } from "#src/routes/documents.js";
import { registerHealthRoutes } from "#src/routes/health.js";
import { registerUploadRoutes } from "#src/routes/uploads.js";
import { registerValueRoutes } from "#src/routes/values.js";

/**
 * Builds the Fastify app without listening, so tests can call it with `inject`. Every error
 * leaves as `{ error, message }`, whether a route threw it, a zod schema rejected the request,
 * or Fastify or the multipart plugin did.
 */
export async function buildServer(deps: ApiDeps, overrides: Partial<ApiConfig> = {}): Promise<FastifyInstance> {
  const config: ApiConfig = { ...DEFAULT_CONFIG, ...overrides };
  const ctx = { ...deps, config };
  const app = Fastify({ logger: config.logger });

  // A BullMQ queue emits "error" while Redis is unreachable, and an unhandled "error" event
  // would take the process down. The API keeps serving: uploads still land in Postgres.
  deps.queue.on("error", (error) => app.log.error({ err: error }, "redis error"));

  // An array makes the plugin echo the origin only when it matches; a plain string would send it always.
  await app.register(cors, { origin: [config.webOrigin] });
  await app.register(multipart, { limits: { fileSize: MAX_PDF_BYTES, files: 2, fields: 10 } });

  app.setErrorHandler((error, request, reply) => {
    const { statusCode, body, unexpected } = mapError(error);
    if (unexpected) request.log.error({ err: error }, "request failed");
    return reply.status(statusCode).send(errorResponseSchema.parse(body));
  });
  app.setNotFoundHandler((request, reply) => {
    const body = { error: "not_found", message: `Route ${request.method} ${request.url} does not exist.` };
    return reply.status(404).send(errorResponseSchema.parse(body));
  });

  registerHealthRoutes(app, ctx);
  registerUploadRoutes(app, ctx);
  registerDocumentRoutes(app, ctx);
  registerValueRoutes(app, ctx);
  return app;
}
