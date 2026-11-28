import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

const PROOF_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

const QRIS_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/svg+xml",
]);

export async function validateStoredUpload(
  ctx: MutationCtx,
  storageId: Id<"_storage">,
  kind: "proof" | "qris_image" = "proof",
): Promise<
  | { ok: true }
  | {
      ok: false;
      code: "FILE_NOT_FOUND" | "FILE_TOO_LARGE" | "INVALID_FILE_TYPE";
      error: string;
    }
> {
  const meta = await ctx.db.system.get("_storage", storageId);
  if (!meta) {
    return {
      ok: false,
      code: "FILE_NOT_FOUND",
      error: "Uploaded file was not found in storage.",
    };
  }

  if (typeof meta.size === "number") {
    if (meta.size <= 0 || meta.size > MAX_UPLOAD_BYTES) {
      await ctx.storage.delete(storageId);
      return {
        ok: false,
        code: "FILE_TOO_LARGE",
        error: "Uploaded file must be larger than 0 bytes and at most 5 MB.",
      };
    }
  }

  if (typeof meta.contentType === "string" && meta.contentType.trim() !== "") {
    const normalizedMime = meta.contentType.split(";")[0]!.trim().toLowerCase();
    const allowed =
      kind === "qris_image" ? QRIS_IMAGE_MIME_TYPES : PROOF_MIME_TYPES;
    if (!allowed.has(normalizedMime)) {
      await ctx.storage.delete(storageId);
      return {
        ok: false,
        code: "INVALID_FILE_TYPE",
        error:
          kind === "qris_image"
            ? "Unsupported QRIS image format. Upload PNG, JPG, WebP, or SVG."
            : "Unsupported file format. Upload JPG, PNG, WebP, or PDF (max 5 MB).",
      };
    }
  }

  return { ok: true };
}
