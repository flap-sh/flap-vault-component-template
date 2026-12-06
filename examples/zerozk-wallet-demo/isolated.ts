import {
  DemoWalletError,
  deriveDemoWallet,
  signDemoWallet,
  ZEROZK_DEMO_CHAIN_ID,
  ZEROZK_DEMO_PERSONAL_MESSAGE,
  type DemoWalletProvider,
  type DemoWalletScope,
} from "./wallet";

const demoOrigin = "http://127.0.0.1:32218";
const opener = window.opener as Window | null;
const requestId = new URLSearchParams(window.location.search).get("request");
const validRequestId = requestId !== null && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(requestId);
const operation = new AbortController();
type PublicAddress = `0zk1${string}`;
type Request = DemoWalletScope & (
  | { action: "open" }
  | { action: "sign"; address: PublicAddress }
);
type Outcome = { status: "ready" | "signed"; address: PublicAddress } | { status: "error"; code: string };
let request: Request | undefined;
let pending = false;
let finished = false;

function element<K extends keyof HTMLElementTagNameMap>(name: K, copy = "", className = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(name);
  node.textContent = copy;
  node.className = className;
  return node;
}

function postResult(result: Outcome) {
  if (finished || operation.signal.aborted) return;
  finished = true;
  actionButton.disabled = true;
  cancelButton.disabled = true;
  opener?.postMessage({ type: "result", requestId, result }, demoOrigin);
}

function cancel() {
  operation.abort();
  if (finished) return;
  finished = true;
  actionButton.disabled = true;
  cancelButton.disabled = true;
  notice.textContent = "已取消。";
  opener?.postMessage({ type: "cancelled", requestId }, demoOrigin);
}

function receive(event: MessageEvent<unknown>) {
  if (!opener || event.source !== opener || event.origin !== demoOrigin || request || finished) return;
  const data = event.data as Record<string, unknown> | null;
  if (!data || data.type !== "request" || data.requestId !== requestId || data.chainId !== ZEROZK_DEMO_CHAIN_ID) return;
  if (typeof data.account !== "string" || !/^0x[\da-f]{40}$/i.test(data.account)) return;

  const account = data.account as `0x${string}`;
  if (data.action === "open") {
    request = { action: "open", account, chainId: ZEROZK_DEMO_CHAIN_ID };
  } else if (data.action === "sign" && typeof data.address === "string" && /^0zk1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{123}$/.test(data.address)) {
    request = { action: "sign", account, chainId: ZEROZK_DEMO_CHAIN_ID, address: data.address as PublicAddress };
  }
  if (!request) return;

  const deriving = request.action === "open";
  heading.textContent = deriving ? "确认派生 0zk 钱包" : "确认 0zk 钱包签名";
  introduction.textContent = deriving
    ? "确认两次相同的固定消息后，浏览器会生成这个测试钱包的公开 0zk 地址。"
    : "先用浏览器钱包重新授权，再由隔离环境中的 0zk 钱包签名并验证一次性挑战。";
  accountLabel.textContent = `BSC · ${request.account}`;
  actionButton.textContent = deriving ? "确认连接并派生" : "确认连接并签名";
  actionButton.disabled = false;
  message.hidden = false;
  notice.textContent = "请核对账户和签名原文。";
}

async function approve() {
  if (!request || pending || finished) return;
  const current = request;
  const provider = (window as Window & { ethereum?: DemoWalletProvider }).ethereum;
  if (!provider || typeof provider.request !== "function") {
    notice.textContent = "未检测到浏览器钱包插件。";
    postResult({ status: "error", code: "unavailable" });
    return;
  }

  pending = true;
  actionButton.disabled = true;
  notice.textContent = "请在钱包插件里确认请求。";
  try {
    if (current.action === "open") {
      const result = await deriveDemoWallet(provider, current, operation.signal);
      postResult({ status: "ready", address: result.address });
    } else {
      await signDemoWallet(provider, current, current.address, operation.signal);
      postResult({ status: "signed", address: current.address });
    }
  } catch (error) {
    postResult({ status: "error", code: error instanceof DemoWalletError ? error.code : "failed" });
  }
}

const mount = document.querySelector("#app");
if (!mount) throw new Error("Wallet authorization mount not found");
const main = element("main", "", "wallet-demo isolated");
const heading = element("h1", "0zk 钱包授权");
const introduction = element("p", "先在 Demo 中打开钱包。", "description");
const accountLabel = element("p", "", "account mono");
const message = element("section", "", "wallet-card");
message.hidden = true;
const messageTitle = element("h2", "浏览器钱包将签署的固定消息");
const messageBody = element("pre", ZEROZK_DEMO_PERSONAL_MESSAGE, "mono");
message.append(messageTitle, messageBody);
const actions = element("div", "", "actions");
const actionButton = element("button", "确认", "primary");
actionButton.id = "authorize-wallet-action";
actionButton.type = "button";
actionButton.disabled = true;
actionButton.addEventListener("click", () => void approve());
const cancelButton = element("button", "取消");
cancelButton.id = "cancel-wallet-action";
cancelButton.type = "button";
cancelButton.addEventListener("click", cancel);
actions.append(actionButton, cancelButton);
const notice = element("p", "等待来自 Demo 的请求…", "notice");
notice.setAttribute("role", "status");
main.append(heading, introduction, accountLabel, message, actions, notice);
mount.append(main);

if (validRequestId && opener) {
  window.addEventListener("message", receive);
  window.addEventListener("pagehide", cancel, { once: true });
  opener.postMessage({ type: "ready", requestId }, demoOrigin);
} else {
  notice.textContent = "没有匹配的 Demo 请求。";
}
