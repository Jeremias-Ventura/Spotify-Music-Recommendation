import { redirect } from "next/navigation";
import { AppError } from "@/lib/errors";
import { finishSignIn, getSession } from "@/lib/services/session";

/** Spotify sends people back here. Problems are passed to the page as `?signin=`. */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  let next = "/";
  try {
    await finishSignIn(await getSession(), { code: query.get("code"), state: query.get("state") });
  } catch (cause) {
    if (!(cause instanceof AppError)) throw cause;
    next = query.get("error") === "access_denied" ? "/?signin=cancelled" : `/?signin=${cause.code}`;
  }
  redirect(next);
}
