import { headers } from "next/headers";
import { isLocalVaultProverEnabled } from "@/src/preview-prover/access";
import { VaultPreviewClient } from "@/src/shell/VaultPreviewClient";

export default async function ExamplePage() {
  const localVaultProverEnabled = process.env.NODE_ENV === "development" && isLocalVaultProverEnabled(await headers());
  return <VaultPreviewClient folderName="example" localVaultProverEnabled={localVaultProverEnabled} />;
}
