import { LeasesClient } from "@/components/LeasesClient";
import { getOracleSnapshot } from "@/lib/server/oracle";
import { buildSnapshot } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export default async function LeasesPage() {
  const [initialSnapshot, initialOracle] = await Promise.all([
    Promise.resolve(buildSnapshot()),
    getOracleSnapshot(),
  ]);
  return <LeasesClient initialSnapshot={initialSnapshot} initialOracle={initialOracle} />;
}
