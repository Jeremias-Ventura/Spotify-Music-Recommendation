import { AppError } from "@/lib/errors";
import { createPlaylist } from "@/lib/services/account";
import { readJson, respond, usingSamples } from "@/lib/respond";
import { sampleUser } from "@/lib/sample";
import { checkSameSite, getSession } from "@/lib/services/session";
import { parsePlaylist } from "@/lib/validate";

export function POST(request: Request) {
  return respond(async () => {
    checkSameSite(request);
    const { name, trackIds } = parsePlaylist(await readJson(request));
    if (usingSamples()) {
      if (!(await sampleUser())) throw new AppError("not_signed_in", "Sign in to Spotify to save.");
      return { url: "https://open.spotify.com/" };
    }
    return createPlaylist(await getSession(), name, trackIds);
  });
}
