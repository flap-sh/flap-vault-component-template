export const appOrigin = "http://127.0.0.1:32228";
export const templateOrigin = "http://127.0.0.1:3000";
export const signerOrigin = "http://localhost:32229";
export const testChain = "0x61";
export const message = [
  "Flap Mini App signing integration test",
  "",
  "TEST ONLY. Use a disposable BNB Smart Chain Testnet wallet with no assets.",
  "This request sends no transaction. Do not share any signature.",
  "Application: flap-message-signing-preview",
  "Chain: 97",
  "Version: 1",
].join("\n");
export const isAccount = (value) => typeof value === "string" && /^0x[0-9a-f]{40}$/i.test(value);
export const isRequest = (value) => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);
export const isSignature = (value) => typeof value === "string" && /^0x[0-9a-f]{130}$/i.test(value);
export const messageHex = () => "0x" + Array.from(new TextEncoder().encode(message), (byte) => byte.toString(16).padStart(2, "0")).join("");
export function readResult(data, request) {
  if (data?.request !== request) return;
  if (data.status === "ready" && typeof data.fingerprint === "string" && /^[0-9a-f]{64}$/.test(data.fingerprint)) {
    return { status: "ready", fingerprint: data.fingerprint };
  }
  if (["cancelled", "unavailable", "wrong-chain", "context-changed", "failed"].includes(data.status)) {
    return { status: data.status };
  }
}
