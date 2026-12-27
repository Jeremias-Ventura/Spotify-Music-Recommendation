import { getUser } from "@/lib/services/account";
import { respond, usingSamples } from "@/lib/respond";
import { sampleUser } from "@/lib/sample";
import { getSession } from "@/lib/services/session";

/** Signed out is a normal answer here, not an error: `{ user: null }`. */
export function GET() {
  return respond(async () => ({ user: usingSamples() ? await sampleUser() : await getUser(await getSession()) }));
}
