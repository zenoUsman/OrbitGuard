"use client";

import {
  Address,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

export const ORBITGUARD_CONTRACT_ID =
  "CCAOKSRCEVDTMJX2H65OAMMF4Q7FHUQVZF2KCNGKI2UUOEIV5BCOZL52";
"CDTZX5WC2JALTNJBWZUAEJT5SWRPU5ANO7WKDJ2YU4BMNP5B52EGQV2E";

export const STELLAR_TESTNET_RPC = "https://soroban-testnet.stellar.org";
export const TESTNET_PASSPHRASE = Networks.TESTNET;

// Default Stellar Testnet USDC SAC address placeholder (uses owner-compatible fallback if needed)
export const TESTNET_NATIVE_XLM_CONTRACT =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

export interface OnChainTxResult {
  txHash: string;
  explorerUrl: string;
  returnValue?: unknown;
}

function getRpcServer() {
  return new rpc.Server(STELLAR_TESTNET_RPC, { allowHttp: false });
}

async function sha256Bytes32(text: string): Promise<Uint8Array> {
  const encoded = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return new Uint8Array(digest);
}

/**
 * Read `is_global_frozen()` directly from the deployed Soroban contract on Stellar Testnet.
 * Requires no wallet signature.
 */
export async function readOnChainGlobalFrozen(
  contractId: string = ORBITGUARD_CONTRACT_ID,
  sourceAccount: string = "GCSPPHR5ZNE7QCB36RFPM4VRAH6DW3KHFY4OCMYHSTZ346HZUFMIAIL6",
): Promise<boolean> {
  const server = getRpcServer();
  const account = await server.getAccount(sourceAccount);
  const contract = new Contract(contractId);

  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(contract.call("is_global_frozen"))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(sim.error);
  }
  const retval = sim.result?.retval;
  if (!retval) return false;
  return Boolean(scValToNative(retval));
}

/**
 * Read `get_lease(lease_id)` from Stellar Testnet RPC.
 */
export async function readOnChainLease(
  leaseId: number,
  contractId: string = ORBITGUARD_CONTRACT_ID,
  sourceAccount: string = "GCSPPHR5ZNE7QCB36RFPM4VRAH6DW3KHFY4OCMYHSTZ346HZUFMIAIL6",
): Promise<unknown> {
  const server = getRpcServer();
  const account = await server.getAccount(sourceAccount);
  const contract = new Contract(contractId);

  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(contract.call("get_lease", nativeToScVal(BigInt(leaseId), { type: "u64" })))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(sim.error);
  }
  return sim.result?.retval ? scValToNative(sim.result.retval) : null;
}

async function prepareSignAndSend(
  ownerAddress: string,
  operation: xdr.Operation,
): Promise<OnChainTxResult> {
  const server = getRpcServer();
  const account = await server.getAccount(ownerAddress);

  const tx = new TransactionBuilder(account, {
    fee: "10000",
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(operation)
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  const freighter = await import("@stellar/freighter-api");
  const signed = await freighter.signTransaction(prepared.toXDR(), {
    networkPassphrase: TESTNET_PASSPHRASE,
    address: ownerAddress,
  });

  if (signed.error) {
    throw new Error(String(signed.error));
  }

  const rebuilt = TransactionBuilder.fromXDR(signed.signedTxXdr, TESTNET_PASSPHRASE);
  const sendRes = await server.sendTransaction(rebuilt);

  if (sendRes.status === "ERROR") {
    throw new Error("Transaction rejected by Stellar Testnet RPC.");
  }

  // Poll briefly for ledger confirmation (max ~18 seconds).
  let finalRes = await server.getTransaction(sendRes.hash);
  let attempts = 0;
  while (finalRes.status === rpc.Api.GetTransactionStatus.NOT_FOUND && attempts < 10) {
    await new Promise((resolve) => setTimeout(resolve, 1800));
    finalRes = await server.getTransaction(sendRes.hash);
    attempts += 1;
  }

  if (finalRes.status === rpc.Api.GetTransactionStatus.FAILED) {
    throw new Error("On-chain contract call failed during execution.");
  }

  const returnValue =
    finalRes.status === rpc.Api.GetTransactionStatus.SUCCESS && finalRes.returnValue
      ? scValToNative(finalRes.returnValue)
      : undefined;

  return {
    txHash: sendRes.hash,
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${sendRes.hash}`,
    returnValue,
  };
}

/**
 * Call `create_lease(LeaseConfig)` directly on Stellar Testnet via Freighter signing.
 */
export async function submitOnChainCreateLease(params: {
  ownerAddress: string;
  label: string;
  totalBudgetStroops: number;
  unitPriceCapStroops: number;
  referencePriceStroops: number;
  maxSpikeBps: number;
  ttlSecs: number;
  maxTxsInWindow: number;
  windowSecs: number;
  contractId?: string;
}): Promise<OnChainTxResult> {
  const contractId = params.contractId ?? ORBITGUARD_CONTRACT_ID;
  const contract = new Contract(contractId);
  const labelBytes = await sha256Bytes32(params.label);

  // Use owner as demo agent & merchant address for valid ed25519 Testnet addresses on-chain.
  const ownerSc = Address.fromString(params.ownerAddress).toScVal();
  const assetSc = Address.fromString(TESTNET_NATIVE_XLM_CONTRACT).toScVal();

  // Soroban struct maps must be sorted alphabetically by symbol key!
  const leaseConfigSc = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: nativeToScVal("agent", { type: "symbol" }), val: ownerSc }),
    new xdr.ScMapEntry({
      key: nativeToScVal("allowed_merchants", { type: "symbol" }),
      val: xdr.ScVal.scvVec([ownerSc]),
    }),
    new xdr.ScMapEntry({ key: nativeToScVal("asset", { type: "symbol" }), val: assetSc }),
    new xdr.ScMapEntry({
      key: nativeToScVal("cooldown_secs", { type: "symbol" }),
      val: nativeToScVal(BigInt(0), { type: "u64" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("label", { type: "symbol" }),
      val: xdr.ScVal.scvBytes(Buffer.from(labelBytes)),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("max_spike_bps", { type: "symbol" }),
      val: nativeToScVal(params.maxSpikeBps, { type: "u32" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("max_txs_in_window", { type: "symbol" }),
      val: nativeToScVal(params.maxTxsInWindow, { type: "u32" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("reference_price", { type: "symbol" }),
      val: nativeToScVal(BigInt(params.referencePriceStroops), { type: "i128" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("total_budget", { type: "symbol" }),
      val: nativeToScVal(BigInt(params.totalBudgetStroops), { type: "i128" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("ttl_secs", { type: "symbol" }),
      val: nativeToScVal(BigInt(params.ttlSecs), { type: "u64" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("unit_price_cap", { type: "symbol" }),
      val: nativeToScVal(BigInt(params.unitPriceCapStroops), { type: "i128" }),
    }),
    new xdr.ScMapEntry({
      key: nativeToScVal("window_secs", { type: "symbol" }),
      val: nativeToScVal(BigInt(params.windowSecs), { type: "u64" }),
    }),
  ]);

  const op = contract.call("create_lease", leaseConfigSc);
  return prepareSignAndSend(params.ownerAddress, op);
}

/**
 * Call `init(owner)` directly on Stellar Testnet via Freighter signing.
 * Must be called once on a freshly deployed contract by the desired owner wallet.
 */
export async function submitOnChainInit(
  ownerAddress: string,
  contractId: string = ORBITGUARD_CONTRACT_ID,
): Promise<OnChainTxResult> {
  const contract = new Contract(contractId);
  const ownerSc = Address.fromString(ownerAddress).toScVal();
  const op = contract.call("init", ownerSc);
  return prepareSignAndSend(ownerAddress, op);
}

/**
 * Call `resume_lease(lease_id)` directly on Stellar Testnet via Freighter signing.
 */
export async function submitOnChainResumeLease(
  ownerAddress: string,
  leaseId: number,
  contractId: string = ORBITGUARD_CONTRACT_ID,
): Promise<OnChainTxResult> {
  const contract = new Contract(contractId);
  const op = contract.call("resume_lease", nativeToScVal(BigInt(leaseId), { type: "u64" }));
  return prepareSignAndSend(ownerAddress, op);
}

/**
 * Call `freeze_lease(lease_id)` directly on Stellar Testnet via Freighter signing.
 */
export async function submitOnChainFreezeLease(
  ownerAddress: string,
  leaseId: number,
  contractId: string = ORBITGUARD_CONTRACT_ID,
): Promise<OnChainTxResult> {
  const contract = new Contract(contractId);
  const op = contract.call("freeze_lease", nativeToScVal(BigInt(leaseId), { type: "u64" }));
  return prepareSignAndSend(ownerAddress, op);
}

/**
 * Read the native XLM balance currently held inside the OrbitGuard vault contract.
 */
export async function readOnChainVaultBalance(
  contractId: string = ORBITGUARD_CONTRACT_ID,
  sourceAccount: string = "GCSPPHR5ZNE7QCB36RFPM4VRAH6DW3KHFY4OCMYHSTZ346HZUFMIAIL6",
): Promise<string> {
  const server = getRpcServer();
  const account = await server.getAccount(sourceAccount);
  const token = new Contract(TESTNET_NATIVE_XLM_CONTRACT);
  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(token.call("balance", Address.fromString(contractId).toScVal()))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(sim.error);
  }
  const stroops = sim.result?.retval ? BigInt(scValToNative(sim.result.retval)) : BigInt(0);
  return (Number(stroops) / 10_000_000).toFixed(2);
}

/**
 * Deposit native Testnet XLM from the connected Freighter wallet into the OrbitGuard vault.
 */
export async function submitOnChainDeposit(
  ownerAddress: string,
  amountStroops: number,
  contractId: string = ORBITGUARD_CONTRACT_ID,
): Promise<OnChainTxResult> {
  const token = new Contract(TESTNET_NATIVE_XLM_CONTRACT);
  const op = token.call(
    "transfer",
    Address.fromString(ownerAddress).toScVal(),
    Address.fromString(contractId).toScVal(),
    nativeToScVal(BigInt(amountStroops), { type: "i128" }),
  );
  return prepareSignAndSend(ownerAddress, op);
}

/**
 * Call `withdraw(asset, to, amount)` directly on Stellar Testnet via Freighter signing.
 */
export async function submitOnChainWithdraw(
  ownerAddress: string,
  amountStroops: number,
  contractId: string = ORBITGUARD_CONTRACT_ID,
): Promise<OnChainTxResult> {
  const contract = new Contract(contractId);
  const assetSc = Address.fromString(TESTNET_NATIVE_XLM_CONTRACT).toScVal();
  const toSc = Address.fromString(ownerAddress).toScVal();
  const amountSc = nativeToScVal(BigInt(amountStroops), { type: "i128" });
  const op = contract.call("withdraw", assetSc, toSc, amountSc);
  return prepareSignAndSend(ownerAddress, op);
}

/**
 * Call `close_vault(asset, to)` directly on Stellar Testnet via Freighter signing.
 */
export async function submitOnChainCloseVault(
  ownerAddress: string,
  contractId: string = ORBITGUARD_CONTRACT_ID,
): Promise<OnChainTxResult> {
  const contract = new Contract(contractId);
  const assetSc = Address.fromString(TESTNET_NATIVE_XLM_CONTRACT).toScVal();
  const toSc = Address.fromString(ownerAddress).toScVal();
  const op = contract.call("close_vault", assetSc, toSc);
  return prepareSignAndSend(ownerAddress, op);
}

/**
 * Call `set_global_freeze(bool)` directly on Stellar Testnet via Freighter signing.
 */
export async function submitOnChainGlobalFreeze(
  ownerAddress: string,
  frozen: boolean,
  contractId: string = ORBITGUARD_CONTRACT_ID,
): Promise<OnChainTxResult> {
  const contract = new Contract(contractId);
  const op = contract.call("set_global_freeze", nativeToScVal(frozen, { type: "bool" }));
  return prepareSignAndSend(ownerAddress, op);
}
