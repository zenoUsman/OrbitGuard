import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  APPROVED_MERCHANTS,
  STROOPS_PER_UNIT,
  type AuditEntry,
  type IntentLease,
  type LeaseStatus,
  type VaultSnapshot,
} from "../types";

interface SqliteStatement {
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Record<string, unknown>[];
}

interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
}

interface JsonStoreData {
  globalFrozen: boolean;
  vaultBalanceStroops: number;
  leaseCounter: number;
  leases: IntentLease[];
  usedNonces: string[];
  lastNonce: string | null;
  auditLog: AuditEntry[];
}

const DATA_DIR = path.join(process.cwd(), ".data");
const DB_PATH = path.join(DATA_DIR, "orbitguard.db");
const JSON_PATH = path.join(DATA_DIR, "orbitguard-store.json");

const globalForDb = globalThis as unknown as {
  __orbitSqlite?: SqliteDatabase | null;
  __orbitJsonCache?: JsonStoreData;
};

function makeDefaultData(): JsonStoreData {
  const now = Math.floor(Date.now() / 1000);
  const seedNonce = crypto.createHash("sha256").update("orbitguard-seed-nonce-1").digest("hex");
  const seedResourceHash = crypto
    .createHash("sha256")
    .update("/api/x402/resource?feed=stellar-tvl")
    .digest("hex");

  return {
    globalFrozen: false,
    vaultBalanceStroops: 250 * STROOPS_PER_UNIT - 1_000_000,
    leaseCounter: 1,
    usedNonces: [seedNonce],
    lastNonce: seedNonce,
    leases: [
      {
        id: 1,
        label: "Market Research Sprint",
        agentAddress: "GBAGENT01RESEARCHBOTORBITGUARD0000000000000000000000001",
        assetCode: "USDC",
        totalBudgetStroops: 20_000_000,
        spentStroops: 1_000_000,
        unitPriceCapStroops: 5_000_000,
        referencePriceStroops: 1_000_000,
        maxSpikeBps: 5_000,
        expiresAt: now + 30 * 60,
        cooldownSecs: 0,
        maxTxsInWindow: 5,
        windowSecs: 60,
        windowStart: now,
        windowCount: 1,
        lastPaymentAt: now - 45,
        status: "ACTIVE",
        allowedMerchants: APPROVED_MERCHANTS.map((m) => m.address),
        createdAt: now - 120,
      },
    ],
    auditLog: [
      {
        id: "evt-seed-2",
        timestamp: now - 45,
        leaseId: 1,
        leaseLabel: "Market Research Sprint",
        scenario: "normal",
        outcome: "SETTLED",
        message: "Payment verified against lease policy and settled.",
        merchant: APPROVED_MERCHANTS[0].address,
        merchantName: APPROVED_MERCHANTS[0].name,
        amountStroops: 1_000_000,
        assetCode: "USDC",
        resourceHash: seedResourceHash,
        nonce: seedNonce,
      },
      {
        id: "evt-seed-1",
        timestamp: now - 120,
        leaseId: 1,
        leaseLabel: "Market Research Sprint",
        scenario: "lease_created",
        outcome: "INFO",
        message: "Task lease created ($2.00 total, $0.10 ref price, +50% spike guard, 30m TTL).",
        assetCode: "USDC",
        amountStroops: 20_000_000,
      },
    ],
  };
}

function getSqlite(): SqliteDatabase | null {
  if (globalForDb.__orbitSqlite !== undefined) {
    return globalForDb.__orbitSqlite;
  }
  try {
    // Load built-in node:sqlite without static bundler rewriting.
    const builtinLoader = process.getBuiltinModule as
      | ((id: string) => { DatabaseSync: new (filePath: string) => SqliteDatabase } | undefined)
      | undefined;
    const sqlite = builtinLoader ? builtinLoader("node:sqlite") : undefined;
    if (!sqlite?.DatabaseSync) {
      globalForDb.__orbitSqlite = null;
      return null;
    }

    fs.mkdirSync(DATA_DIR, { recursive: true });
    const db = new sqlite.DatabaseSync(DB_PATH);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS leases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        label TEXT NOT NULL,
        agent_address TEXT NOT NULL,
        owner_address TEXT,
        asset_code TEXT NOT NULL,
        total_budget_stroops INTEGER NOT NULL,
        spent_stroops INTEGER NOT NULL DEFAULT 0,
        unit_price_cap_stroops INTEGER NOT NULL,
        reference_price_stroops INTEGER NOT NULL,
        max_spike_bps INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        cooldown_secs INTEGER NOT NULL DEFAULT 0,
        max_txs_in_window INTEGER NOT NULL DEFAULT 5,
        window_secs INTEGER NOT NULL DEFAULT 60,
        window_start INTEGER NOT NULL,
        window_count INTEGER NOT NULL DEFAULT 0,
        last_payment_at INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        allowed_merchants_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS used_nonces (
        nonce TEXT PRIMARY KEY,
        used_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS audit_log (
        id TEXT PRIMARY KEY,
        timestamp INTEGER NOT NULL,
        lease_id INTEGER NOT NULL,
        lease_label TEXT NOT NULL,
        scenario TEXT NOT NULL,
        outcome TEXT NOT NULL,
        error_code TEXT,
        message TEXT NOT NULL,
        merchant TEXT,
        merchant_name TEXT,
        amount_stroops INTEGER,
        asset_code TEXT,
        resource_hash TEXT,
        nonce TEXT,
        tx_hash TEXT
      );
    `);

    const existing = db.prepare("SELECT COUNT(*) as cnt FROM leases").get();
    if (Number(existing?.cnt ?? 0) === 0) {
      const seed = makeDefaultData();
      db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run("global_frozen", "0");
      db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(
        "vault_balance_stroops",
        String(seed.vaultBalanceStroops),
      );
      if (seed.lastNonce) {
        db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(
          "last_nonce",
          seed.lastNonce,
        );
      }
      const l = seed.leases[0];
      db.prepare(
        `INSERT INTO leases (
          label, agent_address, owner_address, asset_code,
          total_budget_stroops, spent_stroops, unit_price_cap_stroops,
          reference_price_stroops, max_spike_bps, expires_at,
          cooldown_secs, max_txs_in_window, window_secs, window_start,
          window_count, last_payment_at, status, allowed_merchants_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        l.label,
        l.agentAddress,
        null,
        l.assetCode,
        l.totalBudgetStroops,
        l.spentStroops,
        l.unitPriceCapStroops,
        l.referencePriceStroops,
        l.maxSpikeBps,
        l.expiresAt,
        l.cooldownSecs,
        l.maxTxsInWindow,
        l.windowSecs,
        l.windowStart,
        l.windowCount,
        l.lastPaymentAt,
        l.status,
        JSON.stringify(l.allowedMerchants),
        l.createdAt,
      );
      for (const n of seed.usedNonces) {
        db.prepare("INSERT OR IGNORE INTO used_nonces (nonce, used_at) VALUES (?, ?)").run(
          n,
          l.createdAt,
        );
      }
      const ins = db.prepare(
        `INSERT INTO audit_log (
          id, timestamp, lease_id, lease_label, scenario, outcome, error_code,
          message, merchant, merchant_name, amount_stroops, asset_code,
          resource_hash, nonce, tx_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const a of seed.auditLog) {
        ins.run(
          a.id,
          a.timestamp,
          a.leaseId,
          a.leaseLabel,
          a.scenario,
          a.outcome,
          a.errorCode ?? null,
          a.message,
          a.merchant ?? null,
          a.merchantName ?? null,
          a.amountStroops ?? null,
          a.assetCode ?? null,
          a.resourceHash ?? null,
          a.nonce ?? null,
          a.txHash ?? null,
        );
      }
    }

    globalForDb.__orbitSqlite = db;
    return db;
  } catch {
    globalForDb.__orbitSqlite = null;
    return null;
  }
}

function readJsonStore(): JsonStoreData {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(JSON_PATH)) {
      const raw = fs.readFileSync(JSON_PATH, "utf8");
      const parsed = JSON.parse(raw) as JsonStoreData;
      globalForDb.__orbitJsonCache = parsed;
      return parsed;
    }
  } catch {
    // Fall through to seed.
  }
  const seed = globalForDb.__orbitJsonCache ?? makeDefaultData();
  writeJsonStore(seed);
  return seed;
}

function writeJsonStore(data: JsonStoreData): void {
  globalForDb.__orbitJsonCache = data;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${JSON_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmp, JSON_PATH);
  } catch {
    // Keep cache updated even if disk is read-only.
  }
}

function rowToLease(row: Record<string, unknown>): IntentLease {
  return {
    id: Number(row.id),
    label: String(row.label),
    agentAddress: String(row.agent_address),
    ownerAddress: row.owner_address ? String(row.owner_address) : undefined,
    assetCode: String(row.asset_code) === "EURC" ? "EURC" : "USDC",
    totalBudgetStroops: Number(row.total_budget_stroops),
    spentStroops: Number(row.spent_stroops),
    unitPriceCapStroops: Number(row.unit_price_cap_stroops),
    referencePriceStroops: Number(row.reference_price_stroops),
    maxSpikeBps: Number(row.max_spike_bps),
    expiresAt: Number(row.expires_at),
    cooldownSecs: Number(row.cooldown_secs),
    maxTxsInWindow: Number(row.max_txs_in_window),
    windowSecs: Number(row.window_secs),
    windowStart: Number(row.window_start),
    windowCount: Number(row.window_count),
    lastPaymentAt: Number(row.last_payment_at),
    status: String(row.status) as LeaseStatus,
    allowedMerchants: JSON.parse(String(row.allowed_merchants_json)) as string[],
    createdAt: Number(row.created_at),
  };
}

function rowToAudit(row: Record<string, unknown>): AuditEntry {
  return {
    id: String(row.id),
    timestamp: Number(row.timestamp),
    leaseId: Number(row.lease_id),
    leaseLabel: String(row.lease_label),
    scenario: String(row.scenario) as AuditEntry["scenario"],
    outcome: String(row.outcome) as AuditEntry["outcome"],
    errorCode: row.error_code ? (String(row.error_code) as AuditEntry["errorCode"]) : undefined,
    message: String(row.message),
    merchant: row.merchant ? String(row.merchant) : undefined,
    merchantName: row.merchant_name ? String(row.merchant_name) : undefined,
    amountStroops: row.amount_stroops != null ? Number(row.amount_stroops) : undefined,
    assetCode: row.asset_code ? (String(row.asset_code) as "USDC" | "EURC") : undefined,
    resourceHash: row.resource_hash ? String(row.resource_hash) : undefined,
    nonce: row.nonce ? String(row.nonce) : undefined,
    txHash: row.tx_hash ? String(row.tx_hash) : undefined,
  };
}

export function buildSnapshot(ownerFilter?: string): VaultSnapshot {
  const db = getSqlite();
  const contractId = process.env.STELLAR_CONTRACT_ID?.trim() || null;
  const forceSandbox = process.env.ORBITGUARD_SANDBOX_MODE !== "false";
  const serverTime = Math.floor(Date.now() / 1000);

  const scopeData = (allLeases: IntentLease[], allAudit: AuditEntry[]) => {
    if (!ownerFilter) {
      // Unconnected public demo view: only show unowned sample leases & their events.
      const pubLeases = allLeases.filter((l) => !l.ownerAddress);
      const pubIds = new Set(pubLeases.map((l) => l.id));
      return {
        leases: pubLeases,
        auditLog: allAudit.filter((a) => a.leaseId === 0 || pubIds.has(a.leaseId)).slice(0, 80),
      };
    }
    const ownedLeases = allLeases.filter((l) => l.ownerAddress === ownerFilter);
    const ownedIds = new Set(ownedLeases.map((l) => l.id));
    return {
      leases: ownedLeases,
      auditLog: allAudit.filter((a) => a.leaseId === 0 || ownedIds.has(a.leaseId)).slice(0, 80),
    };
  };

  if (!db) {
    const data = readJsonStore();
    const scoped = scopeData(
      data.leases.map((l) => ({ ...l, allowedMerchants: [...l.allowedMerchants] })),
      data.auditLog,
    );
    return {
      globalFrozen: data.globalFrozen,
      network: contractId && !forceSandbox ? "testnet" : "sandbox",
      storageMode: "sqlite",
      contractId,
      vaultBalanceStroops: data.vaultBalanceStroops,
      leases: scoped.leases,
      auditLog: scoped.auditLog,
      lastNonce: data.lastNonce,
      serverTime,
    };
  }

  const frozenRow = db.prepare("SELECT value FROM meta WHERE key = ?").get("global_frozen");
  const balanceRow = db
    .prepare("SELECT value FROM meta WHERE key = ?")
    .get("vault_balance_stroops");
  const lastNonceRow = db.prepare("SELECT value FROM meta WHERE key = ?").get("last_nonce");
  const allLeases = db.prepare("SELECT * FROM leases ORDER BY id DESC").all().map(rowToLease);
  const allAudit = db
    .prepare("SELECT * FROM audit_log ORDER BY timestamp DESC, rowid DESC LIMIT 200")
    .all()
    .map(rowToAudit);
  const scoped = scopeData(allLeases, allAudit);

  return {
    globalFrozen: String(frozenRow?.value ?? "0") === "1",
    network: contractId && !forceSandbox ? "testnet" : "sandbox",
    storageMode: "sqlite",
    contractId,
    vaultBalanceStroops: Number(balanceRow?.value ?? 250 * STROOPS_PER_UNIT),
    leases: scoped.leases,
    auditLog: scoped.auditLog,
    lastNonce: lastNonceRow?.value ? String(lastNonceRow.value) : null,
    serverTime,
  };
}

export function getLeaseById(id: number): IntentLease | null {
  const db = getSqlite();
  if (!db) {
    return readJsonStore().leases.find((l) => l.id === id) ?? null;
  }
  const row = db.prepare("SELECT * FROM leases WHERE id = ?").get(id);
  return row ? rowToLease(row) : null;
}

export function getUsedNonces(): Set<string> {
  const db = getSqlite();
  if (!db) {
    return new Set(readJsonStore().usedNonces);
  }
  const rows = db.prepare("SELECT nonce FROM used_nonces").all();
  return new Set(rows.map((r) => String(r.nonce)));
}

export function getLastNonce(): string | null {
  const db = getSqlite();
  if (!db) return readJsonStore().lastNonce;
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get("last_nonce");
  return row?.value ? String(row.value) : null;
}

export function isGlobalFrozen(): boolean {
  const db = getSqlite();
  if (!db) return readJsonStore().globalFrozen;
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get("global_frozen");
  return String(row?.value ?? "0") === "1";
}

export function setGlobalFrozen(frozen: boolean): void {
  const db = getSqlite();
  if (!db) {
    const data = readJsonStore();
    data.globalFrozen = frozen;
    writeJsonStore(data);
    return;
  }
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(
    "global_frozen",
    frozen ? "1" : "0",
  );
}

export function insertLease(input: Omit<IntentLease, "id">): IntentLease {
  const db = getSqlite();
  if (!db) {
    const data = readJsonStore();
    data.leaseCounter += 1;
    const lease: IntentLease = { ...input, id: data.leaseCounter };
    data.leases.unshift(lease);
    writeJsonStore(data);
    return lease;
  }
  const result = db
    .prepare(
      `INSERT INTO leases (
        label, agent_address, owner_address, asset_code,
        total_budget_stroops, spent_stroops, unit_price_cap_stroops,
        reference_price_stroops, max_spike_bps, expires_at,
        cooldown_secs, max_txs_in_window, window_secs, window_start,
        window_count, last_payment_at, status, allowed_merchants_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.label,
      input.agentAddress,
      input.ownerAddress ?? null,
      input.assetCode,
      input.totalBudgetStroops,
      input.spentStroops,
      input.unitPriceCapStroops,
      input.referencePriceStroops,
      input.maxSpikeBps,
      input.expiresAt,
      input.cooldownSecs,
      input.maxTxsInWindow,
      input.windowSecs,
      input.windowStart,
      input.windowCount,
      input.lastPaymentAt,
      input.status,
      JSON.stringify(input.allowedMerchants),
      input.createdAt,
    );
  return { ...input, id: Number(result.lastInsertRowid) };
}

export function updateLeaseState(lease: IntentLease): void {
  const db = getSqlite();
  if (!db) {
    const data = readJsonStore();
    const idx = data.leases.findIndex((item) => item.id === lease.id);
    if (idx >= 0) data.leases[idx] = lease;
    writeJsonStore(data);
    return;
  }
  db.prepare(
    `UPDATE leases
     SET spent_stroops = ?,
         window_start = ?,
         window_count = ?,
         last_payment_at = ?,
         status = ?
     WHERE id = ?`,
  ).run(
    lease.spentStroops,
    lease.windowStart,
    lease.windowCount,
    lease.lastPaymentAt,
    lease.status,
    lease.id,
  );
}

export function recordSettledPayment(nonce: string, amountStroops: number, usedAt: number): void {
  const db = getSqlite();
  if (!db) {
    const data = readJsonStore();
    if (!data.usedNonces.includes(nonce)) data.usedNonces.push(nonce);
    data.lastNonce = nonce;
    data.vaultBalanceStroops = Math.max(0, data.vaultBalanceStroops - amountStroops);
    writeJsonStore(data);
    return;
  }
  db.prepare("INSERT OR IGNORE INTO used_nonces (nonce, used_at) VALUES (?, ?)").run(nonce, usedAt);
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run("last_nonce", nonce);
  const balanceRow = db
    .prepare("SELECT value FROM meta WHERE key = ?")
    .get("vault_balance_stroops");
  const nextBal = Math.max(0, Number(balanceRow?.value ?? 0) - amountStroops);
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(
    "vault_balance_stroops",
    String(nextBal),
  );
}

export function appendAuditEntry(entry: AuditEntry): void {
  const db = getSqlite();
  if (!db) {
    const data = readJsonStore();
    data.auditLog.unshift(entry);
    writeJsonStore(data);
    return;
  }
  db.prepare(
    `INSERT INTO audit_log (
      id, timestamp, lease_id, lease_label, scenario, outcome, error_code,
      message, merchant, merchant_name, amount_stroops, asset_code,
      resource_hash, nonce, tx_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    entry.id,
    entry.timestamp,
    entry.leaseId,
    entry.leaseLabel,
    entry.scenario,
    entry.outcome,
    entry.errorCode ?? null,
    entry.message,
    entry.merchant ?? null,
    entry.merchantName ?? null,
    entry.amountStroops ?? null,
    entry.assetCode ?? null,
    entry.resourceHash ?? null,
    entry.nonce ?? null,
    entry.txHash ?? null,
  );
}

export function createTxHash(seed: string): string {
  return crypto.createHash("sha256").update(`${seed}:${Date.now()}`).digest("hex");
}

export function makeNonce(seed?: string): string {
  return crypto
    .createHash("sha256")
    .update(seed ?? crypto.randomBytes(24).toString("hex"))
    .digest("hex");
}

export function makeResourceHash(resourcePath: string): string {
  return crypto.createHash("sha256").update(resourcePath).digest("hex");
}
