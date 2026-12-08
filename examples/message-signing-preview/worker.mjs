self.onmessage = async ({ data: signature }) => {
  const bytes = new TextEncoder().encode(signature.toLowerCase());
  try {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    self.postMessage(Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""));
  } finally {
    bytes.fill(0);
  }
};
