import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  formatIdr,
  formatShortName,
  formatWhatsappHref,
  formatWibClockTime,
  parseWibDateTimeLocal,
  resolveNextSlotTimestampWib,
  toWibDateTimeLocalValue,
} from "@/lib/formatters";
import { buildTutorScheduleMatrix } from "@/lib/tutorDisplay";
import { calculateBriefMatchScore, rankVerifiedTutors } from "@/lib/matching";
import {
  authService,
  bookingService,
  chatService,
  DEMO_STORAGE_KEY,
  hydrateDemoStore,
  isValidDemoState,
  paymentService,
  resetDemoStore,
  tutorService,
} from "@/lib/mock";
import { applyRemoteCollections, getDemoStateSnapshot } from "@/lib/mock/store";
import { DELETE, GET, PATCH, POST } from "@/app/api/[...slug]/route";
import {
  escapeHtml,
  evaluateCancellationRefund,
  extractCohortYearFromNrp,
  extractNrpFromItsEmail,
  isSafeHttpsUrl,
  sanitizeReturnPath,
  sha512Hex,
  validateDemoOtp,
  validateItsEmail,
  validateMeetingLinkOrLocation,
  validateWhatsappNumber,
  verifyMidtransSignature,
} from "@/lib/validators";
import { computePilotMetrics } from "@/lib/metrics";
import { POST as MIDTRANS_WEBHOOK_POST } from "@/app/api/midtrans/webhook/route";
import {
  isAdminRequestAuthorized,
  isDemoFallbackAllowed,
} from "@/convex/lib/auth";
import { buildMimeEmail, isValidSmtpEmailAddress } from "@/convex/lib/mime";
import { validateStoredUpload } from "@/convex/lib/storageValidation";
import {
  buildOtpEmailHtml,
  resolveEmailProvider,
} from "@/convex/notifications";
import {
  getMe,
  getUserById,
  listUsers,
  loginAdminWithKey,
  revokeExpiredSession,
  updateOnboardingProfile,
  verifyEmailOtp,
} from "@/convex/auth";
import {
  getBookingForMidtransInternal,
  getCheckoutByBooking,
  handleMidtransWebhookInternal,
  simulateVerification,
  submitDemoProof,
} from "@/convex/payments";
import {
  cancelSession,
  confirmAndReviewSession,
  createDirectBooking,
  disputeSession,
  getBookingById,
  getSessionDetail,
  markTutorDone,
  updateMeetingLink,
} from "@/convex/bookings";
import {
  createPayoutBatch,
  listDisputedBookings,
  listPendingPayments,
  listReadyPayouts,
  rejectTutorApplication,
  resolveDispute,
} from "@/convex/admin";
import { ensureSeeded, resetDemoData } from "@/convex/seed";
import {
  submitApplication,
  upsertTutorAvailabilitySlots,
} from "@/convex/tutors";
import {
  getOrCreateConversation,
  listConversations,
  markRead,
  sendMessage,
} from "@/convex/chat";

beforeEach(() => {
  resetDemoStore();
});

describe("validators & WIB formatters", () => {
  it("normalizes and validates 10-digit ITS student emails", () => {
    const ok = validateItsEmail("  0000000099@STUDENT.ITS.AC.ID ");
    assert.equal(ok.valid, true);
    assert.equal(ok.normalized, "0000000099@student.its.ac.id");

    assert.equal(validateItsEmail("123@student.its.ac.id").valid, false);
    assert.equal(validateItsEmail("0000000001@gmail.com").valid, false);
    assert.equal(validateDemoOtp("123456").valid, true);
    assert.equal(validateDemoOtp("000000").valid, false);
  });

  it("enforces internal return-path allowlist and strips disallowed queries", () => {
    assert.equal(sanitizeReturnPath("https://evil.example/x"), "/cari");
    assert.equal(sanitizeReturnPath("//evil.example"), "/cari");
    assert.equal(sanitizeReturnPath("/\\evil.example"), "/cari");
    assert.equal(sanitizeReturnPath("/admin"), "/cari");
    assert.equal(
      sanitizeReturnPath("/tutor/tutor-nadia?startChat=1&evil=2"),
      "/tutor/tutor-nadia"
    );
    assert.equal(
      sanitizeReturnPath("/cari?course=course-kalkulus-1&drop=1"),
      "/cari?course=course-kalkulus-1"
    );
  });

  it("parses valid WIB datetime-local values and rejects calendar rollover", () => {
    const valid = parseWibDateTimeLocal("2027-02-28T19:00");
    assert.notEqual(valid, null);
    assert.equal(toWibDateTimeLocalValue(valid!), "2027-02-28T19:00");
    assert.equal(parseWibDateTimeLocal("2027-02-31T19:00"), null);
    assert.match(formatIdr(45000), /45\.000/);

    const matrix = buildTutorScheduleMatrix({
      id: "tutor-nadia",
      slots: ["Senin 18:30 WIB", "Rabu 19:00 WIB", "Sabtu 10:00 WIB"],
    });
    assert.equal(matrix.length, 3);
    assert.deepEqual(
      matrix.map((col) => col.day),
      ["Mon", "Wed", "Sat"]
    );
    assert.equal(
      matrix[0]?.cells.find((c) => c.id === "Mon 18:30")?.available,
      true
    );
    assert.equal(
      matrix[2]?.cells.find((c) => c.id === "Sat 10:00")?.available,
      true
    );

    const baseMonMorning = parseWibDateTimeLocal("2027-03-01T09:00")!; // Mon 09:00 WIB
    const sameDayEvening = resolveNextSlotTimestampWib(
      "Mon 18:30",
      baseMonMorning
    );
    assert.equal(toWibDateTimeLocalValue(sameDayEvening!), "2027-03-01T18:30");
    assert.equal(formatWibClockTime(sameDayEvening!), "18:30");

    // Past time on same Monday rolls to next Monday (+7d)
    const nextWeekMon = resolveNextSlotTimestampWib(
      "Mon 08:00",
      baseMonMorning
    );
    assert.equal(toWibDateTimeLocalValue(nextWeekMon!), "2027-03-08T08:00");
    assert.equal(resolveNextSlotTimestampWib("Invalid 99:00"), null);
  });
});

describe("store validation & cross-tab sync", () => {
  it("rejects malformed nested array elements in DemoState", () => {
    assert.equal(
      isValidDemoState({
        version: 1,
        currentUserId: null,
        lastLearnerId: null,
        users: [null],
        courses: [],
        tutors: [{}],
        tutorApplications: [],
        conversations: [],
        messages: [],
        bookings: [],
        payments: [],
      }),
      false
    );
  });

  it("clears corrupt localStorage and merges external tab writes before mutating", () => {
    const map = new Map<string, string>();
    const fakeWindow = {
      localStorage: {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => {
          map.set(k, v);
        },
        removeItem: (k: string) => {
          map.delete(k);
        },
      },
      addEventListener: () => {},
    };
    Object.defineProperty(globalThis, "window", {
      value: fakeWindow,
      configurable: true,
    });

    try {
      map.set(DEMO_STORAGE_KEY, "{broken-json");
      hydrateDemoStore();
      assert.equal(map.has(DEMO_STORAGE_KEY), false);

      // Simulate Tab 1 message write
      const sent1 = chatService.sendMessage({
        conversationId: "conv-demo-seed-1",
        senderId: "user-learner-demo",
        content: "Pesan tab 1",
      });
      assert.equal(sent1.ok, true);

      // Simulate Tab 2 appending another message directly in localStorage
      const saved = JSON.parse(map.get(DEMO_STORAGE_KEY)!);
      saved.messages.push({
        id: "msg-tab-2",
        conversationId: "conv-demo-seed-1",
        senderId: "user-tutor-1",
        type: "text",
        content: "Balasan tab 2",
        createdAt: Date.now() + 1,
      });
      map.set(DEMO_STORAGE_KEY, JSON.stringify(saved));

      // Tab 1 writes again without having received a storage event yet
      const sent3 = chatService.sendMessage({
        conversationId: "conv-demo-seed-1",
        senderId: "user-learner-demo",
        content: "Pesan lanjutan tab 1",
      });
      assert.equal(sent3.ok, true);

      const allContents = chatService
        .listMessages("conv-demo-seed-1")
        .map((m) => m.content);
      assert.equal(allContents.includes("Balasan tab 2"), true);
      assert.equal(allContents.includes("Pesan lanjutan tab 1"), true);
    } finally {
      Reflect.deleteProperty(globalThis, "window");
    }
  });
});

describe("tutor search, offers, overlap, expired check, and checkout", () => {
  it("treats maxBudget=0 as zero Rupiah instead of disabling filter", () => {
    const zeroResults = tutorService.search({ maxBudget: 0 });
    assert.equal(zeroResults.length, 0);

    const integralResults = tutorService.search({
      query: "Integral",
      maxBudget: 45000,
    });
    assert.equal(integralResults.length > 0, true);
    assert.equal(
      integralResults.every(
        (r) => r.tutor.hourlyRate <= 45000 && typeof r.matchScore === "number"
      ),
      true
    );

    const onlineIds = tutorService
      .search({ location: "online" })
      .map((r) => r.tutor.id)
      .sort();
    assert.deepEqual(onlineIds, ["tutor-alya", "tutor-nadia", "tutor-salsa"]);

    const offlineIds = tutorService
      .search({ location: "offline" })
      .map((r) => r.tutor.id)
      .sort();
    assert.deepEqual(offlineIds, ["tutor-dimas", "tutor-nadia", "tutor-raka"]);

    const mondayIds = tutorService
      .search({ scheduleQuery: "Monday" })
      .map((r) => r.tutor.id)
      .sort();
    assert.deepEqual(mondayIds, ["tutor-nadia", "tutor-salsa"]);

    // English keyword search matches Indonesian stored courses & topics
    const derivativesIds = tutorService
      .search({ query: "Derivatives" })
      .map((r) => r.tutor.id);
    assert.equal(derivativesIds.includes("tutor-nadia"), true);
    assert.equal(
      tutorService.search({ query: "Basic Physics" }).length,
      3
    );
  });

  it("prevents self-verification on Jadi Tutor submission", () => {
    const beforeCount = tutorService.search({}).length;
    const sub = tutorService.submitApplication({
      userId: "user-learner-demo",
      name: "Bima Pratama",
      courseIds: ["course-kalkulus-1"],
      topics: ["Turunan"],
      bio: "Pernah dapat nilai A Kalkulus 1 semester lalu.",
      hourlyRateRaw: "40000",
      slots: ["Senin 18:30 WIB"],
    });
    assert.equal(sub.ok, true);
    if (sub.ok) assert.equal(sub.data.status, "pending");
    assert.equal(tutorService.search({}).length, beforeCount);
  });

  it("enforces role, expiry, overlap, double-accept, and full QRIS payment lifecycle", () => {
    const signup = authService.verifyDemoOtp({
      email: "0000000088@student.its.ac.id",
      otp: "123456",
      mode: "signup",
      name: "Rina Tester",
    });
    assert.equal(signup.ok, true);
    if (!signup.ok) return;

    const conv = chatService.getOrCreateConversation(
      signup.data.id,
      "tutor-nadia"
    );
    assert.equal(conv.ok, true);
    if (!conv.ok) return;
    assert.equal(conv.data.id.includes(signup.data.id), false);

    const slotStart = Date.now() + 2 * 60 * 60 * 1000;
    const offer1 = bookingService.createOffer({
      conversationId: conv.data.id,
      actorUserId: "user-tutor-1",
      courseId: "course-kalkulus-1",
      topic: "Integral Tentu",
      startAt: slotStart,
      priceRaw: 45000,
    });
    assert.equal(offer1.ok, true);
    if (!offer1.ok) return;

    // Tutor cannot accept own offer
    const tutorAccept = bookingService.acceptOffer({
      bookingId: offer1.data.id,
      actorUserId: "user-tutor-1",
    });
    assert.equal(tutorAccept.ok, false);

    // Learner accepts offer1
    const accepted = bookingService.acceptOffer({
      bookingId: offer1.data.id,
      actorUserId: signup.data.id,
    });
    assert.equal(accepted.ok, true);

    // Duplicate acceptance blocked
    const dupAccept = bookingService.acceptOffer({
      bookingId: offer1.data.id,
      actorUserId: signup.data.id,
    });
    assert.equal(dupAccept.ok, false);
    if (!dupAccept.ok) assert.equal(dupAccept.code, "ALREADY_ACCEPTED");

    // Overlapping offer for same tutor on another conversation is rejected on accept
    const overlapOffer = bookingService.createOffer({
      conversationId: "conv-demo-seed-1",
      actorUserId: "user-tutor-1",
      courseId: "course-kalkulus-1",
      topic: "Turunan",
      startAt: slotStart + 30 * 60 * 1000,
      priceRaw: 45000,
    });
    assert.equal(overlapOffer.ok, true);
    if (overlapOffer.ok) {
      const conflictAccept = bookingService.acceptOffer({
        bookingId: overlapOffer.data.id,
        actorUserId: "user-learner-demo",
      });
      assert.equal(conflictAccept.ok, false);
      if (!conflictAccept.ok) {
        assert.equal(conflictAccept.code, "SCHEDULE_CONFLICT");
      }
    }

    // Expired offer check: create an offer 50ms ahead, wait 70ms, then try accepting
    const shortOffer = bookingService.createOffer({
      conversationId: conv.data.id,
      actorUserId: "user-tutor-1",
      courseId: "course-kalkulus-1",
      topic: "Limit & Kekontinuan",
      startAt: Date.now() + 30,
      priceRaw: 45000,
    });
    assert.equal(shortOffer.ok, true);
    const waitUntil = Date.now() + 50;
    while (Date.now() < waitUntil) {
      // spin briefly for deterministic expiry check
    }
    if (shortOffer.ok) {
      const expiredAccept = bookingService.acceptOffer({
        bookingId: shortOffer.data.id,
        actorUserId: signup.data.id,
      });
      assert.equal(expiredAccept.ok, false);
      if (!expiredAccept.ok) assert.equal(expiredAccept.code, "OFFER_EXPIRED");
    }

    // Checkout lifecycle: start -> submit proof -> reject -> retry -> approve -> block repeat
    const started = paymentService.startPayment({
      bookingId: offer1.data.id,
      actorUserId: signup.data.id,
    });
    assert.equal(started.ok, true);

    const submitted1 = paymentService.submitDemoProof({
      bookingId: offer1.data.id,
      actorUserId: signup.data.id,
      proofName: "bukti-1.png",
    });
    assert.equal(submitted1.ok, true);
    if (submitted1.ok) assert.equal(submitted1.data.status, "pending_verification");

    const rejected = paymentService.simulateVerification({
      bookingId: offer1.data.id,
      decision: "reject",
    });
    assert.equal(rejected.ok, true);
    if (rejected.ok) assert.equal(rejected.data.status, "rejected");

    const submitted2 = paymentService.submitDemoProof({
      bookingId: offer1.data.id,
      actorUserId: signup.data.id,
      proofName: "bukti-2.png",
    });
    assert.equal(submitted2.ok, true);

    const approved = paymentService.simulateVerification({
      bookingId: offer1.data.id,
      decision: "approve",
    });
    assert.equal(approved.ok, true);
    if (approved.ok) assert.equal(approved.data.status, "paid");

    const repeatStart = paymentService.startPayment({
      bookingId: offer1.data.id,
      actorUserId: signup.data.id,
    });
    assert.equal(repeatStart.ok, false);
    if (!repeatStart.ok) assert.equal(repeatStart.code, "ALREADY_PAID");

    // Direct session booking + auto-confirmed demo QRIS lifecycle
    const selfBook = bookingService.createDirectBooking({
      actorUserId: "user-tutor-1",
      tutorId: "tutor-nadia",
      courseId: "course-kalkulus-1",
      slotLabel: "Wed 19:00",
      sessionCount: 1,
    });
    assert.equal(selfBook.ok, false);
    if (!selfBook.ok) assert.equal(selfBook.code, "FORBIDDEN");

    const direct1 = bookingService.createDirectBooking({
      actorUserId: signup.data.id,
      tutorId: "tutor-nadia",
      courseId: "course-kalkulus-1",
      slotLabel: "Wed 19:00",
      sessionCount: 4,
    });
    assert.equal(direct1.ok, true);
    if (!direct1.ok) return;
    assert.equal(direct1.data.price, 180000);
    assert.equal(direct1.data.status, "accepted");

    // Re-clicking Pay Now for same unpaid slot reuses existing booking idempotently
    const direct1Retry = bookingService.createDirectBooking({
      actorUserId: signup.data.id,
      tutorId: "tutor-nadia",
      courseId: "course-kalkulus-1",
      slotLabel: "Wed 19:00",
      sessionCount: 4,
    });
    assert.equal(direct1Retry.ok, true);
    if (direct1Retry.ok) assert.equal(direct1Retry.data.id, direct1.data.id);

    // Another learner cannot double-book same slot
    const conflictDirect = bookingService.createDirectBooking({
      actorUserId: "user-learner-demo",
      tutorId: "tutor-nadia",
      courseId: "course-kalkulus-1",
      slotLabel: "Wed 19:00",
      sessionCount: 1,
    });
    assert.equal(conflictDirect.ok, false);
    if (!conflictDirect.ok) {
      assert.equal(conflictDirect.code, "SCHEDULE_CONFLICT");
    }

    // Wrong user cannot complete QRIS payment
    const intruderPay = paymentService.completeDemoQris({
      bookingId: direct1.data.id,
      actorUserId: "user-learner-demo",
    });
    assert.equal(intruderPay.ok, false);
    if (!intruderPay.ok) assert.equal(intruderPay.code, "FORBIDDEN");

    // Owner learner completes QRIS payment
    const autoPaid = paymentService.completeDemoQris({
      bookingId: direct1.data.id,
      actorUserId: signup.data.id,
    });
    assert.equal(autoPaid.ok, true);
    if (autoPaid.ok) assert.equal(autoPaid.data.status, "paid");
    assert.equal(bookingService.getById(direct1.data.id)?.status, "paid");
  });

  it("reproduces Bab 4.7 explainable rule-based matching benchmark scores (88.0, 81.1, 70.4)", () => {
    // Contoh perhitungan Bab 4.7 Brief:
    // Learner mencari Kalkulus 1, subtopik integral tentu, anggaran Rp35.000
    const tutorA = calculateBriefMatchScore({
      tutorId: "tutor-a",
      mastersSubtopic: true,
      subtopicLabel: "integral tentu",
      courseLabel: "Kalkulus 1",
      badge: "asdos",
      reviewCount: 10,
      ratingSum: 4.6 * 10,
      hourlyRate: 35000,
      maxBudget: 35000,
      matchingSlotsCount: 3,
    });
    assert.equal(tutorA.topicScore, 100);
    assert.equal(tutorA.trustScore, 93.5);
    assert.equal(tutorA.budgetScore, 50.0);
    assert.equal(tutorA.scheduleScore, 100);
    assert.equal(tutorA.totalScore, 88.0);

    const tutorB = calculateBriefMatchScore({
      tutorId: "tutor-b",
      mastersSubtopic: true,
      subtopicLabel: "integral tentu",
      courseLabel: "Kalkulus 1",
      badge: "grade",
      reviewCount: 0,
      ratingSum: 0,
      hourlyRate: 20000,
      maxBudget: 35000,
      matchingSlotsCount: 1,
    });
    assert.equal(tutorB.topicScore, 100);
    assert.equal(tutorB.trustScore, 75.0);
    assert.equal(tutorB.budgetScore, 92.9);
    assert.equal(tutorB.scheduleScore, 33.3);
    assert.equal(tutorB.totalScore, 81.1);

    const tutorC = calculateBriefMatchScore({
      tutorId: "tutor-c",
      mastersSubtopic: false,
      courseLabel: "Kalkulus 1",
      badge: "grade",
      reviewCount: 4,
      ratingSum: 4.2 * 4,
      hourlyRate: 25000,
      maxBudget: 35000,
      matchingSlotsCount: 2,
    });
    assert.equal(tutorC.topicScore, 60);
    assert.equal(tutorC.trustScore, 79.0);
    assert.equal(tutorC.budgetScore, 78.6);
    assert.equal(tutorC.scheduleScore, 66.7);
    assert.equal(tutorC.totalScore, 70.4);
  });

  it("enforces matching tie-breakers, searched course label, and negative budget guard", () => {
    assert.equal(tutorService.search({ maxBudget: -1 }).length, 0);

    const kalkulusResults = tutorService.search({
      courseId: "course-kalkulus-1",
    });
    const dimas = kalkulusResults.find((r) => r.tutor.id === "tutor-dimas");
    assert.ok(dimas);
    assert.equal(dimas.matchReasons.includes("Kalkulus 1 umum"), true);

    const tied = rankVerifiedTutors(
      [
        {
          id: "tutor-z",
          userId: "u-z",
          name: "Zeta",
          department: "Matematika",
          cohort: 2023,
          bio: "Bio tutor cukup panjang.",
          courseIds: ["course-kalkulus-1"],
          topics: ["Turunan"],
          hourlyRate: 40000,
          verified: true,
          badge: "grade",
          rating: 4.5,
          slots: ["Senin 19:00 WIB"],
        },
        {
          id: "tutor-a",
          userId: "u-a",
          name: "Alpha",
          department: "Matematika",
          cohort: 2023,
          bio: "Bio tutor cukup panjang.",
          courseIds: ["course-kalkulus-1"],
          topics: ["Turunan"],
          hourlyRate: 40000,
          verified: true,
          badge: "grade",
          rating: 4.5,
          slots: ["Senin 19:00 WIB"],
        },
      ],
      getDemoStateSnapshot().courses,
      { topic: "Turunan" }
    );
    assert.equal(tied[0]?.tutor.id, "tutor-a");
    assert.equal(tied[1]?.tutor.id, "tutor-z");
  });

  it("preserves optimistic active user across remote state sync and enforces participant/course guards", () => {
    const signup = authService.verifyDemoOtp({
      email: "5025231999@student.its.ac.id",
      otp: "123456",
      mode: "signup",
      name: "Rayyan Tester",
    });
    assert.equal(signup.ok, true);
    if (!signup.ok) return;

    // Simulate stale remote snapshot arriving before signup mutation settles
    const seedSnapshot = getDemoStateSnapshot();
    applyRemoteCollections({
      users: seedSnapshot.users.filter((u) => u.id !== signup.data.id),
      courses: seedSnapshot.courses,
      tutors: seedSnapshot.tutors,
      tutorApplications: seedSnapshot.tutorApplications,
      conversations: seedSnapshot.conversations,
      messages: seedSnapshot.messages,
      bookings: seedSnapshot.bookings,
      payments: seedSnapshot.payments,
    });
    assert.equal(authService.getSession()?.id, signup.data.id);

    // Reject unknown course in tutor application
    const badCourseApp = tutorService.submitApplication({
      userId: signup.data.id,
      name: "Rayyan Tester",
      courseIds: ["course-tidak-ada"],
      topics: ["Turunan"],
      bio: "Bio pengalaman mengajar minimal lima belas karakter.",
      hourlyRateRaw: 40000,
      slots: ["Senin 19:00 WIB"],
    });
    assert.equal(badCourseApp.ok, false);

    // Reject overly long topic (>120) or slot (>80) locally matching Convex bounds
    const longTopicApp = tutorService.submitApplication({
      userId: signup.data.id,
      name: "Rayyan Tester",
      courseIds: ["course-kalkulus-1"],
      topics: ["T".repeat(125)],
      bio: "Bio pengalaman mengajar minimal lima belas karakter.",
      hourlyRateRaw: 40000,
      slots: ["Senin 19:00 WIB"],
    });
    assert.equal(longTopicApp.ok, false);

    const longSlotApp = tutorService.submitApplication({
      userId: signup.data.id,
      name: "Rayyan Tester",
      courseIds: ["course-kalkulus-1"],
      topics: ["Turunan"],
      bio: "Bio pengalaman mengajar minimal lima belas karakter.",
      hourlyRateRaw: 40000,
      slots: ["S".repeat(85)],
    });
    assert.equal(longSlotApp.ok, false);

    // Reject > 100 char signup name locally matching Convex MAX_NAME_LENGTH
    const overlongSignup = authService.verifyDemoOtp({
      email: "5025231888@student.its.ac.id",
      otp: "123456",
      mode: "signup",
      name: "N".repeat(110),
    });
    assert.equal(overlongSignup.ok, false);

    // Reject markRead from non-participant or empty readerId
    assert.equal(chatService.markRead("conv-demo-seed-1", "").ok, false);
    assert.equal(
      chatService.markRead("conv-demo-seed-1", signup.data.id).ok,
      false
    );
  });

  it("hardens REST API routes against empty decision auto-approve, missing user_id, invalid params, and admin key bypass", async () => {
    const prevConvexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
    process.env.NEXT_PUBLIC_CONVEX_URL = "http://127.0.0.1:1";

    try {
      // 1. Missing or unauthorized user_id on /api/conversations & /messages rejected (400 / 403)
      const convNoUser = await GET(
        new Request("http://localhost:3000/api/conversations"),
        { params: Promise.resolve({ slug: ["conversations"] }) }
      );
      assert.equal(convNoUser.status, 400);

      const msgNoUser = await GET(
        new Request(
          "http://localhost:3000/api/conversations/conv-demo-seed-1/messages"
        ),
        {
          params: Promise.resolve({
            slug: ["conversations", "conv-demo-seed-1", "messages"],
          }),
        }
      );
      assert.equal(msgNoUser.status, 400);

      const msgIntruder = await GET(
        new Request(
          "http://localhost:3000/api/conversations/conv-demo-seed-1/messages?user_id=user-tutor-2"
        ),
        {
          params: Promise.resolve({
            slug: ["conversations", "conv-demo-seed-1", "messages"],
          }),
        }
      );
      assert.equal(msgIntruder.status, 403);

      const msgOwner = await GET(
        new Request(
          "http://localhost:3000/api/conversations/conv-demo-seed-1/messages?user_id=user-learner-demo"
        ),
        {
          params: Promise.resolve({
            slug: ["conversations", "conv-demo-seed-1", "messages"],
          }),
        }
      );
      assert.equal(msgOwner.status, 200);

      // 2. Negative max_budget and invalid location rejected (400)
      const badBudget = await GET(
        new Request("http://localhost:3000/api/tutors?max_budget=-5000"),
        { params: Promise.resolve({ slug: ["tutors"] }) }
      );
      assert.equal(badBudget.status, 400);

      const badLocation = await GET(
        new Request("http://localhost:3000/api/tutors?location=mars"),
        { params: Promise.resolve({ slug: ["tutors"] }) }
      );
      assert.equal(badLocation.status, 400);

      const onlineApi = await GET(
        new Request("http://localhost:3000/api/tutors?location=online"),
        { params: Promise.resolve({ slug: ["tutors"] }) }
      );
      assert.equal(onlineApi.status, 200);
      const onlineJson = (await onlineApi.json()) as { data: unknown[] };
      assert.equal(onlineJson.data.length, 3);

      // 3. Empty body on payment/status rejected (400), never auto-approved
      const emptyDecision = await PATCH(
        new Request(
          "http://localhost:3000/api/bookings/bk-demo-1/payment/status",
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
          }
        ),
        {
          params: Promise.resolve({
            slug: ["bookings", "bk-demo-1", "payment", "status"],
          }),
        }
      );
      assert.equal(emptyDecision.status, 400);

      // 4. Malformed JSON rejected (400)
      const brokenJson = await POST(
        new Request("http://localhost:3000/api/auth/request-otp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{broken",
        }),
        { params: Promise.resolve({ slug: ["auth", "request-otp"] }) }
      );
      assert.equal(brokenJson.status, 400);

      // 5. Fallback /api/admin/metrics returns all 13 schema fields
      const metricsRes = await GET(
        new Request("http://localhost:3000/api/admin/metrics"),
        { params: Promise.resolve({ slug: ["admin", "metrics"] }) }
      );
      assert.equal(metricsRes.status, 200);
      const metricsJson = (await metricsRes.json()) as {
        data: Record<string, unknown>;
      };
      assert.equal(typeof metricsJson.data.acceptanceRatePercent, "number");
      assert.equal(typeof metricsJson.data.paymentCompletionRatePercent, "number");
      assert.equal(typeof metricsJson.data.averageTutorRating, "number");
      assert.equal(typeof metricsJson.data.totalRevenueIdr, "number");

      // 6. KOLEARA_ADMIN_KEY enforcement on admin & reset endpoints
      process.env.KOLEARA_ADMIN_KEY = "rahasia-admin-koleara";
      try {
        const deniedUsers = await GET(
          new Request("http://localhost:3000/api/users"),
          { params: Promise.resolve({ slug: ["users"] }) }
        );
        assert.equal(deniedUsers.status, 401);

        const deniedMetrics = await GET(
          new Request("http://localhost:3000/api/admin/metrics"),
          { params: Promise.resolve({ slug: ["admin", "metrics"] }) }
        );
        assert.equal(deniedMetrics.status, 401);

        const deniedDelete = await DELETE(
          new Request(
            "http://localhost:3000/api/admin/tutor-applications/app-1",
            { method: "DELETE" }
          ),
          {
            params: Promise.resolve({
              slug: ["admin", "tutor-applications", "app-1"],
            }),
          }
        );
        assert.equal(deniedDelete.status, 401);

        const deniedPaymentApprove = await PATCH(
          new Request(
            "http://localhost:3000/api/bookings/bk-demo-1/payment/status",
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ decision: "approve" }),
            }
          ),
          {
            params: Promise.resolve({
              slug: ["bookings", "bk-demo-1", "payment", "status"],
            }),
          }
        );
        assert.equal(deniedPaymentApprove.status, 401);

        const allowedMetrics = await GET(
          new Request("http://localhost:3000/api/admin/metrics", {
            headers: { "x-admin-key": "rahasia-admin-koleara" },
          }),
          { params: Promise.resolve({ slug: ["admin", "metrics"] }) }
        );
        assert.equal(allowedMetrics.status, 200);
      } finally {
        delete process.env.KOLEARA_ADMIN_KEY;
      }
    } finally {
      if (prevConvexUrl === undefined) {
        delete process.env.NEXT_PUBLIC_CONVEX_URL;
      } else {
        process.env.NEXT_PUBLIC_CONVEX_URL = prevConvexUrl;
      }
    }
  });
});

describe("Brief v2 backend logic: NRP cohort, Static QRIS, Midtrans SHA-512, refund 12h, and pilot metrics", () => {
  it("extracts ITS NRP and cohort year from digits 5 & 6 and normalizes WhatsApp numbers", () => {
    assert.equal(extractNrpFromItsEmail("5025261001@student.its.ac.id"), "5025261001");
    assert.equal(extractCohortYearFromNrp("5025261001"), 2026);
    assert.equal(extractCohortYearFromNrp("5025231042"), 2023);
    assert.equal(extractCohortYearFromNrp("0000000001"), undefined);

    const wa1 = validateWhatsappNumber("0812-3456-7890");
    assert.equal(wa1.valid, true);
    assert.equal(wa1.normalized, "6281234567890");

    const wa2 = validateWhatsappNumber("+62 813 9999 8888");
    assert.equal(wa2.valid, true);
    assert.equal(wa2.normalized, "6281399998888");

    assert.equal(validateWhatsappNumber("123").valid, false);
  });

  it("verifies Midtrans SHA-512 signatures and rejects tampered payloads", async () => {
    const serverKey = "SB-Mid-server-TESTKEY123";
    const orderId = "KLR-bk-001";
    const statusCode = "200";
    const grossAmount = "45000.00";
    const validSig = await sha512Hex(`${orderId}${statusCode}${grossAmount}${serverKey}`);

    assert.equal(
      await verifyMidtransSignature({
        orderId,
        statusCode,
        grossAmount,
        serverKey,
        signatureKey: validSig,
      }),
      true
    );
    assert.equal(
      await verifyMidtransSignature({
        orderId,
        statusCode,
        grossAmount: "10000.00",
        serverKey,
        signatureKey: validSig,
      }),
      false
    );

    const prevServerKey = process.env.MIDTRANS_SERVER_KEY;
    process.env.MIDTRANS_SERVER_KEY = serverKey;
    try {
      const tamperedRes = await MIDTRANS_WEBHOOK_POST(
        new Request("http://localhost:3000/api/midtrans/webhook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            order_id: orderId,
            status_code: statusCode,
            gross_amount: grossAmount,
            signature_key: "deadbeef",
          }),
        })
      );
      assert.equal(tamperedRes.status, 401);
    } finally {
      if (prevServerKey === undefined) delete process.env.MIDTRANS_SERVER_KEY;
      else process.env.MIDTRANS_SERVER_KEY = prevServerKey;
    }
  });

  it("enforces Bab 4.5 12-hour cancellation and refund policy", () => {
    const now = Date.parse("2026-11-28T12:00:00+07:00");
    const in15Hours = now + 15 * 60 * 60 * 1000;
    const in4Hours = now + 4 * 60 * 60 * 1000;

    const learnerEarly = evaluateCancellationRefund({
      cancelledByRole: "learner",
      wasPaid: true,
      startAt: in15Hours,
      nowMs: now,
    });
    assert.equal(learnerEarly.refundEligible, true);
    assert.equal(learnerEarly.nextEscrowStatus, "refunded");

    const learnerLate = evaluateCancellationRefund({
      cancelledByRole: "learner",
      wasPaid: true,
      startAt: in4Hours,
      nowMs: now,
    });
    assert.equal(learnerLate.refundEligible, false);
    assert.equal(learnerLate.nextEscrowStatus, "ready_for_payout");

    const tutorCancel = evaluateCancellationRefund({
      cancelledByRole: "tutor",
      wasPaid: true,
      startAt: in4Hours,
      nowMs: now,
    });
    assert.equal(tutorCancel.refundEligible, true);
    assert.equal(tutorCancel.nextEscrowStatus, "refunded");
  });

  it("filters tutors by language, supports Fisika Mekanika alias, and computes Bab 6.1 pilot metrics", () => {
    const courses = [
      {
        id: "course-fisika-dasar-1",
        code: "KF234101",
        name: "Fisika Dasar 1",
        description: "Mekanika klasik",
        aliases: ["Fisika Mekanika"],
        topics: ["Kinematika 1D & 2D"],
      },
    ];
    const tutors = [
      {
        id: "tutor-en",
        userId: "u-en",
        name: "Bilingual Tutor",
        department: "Fisika",
        cohort: 2023,
        bio: "Bilingual tutor for IUP students",
        courseIds: ["course-fisika-dasar-1"],
        topics: ["Kinematika 1D & 2D"],
        hourlyRate: 35000,
        verified: true,
        badge: "asdos" as const,
        reviewCount: 4,
        clarityRatingSum: 19,
        languages: ["id" as const, "en" as const],
        slots: ["Senin 19:00 WIB"],
      },
      {
        id: "tutor-id",
        userId: "u-id",
        name: "Indonesian Tutor",
        department: "Fisika",
        cohort: 2023,
        bio: "Tutor fisika dasar",
        courseIds: ["course-fisika-dasar-1"],
        topics: ["Kinematika 1D & 2D"],
        hourlyRate: 30000,
        verified: true,
        badge: "grade" as const,
        languages: ["id" as const],
        slots: ["Senin 19:00 WIB"],
      },
    ];

    const enMatches = rankVerifiedTutors(tutors, courses, {
      query: "Fisika Mekanika",
      language: "en",
    });
    assert.equal(enMatches.length, 1);
    assert.equal(enMatches[0]?.tutor.id, "tutor-en");

    const base = Date.parse("2026-11-28T10:00:00+07:00");
    const metrics = computePilotMetrics({
      users: [
        { id: "u1", role: "learner", createdAt: base },
        { id: "u2", role: "learner", createdAt: base },
        { id: "t1", role: "tutor", createdAt: base },
      ],
      verifiedTutors: [{ rating: 4.8 }],
      pendingApplicationsCount: 1,
      conversationsCount: 2,
      messagesCount: 8,
      bookings: [
        {
          status: "completed",
          price: 35000,
          learnerId: "u1",
          createdAt: base + 10 * 60_000,
          acceptedAt: base + 30 * 60_000,
          escrowStatus: "paid_out",
        },
        {
          status: "paid",
          price: 40000,
          learnerId: "u2",
          createdAt: base + 20 * 60_000,
          acceptedAt: base + 60 * 60_000,
          escrowStatus: "held",
        },
      ],
      reviews: [
        { clarityRating: 5, pacingRating: 4 },
        { clarityRating: 4, pacingRating: 5 },
      ],
    });

    assert.equal(metrics.completedBookings, 1);
    assert.equal(metrics.sessionCompletionRatePercent, 50);
    assert.equal(metrics.medianTimeToAcceptMinutes, 30);
    assert.equal(metrics.medianTimeToFirstRequestMinutes, 15);
    assert.equal(metrics.averageClarityRating, 4.5);
    assert.equal(metrics.averagePacingRating, 4.5);
    assert.equal(metrics.totalEscrowHeldIdr, 40000);
    assert.equal(metrics.totalPaidOutIdr, 35000);
  });

  it("exposes static QRIS config via GET /api/payment-config", async () => {
    const prevConvexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
    process.env.NEXT_PUBLIC_CONVEX_URL = "http://127.0.0.1:1";
    try {
      const res = await GET(
        new Request("http://localhost:3000/api/payment-config"),
        { params: Promise.resolve({ slug: ["payment-config"] }) }
      );
      assert.equal(res.status, 200);
      const json = (await res.json()) as { data: { mode: string; qrisImageUrl: string } };
      assert.equal(json.data.mode, "static_qris");
      assert.equal(json.data.qrisImageUrl, "/qris-koleara.svg");
    } finally {
      if (prevConvexUrl === undefined) delete process.env.NEXT_PUBLIC_CONVEX_URL;
      else process.env.NEXT_PUBLIC_CONVEX_URL = prevConvexUrl;
    }
  });
});

type RowDoc = Record<string, unknown> & { _id: string; _creationTime: number };
type RowPredicate = (row: RowDoc) => boolean;

class MockIndexRangeBuilder {
  predicates: RowPredicate[] = [];

  eq(field: string, value: unknown): this {
    this.predicates.push((row) => row[field] === value);
    return this;
  }

  gt(field: string, value: number): this {
    this.predicates.push((row) => Number(row[field]) > value);
    return this;
  }

  gte(field: string, value: number): this {
    this.predicates.push((row) => Number(row[field]) >= value);
    return this;
  }

  lt(field: string, value: number): this {
    this.predicates.push((row) => Number(row[field]) < value);
    return this;
  }

  lte(field: string, value: number): this {
    this.predicates.push((row) => Number(row[field]) <= value);
    return this;
  }
}

function createMockConvexCtx() {
  let seq = 0;
  const tables = new Map<string, RowDoc[]>();
  const scheduledJobs: Array<{
    id: string;
    atMs?: number;
    delayMs?: number;
    args: Record<string, unknown>;
    cancelled: boolean;
  }> = [];

  const ensureTable = (table: string): RowDoc[] => {
    let list = tables.get(table);
    if (!list) {
      list = [];
      tables.set(table, list);
    }
    return list;
  };

  const findById = (table: string | undefined, id: string): RowDoc | null => {
    if (table) {
      return ensureTable(table).find((r) => r._id === id) ?? null;
    }
    for (const rows of tables.values()) {
      const found = rows.find((r) => r._id === id);
      if (found) return found;
    }
    return null;
  };

  const db = {
    async insert(table: string, doc: Record<string, unknown>): Promise<string> {
      seq += 1;
      const _id = `${table}:${seq}`;
      const row: RowDoc = {
        ...doc,
        _id,
        _creationTime: Date.now() + seq * 0.001,
      };
      ensureTable(table).push(row);
      return _id;
    },
    async get(tableOrId: string, maybeId?: string): Promise<RowDoc | null> {
      const row =
        maybeId !== undefined
          ? findById(tableOrId, maybeId)
          : findById(undefined, tableOrId);
      return row ? { ...row } : null;
    },
    async patch(
      tableOrId: string,
      idOrPatch: string | Record<string, unknown>,
      maybePatch?: Record<string, unknown>
    ): Promise<void> {
      const target =
        typeof idOrPatch === "string"
          ? findById(tableOrId, idOrPatch)
          : findById(undefined, tableOrId);
      const patchObj =
        typeof idOrPatch === "string" ? (maybePatch ?? {}) : idOrPatch;
      if (!target) throw new Error("Document not found for patch");
      for (const [key, val] of Object.entries(patchObj)) {
        if (val === undefined) {
          delete target[key];
        } else {
          target[key] = val;
        }
      }
    },
    async delete(tableOrId: string, maybeId?: string): Promise<void> {
      const table = maybeId !== undefined ? tableOrId : tableOrId.split(":")[0]!;
      const id = maybeId ?? tableOrId;
      const rows = ensureTable(table);
      const idx = rows.findIndex((r) => r._id === id);
      if (idx >= 0) rows.splice(idx, 1);
    },
    system: {
      async get(table: string, id: string): Promise<RowDoc | null> {
        return findById(table, id);
      },
    },
    query(table: string) {
      let predicates: RowPredicate[] = [];
      let sortField = "_creationTime";
      let direction: "asc" | "desc" = "asc";

      const evaluate = (): RowDoc[] => {
        const filtered = ensureTable(table).filter((row) =>
          predicates.every((fn) => fn(row))
        );
        return filtered
          .slice()
          .sort((a, b) => {
            const av = Number(a[sortField] ?? a._creationTime);
            const bv = Number(b[sortField] ?? b._creationTime);
            return direction === "asc" ? av - bv : bv - av;
          })
          .map((row) => ({ ...row }));
      };

      const builder = {
        withIndex(
          indexName: string,
          rangeFn?: (q: MockIndexRangeBuilder) => MockIndexRangeBuilder
        ) {
          if (indexName.endsWith("startAt")) sortField = "startAt";
          else if (indexName.endsWith("createdAt")) sortField = "createdAt";
          if (rangeFn) {
            const rb = new MockIndexRangeBuilder();
            rangeFn(rb);
            predicates = rb.predicates;
          }
          return builder;
        },
        order(dir: "asc" | "desc") {
          direction = dir;
          return builder;
        },
        async first(): Promise<RowDoc | null> {
          return evaluate()[0] ?? null;
        },
        async unique(): Promise<RowDoc | null> {
          return evaluate()[0] ?? null;
        },
        async take(limit: number): Promise<RowDoc[]> {
          return evaluate().slice(0, limit);
        },
        async collect(): Promise<RowDoc[]> {
          return evaluate();
        },
      };

      return builder;
    },
  };

  const storage = {
    async getUrl(storageId: string): Promise<string | null> {
      const exists = findById("_storage", storageId);
      return exists ? `https://convex-storage.test/${storageId}` : null;
    },
    async delete(storageId: string): Promise<void> {
      await db.delete("_storage", storageId);
    },
    async generateUploadUrl(): Promise<string> {
      return "https://convex-storage.test/upload";
    },
  };

  const scheduler = {
    async runAt(
      atMs: number,
      _fnRef: unknown,
      args: Record<string, unknown>
    ): Promise<string> {
      seq += 1;
      const id = `_scheduled_functions:${seq}`;
      scheduledJobs.push({ id, atMs, args, cancelled: false });
      return id;
    },
    async runAfter(
      delayMs: number,
      _fnRef: unknown,
      args: Record<string, unknown>
    ): Promise<string> {
      seq += 1;
      const id = `_scheduled_functions:${seq}`;
      scheduledJobs.push({ id, delayMs, args, cancelled: false });
      return id;
    },
    async cancel(jobId: string): Promise<void> {
      const job = scheduledJobs.find((j) => j.id === jobId);
      if (job) job.cancelled = true;
    },
  };

  return { ctx: { db, storage, scheduler }, scheduledJobs };
}

function invokeConvex<Args, Result>(
  fn: unknown,
  ctx: unknown,
  args: Args
): Promise<Result> {
  const registered = fn as {
    _handler?: (c: unknown, a: Args) => Promise<Result>;
    handler?: (c: unknown, a: Args) => Promise<Result>;
  };
  const impl = registered._handler ?? registered.handler;
  if (!impl) {
    throw new Error("Convex function handler not found");
  }
  return impl(ctx, args);
}

describe("Convex security hardening, session expiry, multi-session escrow, Midtrans conflict, and indexed payouts", () => {
  it("escapes HTML in email templates, blocks unsafe meeting URLs, and drops dead 404 return paths", () => {
    assert.equal(
      escapeHtml('<script>alert("xss")</script>'),
      "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"
    );

    const otpMail = buildOtpEmailHtml({
      code: "654321",
      mode: "signup",
      name: '<img src=x onerror="alert(1)">',
    });
    assert.equal(otpMail.html.includes("<img"), false);
    assert.equal(otpMail.html.includes("&lt;img"), true);
    assert.match(otpMail.subject, /\[KOLEARA\] ITS Verification OTP: 654321/);

    // Domain-free email provider resolution (Gmail App Password -> Brevo -> Resend)
    const prevGmailUser = process.env.GMAIL_USER;
    const prevGmailPass = process.env.GMAIL_APP_PASSWORD;
    const prevBrevoKey = process.env.BREVO_API_KEY;
    const prevBrevoSender = process.env.BREVO_SENDER_EMAIL;
    try {
      delete process.env.GMAIL_USER;
      delete process.env.GMAIL_APP_PASSWORD;
      delete process.env.BREVO_API_KEY;
      delete process.env.BREVO_SENDER_EMAIL;
      assert.equal(resolveEmailProvider(), null);

      process.env.GMAIL_USER = "koleara.its@gmail.com";
      process.env.GMAIL_APP_PASSWORD = "abcd efgh ijkl mnop";
      assert.equal(resolveEmailProvider(), "gmail");

      const mime = buildMimeEmail({
        fromEmail: "koleara.its@gmail.com\r\nBCC:evil@example.com",
        fromName: "KOLEARA ITS\r\nInjected: 1",
        toEmail: "5025231001@student.its.ac.id",
        subject: otpMail.subject,
        html: otpMail.html,
        text: otpMail.text,
      });
      assert.equal(mime.fromAddress, "koleara.its@gmail.com");
      assert.equal(isValidSmtpEmailAddress(mime.fromAddress), true);
      assert.equal(isValidSmtpEmailAddress("not-an-email"), false);
      assert.match(mime.rawMime, /Content-Type: multipart\/alternative/);
      assert.equal(mime.rawMime.includes("\nInjected:"), false);

      delete process.env.GMAIL_USER;
      delete process.env.GMAIL_APP_PASSWORD;
      process.env.BREVO_API_KEY = "xkeysib-test";
      process.env.BREVO_SENDER_EMAIL = "koleara.its@gmail.com";
      assert.equal(resolveEmailProvider(), "brevo");
    } finally {
      if (prevGmailUser === undefined) delete process.env.GMAIL_USER;
      else process.env.GMAIL_USER = prevGmailUser;
      if (prevGmailPass === undefined) delete process.env.GMAIL_APP_PASSWORD;
      else process.env.GMAIL_APP_PASSWORD = prevGmailPass;
      if (prevBrevoKey === undefined) delete process.env.BREVO_API_KEY;
      else process.env.BREVO_API_KEY = prevBrevoKey;
      if (prevBrevoSender === undefined) delete process.env.BREVO_SENDER_EMAIL;
      else process.env.BREVO_SENDER_EMAIL = prevBrevoSender;
    }

    assert.equal(isSafeHttpsUrl("https://meet.google.com/abc-defg-hij"), true);
    assert.equal(isSafeHttpsUrl("javascript:alert(1)"), false);
    assert.equal(isSafeHttpsUrl("http://insecure.example/room"), false);
    assert.equal(isSafeHttpsUrl("Perpustakaan Pusat ITS Lt. 2"), false);

    assert.equal(
      validateMeetingLinkOrLocation("https://zoom.us/j/99887766").valid,
      true
    );
    assert.equal(
      validateMeetingLinkOrLocation("Perpustakaan Pusat ITS Lt. 2").valid,
      true
    );
    assert.equal(
      validateMeetingLinkOrLocation("javascript:alert(document.cookie)").valid,
      false
    );
    assert.equal(
      validateMeetingLinkOrLocation("data:text/html,<h1>phish</h1>").valid,
      false
    );
    assert.equal(
      validateMeetingLinkOrLocation("http://unencrypted.example/meet").valid,
      false
    );

    assert.equal(sanitizeReturnPath("/profil"), "/cari");
    assert.equal(sanitizeReturnPath("/kebijakan"), "/cari");
    assert.equal(sanitizeReturnPath("/ajukan/bk-1"), "/cari");
  });

  it("fails closed on demo OTP, blocks admin demo OTP & NRP enumeration, and revokes expired sessions", async () => {
    const prevAllowDemo = process.env.KOLEARA_ALLOW_DEMO_OTP;
    const prevAdminKey = process.env.KOLEARA_ADMIN_KEY;
    const prevConvexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
    delete process.env.KOLEARA_ALLOW_DEMO_OTP;
    process.env.KOLEARA_ADMIN_KEY = "rahasia-admin-koleara";
    process.env.NEXT_PUBLIC_CONVEX_URL = "http://127.0.0.1:1";

    try {
      assert.equal(isDemoFallbackAllowed(), false);

      const { ctx, scheduledJobs } = createMockConvexCtx();
      await ctx.db.insert("users", {
        appId: "user-learner-demo",
        email: "5025231001@student.its.ac.id",
        name: "Bima Pratama",
        role: "learner",
        whatsapp: "6281234567890",
        createdAt: 1_700_000_000_000,
      });
      await ctx.db.insert("users", {
        appId: "user-admin-demo",
        email: "5025201001@student.its.ac.id",
        name: "Admin KOLEARA",
        role: "admin",
        isAdmin: true,
        createdAt: 1_700_000_000_000,
      });

      // Forged actorUserId without sessionToken is rejected when fail-closed
      const spoofedUpdate = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; code?: string }
      >(updateOnboardingProfile, ctx, {
        actorUserId: "user-learner-demo",
        department: "Teknik Informatika",
        preferredLanguage: "id",
        whatsapp: "081234567890",
      });
      assert.equal(spoofedUpdate.ok, false);
      assert.equal(spoofedUpdate.code, "UNAUTHORIZED");

      // Unauthenticated user enumeration via getUserById & REST /api/users/:id blocked
      const anonLookup = await invokeConvex<Record<string, unknown>, unknown>(
        getUserById,
        ctx,
        { userId: "user-learner-demo" }
      );
      assert.equal(anonLookup, null);

      const restAnonUser = await GET(
        new Request("http://localhost:3000/api/users/user-learner-demo"),
        { params: Promise.resolve({ slug: ["users", "user-learner-demo"] }) }
      );
      assert.equal(restAnonUser.status, 401);

      // Enable demo OTP explicitly for non-prod test: admin still blocked when KOLEARA_ADMIN_KEY is set
      process.env.KOLEARA_ALLOW_DEMO_OTP = "true";
      const adminDemoAttempt = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; code?: string }
      >(verifyEmailOtp, ctx, {
        email: "5025201001@student.its.ac.id",
        otp: "123456",
        mode: "login",
      });
      assert.equal(adminDemoAttempt.ok, false);
      assert.equal(adminDemoAttempt.code, "FORBIDDEN");

      // Learner login issues sessionToken and schedules revokeExpiredSession
      const learnerLogin = await invokeConvex<
        Record<string, unknown>,
        {
          ok: boolean;
          data?: { sessionToken: string; expiresAt: number; user: { id: string } };
        }
      >(verifyEmailOtp, ctx, {
        email: "5025231001@student.its.ac.id",
        otp: "123456",
        mode: "login",
      });
      assert.equal(learnerLogin.ok, true);
      const token = learnerLogin.data!.sessionToken;
      const expiresAt = learnerLogin.data!.expiresAt;
      assert.equal(scheduledJobs.length, 1);
      assert.equal(scheduledJobs[0]?.atMs, expiresAt);

      // Self lookup succeeds; cross-user lookup fails
      const selfUser = await invokeConvex<
        Record<string, unknown>,
        { id: string } | null
      >(getUserById, ctx, {
        userId: "user-learner-demo",
        sessionToken: token,
      });
      assert.equal(selfUser?.id, "user-learner-demo");

      const otherUser = await invokeConvex<Record<string, unknown>, unknown>(
        getUserById,
        ctx,
        {
          userId: "user-admin-demo",
          sessionToken: token,
        }
      );
      assert.equal(otherUser, null);

      // Scheduled revokeExpiredSession invalidates session even without nowMs
      await invokeConvex(revokeExpiredSession, ctx, {
        sessionId: scheduledJobs[0]!.args.sessionId,
      });
      const afterRevoke = await invokeConvex<Record<string, unknown>, unknown>(
        getMe,
        ctx,
        { sessionToken: token }
      );
      assert.equal(afterRevoke, null);
    } finally {
      if (prevAllowDemo === undefined) delete process.env.KOLEARA_ALLOW_DEMO_OTP;
      else process.env.KOLEARA_ALLOW_DEMO_OTP = prevAllowDemo;
      if (prevAdminKey === undefined) delete process.env.KOLEARA_ADMIN_KEY;
      else process.env.KOLEARA_ADMIN_KEY = prevAdminKey;
      if (prevConvexUrl === undefined) delete process.env.NEXT_PUBLIC_CONVEX_URL;
      else process.env.NEXT_PUBLIC_CONVEX_URL = prevConvexUrl;
    }
  });

  it("blocks unauthenticated PII/meetingLink/proofUrl leaks in getCheckoutByBooking and getBookingById", async () => {
    const prevAllowDemo = process.env.KOLEARA_ALLOW_DEMO_OTP;
    const prevAdminKey = process.env.KOLEARA_ADMIN_KEY;
    delete process.env.KOLEARA_ALLOW_DEMO_OTP;
    process.env.KOLEARA_ADMIN_KEY = "rahasia-admin-koleara";

    try {
      const { ctx } = createMockConvexCtx();
      const proofStorageId = await ctx.db.insert("_storage", { sha256: "abc" });
      await ctx.db.insert("courses", {
        appId: "course-kalkulus-1",
        name: "Kalkulus 1",
        code: "SM234101",
        description: "Kalkulus dasar",
        topics: ["Integral"],
      });
      await ctx.db.insert("users", {
        appId: "user-learner-1",
        email: "5025241001@student.its.ac.id",
        name: "Mahasiswa Satu",
        role: "learner",
        whatsapp: "628111222333",
        createdAt: 1_700_000_000_000,
      });
      await ctx.db.insert("users", {
        appId: "user-intruder",
        email: "5025241999@student.its.ac.id",
        name: "Penyusup",
        role: "learner",
        createdAt: 1_700_000_000_000,
      });
      await ctx.db.insert("tutors", {
        appId: "tutor-1",
        userId: "user-tutor-1",
        name: "Nadia Putri",
        department: "Matematika",
        cohort: 2023,
        bio: "Asdos Kalkulus 1",
        courseIds: ["course-kalkulus-1"],
        topics: ["Integral"],
        hourlyRate: 45000,
        verified: true,
        slots: ["Rabu 19:00 WIB", "Sabtu 10:00 WIB"],
      });
      await ctx.db.insert("bookings", {
        appId: "bk-secret-1",
        conversationId: "conv-1",
        learnerId: "user-learner-1",
        tutorId: "tutor-1",
        courseId: "course-kalkulus-1",
        topic: "Integral Parsial",
        startAt: Date.now() + 86_400_000,
        durationMinutes: 60,
        price: 45000,
        meetingLink: "https://meet.google.com/secret-room",
        status: "paid",
        escrowStatus: "held",
        createdAt: Date.now(),
      });
      await ctx.db.insert("payments", {
        appId: "pay-bk-secret-1",
        bookingId: "bk-secret-1",
        amount: 45000,
        status: "paid",
        proofStorageId,
      });

      process.env.KOLEARA_ALLOW_DEMO_OTP = "true";
      const learnerSession = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; data?: { sessionToken: string; expiresAt: number } }
      >(verifyEmailOtp, ctx, {
        email: "5025241001@student.its.ac.id",
        otp: "123456",
        mode: "login",
      });
      const intruderSession = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; data?: { sessionToken: string } }
      >(verifyEmailOtp, ctx, {
        email: "5025241999@student.its.ac.id",
        otp: "123456",
        mode: "login",
      });
      delete process.env.KOLEARA_ALLOW_DEMO_OTP;

      // 1. Completely unauthenticated calls return null
      assert.equal(
        await invokeConvex(getCheckoutByBooking, ctx, {
          bookingId: "bk-secret-1",
        }),
        null
      );
      assert.equal(
        await invokeConvex(getBookingById, ctx, { bookingId: "bk-secret-1" }),
        null
      );

      // 2. Authenticated non-participant gets null
      assert.equal(
        await invokeConvex(getCheckoutByBooking, ctx, {
          bookingId: "bk-secret-1",
          sessionToken: intruderSession.data!.sessionToken,
        }),
        null
      );

      // 3. Expired sessionToken via nowMs rejected in getBookingForMidtransInternal
      assert.equal(
        await invokeConvex(getBookingForMidtransInternal, ctx, {
          bookingId: "bk-secret-1",
          sessionToken: learnerSession.data!.sessionToken,
          nowMs: learnerSession.data!.expiresAt + 1000,
        }),
        null
      );

      // 4. Participant learner & authorized admin receive checkout / booking details
      const learnerCheckout = await invokeConvex<
        Record<string, unknown>,
        {
          booking: { meetingLink?: string };
          payment: { proofUrl?: string };
          learner: { whatsapp?: string };
        } | null
      >(getCheckoutByBooking, ctx, {
        bookingId: "bk-secret-1",
        sessionToken: learnerSession.data!.sessionToken,
      });
      assert.equal(
        learnerCheckout?.booking.meetingLink,
        "https://meet.google.com/secret-room"
      );
      assert.match(learnerCheckout?.payment.proofUrl ?? "", /convex-storage\.test/);
      assert.equal(learnerCheckout?.learner.whatsapp, "628111222333");

      const adminBooking = await invokeConvex<
        Record<string, unknown>,
        { id: string; meetingLink?: string } | null
      >(getBookingById, ctx, {
        bookingId: "bk-secret-1",
        adminKey: "rahasia-admin-koleara",
      });
      assert.equal(adminBooking?.id, "bk-secret-1");
      assert.equal(
        adminBooking?.meetingLink,
        "https://meet.google.com/secret-room"
      );
    } finally {
      if (prevAllowDemo === undefined) delete process.env.KOLEARA_ALLOW_DEMO_OTP;
      else process.env.KOLEARA_ALLOW_DEMO_OTP = prevAllowDemo;
      if (prevAdminKey === undefined) delete process.env.KOLEARA_ADMIN_KEY;
      else process.env.KOLEARA_ADMIN_KEY = prevAdminKey;
    }
  });

  it("holds multi-session (4x) escrow until session 4 and guards late Midtrans conflicts & >200 historical payouts", async () => {
    const prevAllowDemo = process.env.KOLEARA_ALLOW_DEMO_OTP;
    const prevAdminKey = process.env.KOLEARA_ADMIN_KEY;
    process.env.KOLEARA_ALLOW_DEMO_OTP = "true";
    process.env.KOLEARA_ADMIN_KEY = "rahasia-admin-koleara";

    try {
      const { ctx } = createMockConvexCtx();
      await ctx.db.insert("courses", {
        appId: "course-fisika-1",
        name: "Fisika Dasar 1",
        code: "KF234101",
        description: "Mekanika",
        topics: ["Dinamika"],
      });
      await ctx.db.insert("users", {
        appId: "user-learner-pkg",
        email: "5025251001@student.its.ac.id",
        name: "Mahasiswa Paket",
        role: "learner",
        createdAt: 1_700_000_000_000,
      });
      await ctx.db.insert("users", {
        appId: "user-tutor-pkg",
        email: "5025221001@student.its.ac.id",
        name: "Raka Wijaya",
        role: "tutor",
        createdAt: 1_700_000_000_000,
      });
      const tutorDocId = await ctx.db.insert("tutors", {
        appId: "tutor-pkg",
        userId: "user-tutor-pkg",
        name: "Raka Wijaya",
        department: "Fisika",
        cohort: 2022,
        bio: "Asdos Fisika Dasar 1",
        courseIds: ["course-fisika-1"],
        topics: ["Dinamika"],
        hourlyRate: 40000,
        verified: true,
        completedSessions: 0,
        slots: ["Kamis 19:00 WIB"],
      });

      const learnerLogin = await invokeConvex<
        Record<string, unknown>,
        { data?: { sessionToken: string } }
      >(verifyEmailOtp, ctx, {
        email: "5025251001@student.its.ac.id",
        otp: "123456",
        mode: "login",
      });
      const tutorLogin = await invokeConvex<
        Record<string, unknown>,
        { data?: { sessionToken: string } }
      >(verifyEmailOtp, ctx, {
        email: "5025221001@student.its.ac.id",
        otp: "123456",
        mode: "login",
      });
      delete process.env.KOLEARA_ALLOW_DEMO_OTP;

      const learnerToken = learnerLogin.data!.sessionToken;
      const tutorToken = tutorLogin.data!.sessionToken;

      // 1. Multi-session package (4 sessions = Rp160.000) stays held through sessions 1..3
      const initialStartAt = Date.now() - 4 * 7 * 86_400_000;
      await ctx.db.insert("bookings", {
        appId: "bk-pkg-4",
        conversationId: "conv-pkg",
        learnerId: "user-learner-pkg",
        tutorId: "tutor-pkg",
        courseId: "course-fisika-1",
        topic: "Hukum Newton",
        startAt: initialStartAt,
        durationMinutes: 60,
        sessionCount: 4,
        completedSessionsCount: 0,
        price: 160000,
        status: "paid",
        escrowStatus: "held",
        createdAt: Date.now(),
      });

      // Tutor meetingLink validation rejects javascript: & http:, accepts https:
      const badLink = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; code?: string }
      >(updateMeetingLink, ctx, {
        bookingId: "bk-pkg-4",
        meetingLink: "javascript:alert(1)",
        sessionToken: tutorToken,
      });
      assert.equal(badLink.ok, false);
      assert.equal(badLink.code, "INVALID_INPUT");

      const okLink = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean }
      >(updateMeetingLink, ctx, {
        bookingId: "bk-pkg-4",
        meetingLink: "https://meet.google.com/its-fisika-1",
        sessionToken: tutorToken,
      });
      assert.equal(okLink.ok, true);

      // Tutor availability validation rejects endTime <= startTime and deduplicates slots
      const badSlot = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; code?: string }
      >(upsertTutorAvailabilitySlots, ctx, {
        sessionToken: tutorToken,
        slots: [{ dayOfWeek: 4, startTime: "20:00", endTime: "19:00" }],
      });
      assert.equal(badSlot.ok, false);
      assert.equal(badSlot.code, "INVALID_INPUT");

      const dedupedSlot = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; data?: { count: number } }
      >(upsertTutorAvailabilitySlots, ctx, {
        sessionToken: tutorToken,
        slots: [
          { dayOfWeek: 4, startTime: "19:00", endTime: "20:00" },
          { dayOfWeek: 4, startTime: "19:00", endTime: "21:00" },
        ],
      });
      assert.equal(dedupedSlot.ok, true);
      assert.equal(dedupedSlot.data?.count, 1);

      for (let step = 1; step <= 3; step += 1) {
        const marked = await invokeConvex<
          Record<string, unknown>,
          { ok: boolean }
        >(markTutorDone, ctx, {
          bookingId: "bk-pkg-4",
          sessionToken: tutorToken,
        });
        assert.equal(marked.ok, true);

        const confirmed = await invokeConvex<
          Record<string, unknown>,
          {
            ok: boolean;
            data?: {
              booking: {
                status: string;
                escrowStatus?: string;
                completedSessionsCount?: number;
                startAt: number;
              };
            };
          }
        >(confirmAndReviewSession, ctx, {
          bookingId: "bk-pkg-4",
          clarityRating: 5,
          pacingRating: 5,
          reviewText: "Penjelasan sangat jelas.",
          sessionToken: learnerToken,
        });
        assert.equal(confirmed.ok, true);
        assert.equal(confirmed.data?.booking.status, "paid");
        assert.equal(confirmed.data?.booking.escrowStatus, "held");
        assert.equal(confirmed.data?.booking.completedSessionsCount, step);

        if (step === 1) {
          // Learner cannot self-cancel mid-package for an automatic full refund
          const midCancel = await invokeConvex<
            Record<string, unknown>,
            { ok: boolean; code?: string }
          >(cancelSession, ctx, {
            bookingId: "bk-pkg-4",
            sessionToken: learnerToken,
          });
          assert.equal(midCancel.ok, false);
          assert.equal(midCancel.code, "INVALID_STATE");
        }
      }

      // Session 4 completes the package and unlocks ready_for_payout
      await invokeConvex(markTutorDone, ctx, {
        bookingId: "bk-pkg-4",
        sessionToken: tutorToken,
      });
      const fourthConfirm = await invokeConvex<
        Record<string, unknown>,
        {
          ok: boolean;
          data?: {
            booking: {
              status: string;
              escrowStatus?: string;
              completedSessionsCount?: number;
            };
          };
        }
      >(confirmAndReviewSession, ctx, {
        bookingId: "bk-pkg-4",
        clarityRating: 5,
        pacingRating: 5,
        sessionToken: learnerToken,
      });
      assert.equal(fourthConfirm.ok, true);
      assert.equal(fourthConfirm.data?.booking.status, "completed");
      assert.equal(fourthConfirm.data?.booking.escrowStatus, "ready_for_payout");
      assert.equal(fourthConfirm.data?.booking.completedSessionsCount, 4);

      const tutorDocAfter = await ctx.db.get("tutors", tutorDocId);
      assert.equal(tutorDocAfter?.completedSessions, 4);

      // 2. Late Midtrans settlement on conflicted slot marks refund_required instead of double-booking
      const conflictSlotMs = Date.now() + 10 * 86_400_000;
      await ctx.db.insert("bookings", {
        appId: "bk-active-slot",
        conversationId: "conv-pkg",
        learnerId: "user-learner-pkg",
        tutorId: "tutor-pkg",
        courseId: "course-fisika-1",
        topic: "Momentum",
        startAt: conflictSlotMs,
        durationMinutes: 60,
        price: 40000,
        status: "paid",
        escrowStatus: "held",
        createdAt: Date.now(),
      });
      const lateBookingDocId = await ctx.db.insert("bookings", {
        appId: "bk-late-midtrans",
        conversationId: "conv-pkg",
        learnerId: "user-learner-pkg",
        tutorId: "tutor-pkg",
        courseId: "course-fisika-1",
        topic: "Momentum",
        startAt: conflictSlotMs,
        durationMinutes: 60,
        price: 40000,
        status: "accepted",
        escrowStatus: "none",
        createdAt: Date.now(),
      });
      const latePaymentDocId = await ctx.db.insert("payments", {
        appId: "pay-bk-late-midtrans",
        bookingId: "bk-late-midtrans",
        amount: 40000,
        status: "unpaid",
        paymentMethod: "midtrans",
        midtransOrderId: "KLR-LATE-001",
      });

      const webhookOutcome = await invokeConvex<
        Record<string, unknown>,
        { handled: boolean; status: string }
      >(handleMidtransWebhookInternal, ctx, {
        orderId: "KLR-LATE-001",
        transactionStatus: "settlement",
        transactionId: "mid-tx-999",
        paymentType: "qris",
        grossAmount: 40000,
      });
      assert.equal(webhookOutcome.handled, true);
      assert.equal(webhookOutcome.status, "refund_required");
      assert.equal((await ctx.db.get("payments", latePaymentDocId))?.status, "refunded");
      assert.equal((await ctx.db.get("bookings", lateBookingDocId))?.status, "cancelled");
      assert.equal(
        (await ctx.db.get("bookings", lateBookingDocId))?.escrowStatus,
        "refunded"
      );

      // 3. >200 historical paid_out sessions do NOT truncate ready_for_payout in listReadyPayouts / createPayoutBatch
      for (let i = 1; i <= 205; i += 1) {
        await ctx.db.insert("bookings", {
          appId: `bk-hist-${i}`,
          conversationId: "conv-pkg",
          learnerId: "user-learner-pkg",
          tutorId: "tutor-pkg",
          courseId: "course-fisika-1",
          topic: `Arsip ${i}`,
          startAt: 1_700_000_000_000 + i * 3_600_000,
          durationMinutes: 60,
          price: 40000,
          status: "completed",
          escrowStatus: "paid_out",
          createdAt: 1_700_000_000_000 + i * 1_000,
        });
      }

      const readyList = await invokeConvex<
        Record<string, unknown>,
        Array<{ tutorId: string; totalAmount: number; bookingIds: string[] }>
      >(listReadyPayouts, ctx, { adminKey: "rahasia-admin-koleara" });
      assert.equal(readyList.length, 1);
      assert.equal(readyList[0]?.tutorId, "tutor-pkg");
      assert.equal(readyList[0]?.totalAmount, 160000);
      assert.deepEqual(readyList[0]?.bookingIds, ["bk-pkg-4"]);

      const payoutRes = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; data?: { amount: number; bookingIds: string[] } }
      >(createPayoutBatch, ctx, {
        tutorId: "tutor-pkg",
        adminKey: "rahasia-admin-koleara",
      });
      assert.equal(payoutRes.ok, true);
      assert.equal(payoutRes.data?.amount, 160000);
      assert.deepEqual(payoutRes.data?.bookingIds, ["bk-pkg-4"]);
    } finally {
      if (prevAllowDemo === undefined) delete process.env.KOLEARA_ALLOW_DEMO_OTP;
      else process.env.KOLEARA_ALLOW_DEMO_OTP = prevAllowDemo;
      if (prevAdminKey === undefined) delete process.env.KOLEARA_ADMIN_KEY;
      else process.env.KOLEARA_ADMIN_KEY = prevAdminKey;
    }
  });

  it("blocks early markTutorDone, freezes & resolves disputes, validates storage uploads, locks 4-week packages, and restricts public ensureSeeded", async () => {
    const prevAllowDemo = process.env.KOLEARA_ALLOW_DEMO_OTP;
    const prevAdminKey = process.env.KOLEARA_ADMIN_KEY;
    delete process.env.KOLEARA_ALLOW_DEMO_OTP;
    process.env.KOLEARA_ADMIN_KEY = "rahasia-admin-koleara";

    try {
      const { ctx, scheduledJobs } = createMockConvexCtx();

      // 1. Public ensureSeeded without KOLEARA_ALLOW_DEMO_OTP seeds catalog only, NEVER demo admin/users
      const seeded = await invokeConvex<
        Record<string, unknown>,
        { seeded: boolean }
      >(ensureSeeded, ctx, {});
      assert.equal(seeded.seeded, true);
      const seededUsers = await ctx.db.query("users").collect();
      assert.equal(seededUsers.length, 0);
      const seededCourses = await ctx.db.query("courses").collect();
      assert.equal(seededCourses.length, 2);

      // Setup test learner & tutor sessions
      await ctx.db.insert("users", {
        appId: "user-learner-a",
        email: "5025252001@student.its.ac.id",
        name: "Student A",
        role: "learner",
        createdAt: 1_700_000_000_000,
      });
      await ctx.db.insert("users", {
        appId: "user-learner-b",
        email: "5025252002@student.its.ac.id",
        name: "Student B",
        role: "learner",
        createdAt: 1_700_000_000_000,
      });
      await ctx.db.insert("users", {
        appId: "user-tutor-x",
        email: "5025222001@student.its.ac.id",
        name: "Tutor X",
        role: "tutor",
        createdAt: 1_700_000_000_000,
      });
      await ctx.db.insert("tutors", {
        appId: "tutor-x",
        userId: "user-tutor-x",
        name: "Tutor X",
        department: "Mathematics",
        cohort: 2022,
        bio: "Calculus TA",
        courseIds: ["course-kalkulus-1"],
        topics: ["Limit & Kekontinuan"],
        hourlyRate: 45000,
        verified: true,
        slots: ["Rabu 19:00 WIB", "Sabtu 10:00 WIB"],
      });

      process.env.KOLEARA_ALLOW_DEMO_OTP = "true";
      const loginA = await invokeConvex<
        Record<string, unknown>,
        { data?: { sessionToken: string } }
      >(verifyEmailOtp, ctx, {
        email: "5025252001@student.its.ac.id",
        otp: "123456",
        mode: "login",
      });
      const loginB = await invokeConvex<
        Record<string, unknown>,
        { data?: { sessionToken: string } }
      >(verifyEmailOtp, ctx, {
        email: "5025252002@student.its.ac.id",
        otp: "123456",
        mode: "login",
      });
      const loginTutor = await invokeConvex<
        Record<string, unknown>,
        { data?: { sessionToken: string } }
      >(verifyEmailOtp, ctx, {
        email: "5025222001@student.its.ac.id",
        otp: "123456",
        mode: "login",
      });
      delete process.env.KOLEARA_ALLOW_DEMO_OTP;

      const tokenA = loginA.data!.sessionToken;
      const tokenB = loginB.data!.sessionToken;
      const tokenTutor = loginTutor.data!.sessionToken;

      // 2. 4-week package validates tutor schedule & locks Weeks 1..4 against conflicting bookings on Week 3
      const unlistedSlot = resolveNextSlotTimestampWib("Mon 03:00")!;
      const offScheduleRes = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; code?: string }
      >(createDirectBooking, ctx, {
        sessionToken: tokenA,
        actorUserId: "user-learner-a",
        tutorId: "tutor-x",
        courseId: "course-kalkulus-1",
        topic: "Limit & Kekontinuan",
        startAt: unlistedSlot,
        sessionCount: 1,
      });
      assert.equal(offScheduleRes.ok, false);
      assert.equal(offScheduleRes.code, "INVALID_INPUT");

      const week1Start = resolveNextSlotTimestampWib("Wed 19:00")!;
      const pkgCreated = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; data?: { id: string } }
      >(createDirectBooking, ctx, {
        sessionToken: tokenA,
        actorUserId: "user-learner-a",
        tutorId: "tutor-x",
        courseId: "course-kalkulus-1",
        topic: "Limit & Kekontinuan",
        startAt: week1Start,
        sessionCount: 4,
      });
      assert.equal(pkgCreated.ok, true);

      const week3Conflict = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; code?: string }
      >(createDirectBooking, ctx, {
        sessionToken: tokenB,
        actorUserId: "user-learner-b",
        tutorId: "tutor-x",
        courseId: "course-kalkulus-1",
        topic: "Limit & Kekontinuan",
        startAt: week1Start + 2 * 7 * 86_400_000,
        sessionCount: 1,
      });
      assert.equal(week3Conflict.ok, false);
      assert.equal(week3Conflict.code, "SCHEDULE_CONFLICT");

      // 3. Storage upload validation rejects >5 MB and HTML files, deletes blob, and blocks proof reuse
      const oversizedBlobId = await ctx.db.insert("_storage", {
        sha256: "big",
        size: 6 * 1024 * 1024,
        contentType: "image/png",
      });
      const oversizedCheck = await validateStoredUpload(
        ctx as never,
        oversizedBlobId as never,
        "proof"
      );
      assert.equal(oversizedCheck.ok, false);
      if (!oversizedCheck.ok) assert.equal(oversizedCheck.code, "FILE_TOO_LARGE");
      assert.equal(await ctx.db.system.get("_storage", oversizedBlobId), null);

      const htmlBlobId = await ctx.db.insert("_storage", {
        sha256: "xss",
        size: 1024,
        contentType: "text/html",
      });
      const htmlCheck = await validateStoredUpload(
        ctx as never,
        htmlBlobId as never,
        "proof"
      );
      assert.equal(htmlCheck.ok, false);
      if (!htmlCheck.ok) assert.equal(htmlCheck.code, "INVALID_FILE_TYPE");
      assert.equal(await ctx.db.system.get("_storage", htmlBlobId), null);

      const validProofId = await ctx.db.insert("_storage", {
        sha256: "ok",
        size: 120_000,
        contentType: "image/png",
      });
      const proof1 = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean }
      >(submitDemoProof, ctx, {
        sessionToken: tokenA,
        bookingId: pkgCreated.data!.id,
        actorUserId: "user-learner-a",
        proofName: "receipt.png",
        proofStorageId: validProofId,
      });
      assert.equal(proof1.ok, true);

      // Another booking attempting to reuse the same proofStorageId is blocked
      const nonConflictStart = resolveNextSlotTimestampWib("Sat 10:00")!;
      const otherBooking = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; data?: { id: string } }
      >(createDirectBooking, ctx, {
        sessionToken: tokenB,
        actorUserId: "user-learner-b",
        tutorId: "tutor-x",
        courseId: "course-kalkulus-1",
        topic: "Limit & Kekontinuan",
        startAt: nonConflictStart,
        sessionCount: 1,
      });
      assert.equal(otherBooking.ok, true);

      const reusedProof = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; code?: string }
      >(submitDemoProof, ctx, {
        sessionToken: tokenB,
        bookingId: otherBooking.data!.id,
        actorUserId: "user-learner-b",
        proofName: "reused.png",
        proofStorageId: validProofId,
      });
      assert.equal(reusedProof.ok, false);
      assert.equal(reusedProof.code, "DUPLICATE_PROOF_FILE");

      // 4. markTutorDone blocked before scheduled startAt, and disputeSession freezes escrow + cancels auto-complete
      await ctx.db.insert("bookings", {
        appId: "bk-future-paid",
        conversationId: "conv-fut",
        learnerId: "user-learner-a",
        tutorId: "tutor-x",
        courseId: "course-kalkulus-1",
        topic: "Limits",
        startAt: Date.now() + 86_400_000,
        durationMinutes: 60,
        price: 45000,
        status: "paid",
        escrowStatus: "held",
        createdAt: Date.now(),
      });
      const prematureDone = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; code?: string }
      >(markTutorDone, ctx, {
        bookingId: "bk-future-paid",
        sessionToken: tokenTutor,
      });
      assert.equal(prematureDone.ok, false);
      assert.equal(prematureDone.code, "SESSION_NOT_STARTED");

      await ctx.db.insert("bookings", {
        appId: "bk-dispute-1",
        conversationId: "conv-disp",
        learnerId: "user-learner-a",
        tutorId: "tutor-x",
        courseId: "course-kalkulus-1",
        topic: "Limits",
        startAt: Date.now() - 3_600_000,
        durationMinutes: 60,
        price: 45000,
        status: "paid",
        escrowStatus: "held",
        createdAt: Date.now() - 7_200_000,
      });
      const payDisputeDoc = await ctx.db.insert("payments", {
        appId: "pay-bk-dispute-1",
        bookingId: "bk-dispute-1",
        amount: 45000,
        status: "paid",
      });

      const tutorDone = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean }
      >(markTutorDone, ctx, {
        bookingId: "bk-dispute-1",
        sessionToken: tokenTutor,
      });
      assert.equal(tutorDone.ok, true);
      const autoJob = scheduledJobs[scheduledJobs.length - 1]!;
      assert.equal(autoJob.cancelled, false);

      const disputed = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; data?: { status: string; escrowStatus?: string } }
      >(disputeSession, ctx, {
        bookingId: "bk-dispute-1",
        sessionToken: tokenA,
        reason: "Tutor left after 5 minutes without covering the material.",
      });
      assert.equal(disputed.ok, true);
      assert.equal(disputed.data?.status, "disputed");
      assert.equal(disputed.data?.escrowStatus, "held");
      assert.equal(autoJob.cancelled, true);

      const disputedQueue = await invokeConvex<
        Record<string, unknown>,
        Array<{ booking: { id: string } }>
      >(listDisputedBookings, ctx, { adminKey: "rahasia-admin-koleara" });
      assert.equal(disputedQueue.length, 1);
      assert.equal(disputedQueue[0]?.booking.id, "bk-dispute-1");

      const resolved = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; data?: { status: string; escrowStatus?: string } }
      >(resolveDispute, ctx, {
        bookingId: "bk-dispute-1",
        resolution: "refund_learner",
        resolutionNote: "Confirmed no-show; full refund issued.",
        adminKey: "rahasia-admin-koleara",
      });
      assert.equal(resolved.ok, true);
      assert.equal(resolved.data?.status, "cancelled");
      assert.equal(resolved.data?.escrowStatus, "refunded");
      assert.equal((await ctx.db.get("payments", payDisputeDoc))?.status, "refunded");

      // 5. Oversized Midtrans webhook payload (> 32 KB) rejected with HTTP 413
      const hugeWebhook = await MIDTRANS_WEBHOOK_POST(
        new Request("http://localhost:3000/api/midtrans/webhook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pad: "x".repeat(40_000) }),
        })
      );
      assert.equal(hugeWebhook.status, 413);

      // 6. loginAdminWithKey locks out after 5 wrong keys, and ensureSeeded upgrades stale legacy seed rows
      for (let i = 1; i <= 5; i += 1) {
        const badAdmin = await invokeConvex<
          Record<string, unknown>,
          { ok: boolean; code?: string }
        >(loginAdminWithKey, ctx, { adminKey: `wrong-${i}` });
        assert.equal(badAdmin.ok, false);
        assert.equal(badAdmin.code, "UNAUTHORIZED");
      }
      const lockedAdmin = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; code?: string }
      >(loginAdminWithKey, ctx, { adminKey: "rahasia-admin-koleara" });
      assert.equal(lockedAdmin.ok, false);
      assert.equal(lockedAdmin.code, "RATE_LIMITED");

      // Legacy seed upgrade: 6-topic course without aliases & tutor with "(data contoh)" upgraded in place
      const legacyCtx = createMockConvexCtx().ctx;
      const staleCourseId = await legacyCtx.db.insert("courses", {
        appId: "course-kalkulus-1",
        code: "KM234101",
        name: "Kalkulus 1",
        description: "Old",
        topics: ["Limit & Kekontinuan", "Turunan"],
      });
      const staleTutorId = await legacyCtx.db.insert("tutors", {
        appId: "tutor-nadia",
        userId: "user-tutor-1",
        name: "Nadia Putri",
        department: "Matematika",
        cohort: 2023,
        bio: "Asisten dosen Kalkulus 1 (data contoh).",
        courseIds: ["course-kalkulus-1"],
        topics: ["Turunan"],
        hourlyRate: 45000,
        verified: true,
        completedSessions: 7,
        slots: ["Rabu 19:00 WIB"],
      });

      const upgraded = await invokeConvex<
        Record<string, unknown>,
        { seeded: boolean }
      >(ensureSeeded, legacyCtx, {});
      assert.equal(upgraded.seeded, true);

      const patchedCourse = await legacyCtx.db.get("courses", staleCourseId);
      assert.equal((patchedCourse?.topics as string[]).length, 8);
      assert.deepEqual(patchedCourse?.aliases, ["Calculus 1", "Kalkulus Dasar"]);

      const patchedTutor = await legacyCtx.db.get("tutors", staleTutorId);
      assert.equal(
        String(patchedTutor?.bio).includes("(data contoh)"),
        false
      );
      assert.equal(patchedTutor?.completedSessions, 7);
    } finally {
      if (prevAllowDemo === undefined) delete process.env.KOLEARA_ALLOW_DEMO_OTP;
      else process.env.KOLEARA_ALLOW_DEMO_OTP = prevAllowDemo;
      if (prevAdminKey === undefined) delete process.env.KOLEARA_ADMIN_KEY;
      else process.env.KOLEARA_ADMIN_KEY = prevAdminKey;
    }
  });

  it("enforces word-cut short names, prod reset block, query adminKey rejection, mutation lockout, proof redaction, QRIS deadline/reschedule, premature review guard, and O(1) unread counts", async () => {
    assert.equal(
      formatShortName("Rayyan Ahmad Bahy Rachmandika"),
      "Rayyan Ahmad"
    );
    assert.equal(formatShortName("Bima"), "Bima");
    assert.equal(
      formatShortName("Christopherus Alexander Wijaya"),
      "Christopherus"
    );

    const prevAllowDemo = process.env.KOLEARA_ALLOW_DEMO_OTP;
    const prevAdminKey = process.env.KOLEARA_ADMIN_KEY;
    delete process.env.KOLEARA_ALLOW_DEMO_OTP;
    process.env.KOLEARA_ADMIN_KEY = "rahasia-admin-koleara";

    try {
      const { ctx, scheduledJobs } = createMockConvexCtx();
      await invokeConvex(ensureSeeded, ctx, {});

      // 1. resetDemoData blocked in production even with valid adminKey
      const blockedReset = await invokeConvex<
        Record<string, unknown>,
        { reset: boolean }
      >(resetDemoData, ctx, { adminKey: "rahasia-admin-koleara" });
      assert.equal(blockedReset.reset, false);

      // Setup learner & tutor
      await ctx.db.insert("users", {
        appId: "user-l1",
        email: "5025261001@student.its.ac.id",
        name: "Rayyan Ahmad Bahy Rachmandika",
        role: "learner",
        whatsapp: "62811999888",
        createdAt: 1_700_000_000_000,
      });
      await ctx.db.insert("users", {
        appId: "user-t1",
        email: "5025231099@student.its.ac.id",
        name: "Nadia Putri",
        role: "tutor",
        whatsapp: "62811777666",
        createdAt: 1_700_000_000_000,
      });
      await ctx.db.insert("tutors", {
        appId: "tutor-t1",
        userId: "user-t1",
        name: "Nadia Putri",
        department: "Matematika",
        cohort: 2023,
        bio: "Asisten dosen Kalkulus 1 ITS untuk persiapan ETS dan EAS.",
        courseIds: ["course-kalkulus-1"],
        topics: ["Limit & Kekontinuan"],
        hourlyRate: 45000,
        verified: true,
        slots: ["Rabu 19:00 WIB"],
      });

      process.env.KOLEARA_ALLOW_DEMO_OTP = "true";
      const lLogin = await invokeConvex<
        Record<string, unknown>,
        { data?: { sessionToken: string } }
      >(verifyEmailOtp, ctx, {
        email: "5025261001@student.its.ac.id",
        otp: "123456",
        mode: "login",
      });
      const tLogin = await invokeConvex<
        Record<string, unknown>,
        { data?: { sessionToken: string } }
      >(verifyEmailOtp, ctx, {
        email: "5025231099@student.its.ac.id",
        otp: "123456",
        mode: "login",
      });
      delete process.env.KOLEARA_ALLOW_DEMO_OTP;

      const learnerToken = lLogin.data!.sessionToken;
      const tutorToken = tLogin.data!.sessionToken;

      const adminLogin = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; data?: { sessionToken: string } }
      >(loginAdminWithKey, ctx, { adminKey: "rahasia-admin-koleara" });
      assert.equal(adminLogin.ok, true);
      const adminToken = adminLogin.data!.sessionToken;

      // 2. Read-only QueryCtx rejects raw adminKey (no brute-force surface) while sessionToken succeeds
      const readOnlyQueryCtx = {
        db: {
          query: ctx.db.query,
          get: ctx.db.get,
          system: ctx.db.system,
        },
        storage: ctx.storage,
      };
      await ctx.db.insert("bookings", {
        appId: "bk-ready-ro",
        conversationId: "conv-ro",
        learnerId: "user-l1",
        tutorId: "tutor-t1",
        courseId: "course-kalkulus-1",
        topic: "Limit & Kekontinuan",
        startAt: Date.now() - 86_400_000,
        durationMinutes: 60,
        price: 45000,
        status: "completed",
        escrowStatus: "ready_for_payout",
        createdAt: Date.now() - 90_000_000,
      });

      const roWithRawKey = await invokeConvex<
        Record<string, unknown>,
        Array<unknown>
      >(listReadyPayouts, readOnlyQueryCtx, {
        adminKey: "rahasia-admin-koleara",
      });
      assert.equal(roWithRawKey.length, 0);

      const roWithSession = await invokeConvex<
        Record<string, unknown>,
        Array<{ tutorId: string }>
      >(listReadyPayouts, readOnlyQueryCtx, {
        sessionToken: adminToken,
      });
      assert.equal(roWithSession.length, 1);

      // 3. Peer tutor cannot see learner payment proofUrl/proofStorageId, and cross-table proof reuse is blocked
      const receiptBlobId = await ctx.db.insert("_storage", {
        sha256: "receipt-1",
        size: 80_000,
        contentType: "image/png",
      });
      const futureSlot = resolveNextSlotTimestampWib("Wed 19:00")!;
      const directBk = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; data?: { id: string } }
      >(createDirectBooking, ctx, {
        sessionToken: learnerToken,
        actorUserId: "user-l1",
        tutorId: "tutor-t1",
        courseId: "course-kalkulus-1",
        topic: "Limit & Kekontinuan",
        startAt: futureSlot,
        sessionCount: 1,
      });
      assert.equal(directBk.ok, true);
      const bkId = directBk.data!.id;

      const proofSub = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean }
      >(submitDemoProof, ctx, {
        sessionToken: learnerToken,
        bookingId: bkId,
        actorUserId: "user-l1",
        proofName: "qris-bca.png",
        proofStorageId: receiptBlobId,
      });
      assert.equal(proofSub.ok, true);

      // Tutor application in prod requires proofStorageId and rejects cross-table reuse of receiptBlobId
      const missingProofApp = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; code?: string }
      >(submitApplication, ctx, {
        sessionToken: learnerToken,
        userId: "user-l1",
        name: "Rayyan Ahmad",
        courseIds: ["course-kalkulus-1"],
        topics: ["Limit & Kekontinuan"],
        bio: "Experienced peer tutor for Calculus 1 problem sets.",
        hourlyRate: 40000,
        slots: ["Senin 19:00 WIB"],
      });
      assert.equal(missingProofApp.ok, false);
      assert.equal(missingProofApp.code, "INVALID_INPUT");

      const crossTableReuseApp = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; code?: string }
      >(submitApplication, ctx, {
        sessionToken: learnerToken,
        userId: "user-l1",
        name: "Rayyan Ahmad",
        courseIds: ["course-kalkulus-1"],
        topics: ["Limit & Kekontinuan"],
        bio: "Experienced peer tutor for Calculus 1 problem sets.",
        hourlyRate: 40000,
        slots: ["Senin 19:00 WIB"],
        proofStorageId: receiptBlobId,
      });
      assert.equal(crossTableReuseApp.ok, false);
      assert.equal(crossTableReuseApp.code, "DUPLICATE_PROOF_FILE");

      // 4. Rejecting QRIS proof reschedules expiry; approving unlocks meeting link while redacting proof from tutor
      const jobsBeforeReject = scheduledJobs.length;
      const rejectedVerify = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean }
      >(simulateVerification, ctx, {
        bookingId: bkId,
        decision: "reject",
        rejectionReason: "Screenshot blurry",
        sessionToken: adminToken,
      });
      assert.equal(rejectedVerify.ok, true);
      assert.equal(scheduledJobs.length, jobsBeforeReject + 1);

      // Re-submit same receipt on the SAME booking (allowed via allowSameDoc) & approve
      const resubmitted = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean }
      >(submitDemoProof, ctx, {
        sessionToken: learnerToken,
        bookingId: bkId,
        actorUserId: "user-l1",
        proofName: "qris-bca-clear.png",
        proofStorageId: receiptBlobId,
      });
      assert.equal(resubmitted.ok, true);

      const approvedVerify = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean }
      >(simulateVerification, ctx, {
        bookingId: bkId,
        decision: "approve",
        sessionToken: adminToken,
      });
      assert.equal(approvedVerify.ok, true);

      const tutorDetail = await invokeConvex<
        Record<string, unknown>,
        {
          payment: { proofUrl?: string; proofStorageId?: string; proofName?: string } | null;
        } | null
      >(getSessionDetail, ctx, {
        bookingId: bkId,
        sessionToken: tutorToken,
      });
      assert.equal(tutorDetail?.payment?.proofUrl, undefined);
      assert.equal(tutorDetail?.payment?.proofStorageId, undefined);
      assert.equal(tutorDetail?.payment?.proofName, undefined);

      const learnerDetail = await invokeConvex<
        Record<string, unknown>,
        { payment: { proofUrl?: string } | null } | null
      >(getSessionDetail, ctx, {
        bookingId: bkId,
        sessionToken: learnerToken,
      });
      assert.match(learnerDetail?.payment?.proofUrl ?? "", /convex-storage\.test/);

      // 5. Premature confirmAndReviewSession before startAt is blocked with SESSION_NOT_STARTED
      const prematureConfirm = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; code?: string }
      >(confirmAndReviewSession, ctx, {
        bookingId: bkId,
        clarityRating: 5,
        pacingRating: 5,
        sessionToken: learnerToken,
      });
      assert.equal(prematureConfirm.ok, false);
      assert.equal(prematureConfirm.code, "SESSION_NOT_STARTED");

      // 6. Expired paymentDeadlineAt blocks submitDemoProof with OFFER_EXPIRED
      await ctx.db.insert("bookings", {
        appId: "bk-past-deadline",
        conversationId: "conv-ro",
        learnerId: "user-l1",
        tutorId: "tutor-t1",
        courseId: "course-kalkulus-1",
        topic: "Limit & Kekontinuan",
        startAt: Date.now() + 86_400_000,
        paymentDeadlineAt: Date.now() - 60_000,
        durationMinutes: 60,
        price: 45000,
        status: "accepted",
        escrowStatus: "none",
        createdAt: Date.now() - 3_600_000,
      });
      const lateProof = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; code?: string }
      >(submitDemoProof, ctx, {
        sessionToken: learnerToken,
        bookingId: "bk-past-deadline",
        actorUserId: "user-l1",
        proofName: "late.png",
      });
      assert.equal(lateProof.ok, false);
      assert.equal(lateProof.code, "OFFER_EXPIRED");

      // 7. Denormalized O(1) unreadCount & lastMessage in listConversations + disputed pilot metrics
      const convRes = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; data?: { id: string } }
      >(getOrCreateConversation, ctx, {
        sessionToken: learnerToken,
        learnerId: "user-l1",
        tutorId: "tutor-t1",
      });
      const convId = convRes.data!.id;

      await invokeConvex(sendMessage, ctx, {
        sessionToken: learnerToken,
        conversationId: convId,
        senderId: "user-l1",
        content: "Halo Kak Nadia, apakah slot Rabu tersedia?",
      });

      const tutorConvsUnread = await invokeConvex<
        Record<string, unknown>,
        Array<{ conversation: { id: string }; unreadCount: number; lastMessage: { content?: string } | null }>
      >(listConversations, ctx, {
        userId: "user-t1",
        sessionToken: tutorToken,
      });
      const targetConv = tutorConvsUnread.find((c) => c.conversation.id === convId);
      assert.equal(targetConv?.unreadCount, 1);
      assert.equal(
        targetConv?.lastMessage?.content,
        "Halo Kak Nadia, apakah slot Rabu tersedia?"
      );

      await invokeConvex(markRead, ctx, {
        sessionToken: tutorToken,
        conversationId: convId,
        readerId: "user-t1",
      });
      const tutorConvsRead = await invokeConvex<
        Record<string, unknown>,
        Array<{ conversation: { id: string }; unreadCount: number }>
      >(listConversations, ctx, {
        userId: "user-t1",
        sessionToken: tutorToken,
      });
      assert.equal(
        tutorConvsRead.find((c) => c.conversation.id === convId)?.unreadCount,
        0
      );

      const metrics = computePilotMetrics({
        users: [{ id: "user-l1", role: "learner" }],
        verifiedTutors: [{ rating: 4.9 }],
        pendingApplicationsCount: 0,
        conversationsCount: 1,
        messagesCount: 1,
        bookings: [
          { status: "disputed", price: 45000, escrowStatus: "held" },
        ],
      });
      assert.equal(metrics.acceptedOrPaidBookings, 1);
      assert.equal(metrics.paidBookings, 1);
      assert.equal(metrics.totalRevenueIdr, 45000);

      // 8. Empty adminKey calls do NOT burn lockout attempts, whereas 5 wrong adminKey attempts lock out loginAdminWithKey
      for (let i = 1; i <= 6; i += 1) {
        const emptyMut = await invokeConvex<
          Record<string, unknown>,
          { rejected: boolean; unauthorized?: boolean }
        >(rejectTutorApplication, ctx, {
          applicationId: "app-nonexistent",
        });
        assert.equal(emptyMut.rejected, false);
        assert.equal(emptyMut.unauthorized, true);
      }
      const stillAllowedAdmin = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; data?: { sessionToken: string } }
      >(loginAdminWithKey, ctx, { adminKey: "rahasia-admin-koleara" });
      assert.equal(stillAllowedAdmin.ok, true);

      // 8b. Admin user directory rejects unauthenticated & learner callers, and returns full user list with private details to admin
      const anonUsers = await invokeConvex<
        Record<string, unknown>,
        Array<unknown>
      >(listUsers, ctx, {});
      assert.equal(anonUsers.length, 0);

      const learnerListUsers = await invokeConvex<
        Record<string, unknown>,
        Array<unknown>
      >(listUsers, ctx, { sessionToken: learnerToken });
      assert.equal(learnerListUsers.length, 0);

      const adminUserList = await invokeConvex<
        Record<string, unknown>,
        Array<{
          id: string;
          role: string;
          isAdmin?: boolean;
          whatsapp?: string;
        }>
      >(listUsers, ctx, { sessionToken: stillAllowedAdmin.data!.sessionToken });
      assert.equal(adminUserList.length >= 3, true);
      assert.equal(
        adminUserList.find((u) => u.id === "user-l1")?.whatsapp,
        "62811999888"
      );
      assert.equal(
        adminUserList.find((u) => u.id === "user-t1")?.role,
        "tutor"
      );
      assert.equal(
        adminUserList.some((u) => Boolean(u.isAdmin || u.role === "admin")),
        true
      );
      const adminSessionToken = stillAllowedAdmin.data!.sessionToken;

      // 9. Storage MIME fails closed and referenced blobs are never deleted by another caller
      const untypedBlobId = await ctx.db.insert("_storage", {
        sha256: "untyped",
        size: 1024,
      });
      const untypedCheck = await validateStoredUpload(
        ctx as never,
        untypedBlobId as never,
        "proof"
      );
      assert.equal(untypedCheck.ok, false);
      if (!untypedCheck.ok) assert.equal(untypedCheck.code, "INVALID_FILE_TYPE");
      assert.equal(await ctx.db.system.get("_storage", untypedBlobId), null);

      const svgBlobId = await ctx.db.insert("_storage", {
        sha256: "svg",
        size: 2048,
        contentType: "image/svg+xml",
      });
      const svgCheck = await validateStoredUpload(
        ctx as never,
        svgBlobId as never,
        "qris_image"
      );
      assert.equal(svgCheck.ok, false);
      if (!svgCheck.ok) assert.equal(svgCheck.code, "INVALID_FILE_TYPE");
      assert.equal(await ctx.db.system.get("_storage", svgBlobId), null);

      const merchantQrisBlobId = await ctx.db.insert("_storage", {
        sha256: "merchant-qris",
        size: 4096,
        contentType: "image/svg+xml",
      });
      const existingConfigDoc = await ctx.db
        .query("paymentConfigs")
        .withIndex("by_key", (q: MockIndexRangeBuilder) => q.eq("key", "default"))
        .first();
      if (existingConfigDoc) {
        await ctx.db.patch("paymentConfigs", existingConfigDoc._id, {
          qrisStorageId: merchantQrisBlobId,
          updatedAt: Date.now(),
        });
      } else {
        await ctx.db.insert("paymentConfigs", {
          key: "default",
          mode: "static_qris",
          merchantName: "KOLEARA ITS",
          instructions: "Scan QRIS KOLEARA.",
          qrisStorageId: merchantQrisBlobId,
          updatedAt: Date.now(),
        });
      }
      const hijackApp = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; code?: string }
      >(submitApplication, ctx, {
        sessionToken: learnerToken,
        userId: "user-l1",
        name: "Rayyan Ahmad",
        courseIds: ["course-kalkulus-1"],
        topics: ["Limit & Kekontinuan"],
        bio: "Experienced peer tutor for Calculus 1 problem sets.",
        hourlyRate: 40000,
        slots: ["Senin 19:00 WIB"],
        proofStorageId: merchantQrisBlobId,
      });
      assert.equal(hijackApp.ok, false);
      assert.equal(hijackApp.code, "DUPLICATE_PROOF_FILE");
      assert.notEqual(
        await ctx.db.system.get("_storage", merchantQrisBlobId),
        null
      );

      // 10. Pending QRIS receipt cannot be self-cancelled by learner; tutor cancel refunds and clears the admin queue
      await ctx.db.insert("bookings", {
        appId: "bk-pending-cancel",
        conversationId: "conv-ro",
        learnerId: "user-l1",
        tutorId: "tutor-t1",
        courseId: "course-kalkulus-1",
        topic: "Limit & Kekontinuan",
        startAt: Date.now() + 3 * 86_400_000,
        paymentDeadlineAt: Date.now() + 86_400_000,
        durationMinutes: 60,
        price: 45000,
        status: "accepted",
        escrowStatus: "none",
        createdAt: Date.now(),
      });
      const pendingPayDoc = await ctx.db.insert("payments", {
        appId: "pay-bk-pending-cancel",
        bookingId: "bk-pending-cancel",
        amount: 45000,
        status: "pending_verification",
        submittedAt: Date.now(),
      });
      const learnerCancel = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; code?: string }
      >(cancelSession, ctx, {
        bookingId: "bk-pending-cancel",
        sessionToken: learnerToken,
      });
      assert.equal(learnerCancel.ok, false);
      assert.equal(learnerCancel.code, "INVALID_STATE");

      const tutorCancel = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; data?: { refundEligible: boolean } }
      >(cancelSession, ctx, {
        bookingId: "bk-pending-cancel",
        sessionToken: tutorToken,
      });
      assert.equal(tutorCancel.ok, true);
      assert.equal(tutorCancel.data?.refundEligible, true);
      assert.equal(
        (await ctx.db.get("payments", pendingPayDoc))?.status,
        "refunded"
      );
      const queueAfterCancel = await invokeConvex<
        Record<string, unknown>,
        Array<{ bookingId: string }>
      >(listPendingPayments, ctx, { sessionToken: adminSessionToken });
      assert.equal(
        queueAfterCancel.some((p) => p.bookingId === "bk-pending-cancel"),
        false
      );

      // 11. Session token reused as adminKey never burns the global admin lockout
      for (let i = 1; i <= 6; i += 1) {
        const collision = await isAdminRequestAuthorized(ctx as never, {
          sessionToken: learnerToken,
          adminKey: learnerToken,
          nowMs: Date.now(),
        });
        assert.equal(collision.authorized, false);
      }
      const adminAfterCollision = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean }
      >(loginAdminWithKey, ctx, { adminKey: "rahasia-admin-koleara" });
      assert.equal(adminAfterCollision.ok, true);

      assert.equal(
        formatWhatsappHref("0812-3456-7890"),
        "https://wa.me/6281234567890"
      );
      assert.equal(
        formatWhatsappHref("81234567890"),
        "https://wa.me/6281234567890"
      );

      // 12. Tutor-admin keeps role "tutor" across key login and appears in role=admin directory
      const keyAdminDoc = await ctx.db
        .query("users")
        .withIndex("by_email", (q: MockIndexRangeBuilder) =>
          q.eq("email", "0000000000@student.its.ac.id")
        )
        .first();
      assert.notEqual(keyAdminDoc, null);
      await ctx.db.patch("users", keyAdminDoc!._id, {
        role: "tutor",
        isAdmin: true,
      });
      const tutorAdminLogin = await invokeConvex<
        Record<string, unknown>,
        {
          ok: boolean;
          data?: {
            sessionToken: string;
            user: { role: string; isAdmin?: boolean };
          };
        }
      >(loginAdminWithKey, ctx, { adminKey: "rahasia-admin-koleara" });
      assert.equal(tutorAdminLogin.ok, true);
      assert.equal(tutorAdminLogin.data?.user.role, "tutor");
      assert.equal(tutorAdminLogin.data?.user.isAdmin, true);

      const adminDirectory = await invokeConvex<
        Record<string, unknown>,
        Array<{ email: string; role: string; isAdmin?: boolean }>
      >(listUsers, ctx, {
        sessionToken: tutorAdminLogin.data!.sessionToken,
        role: "admin",
      });
      assert.equal(
        adminDirectory.some(
          (u) =>
            u.email === "0000000000@student.its.ac.id" &&
            u.role === "tutor" &&
            u.isAdmin === true
        ),
        true
      );
      assert.equal(
        adminDirectory.every((u) => Boolean(u.isAdmin || u.role === "admin")),
        true
      );

      const prevConvexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
      process.env.NEXT_PUBLIC_CONVEX_URL = "http://127.0.0.1:1";
      try {
        const restAdmins = await GET(
          new Request("http://localhost:3000/api/users?role=admin", {
            headers: { "x-admin-key": "rahasia-admin-koleara" },
          }),
          { params: Promise.resolve({ slug: ["users"] }) }
        );
        assert.equal(restAdmins.status, 200);
      } finally {
        if (prevConvexUrl === undefined) delete process.env.NEXT_PUBLIC_CONVEX_URL;
        else process.env.NEXT_PUBLIC_CONVEX_URL = prevConvexUrl;
      }

      for (let i = 1; i <= 5; i += 1) {
        const wrongMut = await invokeConvex<
          Record<string, unknown>,
          { rejected: boolean; unauthorized?: boolean }
        >(rejectTutorApplication, ctx, {
          applicationId: "app-nonexistent",
          adminKey: `wrong-mut-${i}`,
        });
        assert.equal(wrongMut.rejected, false);
        assert.equal(wrongMut.unauthorized, true);
      }
      const lockedAfterMut = await invokeConvex<
        Record<string, unknown>,
        { ok: boolean; code?: string }
      >(loginAdminWithKey, ctx, { adminKey: "rahasia-admin-koleara" });
      assert.equal(lockedAfterMut.ok, false);
      assert.equal(lockedAfterMut.code, "RATE_LIMITED");
    } finally {
      if (prevAllowDemo === undefined) delete process.env.KOLEARA_ALLOW_DEMO_OTP;
      else process.env.KOLEARA_ALLOW_DEMO_OTP = prevAllowDemo;
      if (prevAdminKey === undefined) delete process.env.KOLEARA_ADMIN_KEY;
      else process.env.KOLEARA_ADMIN_KEY = prevAdminKey;
    }
  });
});
