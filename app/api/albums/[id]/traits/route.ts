import { getAlbumTraits } from "@/lib/albums";
import { respond, usingSamples } from "@/lib/respond";
import { sampleTraits } from "@/lib/sample";
import { parseId } from "@/lib/validate";

export function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return respond(async () => {
    const id = parseId((await params).id, "an album");
    if (usingSamples()) return sampleTraits(id);
    return getAlbumTraits(id);
  });
}
