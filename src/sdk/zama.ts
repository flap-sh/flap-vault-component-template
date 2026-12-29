import type { ZamaEncrypt } from "./zamaEncryption";

/** Host-only entry. Keep the web transport and worker out of unrelated browser builds. */
export const encryptZamaUint64: ZamaEncrypt = async (input) => {
  if (typeof window === "undefined") throw new Error("zama/browser-required");
  const { encryptZamaInput } = await import("./zamaBrowser");
  return encryptZamaInput(input);
};
