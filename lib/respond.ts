import { AppError } from "./errors";
import type { ApiError } from "./types";

/** Runs a route and turns any failure into `{ error, message }`. */
export async function respond(work: () => unknown): Promise<Response> {
  try {
    return Response.json(await work());
  } catch (cause) {
    const error =
      cause instanceof AppError
        ? cause
        : new AppError("busy", "Something went wrong. Please try again.");
    if (error !== cause) console.error(cause);
    const body: ApiError = { error: error.code, message: error.message };
    return Response.json(body, { status: error.status });
  }
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AppError("bad_request", "The request was not valid.");
  }
  return body as Record<string, unknown>;
}

export const usingSamples = () => process.env.USE_SAMPLE_DATA === "true";
