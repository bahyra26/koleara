import { v } from "convex/values";
import { mutation } from "./_generated/server";
import { resolveActorUser } from "./lib/auth";

export const generateUploadUrl = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    actorUserId: v.optional(v.string()),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      data: v.object({ uploadUrl: v.string() }),
    }),
    v.object({
      ok: v.literal(false),
      error: v.string(),
      code: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActorUser(ctx, {
      sessionToken: args.sessionToken,
      fallbackUserId: args.actorUserId,
      nowMs: Date.now(),
    });
    if (!actor) {
      return {
        ok: false as const,
        code: "UNAUTHORIZED",
        error: "Please sign in first to upload files.",
      };
    }

    const uploadUrl = await ctx.storage.generateUploadUrl();
    return {
      ok: true as const,
      data: { uploadUrl },
    };
  },
});
