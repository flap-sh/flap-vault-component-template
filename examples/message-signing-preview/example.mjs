import { sdk } from "./sdk.mjs";

const button = document.querySelector("button");
const output = document.querySelector("output");
button.addEventListener("click", async () => {
  button.disabled = true;
  try {
    const result = await sdk.signing.open();
    if (result.status !== "ready") {
      output.textContent = result.status;
      return;
    }
    const bytes = new TextEncoder().encode(result.signature);
    try {
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      output.textContent = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    } finally {
      bytes.fill(0);
    }
  } finally {
    button.disabled = false;
  }
});
