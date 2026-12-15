import { discoverAlbums } from "@/lib/albums";
import { readJson, respond, usingSamples } from "@/lib/respond";
import { sampleAlbumDiscover } from "@/lib/sample";
import { parseFilters, parseId } from "@/lib/validate";

export function POST(request: Request) {
  return respond(async () => {
    const body = await readJson(request);
    const id = parseId(body.albumId, "an album");
    const filters = parseFilters(body);
    if (usingSamples()) return sampleAlbumDiscover(id, filters);
    return discoverAlbums(id, filters);
  });
}
