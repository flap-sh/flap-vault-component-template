import { headers } from "next/headers";
import { VaultPreviewClient } from "@/src/shell/VaultPreviewClient";

export default async function ExamplePage({ searchParams }: { searchParams: Promise<{ localZama?: string }> }) {
  if (process.env.NODE_ENV === "development" && (await searchParams).localZama === "1") {
    const host = (await headers()).get("host") ?? "";
    if (/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) {
      const { LocalZamaDemo } = await import("@/examples/milla-zama/LocalZamaDemo");
      return <LocalZamaDemo />;
    }
  }
  return <VaultPreviewClient folderName="example" />;
}
