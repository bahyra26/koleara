import Link from "next/link";
import { UserAvatar } from "@/components/ui/UserAvatar";
import type { TutorSearchResult } from "@/lib/contracts";
import { formatIdr } from "@/lib/formatters";
import {
  formatCoursePillLabel,
  formatDepartmentLabel,
  formatTutorLocationLabel,
  formatVerificationBadge,
  isPhysicsCourse,
  resolvePrimaryCourse,
} from "@/lib/tutorDisplay";

type TutorCardProps = {
  result: TutorSearchResult;
  activeCourseId?: string;
};

export function TutorCard({ result, activeCourseId }: TutorCardProps) {
  const { tutor, courses, matchScore, matchReasons } = result;
  const primaryCourse = resolvePrimaryCourse(tutor, courses, activeCourseId);
  const physicsTheme = isPhysicsCourse(primaryCourse?.id);
  const completedCount = tutor.completedSessions ?? 0;
  const reviewCount = tutor.reviewCount ?? 0;

  return (
    <article className="group flex flex-col justify-between rounded-[26px] border border-[#8EB4CE] bg-white p-3.5 transition-[transform,box-shadow,border-color] duration-150 hover:-translate-y-0.5 hover:border-[#3979A5] hover:shadow-[0_14px_32px_rgba(40,91,123,0.10)]">
      <div>
        {/* Top Pastel Banner with Verification & Match Score */}
        <div
          className={`relative flex h-[116px] w-full items-start justify-between rounded-[19px] p-3 transition-colors ${
            physicsTheme ? "bg-[#E6D5D5]" : "bg-[#E5EEF3]"
          }`}
        >
          <span className="inline-flex items-center rounded-full bg-white/85 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#285B7B]">
            {formatVerificationBadge(tutor.badge)}
          </span>
          {typeof matchScore === "number" ? (
            <span className="inline-flex items-center rounded-full bg-[#215273] px-2.5 py-0.5 text-[10.5px] font-semibold text-white tabular-nums">
              {Math.round(matchScore)}% match
            </span>
          ) : null}
        </div>

        {/* Overlapping Avatar + Course Pill */}
        <div className="px-2">
          <div className="-mt-11 inline-flex flex-col items-center">
            {tutor.avatarUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={tutor.avatarUrl}
                alt={tutor.name}
                className="h-[74px] w-[74px] rounded-full border-2 border-white object-cover shadow-xs transition-transform duration-150 group-hover:scale-[1.03]"
              />
            ) : (
              <UserAvatar
                tone={physicsTheme ? "rose" : "blue"}
                size="md"
                className="transition-transform duration-150 group-hover:scale-[1.03]"
              />
            )}
            <span
              className={`relative z-10 -mt-2.5 inline-flex items-center justify-center rounded-full px-3 py-0.5 text-[10.5px] font-medium tracking-tight shadow-2xs ${
                physicsTheme
                  ? "bg-[#E2CECE] text-[#2B2626]"
                  : "bg-[#8EB3CE] text-white"
              }`}
            >
              {formatCoursePillLabel(primaryCourse)}
            </span>
          </div>

          {/* Identity & DB Metadata */}
          <div className="mt-3">
            <h2 className="truncate text-[18px] font-semibold leading-snug text-[#263238]">
              {tutor.name}
            </h2>
            <p className="mt-0.5 truncate text-[12.5px] font-normal text-[#6C777C]">
              {formatDepartmentLabel(tutor.department)} · Class of{" "}
              {tutor.cohort}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-[#5B686D]">
              <span className="rounded-md bg-[#F2F6F9] px-2 py-0.5 text-[#285B7B]">
                {formatTutorLocationLabel(tutor.location)}
              </span>
              {tutor.languages && tutor.languages.length > 0 ? (
                <span className="rounded-md bg-[#F5F5F7] px-2 py-0.5">
                  {tutor.languages.map((l) => l.toUpperCase()).join("/")}
                </span>
              ) : null}
              {completedCount > 0 ? (
                <span className="rounded-md bg-[#F5F5F7] px-2 py-0.5 tabular-nums">
                  {completedCount} sessions
                </span>
              ) : null}
            </div>

            {matchReasons.length > 0 ? (
              <p className="mt-2 line-clamp-2 text-[11.5px] leading-snug text-[#5B686D]">
                {matchReasons.slice(0, 2).join(" • ")}
              </p>
            ) : (
              <p className="mt-2 line-clamp-2 text-[11.5px] leading-snug text-[#5B686D]">
                {tutor.bio}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Price + Rating + CTA */}
      <div className="mt-4 px-2 pb-1">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-[18px] font-bold tracking-tight text-[#1E272C] tabular-nums">
            {formatIdr(tutor.hourlyRate)}{" "}
            <span className="text-[12px] font-normal text-[#9AA4A9]">
              / hour
            </span>
          </p>

          <div className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#5B686D] tabular-nums">
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="#F3CE6B"
              aria-hidden="true"
              className="-translate-y-px"
            >
              <path d="M12 2.5c.42 0 .8.25.97.64l2.24 5.1 5.54.54c.42.04.78.33.91.74.13.4 0 .84-.32 1.12l-4.17 3.68 1.2 5.43c.09.41-.07.84-.41 1.09-.35.25-.81.28-1.18.06L12 18.08l-4.78 2.82c-.37.22-.83.19-1.18-.06a1.07 1.07 0 0 1-.41-1.09l1.2-5.43-4.17-3.68a1.07 1.07 0 0 1-.32-1.12c.13-.41.49-.7.91-.74l5.54-.54 2.24-5.1c.17-.39.55-.64.97-.64Z" />
            </svg>
            <span>
              {typeof tutor.rating === "number"
                ? `${tutor.rating.toFixed(1)}${reviewCount > 0 ? ` (${reviewCount})` : ""}`
                : "New"}
            </span>
          </div>
        </div>

        <Link
          href={`/tutor/${tutor.id}`}
          className="mt-3.5 inline-flex min-h-11 w-full items-center justify-center rounded-[11px] bg-[#3979A5] px-4 py-2.5 text-[13.5px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#2E668D] active:translate-y-px"
        >
          View Profile
        </Link>
      </div>
    </article>
  );
}
