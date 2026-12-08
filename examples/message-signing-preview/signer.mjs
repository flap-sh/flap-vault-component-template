import { appOrigin, isAccount, isRequest, isSignature, message, messageHex, templateOrigin, testChain } from "./protocol.mjs";

const params = new URLSearchParams(location.hash.slice(1));
const request = params.get("request");
const origin = params.get("origin");
const expectedAccount = params.get("account");
const opener = window.opener;
const button = document.querySelector("button");
document.querySelector("pre").textContent = message;

function result(status, details = {}) {
  opener?.postMessage({ request, status, ...details }, origin);
}

button.disabled = !opener || !isRequest(request) || ![appOrigin, templateOrigin].includes(origin) ||
  (origin === templateOrigin && !isAccount(expectedAccount));
button.addEventListener("click", async () => {
  button.disabled = true;
  const provider = window.ethereum;
  if (!provider?.request || !provider.on || !provider.removeListener) return result("unavailable");

  let changed = false;
  const invalidate = () => { changed = true; };
  try {
    const [account] = await provider.request({ method: "eth_requestAccounts" });
    if (!isAccount(account)) return result("unavailable");
    if (expectedAccount && account.toLowerCase() !== expectedAccount.toLowerCase()) return result("context-changed");

    for (const event of ["accountsChanged", "chainChanged", "disconnect"]) provider.on(event, invalidate);
    if (await provider.request({ method: "eth_chainId" }) !== testChain) return result("wrong-chain");
    const signature = await provider.request({ method: "personal_sign", params: [messageHex(), account] });
    if (!isSignature(signature)) return result("failed");
    const [current] = await provider.request({ method: "eth_accounts" });
    if (changed || current?.toLowerCase() !== account.toLowerCase() ||
      await provider.request({ method: "eth_chainId" }) !== testChain || changed) return result("context-changed");

    result("ready", { signature });
  } catch (error) {
    result(changed ? "context-changed" : error?.code === 4001 ? "cancelled" : "failed");
  } finally {
    for (const event of ["accountsChanged", "chainChanged", "disconnect"]) provider.removeListener(event, invalidate);
  }
});
