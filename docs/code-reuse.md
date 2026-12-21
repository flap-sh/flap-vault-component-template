# Code reuse and cleanup

Start with a built-in example or an existing SDK/UI export that exercises the same behavior. Trace one caller through preview, checking, and packaging before creating a new abstraction.

| Area | Start here |
| --- | --- |
| Vault and Mini App authoring | [`@/src/sdk`](../src/sdk/index.ts), [`@/src/ui`](../src/ui/index.ts), [UI patterns](ui-pattern-snippets.md), and [built-in examples](../src/vaults) |
| Contract operations and host context | [SDK reference](sdk.md), [resolved contract policy](resolved-contracts.md), and [runtime provider](../src/sdk/runtime.tsx) |
| Host-owned media and clipboard | Existing SDK/UI exports and the [media upload](media-upload.md), [NFT images](vault-v2-nft-metadata-image.md), and [copy](copy-button.md) guides |
| Local preview | [preview query parsing](../src/shell/previewSearchParams.ts), [surface selection](../src/shell/previewSurface.ts), and [preview process helpers](../scripts/preview-process.mjs) |
| Artifact creation and distribution | [Vault checker](../scripts/vault-check.mjs), [runtime entry points](../tsup.runtime.config.ts), and [runtime package builder](../scripts/build-runtime-package.mjs) |

Use the public SDK and UI entry points in artifact code. Common behavior belongs in the relevant SDK/UI module when multiple packages need the same contract and the change fits the release workflow. Keep preview-only state and fixtures in the preview shell. Follow [the runtime module contract](runtime-module-contract.md) when a capability also affects Workbench or the host.

Before removing code, check the TSUP entry points, generated npm exports, app and Vault routes, `src/vaults/index.ts`, ZIP fields and required filenames, E2E scripts, and documentation commands. A demo that provides a proof fixture or a developer workflow entry still has a caller. Check published compatibility before changing a supported API, manifest, or checker rule.

Declare shared policy in its owning module. During a version update, derive source identity from the release channel and verify the exact package version and gitHead. Align published contract inputs in the template, Workbench, and host, following the [release status](main-migration.md). Distinguish a new source ZIP from an existing artifact whose published bytes and proof stay valid.

Run `yarn lint`, `yarn typecheck`, and focused tests for affected SDK, preview, checker, and package behavior. For publication, follow the existing freshness, build, and package-verification checks.
