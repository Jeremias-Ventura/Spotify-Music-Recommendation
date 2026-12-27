import { respond, usingSamples } from "@/lib/respond";
import { sampleSearch } from "@/lib/sample";
import { getSession } from "@/lib/services/session";
import { topSongs } from "@/lib/services/account";
import type { TopSongs } from "@/lib/types";

/** Songs for the home screen. Works signed out, with starter songs. */
export function GET() {
  return respond(async (): Promise<TopSongs> =>
    usingSamples()
      ? { source: "starter", songs: sampleSearch("").slice(0, 4), needsSignIn: false }
      : topSongs(await getSession()),
  );
}
