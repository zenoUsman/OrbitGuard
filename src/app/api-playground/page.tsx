import { ApiPlaygroundClient } from "@/components/ApiPlaygroundClient";
import { buildSnapshot } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export default function ApiPlaygroundPage() {
  return <ApiPlaygroundClient initialSnapshot={buildSnapshot()} />;
}
