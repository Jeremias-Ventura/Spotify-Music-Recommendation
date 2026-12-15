import { getUser } from "@/lib/playlists";
import { respond, usingSamples } from "@/lib/respond";
import { sampleUser } from "@/lib/sample-session";
import { getSession } from "@/lib/session";

/** Signed out is a normal answer here, not an error: `{ user: null }`. */
export function GET() {
  return respond(async () => ({ user: usingSamples() ? await sampleUser() : await getUser(await getSession()) }));
}
