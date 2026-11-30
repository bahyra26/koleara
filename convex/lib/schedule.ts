import type { MutationCtx } from "../_generated/server";
import {
  buildTutorScheduleMatrix,
  type StructuredAvailabilitySlot,
} from "../../lib/tutorDisplay";

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const WIB_OFFSET_MS = 7 * 3_600_000;
const DOW_TO_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export const ACTIVE_LOCK_STATUSES = new Set([
  "accepted",
  "paid",
  "tutor_marked_done",
  "disputed",
  "completed",
]);

export function expandBookingSlotWindows(row: {
  startAt: number;
  durationMinutes: number;
  sessionCount?: number;
  completedSessionsCount?: number;
  status: string;
}): Array<{ startAt: number; endAt: number }> {
  const durMs = row.durationMinutes * 60_000;
  if (row.status === "completed") {
    return [{ startAt: row.startAt, endAt: row.startAt + durMs }];
  }
  const total = row.sessionCount ?? 1;
  const done = row.completedSessionsCount ?? 0;
  const remaining = Math.max(1, total - done);
  const windows: Array<{ startAt: number; endAt: number }> = [];
  for (let k = 0; k < remaining; k += 1) {
    const s = row.startAt + k * WEEK_MS;
    windows.push({ startAt: s, endAt: s + durMs });
  }
  return windows;
}

export async function hasTutorScheduleConflict(
  ctx: MutationCtx,
  params: {
    tutorId: string;
    startAt: number;
    durationMinutes: number;
    sessionCount?: number;
    completedSessionsCount?: number;
    status?: string;
    excludeBookingAppId?: string;
  },
): Promise<boolean> {
  const count = params.sessionCount ?? 1;
  const candidateWindows = expandBookingSlotWindows({
    startAt: params.startAt,
    durationMinutes: params.durationMinutes,
    sessionCount: count,
    completedSessionsCount: params.completedSessionsCount ?? 0,
    status: params.status ?? "accepted",
  });
  const windowStart = params.startAt - 3 * WEEK_MS - 60 * 60_000;
  const windowEnd =
    params.startAt + (count - 1) * WEEK_MS + params.durationMinutes * 60_000;

  const tutorBookings = await ctx.db
    .query("bookings")
    .withIndex("by_tutorId_and_startAt", (q) =>
      q
        .eq("tutorId", params.tutorId)
        .gt("startAt", windowStart)
        .lt("startAt", windowEnd),
    )
    .take(1000);

  return tutorBookings.some((other) => {
    if (params.excludeBookingAppId && other.appId === params.excludeBookingAppId) {
      return false;
    }
    if (!ACTIVE_LOCK_STATUSES.has(other.status)) return false;
    const otherWindows = expandBookingSlotWindows(other);
    return candidateWindows.some((cand) =>
      otherWindows.some(
        (ow) => cand.startAt < ow.endAt && ow.startAt < cand.endAt,
      ),
    );
  });
}

export function matchesTutorAvailableSlot(
  startAtMs: number,
  tutor: { id: string; slots: string[] },
  availabilitySlots?: ReadonlyArray<StructuredAvailabilitySlot>,
): boolean {
  if (!Number.isFinite(startAtMs)) return false;
  const wibDate = new Date(startAtMs + WIB_OFFSET_MS);
  if (wibDate.getUTCSeconds() !== 0 || wibDate.getUTCMilliseconds() !== 0) {
    return false;
  }
  const shortDay = DOW_TO_SHORT[wibDate.getUTCDay()];
  const hh = String(wibDate.getUTCHours()).padStart(2, "0");
  const mm = String(wibDate.getUTCMinutes()).padStart(2, "0");
  const targetSlotId = `${shortDay} ${hh}:${mm}`;

  const matrix = buildTutorScheduleMatrix(tutor, availabilitySlots);
  for (const col of matrix) {
    for (const cell of col.cells) {
      if (cell.id === targetSlotId) {
        return true;
      }
    }
  }
  return false;
}
