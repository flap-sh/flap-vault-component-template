import assert from "node:assert/strict";
import test from "node:test";
import { readPreviewSurface, previewSurfaceHref } from "./previewSurface.ts";
import { readBooleanParam, readMarketPhaseParam, readNumberParam, readPreviewWalletParam } from "./previewSearchParams.ts";

test("defaults to vault UI and preserves the existing custom alias", () => {
  assert.equal(readPreviewSurface(new URLSearchParams()), "vault-ui");
  assert.equal(readPreviewSurface(new URLSearchParams("tab=custom")), "launch-config");
  assert.equal(readPreviewSurface(new URLSearchParams("surface=vault-ui&tab=custom")), "vault-ui");
  assert.equal(readPreviewSurface(new URLSearchParams("surface=launch-config")), "launch-config");
});

test("switching surfaces preserves runtime targets and locale, removing the old alias", () => {
  const href = previewSurfaceHref("/example", "lang=zh&chainId=56&factoryAddress=0xabc&tab=custom", "vault-ui");
  const params = new URL(href, "http://localhost:3001").searchParams;
  assert.equal(params.get("surface"), "vault-ui");
  assert.equal(params.get("lang"), "zh");
  assert.equal(params.get("chainId"), "56");
  assert.equal(params.get("factoryAddress"), "0xabc");
  assert.equal(params.has("tab"), false);
});

test("switching surfaces preserves legacy preview overrides for both shells", () => {
  const walletAddress = "0x1234567890123456789012345678901234567890";
  const query = new URLSearchParams({
    phase: "dex-listed",
    listed: "TRUE",
    walletState: "wrong-network",
    walletAddress,
    chainId: "Infinity",
  });
  const href = previewSurfaceHref("/example", query.toString(), "launch-config");
  const params = new URL(href, "http://localhost:3001").searchParams;

  assert.equal(readMarketPhaseParam(params), "dex-listed");
  assert.equal(readBooleanParam(params, "isListed", "listed"), true);
  assert.equal(readNumberParam(params, "chainId"), undefined);
  assert.deepEqual(readPreviewWalletParam(params), {
    address: walletAddress,
    chainId: 1,
    isConnected: true,
    canSwitchChain: false,
  });
});
