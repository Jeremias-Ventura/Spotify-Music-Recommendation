import { AppError } from "@/lib/errors";
import { respond, usingSamples } from "@/lib/respond";
import { sampleAlbumSearch } from "@/lib/sample";
import { searchAlbums } from "@/lib/spotify";

export function GET(request: Request) {
  return respond(async () => {
    const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
    if (!query || query.length > 200) throw new AppError("bad_request", "Type an album to search for.");
    if (usingSamples()) return { albums: sampleAlbumSearch(query) };
    return { albums: await searchAlbums(query) };
  });
}
