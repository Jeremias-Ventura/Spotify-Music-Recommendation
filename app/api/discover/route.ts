import { discover } from "@/lib/matching/discover";
import { readJson, respond, usingSamples } from "@/lib/respond";
import { parseSongFilters, parseId } from "@/lib/validate";

export function POST(request: Request) {
  return respond(async () => {
    const body = await readJson(request);
    const id = parseId(body.songId);
    const filters = parseSongFilters(body.filters);
    return discover(id, filters, usingSamples(), body.retryPool === true);
  });
}
