import { OverviewClient } from "@/components/OverviewClient";
import { getOracleSnapshot } from "@/lib/server/oracle";
import { buildSnapshot } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const [initialSnapshot, initialOracle] = await Promise.all([
    Promise.resolve(buildSnapshot()),
    getOracleSnapshot(),
  ]);
  return <OverviewClient initialSnapshot={initialSnapshot} initialOracle={initialOracle} />;
}
