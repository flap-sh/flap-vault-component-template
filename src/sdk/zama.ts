import type { ZamaEncrypt } from "./zamaEncryption";
import type { ZamaPublicDecrypt } from "./zamaPublic";

/** Host-only entry. Keep the web transport and worker out of unrelated browser builds. */
export const encryptZamaUint64: ZamaEncrypt = async (input) => {
  if (typeof window === "undefined") throw new Error("zama/browser-required");
  const { encryptZamaInput } = await import("./zamaBrowser");
  return encryptZamaInput(input);
};

/** Public settlement outputs only. No signer or user-decryption permit. */
export const decryptZamaPublicValues: ZamaPublicDecrypt = async (handles) => {
  if (typeof window === "undefined") throw new Error("zama/browser-required");
  const { decryptPublicOutputs } = await import("./zamaBrowser");
  return decryptPublicOutputs(handles);
};
