import { sdk } from "./sdk.mjs";

const button = document.querySelector("button");
const output = document.querySelector("output");
button.addEventListener("click", async () => {
  button.disabled = true;
  try {
    const result = await sdk.signing.open();
    output.textContent = result.status === "ready" ? result.fingerprint : result.status;
  } finally {
    button.disabled = false;
  }
});
