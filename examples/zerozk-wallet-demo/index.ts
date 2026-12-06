import { createZerozkWalletHost } from "../../src/sdk/zerozkWalletHost";
import { connectDemoWallet, DemoWalletError, type DemoWalletProvider } from "./wallet";

const walletOrigin = "http://localhost:32219";
const timeoutMs = 120_000;
const walletErrors = ["cancelled", "context-changed", "unavailable", "busy", "not-ready", "failed"] as const;
const walletEvents = ["accountsChanged", "chainChanged", "disconnect"] as const;
type WalletErrorCode = (typeof walletErrors)[number];
type Scope = { account: `0x${string}`; chainId: number; contextId: string };
type PublicAddress = `0zk1${string}`;
type Action = "open" | "sign";
type Outcome = { status: "ready" | "signed"; address: PublicAddress } | { status: "error"; code: WalletErrorCode };

function failure(code: WalletErrorCode) {
  return { status: "error", code } as const;
}

function isPublicAddress(value: unknown): value is PublicAddress {
  return typeof value === "string" && /^0zk1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{123}$/.test(value);
}

function runWalletPopup(action: Action, scope: Scope, signal: AbortSignal, address?: PublicAddress): Promise<Outcome> {
  const requestId = crypto.randomUUID();
  const link = new URL("/", walletOrigin);
  link.searchParams.set("request", requestId);
  if (signal.aborted) return Promise.resolve(failure("context-changed"));

  const popup = window.open(link.href, "_blank", "popup,width=620,height=730");
  if (!popup) return Promise.resolve(failure("unavailable"));

  return new Promise((resolve) => {
    let settled = false;
    let handshakeComplete = false;
    const closedWindow = window.setInterval(() => {
      if (popup.closed) finish(failure("cancelled"));
    }, 150);
    const deadline = window.setTimeout(() => finish(failure("cancelled")), timeoutMs);

    function finish(result: Outcome) {
      if (settled) return;
      settled = true;
      window.clearInterval(closedWindow);
      window.clearTimeout(deadline);
      window.removeEventListener("message", receive);
      signal.removeEventListener("abort", abort);
      if (!popup?.closed) popup?.close();
      resolve(result);
    }

    function abort() {
      finish(failure("context-changed"));
    }

    function receive(event: MessageEvent<unknown>) {
      if (event.origin !== walletOrigin || event.source !== popup || signal.aborted) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.requestId !== requestId) return;

      if (data.type === "ready") {
        if (handshakeComplete) {
          finish(failure("cancelled"));
          return;
        }
        handshakeComplete = true;
        popup?.postMessage({ type: "request", requestId, action, account: scope.account, chainId: scope.chainId, address }, walletOrigin);
        return;
      }
      if (data.type === "cancelled") {
        finish(failure("cancelled"));
        return;
      }
      if (!handshakeComplete || data.type !== "result") return;

      const result = data.result as Record<string, unknown> | null;
      if (!result || typeof result !== "object" || Object.keys(result).length !== 2) return;
      if (result.status === "error" && walletErrors.some((code) => code === result.code)) {
        finish(failure(result.code as WalletErrorCode));
        return;
      }

      const expectedStatus = action === "open" ? "ready" : "signed";
      if (result.status === expectedStatus && isPublicAddress(result.address) && (action === "open" || result.address === address)) {
        finish({ status: expectedStatus, address: result.address });
      }
    }

    window.addEventListener("message", receive);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
}

const controller = createZerozkWalletHost({
  async open({ scope, signal }) {
    const result = await runWalletPopup("open", scope, signal);
    if (result.status === "error") return result;
    return { status: "ready", address: result.address };
  },
  async sign({ scope, address, signal }) {
    const result = await runWalletPopup("sign", scope, signal, address);
    if (result.status === "error") return result;
    return { status: "signed", address: result.address };
  },
});
const { sdk } = controller;

function element<K extends keyof HTMLElementTagNameMap>(name: K, copy = "", className = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(name);
  node.textContent = copy;
  node.className = className;
  return node;
}

function button(label: string, id: string, action: () => void, className = "") {
  const node = element("button", label, className);
  node.type = "button";
  node.id = id;
  node.addEventListener("click", action);
  return node;
}

const labels = {
  unavailable: "先连接浏览器钱包",
  idle: "钱包已连接，等待派生",
  opening: "等待独立窗口确认派生",
  ready: "0zk 钱包已就绪",
  signing: "等待独立窗口确认签名",
} as const;
const errors: Record<WalletErrorCode, string> = {
  cancelled: "已取消，未完成本次操作。",
  "context-changed": "账户或网络已变更，请重新连接钱包。",
  unavailable: "钱包功能暂不可用，请检查插件和弹窗设置。",
  busy: "钱包正在处理另一个操作。",
  "not-ready": "请先派生 0zk 地址。",
  failed: "钱包操作失败，请检查钱包和网络后重试。",
};

let walletAccount: `0x${string}` | undefined;
let connecting = false;
let connectionTurn = 0;
let detachWalletEvents = () => {};

function resetWallet() {
  connectionTurn += 1;
  detachWalletEvents();
  detachWalletEvents = () => {};
  connecting = false;
  walletAccount = undefined;
  controller.updateScope(null);
}

function walletChanged() {
  resetWallet();
  notice.textContent = errors["context-changed"];
  render();
}

async function connect() {
  const provider = (window as Window & { ethereum?: DemoWalletProvider }).ethereum;
  if (!provider || typeof provider.request !== "function") {
    notice.textContent = "未检测到浏览器钱包插件。";
    return;
  }

  resetWallet();
  const turn = connectionTurn;
  notice.textContent = "请在浏览器钱包里确认连接。";
  connecting = true;
  render();

  try {
    const scope = await connectDemoWallet(provider);
    if (turn !== connectionTurn) return;
    walletAccount = scope.account;
    for (const event of walletEvents) provider.on?.(event, walletChanged);
    detachWalletEvents = () => {
      for (const event of walletEvents) provider.removeListener?.(event, walletChanged);
    };
    controller.updateScope({ ...scope, contextId: "local-wallet-demo" });
    notice.textContent = "已连接，可以打开 0zk 钱包。";
  } catch (error) {
    if (turn === connectionTurn) notice.textContent = error instanceof DemoWalletError ? errors[error.code] : errors.failed;
  } finally {
    if (turn === connectionTurn) {
      connecting = false;
      render();
    }
  }
}

async function derive() {
  const turn = connectionTurn;
  const result = await sdk.open();
  if (turn !== connectionTurn) return;
  notice.textContent = result.status === "ready" ? "派生成功，SDK 只收到这条公开地址。" : errors[result.code];
}

async function signOwnership() {
  const turn = connectionTurn;
  const result = await sdk.sign();
  if (turn !== connectionTurn) return;
  notice.textContent = result.status === "signed" ? "签名验证通过，SDK 只收到验证结果。" : errors[result.code];
}

const app = document.querySelector("#app");
if (!app) throw new Error("Demo app mount not found");
const main = element("main", "", "wallet-demo");
const heading = element("h1", "0zk 钱包 SDK Demo");
const introduction = element("p", "使用 BSC 上的空测试账户。派生和签名在独立窗口确认，流程不会发起交易。", "description");
const toolbar = element("div", "", "actions");
const connectButton = button("连接浏览器钱包", "connect-wallet", () => void connect());
const deriveButton = button("打开并派生钱包", "derive-wallet", () => void derive(), "primary");
const signButton = button("签名验证钱包", "sign-wallet", () => void signOwnership());
const closeButton = button("关闭 0zk 钱包", "close-wallet", () => {
  connectionTurn += 1;
  sdk.close();
  notice.textContent = "已关闭 0zk 钱包。";
});
toolbar.append(connectButton, deriveButton, signButton, closeButton);

const panel = element("section", "", "wallet-card");
panel.setAttribute("aria-label", "钱包状态");
const status = element("p");
status.id = "wallet-status";
const account = element("p", "", "account mono");
account.id = "wallet-account";
const addressLabel = element("h2", "公开 0zk 地址");
const publicAddress = element("output", "", "address mono");
publicAddress.id = "wallet-address";
const notice = element("p", "", "notice");
notice.id = "wallet-notice";
notice.setAttribute("role", "status");
panel.append(status, account, addressLabel, publicAddress, notice);
main.append(heading, introduction, toolbar, panel);
app.append(main);

function render() {
  const state = sdk.getState();
  const busy = state.status === "opening" || state.status === "signing";
  const address = state.status === "ready" || state.status === "signing" ? state.address : undefined;
  connectButton.disabled = connecting || Boolean(walletAccount);
  deriveButton.disabled = connecting || !walletAccount || busy || state.status === "ready";
  signButton.disabled = state.status !== "ready";
  closeButton.disabled = state.status === "unavailable" || state.status === "idle";
  status.textContent = connecting ? "连接中…" : labels[state.status];
  status.dataset.state = state.status;
  account.textContent = walletAccount ?? "";
  publicAddress.textContent = address ?? "—";
}

sdk.subscribe(render);
window.addEventListener("pagehide", resetWallet);
render();
