"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

interface WalletState {
  address: string | null;
  network: string | null;
  balanceXlm: string | null;
  isConnecting: boolean;
  error: string | null;
  isFreighterMissing: boolean;
  connect: () => Promise<void>;
  disconnect: () => void;
  clearError: () => void;
}

const WalletContext = createContext<WalletState | null>(null);

const STORAGE_KEY = "orbitguard.wallet.address";

async function fetchTestnetBalance(address: string): Promise<string | null> {
  try {
    const res = await fetch(`https://horizon-testnet.stellar.org/accounts/${address}`, {
      cache: "no-store",
    });
    if (!res.ok) return "0.00";
    const data = (await res.json()) as {
      balances?: { asset_type: string; balance: string }[];
    };
    const native = data.balances?.find((b) => b.asset_type === "native");
    if (!native) return "0.00";
    return Number(native.balance).toFixed(2);
  } catch {
    return null;
  }
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [network, setNetwork] = useState<string | null>(null);
  const [balanceXlm, setBalanceXlm] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isFreighterMissing, setIsFreighterMissing] = useState(false);

  const hydrateBalance = useCallback(async (addr: string) => {
    const bal = await fetchTestnetBalance(addr);
    setBalanceXlm(bal);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const saved = typeof window !== "undefined" ? window.localStorage.getItem(STORAGE_KEY) : null;
    if (!saved) return;

    (async () => {
      try {
        const freighter = await import("@stellar/freighter-api");
        const connected = await freighter.isConnected();
        if (!connected.isConnected || cancelled) return;
        const addrRes = await freighter.getAddress();
        if (addrRes.address && !cancelled) {
          setAddress(addrRes.address);
          const netRes = await freighter.getNetwork();
          setNetwork(netRes.network || "TESTNET");
          await hydrateBalance(addrRes.address);
        }
      } catch {
        // Ignore silent auto-reconnect failures.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [hydrateBalance]);

  const connect = useCallback(async () => {
    setIsConnecting(true);
    setError(null);
    setIsFreighterMissing(false);
    try {
      const freighter = await import("@stellar/freighter-api");
      const status = await freighter.isConnected();
      if (!status.isConnected) {
        setIsFreighterMissing(true);
        setError("Freighter browser extension not detected. Install Freighter to connect.");
        return;
      }

      const access = await freighter.requestAccess();
      if (access.error) {
        setError(String(access.error));
        return;
      }
      if (!access.address) {
        setError("No Stellar account returned by Freighter.");
        return;
      }

      const netRes = await freighter.getNetwork();
      setAddress(access.address);
      setNetwork(netRes.network || "TESTNET");
      window.localStorage.setItem(STORAGE_KEY, access.address);
      await hydrateBalance(access.address);
    } catch {
      setError("Could not connect to Freighter. Unlock the extension and try again.");
    } finally {
      setIsConnecting(false);
    }
  }, [hydrateBalance]);

  const disconnect = useCallback(() => {
    setAddress(null);
    setNetwork(null);
    setBalanceXlm(null);
    setError(null);
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return (
    <WalletContext.Provider
      value={{
        address,
        network,
        balanceXlm,
        isConnecting,
        error,
        isFreighterMissing,
        connect,
        disconnect,
        clearError,
      }}
    >
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet(): WalletState {
  const ctx = useContext(WalletContext);
  if (!ctx) {
    throw new Error("useWallet must be used inside WalletProvider.");
  }
  return ctx;
}
