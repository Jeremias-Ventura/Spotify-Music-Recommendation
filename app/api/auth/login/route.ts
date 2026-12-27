import { redirect } from "next/navigation";
import { AppError } from "@/lib/errors";
import { usingSamples } from "@/lib/respond";
import { setSampleUser } from "@/lib/sample";
import { getSession, startSignIn } from "@/lib/services/session";

export async function GET() {
  let next = "/";
  if (usingSamples()) {
    await setSampleUser(true);
  } else {
    try {
      next = await startSignIn(await getSession());
    } catch (cause) {
      if (!(cause instanceof AppError)) throw cause;
      next = `/?signin=${cause.code}`;
    }
  }
  redirect(next);
}
