import { isLocalVaultProverEnabled } from "@/src/preview-prover/access";
import { previewProverCopy } from "@/src/preview-prover/copy";
import { readLocalVaultProverDocument } from "@/src/preview-prover/document";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const directory = process.env.FLAP_LOCAL_VAULT_PROVER_DIR;
  if (!directory || !isLocalVaultProverEnabled(request.headers)) {
    return new Response(null, { status: 404 });
  }

  const params = new URL(request.url).searchParams;
  const kind = params.get("kind");
  const requestId = params.get("requestId");
  if ((kind !== "shield" && kind !== "exit") || !requestId
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    return new Response(null, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const language = params.get("lang") === "zh" ? "zh" : "en";
  try {
    const { html, csp } = await readLocalVaultProverDocument(directory, language, { kind, requestId });
    return new Response(html, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Security-Policy": csp,
        "Content-Type": "text/html; charset=utf-8",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "SAMEORIGIN",
      },
    });
  } catch {
    return new Response(previewProverCopy[language].unavailable, {
      status: 503,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}
