import { AppError } from "@/lib/errors";
import { respond, usingSamples } from "@/lib/respond";
import { sampleSearch } from "@/lib/sample";
import { searchSongs } from "@/lib/services/spotify";

export function GET(request: Request) {
  return respond(async () => {
    const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
    if (!query || query.length > 200) throw new AppError("bad_request", "Type a song to search for.");
    if (usingSamples()) return { songs: sampleSearch(query) };
    return { songs: await searchSongs(query) };
  });
}
