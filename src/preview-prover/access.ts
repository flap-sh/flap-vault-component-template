const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?$/;

export function isLocalVaultProverEnabled(headers: Pick<Headers, "get">) {
  return process.env.NODE_ENV === "development"
    && process.env.VERCEL !== "1"
    && Boolean(process.env.FLAP_LOCAL_VAULT_PROVER_DIR)
    && LOOPBACK_HOST.test(headers.get("host") ?? "")
    && headers.get("sec-fetch-site") !== "cross-site";
}
