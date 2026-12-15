import { AppError } from "@/lib/errors";
import { saveAlbums } from "@/lib/playlists";
import { readJson, respond, usingSamples } from "@/lib/respond";
import { sampleUser } from "@/lib/sample-session";
import { checkSameSite, getSession } from "@/lib/session";
import { parseAlbumIds } from "@/lib/validate";

/** Saves albums to the signed-in person's library. */
export function POST(request: Request) {
  return respond(async () => {
    checkSameSite(request);
    const albumIds = parseAlbumIds(await readJson(request));
    if (usingSamples()) {
      if (!(await sampleUser())) throw new AppError("not_signed_in", "Sign in to Spotify to save.");
      return { saved: albumIds.length };
    }
    return saveAlbums(await getSession(), albumIds);
  });
}
