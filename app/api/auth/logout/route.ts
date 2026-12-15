import { respond, usingSamples } from "@/lib/respond";
import { setSampleUser } from "@/lib/sample-session";
import { checkSameSite, getSession } from "@/lib/session";

export function POST(request: Request) {
  return respond(async () => {
    checkSameSite(request);
    if (usingSamples()) await setSampleUser(false);
    else (await getSession()).destroy();
    return { user: null };
  });
}
