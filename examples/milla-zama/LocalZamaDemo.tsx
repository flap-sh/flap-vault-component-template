"use client";

import { useEffect, useState } from "react";
import { encodeFunctionData, parseAbi, size, toHex, type Hex } from "viem";
import { useLang } from "@/src/i18n/useLang";
import { useFlapSdk, type VaultManifest } from "@/src/sdk";
import { createZamaEncryptor } from "@/src/sdk/zamaEncryption";
import { VaultRuntimeProvider } from "@/src/sdk/host";
import { decryptZamaPublicValues, encryptZamaUint64 } from "@/src/sdk/zama";
import { Alert, Button, Card, CardContent, CardDescription, CardHeader, DetailTile, StatusBadge } from "@/src/ui";
import copy from "./i18n.json";
import { previewSettlement, settlementHandles } from "./settlement";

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

type EncryptSample = ReturnType<typeof createZamaEncryptor>;

export function LocalZamaDemo() {
  const { languageCode } = useLang();
  const [encryptSample, setEncryptSample] = useState<EncryptSample>();
  useEffect(() => {
    // Only this local example uses a synthetic sender. It never connects a wallet.
    const sender = toHex(crypto.getRandomValues(new Uint8Array(20)));
    let active = true;
    const encrypt = createZamaEncryptor({
      chainId,
      vaultAddress,
      getSender: async () => sender,
      isCurrent: () => active,
      encrypt: encryptZamaUint64,
    });
    setEncryptSample(() => encrypt);
    return () => { active = false; };
  }, []);

  return (
    <VaultRuntimeProvider
      manifest={manifest}
      locale={languageCode}
      i18n={copy}
      zamaEncryption={{ decryptPublicValues: decryptZamaPublicValues }}
      runtimeContext={{ chainId, vaultAddress }}
    >
      <DemoCards encryptSample={encryptSample} />
    </VaultRuntimeProvider>
  );
}

type DemoState =
  | { status: "idle" | "pending" }
  | { status: "failed"; code: string }
  | { status: "ready"; handle: Hex; inputProof: Hex; calldata: Hex };

function errorCode(error: unknown) {
  return error instanceof Error && /^zama\/[a-z-]+$/.test(error.message) ? error.message : "";
}

function PayloadDetails({ label, value, method }: { label: string; value: Hex; method?: string }) {
  const { t } = useFlapSdk().i18n;
  return (
    <details>
      <summary className="cursor-pointer text-sm text-[#D0FF00]">
        {label} · {t("bytes", undefined, { count: size(value) })}
      </summary>
      {method && <p className="mt-2 break-words text-sm">{method}</p>}
      <code className="mt-2 block break-all text-xs leading-5 text-[#D4D4D4]">{value}</code>
    </details>
  );
}

function DemoCards({ encryptSample }: { encryptSample?: EncryptSample }) {
  const { t } = useFlapSdk().i18n;
  const [state, setState] = useState<DemoState>({ status: "idle" });

  async function encrypt() {
    if (!encryptSample || state.status === "pending") return;
    setState({ status: "pending" });
    try {
      const { handle, inputProof } = await encryptSample(samplePrice);
      const calldata = encodeFunctionData({
        abi: offerAbi,
        functionName: "registerEncryptedOffer",
        args: [2n, 165n, handle, inputProof],
      });
      setState({ status: "ready", handle, inputProof, calldata });
    } catch (error) {
      setState({ status: "failed", code: errorCode(error) });
    }
  }

  return (
    <main className="mx-auto max-w-2xl space-y-4 px-4 py-8">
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
          <Button className="w-full" disabled={!encryptSample} loading={state.status === "pending"} onClick={encrypt}>
            {t(state.status === "pending" ? "pending" : "encrypt")}
          </Button>
          <div aria-live="polite" className="space-y-3 empty:hidden">
            {!encryptSample && <Alert tone="warning">{t("unavailable")}</Alert>}
            {state.status === "failed" && <Alert tone="danger">{t("failed")} {state.code}</Alert>}
            {state.status === "ready" && (
              <>
                <Alert tone="success">{t("ready")}</Alert>
                <DetailTile
                  label={t("handle")}
                  value={<code className="break-all text-sm">{state.handle}</code>}
                  detail={t("bytes", undefined, { count: size(state.handle) })}
                />
                <PayloadDetails label={t("proof")} value={state.inputProof} />
                <PayloadDetails label={t("calldata")} value={state.calldata} method={t("method")} />
              </>
            )}
          </div>
        </CardContent>
      </Card>
      <PublicSettlement />
    </main>
  );
}

type SettlementState =
  | { status: "idle" | "pending" }
  | { status: "failed"; code: string }
  | { status: "ready"; result: ReturnType<typeof previewSettlement> };

function PublicSettlement() {
  const sdk = useFlapSdk();
  const { t } = sdk.i18n;
  const [state, setState] = useState<SettlementState>({ status: "idle" });

  async function getProof() {
    if (!sdk.decryptPublicValues || state.status === "pending") return;
    setState({ status: "pending" });
    try {
      const result = await sdk.decryptPublicValues(settlementHandles);
      setState({ status: "ready", result: previewSettlement(result) });
    } catch (error) {
      setState({ status: "failed", code: errorCode(error) });
    }
  }

  return (
    <Card>
      <CardHeader>
        <h2 className="text-lg font-semibold">{t("settlementTitle")}</h2>
        <CardDescription>{t("settlementDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Button className="w-full" disabled={!sdk.decryptPublicValues} loading={state.status === "pending"} onClick={getProof}>
          {t(state.status === "pending" ? "settlementPending" : "getProof")}
        </Button>
        <div aria-live="polite" className="space-y-3 empty:hidden">
          {!sdk.decryptPublicValues && <Alert tone="warning">{t("settlementUnavailable")}</Alert>}
          {state.status === "failed" && <Alert tone="danger">{t("settlementFailed")} {state.code}</Alert>}
          {state.status === "ready" && (
            <>
              <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
                <DetailTile label={t("mask")} value={state.result.mask.toString()} />
                <DetailTile label={t("payouts")} value={`[${state.result.payouts.join(", ")}]`} />
              </div>
              <PayloadDetails label={t("decryptionProof")} value={state.result.decryptionProof} />
              <PayloadDetails label={t("clearValues")} value={state.result.abiEncodedClearValues} />
              <PayloadDetails label={t("settlementCalldata")} value={state.result.calldata} />
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
