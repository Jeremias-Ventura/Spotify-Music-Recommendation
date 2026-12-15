import { discover } from "@/lib/discover";
import { readJson, respond, usingSamples } from "@/lib/respond";
import { sampleDiscover } from "@/lib/sample";
import { parseFilters, parseId } from "@/lib/validate";

export function POST(request: Request) {
  return respond(async () => {
    const body = await readJson(request);
    const id = parseId(body.songId, "a song");
    const filters = parseFilters(body);
    if (usingSamples()) return sampleDiscover(id, filters);
    return discover(id, filters);
  });
}
