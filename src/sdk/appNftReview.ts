// This is a self-contained classic Worker script, with no App-supplied source,
// imports or host bindings. Build the Blob when the host imports the Runtime,
// before any App can change how the browser consumes the Blob's parts.
const program = `
"use strict";
const endpoint = "https://workbench.utter.cash/api/runtime/approval";
const limit = 8192;
const byteLength = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), "byteLength").get;

function exact(value, keys) {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

async function review({ target, approved }) {
  const preview = Object.hasOwn(target, "previewOrigin");
  if (preview && (self.origin !== target.previewOrigin || !self.origin.startsWith("https://"))) return false;
  const keys = Object.keys(target);
  const url = new URLSearchParams();
  for (const key of keys) url.set(key, String(target[key]));
  const path = preview ? endpoint + "/preview" : endpoint;
  const response = await fetch(path + "?" + url, {
    method: "GET", cache: "no-store", redirect: "error", credentials: "omit", referrerPolicy: "no-referrer"
  });
  if (response.status !== 200 || response.redirected || !response.body
    || response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json"
    || Number(response.headers.get("content-length")) > limit) return false;

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += Reflect.apply(byteLength, value, []);
      if (bytes > limit) return false;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }

  const result = JSON.parse(text + decoder.decode());
  return exact(result, ["status", "revision", "target"])
    && Number.isSafeInteger(result.revision) && result.revision > 0
    && exact(result.target, keys) && keys.every(key => result.target[key] === target[key])
    && (result.status === "approved" || (approved === false && (result.status === "revoked" || result.status === "expired")));
}

self.onmessage = async ({ data }) => {
  self.onmessage = null;
  try { self.postMessage(await review(data)); }
  catch { self.postMessage(false); }
};
`;

const ReviewWorker = globalThis.Worker;
const source = ReviewWorker && globalThis.Blob ? new Blob([program], { type: "text/javascript" }) : undefined;
const createUrl = globalThis.URL?.createObjectURL?.bind(globalThis.URL);
const revokeUrl = globalThis.URL?.revokeObjectURL?.bind(globalThis.URL);
const listen = globalThis.EventTarget?.prototype.addEventListener;
const data = globalThis.MessageEvent && Object.getOwnPropertyDescriptor(MessageEvent.prototype, "data")?.get;
const post = ReviewWorker?.prototype.postMessage;
const terminate = ReviewWorker?.prototype.terminate;
const { apply } = Reflect;
const HostPromise = Promise;
const now = Date.now;
const startTimer = globalThis.setTimeout.bind(globalThis);
const stopTimer = globalThis.clearTimeout.bind(globalThis);
const TIMEOUT_MS = 10_000;

type Target = Readonly<Record<string, string | number>>;

// One private Worker per request. Only a boolean travels back to the host.
// Resolving the notification promise alone never authorizes a transaction.
export function startReview(target: Target, approved: boolean) {
  if (!source || !createUrl || !revokeUrl || !data || !listen || !post || !terminate) {
    throw new Error("app-wallet/erc1155-decision-unavailable");
  }
  const deadline = now() + TIMEOUT_MS;
  let verified = false;
  const ready = new HostPromise<void>((resolve, reject) => {
    let worker: Worker | undefined;
    let url: string | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let finished = false;
    function finish(error?: string) {
      if (finished) return;
      finished = true;
      if (timer !== undefined) stopTimer(timer);
      if (worker) apply(terminate, worker, []);
      if (url) revokeUrl(url);
      if (error) reject(new Error("app-wallet/erc1155-" + error));
      else {
        verified = true;
        resolve();
      }
    }
    const failed = () => finish("decision-unavailable");
    try {
      url = createUrl(source);
      worker = new ReviewWorker(url);
      apply(listen, worker, ["error", failed]);
      apply(listen, worker, ["messageerror", failed]);
      apply(listen, worker, ["message", (event: MessageEvent) => {
        if (event.isTrusted === true && apply(data, event, []) === true) finish();
        else finish("not-approved");
      }]);
      timer = startTimer(() => finish("decision-timeout"), TIMEOUT_MS);
      apply(post, worker, [{ target, approved }]);
    } catch {
      failed();
    }
  });
  return {
    ready,
    assertApproved() {
      if (!verified) throw new Error("app-wallet/erc1155-not-approved");
      if (now() >= deadline) throw new Error("app-wallet/erc1155-decision-timeout");
    },
  };
}
