import { runDemoWalletOperation, type DemoWorkerReply, type DemoWorkerRequest } from "./derive";

const worker = self as unknown as {
  onmessage: ((event: MessageEvent<DemoWorkerRequest>) => void) | null;
  postMessage(reply: DemoWorkerReply): void;
  close(): void;
};

worker.onmessage = ({ data }) => {
  if (!(data?.signature instanceof ArrayBuffer)) return;

  try {
    const reply = data.operation === "derive" || data.operation === "sign"
      ? runDemoWalletOperation(data)
      : { status: "failed" } as const;
    worker.postMessage(reply);
  } catch {
    worker.postMessage({ status: "failed" });
  } finally {
    new Uint8Array(data.signature).fill(0);
    worker.close();
  }
};
