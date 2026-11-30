import { verifyMidtransSignature } from "@/lib/validators";

const MAX_WEBHOOK_BODY_BYTES = 32 * 1024;

function getConvexSiteUrl(): string | undefined {
  return (
    process.env.CONVEX_SITE_URL?.trim() ||
    process.env.NEXT_PUBLIC_CONVEX_SITE_URL?.trim() ||
    process.env.NEXT_PUBLIC_CONVEX_URL
      ?.trim()
      .replace(".convex.cloud", ".convex.site")
      .replace(":3210", ":3211")
  );
}

export async function POST(request: Request) {
  const declaredLen = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLen) && declaredLen > MAX_WEBHOOK_BODY_BYTES) {
    return Response.json(
      { ok: false, error: "Webhook payload exceeds the 32 KB limit." },
      { status: 413 },
    );
  }

  let rawText = "";
  try {
    rawText = await request.text();
  } catch {
    return Response.json(
      { ok: false, error: "Failed to read webhook body." },
      { status: 400 },
    );
  }

  if (Buffer.byteLength(rawText, "utf8") > MAX_WEBHOOK_BODY_BYTES) {
    return Response.json(
      { ok: false, error: "Webhook payload exceeds the 32 KB limit." },
      { status: 413 },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return Response.json(
      { ok: false, error: "Webhook payload must be valid JSON." },
      { status: 400 },
    );
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return Response.json(
      { ok: false, error: "Webhook payload must be a JSON object." },
      { status: 400 },
    );
  }

  const body = parsed as Record<string, unknown>;
  const orderId = typeof body.order_id === "string" ? body.order_id.trim() : "";
  const statusCode =
    typeof body.status_code === "string" ? body.status_code.trim() : "";
  const grossAmount =
    typeof body.gross_amount === "string"
      ? body.gross_amount.trim()
      : typeof body.gross_amount === "number"
        ? String(body.gross_amount)
        : "";
  const signatureKey =
    typeof body.signature_key === "string" ? body.signature_key.trim() : "";

  if (!orderId || !statusCode || !grossAmount || !signatureKey) {
    return Response.json(
      { ok: false, error: "Missing required Midtrans notification fields." },
      { status: 400 },
    );
  }

  const localServerKey = process.env.MIDTRANS_SERVER_KEY?.trim();
  if (localServerKey) {
    const valid = await verifyMidtransSignature({
      orderId,
      statusCode,
      grossAmount,
      serverKey: localServerKey,
      signatureKey,
    });
    if (!valid) {
      return Response.json(
        { ok: false, error: "Invalid Midtrans signature." },
        { status: 401 },
      );
    }
  }

  const convexSiteUrl = getConvexSiteUrl();
  if (!convexSiteUrl) {
    return Response.json(
      { ok: false, error: "CONVEX_SITE_URL is not configured." },
      { status: 503 },
    );
  }

  try {
    const upstream = await fetch(`${convexSiteUrl}/midtrans/webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: rawText,
    });
    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: { "Content-Type": "application/json" },
    });
  } catch {
    return Response.json(
      { ok: false, error: "Failed to forward webhook to Convex." },
      { status: 502 },
    );
  }
}
