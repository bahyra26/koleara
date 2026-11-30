import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

export type StorageReferenceTable =
  | "payments"
  | "tutorApplications"
  | "payouts"
  | "paymentConfigs"
  | "users"
  | "tutors";

export async function isStorageIdAlreadyReferenced(
  ctx: QueryCtx | MutationCtx,
  storageId: Id<"_storage">,
  allowSameDoc?: { table: StorageReferenceTable; appId: string },
): Promise<boolean> {
  const [payments, apps, payouts, paymentConfig, users, tutors] =
    await Promise.all([
      ctx.db
        .query("payments")
        .withIndex("by_proofStorageId", (q) => q.eq("proofStorageId", storageId))
        .take(2),
      ctx.db
        .query("tutorApplications")
        .withIndex("by_proofStorageId", (q) => q.eq("proofStorageId", storageId))
        .take(2),
      ctx.db
        .query("payouts")
        .withIndex("by_proofStorageId", (q) => q.eq("proofStorageId", storageId))
        .take(2),
      ctx.db
        .query("paymentConfigs")
        .withIndex("by_key", (q) => q.eq("key", "default"))
        .first(),
      ctx.db
        .query("users")
        .withIndex("by_avatarStorageId", (q) => q.eq("avatarStorageId", storageId))
        .take(2),
      ctx.db
        .query("tutors")
        .withIndex("by_avatarStorageId", (q) => q.eq("avatarStorageId", storageId))
        .take(2),
    ]);

  if (
    payments.some(
      (row) =>
        !(allowSameDoc?.table === "payments" && row.appId === allowSameDoc.appId),
    )
  ) {
    return true;
  }
  if (
    apps.some(
      (row) =>
        !(
          allowSameDoc?.table === "tutorApplications" &&
          row.appId === allowSameDoc.appId
        ),
    )
  ) {
    return true;
  }
  if (
    payouts.some(
      (row) =>
        !(allowSameDoc?.table === "payouts" && row.appId === allowSameDoc.appId),
    )
  ) {
    return true;
  }
  if (
    paymentConfig?.qrisStorageId === storageId &&
    !(
      allowSameDoc?.table === "paymentConfigs" &&
      paymentConfig.key === allowSameDoc.appId
    )
  ) {
    return true;
  }
  if (
    users.some(
      (row) =>
        !(allowSameDoc?.table === "users" && row.appId === allowSameDoc.appId),
    )
  ) {
    return true;
  }
  if (
    tutors.some(
      (row) =>
        !(allowSameDoc?.table === "tutors" && row.appId === allowSameDoc.appId),
    )
  ) {
    return true;
  }
  return false;
}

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
]);

export async function validateStoredUpload(
  ctx: MutationCtx,
  storageId: Id<"_storage">,
  kind: "proof" | "qris_image" = "proof",
  options?: { deleteOnInvalid?: boolean },
): Promise<
  | { ok: true }
  | {
      ok: false;
      code: "FILE_NOT_FOUND" | "FILE_TOO_LARGE" | "INVALID_FILE_TYPE";
      error: string;
    }
> {
  const deleteOnInvalid = options?.deleteOnInvalid ?? true;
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
      if (deleteOnInvalid) {
        await ctx.storage.delete(storageId);
      }
      return {
        ok: false,
        code: "FILE_TOO_LARGE",
        error: "Uploaded file must be larger than 0 bytes and at most 5 MB.",
      };
    }
  }

  const normalizedMime =
    typeof meta.contentType === "string"
      ? meta.contentType.split(";")[0]!.trim().toLowerCase()
      : "";
  const allowed =
    kind === "qris_image" ? QRIS_IMAGE_MIME_TYPES : PROOF_MIME_TYPES;
  if (!normalizedMime || !allowed.has(normalizedMime)) {
    if (deleteOnInvalid) {
      await ctx.storage.delete(storageId);
    }
    return {
      ok: false,
      code: "INVALID_FILE_TYPE",
      error:
        kind === "qris_image"
          ? "Unsupported QRIS image format. Upload PNG, JPG, or WebP."
          : "Unsupported file format. Upload JPG, PNG, WebP, or PDF (max 5 MB).",
    };
  }

  return { ok: true };
}
