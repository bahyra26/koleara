import type { Course, Tutor, TutorLocation } from "./contracts";

export function formatCoursePillLabel(
  course?: Pick<Course, "id" | "name">
): string {
  if (!course) return "Course";
  return course.name;
}

export function formatCourseOptionLabel(
  course: Pick<Course, "id" | "name" | "code">
): string {
  return course.code ? `${course.name} (${course.code})` : course.name;
}

export function formatCourseTabLabel(
  course: Pick<Course, "id" | "name">
): string {
  return course.name;
}

export function formatDepartmentLabel(department: string): string {
  return department.trim() || "ITS";
}

export function formatTopicLabel(topic: string): string {
  return topic.trim();
}

export function isPhysicsCourse(courseId?: string): boolean {
  return courseId === "course-fisika-dasar-1";
}

export function resolvePrimaryCourse(
  tutor: Pick<Tutor, "courseIds">,
  courses: Course[],
  preferredCourseId?: string
): Course | undefined {
  if (preferredCourseId && tutor.courseIds.includes(preferredCourseId)) {
    const matched = courses.find((c) => c.id === preferredCourseId);
    if (matched) return matched;
  }
  return courses[0];
}

export function formatVerificationBadge(badge?: "grade" | "asdos"): string {
  if (badge === "asdos") return "Verified Asdos";
  return "Verified Grade (≥ AB)";
}

export function formatTutorLocationLabel(location?: TutorLocation): string {
  switch (location) {
    case "online":
      return "Online";
    case "offline":
      return "Offline (ITS)";
    case "hybrid":
      return "Online & Offline (ITS)";
    default:
      return "Online & Offline (ITS)";
  }
}

export type BioSegment = {
  text: string;
  highlight?: boolean;
};

export function getTutorBioSegments(
  tutor: Pick<Tutor, "id" | "bio">
): BioSegment[] {
  return [{ text: tutor.bio }];
}

export type TimeSlotCell = {
  id: string;
  day: string;
  dayLabel: string;
  time: string;
  displayTime: string;
  available: boolean;
};

export type TutorDayColumn = {
  day: string;
  dayLabel: string;
  cells: TimeSlotCell[];
};

export type StructuredAvailabilitySlot = {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  isActive?: boolean;
};

const DOW_TO_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const SHORT_TO_ID_LABEL: Record<string, string> = {
  Mon: "Senin",
  Tue: "Selasa",
  Wed: "Rabu",
  Thu: "Kamis",
  Fri: "Jumat",
  Sat: "Sabtu",
  Sun: "Minggu",
};

const DAY_TO_SHORT: Record<string, string> = {
  senin: "Mon",
  monday: "Mon",
  mon: "Mon",
  selasa: "Tue",
  tuesday: "Tue",
  tue: "Tue",
  rabu: "Wed",
  wednesday: "Wed",
  wed: "Wed",
  kamis: "Thu",
  thursday: "Thu",
  thu: "Thu",
  jumat: "Fri",
  friday: "Fri",
  fri: "Fri",
  sabtu: "Sat",
  saturday: "Sat",
  sat: "Sat",
  minggu: "Sun",
  sunday: "Sun",
  sun: "Sun",
};

function normalizeSlotTime(raw: string): string | null {
  const match = raw.match(/(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hh = Number.parseInt(match[1]!, 10);
  const mm = Number.parseInt(match[2]!, 10);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/**
 * Builds the tutor's schedule columns strictly from real database slots
 * (`availabilitySlots` table if present, otherwise `tutor.slots`), with ZERO fabricated fallback slots.
 */
export function buildTutorScheduleMatrix(
  tutor: Pick<Tutor, "id" | "slots">,
  availabilitySlots?: ReadonlyArray<StructuredAvailabilitySlot>
): TutorDayColumn[] {
  const byDay = new Map<string, Set<string>>();
  const orderedDays: string[] = [];

  const pushSlot = (shortDay: string, time: string) => {
    if (!byDay.has(shortDay)) {
      byDay.set(shortDay, new Set());
      orderedDays.push(shortDay);
    }
    byDay.get(shortDay)!.add(time);
  };

  const activeStructured = (availabilitySlots ?? []).filter(
    (s) => s.isActive !== false
  );

  if (activeStructured.length > 0) {
    for (const slot of activeStructured) {
      const shortDay = DOW_TO_SHORT[slot.dayOfWeek];
      const time = normalizeSlotTime(slot.startTime);
      if (shortDay && time) {
        pushSlot(shortDay, time);
      }
    }
  } else {
    for (const raw of tutor.slots) {
      const parts = raw.trim().split(/\s+/);
      const dayKey = (parts[0] ?? "").toLowerCase();
      const shortDay = DAY_TO_SHORT[dayKey];
      const exactTime = normalizeSlotTime(raw);
      if (!shortDay || !exactTime) continue;
      pushSlot(shortDay, exactTime);
    }
  }

  return orderedDays.map((day) => {
    const dayLabel = SHORT_TO_ID_LABEL[day] ?? day;
    const times = Array.from(byDay.get(day) ?? []).sort();
    return {
      day,
      dayLabel,
      cells: times.map((time) => {
        const [hh, mm] = time.split(":");
        return {
          id: `${day} ${time}`,
          day,
          dayLabel,
          time,
          displayTime: `${hh}:${mm} WIB`,
          available: true,
        };
      }),
    };
  });
}
