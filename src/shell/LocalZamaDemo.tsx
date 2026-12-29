"use client";

import { useEffect, useState } from "react";
import { encodeFunctionData, parseAbi, size, toHex, type Hex } from "viem";
import { useLang } from "@/src/i18n/useLang";
import { useFlapSdk, type Address, type VaultManifest } from "@/src/sdk";
import { VaultRuntimeProvider } from "@/src/sdk/host";
import { encryptZamaUint64 } from "@/src/sdk/zama";
import { Alert, Button, Card, CardContent, CardDescription, CardHeader, DetailTile, StatusBadge } from "@/src/ui";
import copy from "./localZamaDemo.i18n.json";

const chainId = 97;
const vaultAddress = "0xD4f69Fa58b874450994f0D0123247CdaC21cEEd4";
const samplePrice = 12345n;
const manifest: VaultManifest = {
  artifactId: "local-zama-demo",
  name: "Local Zama demo",
  match: { bindings: [{ chainId, vaultAddresses: [vaultAddress] }] },
  i18n: ["en", "zh"],
};
const offerAbi = parseAbi([
  "function registerEncryptedOffer(uint256 roundId, uint256 lockId, bytes32 encryptedAsk, bytes inputProof) returns (address escrow)",
]);

export function LocalZamaDemo() {
  const { languageCode } = useLang();
  const [address, setAddress] = useState<Address>();
  useEffect(() => {
    setAddress(toHex(crypto.getRandomValues(new Uint8Array(20))));
  }, []);
  if (!address) return null;

  return (
    <VaultRuntimeProvider
      manifest={manifest}
      locale={languageCode}
      i18n={copy}
      zamaEncryption={{ mode: "sample", encrypt: encryptZamaUint64 }}
      runtimeContext={{
        chainId,
        vaultAddress,
        userAddress: address,
        previewWallet: { address, chainId, isConnected: true },
      }}
    >
      <SampleOffer />
    </VaultRuntimeProvider>
  );
}

type DemoState =
  | { status: "idle" | "pending" }
  | { status: "failed"; code: string }
  | { status: "ready"; handle: Hex; inputProof: Hex; calldata: Hex };

function SampleOffer() {
  const sdk = useFlapSdk();
  const { t } = sdk.i18n;
  const [state, setState] = useState<DemoState>({ status: "idle" });

  async function encrypt() {
    if (!sdk.encryptUint64 || state.status === "pending") return;
    setState({ status: "pending" });
    try {
      const { handle, inputProof } = await sdk.encryptUint64(samplePrice);
      const calldata = encodeFunctionData({
        abi: offerAbi,
        functionName: "registerEncryptedOffer",
        args: [2n, 165n, handle, inputProof],
      });
      setState({ status: "ready", handle, inputProof, calldata });
    } catch (error) {
      const code = error instanceof Error && /^zama\/[a-z-]+$/.test(error.message) ? error.message : "";
      setState({ status: "failed", code });
    }
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-8">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-lg font-semibold">{t("title")}</h1>
            <StatusBadge>{t("network")}</StatusBadge>
          </div>
          <CardDescription>{t("description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <DetailTile label={t("price")} value={samplePrice.toString()} detail={t("fixture")} />
          <Button className="w-full" disabled={!sdk.encryptUint64} loading={state.status === "pending"} onClick={encrypt}>
            {t(state.status === "pending" ? "pending" : "encrypt")}
          </Button>
          <div aria-live="polite" className="space-y-3 empty:hidden">
            {!sdk.encryptUint64 && <Alert tone="warning">{t("unavailable")}</Alert>}
            {state.status === "failed" && <Alert tone="danger">{t("failed")} {state.code}</Alert>}
            {state.status === "ready" && (
              <>
                <Alert tone="success">{t("ready")}</Alert>
                <DetailTile
                  label={t("handle")}
                  value={<code className="break-all text-sm">{state.handle}</code>}
                  detail={t("bytes", undefined, { count: size(state.handle) })}
                />
                <details>
                  <summary className="cursor-pointer text-sm text-[#D0FF00]">
                    {t("proof")} · {t("bytes", undefined, { count: size(state.inputProof) })}
                  </summary>
                  <code className="mt-2 block break-all text-xs leading-5 text-[#D4D4D4]">{state.inputProof}</code>
                </details>
                <details>
                  <summary className="cursor-pointer text-sm text-[#D0FF00]">
                    {t("calldata")} · {t("bytes", undefined, { count: size(state.calldata) })}
                  </summary>
                  <p className="my-2 break-words text-sm">{t("method")}</p>
                  <code className="block break-all text-xs leading-5 text-[#D4D4D4]">{state.calldata}</code>
                </details>
              </>
            )}
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
