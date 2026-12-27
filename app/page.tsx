import { usingSamples } from "@/lib/respond";
import { Discoverify } from "@/components/Discoverify";

export default function Page() {
  return <Discoverify samples={usingSamples()} />;
}
