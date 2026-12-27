import { getTraits } from "@/lib/matching/discover";
import { respond, usingSamples } from "@/lib/respond";
import { sampleSongTraits } from "@/lib/sample";
import { parseId } from "@/lib/validate";

export function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return respond(async () => {
    const id = parseId((await params).id);
    if (usingSamples()) return sampleSongTraits(id);
    return getTraits(id);
  });
}
