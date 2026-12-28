"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { LanguageCode } from "@/src/i18n/languagePreference";
import { useFlapSdk } from "@/src/sdk";
import {
  readLocalVaultProofResult,
  type LocalVaultProofKind,
  type LocalVaultProofResult,
} from "@/src/sdk/localVaultProof";
import { Button } from "@/src/ui/Button";

const copyByLanguage = {
  en: {
    title: "Local Vault proof preview",
    close: "Cancel",
    shield: "Generate shield proof",
    exit: "Generate exit proof",
    publicResult: "Public proof result",
    failed: "The request ended without a proof.",
  },
  zh: {
    title: "Vault 本地证明预览",
    close: "取消",
    shield: "生成存入证明",
    exit: "生成退出证明",
    publicResult: "公开证明结果",
    failed: "请求已结束，未取得证明。",
  },
};

type ProofRequest = {
  kind: LocalVaultProofKind;
  requestId: string;
};
type PendingRequest = ProofRequest & {
  resolve: (result: LocalVaultProofResult) => void;
  reject: (error: Error) => void;
};

function cancelError() {
  return new Error("Local Vault proof request was cancelled.");
}

export function useLocalVaultProverPreview(enabled: boolean) {
  const [request, setRequest] = useState<ProofRequest | null>(null);
  const pending = useRef<PendingRequest | null>(null);

  useEffect(() => {
    if (!enabled) setRequest(null);
    return () => {
      pending.current?.reject(cancelError());
      pending.current = null;
    };
  }, [enabled]);

  const requestLocalVaultProof = useCallback((kind: LocalVaultProofKind) => {
    if (!enabled || (kind !== "shield" && kind !== "exit")) {
      return Promise.reject(new Error("Local Vault proof preview is unavailable."));
    }
    if (pending.current) {
      return Promise.reject(new Error("A local Vault proof request is already open."));
    }
    const request = { kind, requestId: crypto.randomUUID() };
    return new Promise<LocalVaultProofResult>((resolve, reject) => {
      pending.current = { ...request, resolve, reject };
      setRequest(request);
    });
  }, [enabled]);

  const finish = useCallback((requestId: string, result?: LocalVaultProofResult) => {
    const current = pending.current;
    if (!current || current.requestId !== requestId) return;
    pending.current = null;
    setRequest(null);
    if (result) current.resolve(result);
    else current.reject(cancelError());
  }, []);

  return {
    request: enabled ? request : null,
    requestLocalVaultProof: enabled ? requestLocalVaultProof : undefined,
    finish,
  };
}

export function LocalVaultProverDialog({
  language,
  request,
  finish,
}: {
  language: LanguageCode;
  request: ProofRequest;
  finish: (requestId: string, result?: LocalVaultProofResult) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const copy = copyByLanguage[language];

  useEffect(() => {
    const dialog = dialogRef.current;
    function receive(event: MessageEvent) {
      const source = iframeRef.current?.contentWindow;
      if (!event.isTrusted || !source || event.source !== source || event.origin !== "null") return;
      const message = event.data;
      if (message?.type !== "flap:local-vault-proof-result" || message.requestId !== request.requestId) return;
      const result = readLocalVaultProofResult(message.result, request.kind);
      if (result) finish(request.requestId, result);
    }

    window.addEventListener("message", receive);
    dialog?.showModal();
    return () => {
      window.removeEventListener("message", receive);
      dialog?.close();
    };
  }, [request, finish]);

  const frameQuery = new URLSearchParams({ kind: request.kind, requestId: request.requestId, lang: language });
  const close = () => finish(request.requestId);
  return (
    <dialog
      ref={dialogRef}
      aria-label={copy.title}
      className="m-auto w-[calc(100%-2rem)] max-w-[640px] overflow-hidden rounded border border-[#414141] bg-[#070808] p-0 text-white shadow-panel backdrop:bg-black/70"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div className="flex items-center justify-between gap-2 border-b border-[#303236] px-4 py-3">
        <h2 className="text-base font-semibold">{copy.title}</h2>
        <Button type="button" size="sm" variant="outline" onClick={close}>{copy.close}</Button>
      </div>
      <iframe
        ref={iframeRef}
        title={copy.title}
        src={`/api/dev/local-vault-prover?${frameQuery}`}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        className="block h-[min(470px,70dvh)] w-full border-0"
        data-testid="local-vault-prover-frame"
      />
    </dialog>
  );
}

export function LocalVaultProverDemo({ language }: { language: LanguageCode }) {
  const sdk = useFlapSdk();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<LocalVaultProofResult | null>(null);
  const [failed, setFailed] = useState(false);
  const copy = copyByLanguage[language];

  const requestLocalVaultProof = sdk.requestLocalVaultProof;
  if (!requestLocalVaultProof) return null;

  const requestProof = async (kind: LocalVaultProofKind) => {
    setPending(true);
    setResult(null);
    setFailed(false);
    try {
      setResult(await requestLocalVaultProof(kind));
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  };

  return (
    <section aria-label={copy.title} className="mx-auto mb-4 max-w-[800px] space-y-3 rounded border border-[#303236] bg-[#0a0a0a] p-4">
      <h2 className="text-base font-semibold">{copy.title}</h2>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={pending} data-testid="local-vault-prover-shield" onClick={() => void requestProof("shield")}>{copy.shield}</Button>
        <Button type="button" variant="outline" disabled={pending} data-testid="local-vault-prover-exit" onClick={() => void requestProof("exit")}>{copy.exit}</Button>
      </div>
      {failed ? <p role="status" className="text-sm text-white/65">{copy.failed}</p> : null}
      {result ? (
        <pre aria-label={copy.publicResult} data-testid="local-vault-prover-public-result" className="max-h-60 overflow-auto whitespace-pre-wrap break-all rounded border border-[#303236] p-3 text-xs">{JSON.stringify(result, null, 2)}</pre>
      ) : null}
    </section>
  );
}
