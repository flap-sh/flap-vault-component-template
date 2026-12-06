import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const demoUrl = "http://127.0.0.1:32218/";
const walletUrl = "http://localhost:32219/";
const accounts = [privateKeyToAccount(generatePrivateKey()), privateKeyToAccount(generatePrivateKey())];
const methods = new Set(["eth_accounts", "eth_requestAccounts", "eth_chainId", "personal_sign"]);
const addressPattern = /^0zk1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{123}$/;
const useExisting = process.argv.includes("--existing");

async function probeServers() {
  return Promise.allSettled([demoUrl, walletUrl].map((url) => fetch(url, { signal: AbortSignal.timeout(1000) })));
}

async function waitForServer(server) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (server && server.exitCode !== null) throw new Error("0zk demo server exited before startup");
    const responses = await probeServers();
    if (responses.every((result) => result.status === "fulfilled" && result.value.ok)) return;
    await delay(100);
  }
  throw new Error("0zk demo did not start");
}

if (!useExisting && (await probeServers()).some((response) => response.status === "fulfilled")) {
  throw new Error("A demo port is already in use. Stop the existing demo or pass --existing.");
}
const server = useExisting ? undefined : spawn(process.execPath, ["scripts/zerozk-wallet-demo.mjs"], { stdio: "inherit" });
let browser;
try {
  await waitForServer(server);
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : {});
  const context = await browser.newContext();
  const requests = [];
  const errors = [];
  let active = 0;
  let chainId = "0x38";
  let reject = false;
  let holdAuthorization;

  await context.exposeBinding("__zerozkWalletRequest", async ({ page }, args) => {
    const origin = new URL(page.url()).origin;
    const { method, params } = args;
    assert(methods.has(method), `Unexpected wallet RPC method ${method}`);
    requests.push({ method, origin });
    if (method === "eth_chainId") return { value: chainId };
    if (method === "eth_accounts" || method === "eth_requestAccounts") return { value: [accounts[active].address] };
    assert.equal(origin, new URL(walletUrl).origin, "The demo consumer must not invoke the wallet signer");
    assert.match(params[0], /^0x[\da-f]+$/i);
    assert.equal(params[1].toLowerCase(), accounts[active].address.toLowerCase());
    const signer = accounts[active];
    if (holdAuthorization) await holdAuthorization;
    if (reject) return { rejected: true };
    return { value: await signer.signMessage({ message: { raw: params[0] } }) };
  });
  await context.addInitScript(() => {
    const listeners = new Map();
    window.__zerozkWalletEmit = (event, value) => {
      for (const listener of listeners.get(event) ?? []) listener(value);
    };
    window.ethereum = {
      async request(args) {
        const response = await window.__zerozkWalletRequest(args);
        if (!response.rejected) return response.value;
        throw Object.assign(new Error("User rejected request"), { code: 4001 });
      },
      on(event, handler) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(handler);
      },
      removeListener(event, handler) {
        listeners.get(event)?.delete(handler);
      },
    };
  });
  context.on("page", (page) => page.on("pageerror", (error) => errors.push(error.message)));

  const page = await context.newPage();
  await page.goto(demoUrl);
  const status = page.locator("#wallet-status");
  const address = page.locator("#wallet-address");
  const notice = page.locator("#wallet-notice");
  const connect = page.locator("#connect-wallet");
  const sign = page.locator("#sign-wallet");
  const close = page.locator("#close-wallet");
  const open = page.locator("#derive-wallet");

  async function walletPopup(button) {
    const [popup] = await Promise.all([page.waitForEvent("popup"), button.click()]);
    await expect(popup).toHaveURL(new RegExp(`^${walletUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\?request=`));
    await expect(popup.locator("#authorize-wallet-action")).toBeEnabled();
    return popup;
  }

  async function confirm(button) {
    const popup = await walletPopup(button);
    await popup.locator("#authorize-wallet-action").click();
  }

  await expect(status).toHaveAttribute("data-state", "unavailable");
  await expect(sign).toBeDisabled();
  await connect.click();
  await expect(status).toHaveAttribute("data-state", "idle");
  await confirm(open);
  await expect(status).toHaveAttribute("data-state", "ready");
  const firstAddress = await address.textContent();
  assert.match(firstAddress, addressPattern);
  assert.equal(requests.filter(({ method }) => method === "personal_sign").length, 2);

  await confirm(sign);
  await expect(notice).toContainText("签名验证通过");
  await expect(address).toHaveText(firstAddress);
  assert.equal(requests.filter(({ method }) => method === "personal_sign").length, 4);

  await close.click();
  await expect(address).toHaveText("—");
  await confirm(open);
  await expect(address).toHaveText(firstAddress);

  const cancelledPopup = await walletPopup(sign);
  await cancelledPopup.locator("#cancel-wallet-action").click();
  await expect(notice).toContainText("已取消");
  await expect(address).toHaveText(firstAddress);

  const closedPopup = await walletPopup(sign);
  await closedPopup.close();
  await expect(notice).toContainText("已取消");

  await close.click();
  reject = true;
  await confirm(open);
  await expect(notice).toContainText("已取消");
  await expect(address).toHaveText("—");
  reject = false;

  let release;
  holdAuthorization = new Promise((resolve) => { release = resolve; });
  const beforeStaleAuthorization = requests.length;
  const stalePopup = await walletPopup(open);
  await stalePopup.locator("#authorize-wallet-action").click();
  await expect.poll(() => requests.slice(beforeStaleAuthorization).some(({ method }) => method === "personal_sign")).toBe(true);
  active = 1;
  await page.evaluate((account) => window.__zerozkWalletEmit("accountsChanged", [account]), accounts[active].address);
  release();
  holdAuthorization = undefined;
  await expect(status).toHaveAttribute("data-state", "unavailable");
  await expect(address).toHaveText("—");
  await expect(notice).toContainText("账户或网络已变更");
  await expect.poll(() => stalePopup.isClosed()).toBe(true);

  await connect.click();
  await confirm(open);
  await expect(status).toHaveAttribute("data-state", "ready");
  const secondAddress = await address.textContent();
  assert.match(secondAddress, addressPattern);
  assert.notEqual(secondAddress, firstAddress);

  const chainPopup = await walletPopup(sign);
  chainId = "0x61";
  await page.evaluate((value) => window.__zerozkWalletEmit("chainChanged", value), chainId);
  await expect(status).toHaveAttribute("data-state", "unavailable");
  await expect(address).toHaveText("—");
  await expect.poll(() => chainPopup.isClosed()).toBe(true);

  await connect.click();
  await expect(status).toHaveAttribute("data-state", "unavailable");
  await expect(open).toBeDisabled();
  assert.deepEqual(errors, []);
  assert(!server || server.exitCode === null, "0zk demo server exited while testing");
  console.log("0zk demo passed: derive, verified signing, repeat derivation, cancellation, rejection, account and chain changes.");
} finally {
  await browser?.close();
  server?.kill();
}
