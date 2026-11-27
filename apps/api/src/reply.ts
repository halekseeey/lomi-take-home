import type { FastifyReply } from "fastify";
import type { z } from "zod";

/**
 * Sends `body` after parsing it with the response schema, so a route can never return a shape
 * the shared DTOs (and the web app that reads them) do not describe.
 */
export function sendJson<S extends z.ZodType>(
  reply: FastifyReply,
  schema: S,
  body: z.input<S>,
  statusCode = 200,
): FastifyReply {
  return reply.status(statusCode).send(schema.parse(body));
}
