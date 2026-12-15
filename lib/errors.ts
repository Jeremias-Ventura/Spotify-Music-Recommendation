import type { ErrorCode } from "./types";

const STATUS: Record<ErrorCode, number> = {
  bad_request: 400,
  not_signed_in: 401,
  not_allowed: 403,
  quota_exceeded: 429,
  setup_missing: 500,
  busy: 503,
};

/** An error with a code the interface knows how to show. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = STATUS[code];
  }
}
