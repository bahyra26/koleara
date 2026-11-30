"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  ConvexProvider,
  ConvexReactClient,
  useAction,
  useMutation,
  useQuery,
} from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import type { LanguageCode, ServiceResult, User } from "@/lib/contracts";

const SESSION_STORAGE_KEY = "koleara_session_token_v2";
const SESSION_USER_STORAGE_KEY = "koleara_session_user_v2";
const VIEW_MODE_STORAGE_KEY = "koleara_view_mode_v1";
const CONVEX_URL =
  process.env.NEXT_PUBLIC_CONVEX_URL ?? "http://127.0.0.1:3210";

export type AccountViewMode = "user" | "admin";

let browserConvexClient: ConvexReactClient | null = null;
let lastRawUserJson: string | null = null;
let lastParsedUser: User | null = null;

function getOrCreateConvexClient(): ConvexReactClient {
  if (!browserConvexClient) {
    browserConvexClient = new ConvexReactClient(CONVEX_URL);
  }
  return browserConvexClient;
}

function readStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY)?.trim();
    return raw || null;
  } catch {
    return null;
  }
}

function readStoredUser(): User | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SESSION_USER_STORAGE_KEY);
    if (!raw) {
      lastRawUserJson = null;
      lastParsedUser = null;
      return null;
    }
    if (raw === lastRawUserJson) return lastParsedUser;
    const parsed = JSON.parse(raw) as Partial<User>;
    if (
      parsed &&
      typeof parsed.id === "string" &&
      typeof parsed.email === "string" &&
      typeof parsed.name === "string" &&
      (parsed.role === "learner" ||
        parsed.role === "tutor" ||
        parsed.role === "admin")
    ) {
      lastRawUserJson = raw;
      lastParsedUser = parsed as User;
      return lastParsedUser;
    }
    return null;
  } catch {
    return null;
  }
}

function readStoredViewMode(): AccountViewMode {
  if (typeof window === "undefined") return "admin";
  try {
    return window.localStorage.getItem(VIEW_MODE_STORAGE_KEY) === "user"
      ? "user"
      : "admin";
  } catch {
    return "admin";
  }
}

function writeStoredViewMode(mode: AccountViewMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota errors
  }
  notifySessionListeners();
}

const sessionListeners = new Set<() => void>();

function notifySessionListeners(): void {
  for (const listener of sessionListeners) {
    listener();
  }
}

function subscribeSessionToken(listener: () => void): () => void {
  sessionListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (
      event.key === SESSION_STORAGE_KEY ||
      event.key === SESSION_USER_STORAGE_KEY ||
      event.key === VIEW_MODE_STORAGE_KEY
    ) {
      listener();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    sessionListeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

function writeStoredSession(token: string | null, user?: User | null): void {
  if (typeof window === "undefined") return;
  try {
    if (token) {
      window.localStorage.setItem(SESSION_STORAGE_KEY, token);
      if (user) {
        const serialized = JSON.stringify(user);
        lastRawUserJson = serialized;
        lastParsedUser = user;
        window.localStorage.setItem(SESSION_USER_STORAGE_KEY, serialized);
      }
    } else {
      lastRawUserJson = null;
      lastParsedUser = null;
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
      window.localStorage.removeItem(SESSION_USER_STORAGE_KEY);
      window.localStorage.removeItem(VIEW_MODE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
  notifySessionListeners();
}

function syncStoredUserSnapshot(user: User): void {
  if (typeof window === "undefined") return;
  try {
    const serialized = JSON.stringify(user);
    if (serialized === lastRawUserJson) return;
    lastRawUserJson = serialized;
    lastParsedUser = user;
    window.localStorage.setItem(SESSION_USER_STORAGE_KEY, serialized);
    notifySessionListeners();
  } catch {
    // Ignore storage quota errors
  }
}

export type RequestOtpResult = ServiceResult<{
  email: string;
  expiresAt: number;
  delivery: "resend" | "demo";
  demoOtp?: string;
}>;

export type SessionAuthContextValue = {
  hydrated: boolean;
  sessionToken: string | null;
  user: User | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  isTutor: boolean;
  viewMode: AccountViewMode;
  setViewMode: (mode: AccountViewMode) => void;
  needsOnboarding: boolean;
  requestEmailOtp: (args: {
    email: string;
    mode: "login" | "signup";
    name?: string;
  }) => Promise<RequestOtpResult>;
  verifyEmailOtp: (args: {
    email: string;
    otp: string;
    mode: "login" | "signup";
    name?: string;
  }) => Promise<ServiceResult<{ user: User; sessionToken: string; expiresAt: number }>>;
  loginAdminWithKey: (
    adminKey?: string
  ) => Promise<ServiceResult<{ user: User; sessionToken: string; expiresAt: number }>>;
  logout: () => Promise<void>;
  updateOnboardingProfile: (args: {
    name?: string;
    department: string;
    cohortYear?: number;
    preferredLanguage: LanguageCode;
    whatsapp: string;
  }) => Promise<ServiceResult<User>>;
  uploadFile: (
    file: File
  ) => Promise<ServiceResult<{ storageId: Id<"_storage">; fileName: string }>>;
};

const SessionAuthContext = createContext<SessionAuthContextValue | null>(null);

const subscribeHydratedNoop = () => () => {};
const getClientHydratedSnapshot = () => true;
const getServerHydratedSnapshot = () => false;
const getServerTokenSnapshot = () => null;
const getServerUserSnapshot = () => null;
const getServerViewModeSnapshot = (): AccountViewMode => "admin";

function SessionAuthInner({ children }: { children: ReactNode }) {
  const tokenHydrated = useSyncExternalStore(
    subscribeHydratedNoop,
    getClientHydratedSnapshot,
    getServerHydratedSnapshot
  );
  const sessionToken = useSyncExternalStore(
    subscribeSessionToken,
    readStoredToken,
    getServerTokenSnapshot
  );
  const cachedUser = useSyncExternalStore(
    subscribeSessionToken,
    readStoredUser,
    getServerUserSnapshot
  );
  const viewMode = useSyncExternalStore(
    subscribeSessionToken,
    readStoredViewMode,
    getServerViewModeSnapshot
  );
  const seedAttemptedRef = useRef(false);

  const courses = useQuery(api.tutors.listCourses, {});
  const ensureSeeded = useMutation(api.seed.ensureSeeded);

  const meQuery = useQuery(
    api.auth.getMe,
    tokenHydrated && sessionToken ? { sessionToken } : "skip"
  );

  const requestEmailOtpAction = useAction(api.auth.requestEmailOtp);
  const verifyEmailOtpMutation = useMutation(api.auth.verifyEmailOtp);
  const loginAdminWithKeyMutation = useMutation(api.auth.loginAdminWithKey);
  const logoutMutation = useMutation(api.auth.logout);
  const updateOnboardingMutation = useMutation(api.auth.updateOnboardingProfile);
  const generateUploadUrlMutation = useMutation(api.storage.generateUploadUrl);

  // Ensure initial course/catalog seed (and legacy catalog migration) exists on Convex deployment
  useEffect(() => {
    const needsCatalogSync =
      courses !== undefined &&
      (courses.length === 0 ||
        courses.some((c) => !c.aliases || c.aliases.length === 0));
    if (needsCatalogSync && !seedAttemptedRef.current) {
      seedAttemptedRef.current = true;
      ensureSeeded({}).catch(() => {
        seedAttemptedRef.current = false;
      });
    }
  }, [courses, ensureSeeded]);

  // Revalidate cached user snapshot against Convex or clear on expired/revoked session
  useEffect(() => {
    if (!tokenHydrated || !sessionToken) return;
    if (meQuery === null) {
      writeStoredSession(null);
    } else if (meQuery !== undefined) {
      syncStoredUserSnapshot(meQuery);
    }
  }, [tokenHydrated, sessionToken, meQuery]);

  const hydrated =
    tokenHydrated &&
    (!sessionToken || meQuery !== undefined || cachedUser !== null);
  const user: User | null = sessionToken
    ? meQuery !== undefined
      ? meQuery
      : cachedUser
    : null;

  const requestEmailOtp = useCallback(
    async (args: { email: string; mode: "login" | "signup"; name?: string }) => {
      try {
        return await requestEmailOtpAction(args);
      } catch (error) {
        return {
          ok: false as const,
          code: "NETWORK_ERROR",
          error:
            error instanceof Error
              ? error.message
              : "Failed to reach authentication service.",
        };
      }
    },
    [requestEmailOtpAction]
  );

  const verifyEmailOtp = useCallback(
    async (args: {
      email: string;
      otp: string;
      mode: "login" | "signup";
      name?: string;
    }) => {
      try {
        const res = await verifyEmailOtpMutation(args);
        if (res.ok) {
          writeStoredSession(res.data.sessionToken, res.data.user);
        }
        return res;
      } catch (error) {
        return {
          ok: false as const,
          code: "NETWORK_ERROR",
          error:
            error instanceof Error
              ? error.message
              : "Failed to verify OTP code.",
        };
      }
    },
    [verifyEmailOtpMutation]
  );

  const loginAdminWithKey = useCallback(
    async (adminKey?: string) => {
      try {
        const res = await loginAdminWithKeyMutation({
          ...(adminKey?.trim() ? { adminKey: adminKey.trim() } : {}),
        });
        if (res.ok) {
          writeStoredViewMode("admin");
          writeStoredSession(res.data.sessionToken, res.data.user);
        }
        return res;
      } catch (error) {
        return {
          ok: false as const,
          code: "NETWORK_ERROR",
          error:
            error instanceof Error
              ? error.message
              : "Failed to sign in as administrator.",
        };
      }
    },
    [loginAdminWithKeyMutation]
  );

  const logout = useCallback(async () => {
    const activeToken = sessionToken;
    writeStoredSession(null);
    if (activeToken) {
      await logoutMutation({ sessionToken: activeToken }).catch(() => {});
    }
  }, [sessionToken, logoutMutation]);

  const updateOnboardingProfile = useCallback(
    async (args: {
      name?: string;
      department: string;
      cohortYear?: number;
      preferredLanguage: LanguageCode;
      whatsapp: string;
    }) => {
      if (!sessionToken) {
        return {
          ok: false as const,
          code: "UNAUTHORIZED",
          error: "Login session not found.",
        };
      }
      const res = await updateOnboardingMutation({
        sessionToken,
        ...args,
      });
      if (res.ok) {
        syncStoredUserSnapshot(res.data);
      }
      return res;
    },
    [sessionToken, updateOnboardingMutation]
  );

  const uploadFile = useCallback(
    async (
      file: File
    ): Promise<ServiceResult<{ storageId: Id<"_storage">; fileName: string }>> => {
      if (!sessionToken) {
        return {
          ok: false,
          code: "UNAUTHORIZED",
          error: "Please sign in first to upload files.",
        };
      }
      if (file.size <= 0 || file.size > 5 * 1024 * 1024) {
        return {
          ok: false,
          code: "FILE_TOO_LARGE",
          error: "File size must be between 1 byte and 5 MB.",
        };
      }
      const allowedTypes = new Set([
        "image/jpeg",
        "image/jpg",
        "image/png",
        "image/webp",
        "image/svg+xml",
        "application/pdf",
      ]);
      const normalizedType = file.type.split(";")[0]!.trim().toLowerCase();
      if (!allowedTypes.has(normalizedType)) {
        return {
          ok: false,
          code: "INVALID_FILE_TYPE",
          error: "Unsupported file format. Upload JPG, PNG, WebP, or PDF.",
        };
      }
      const urlRes = await generateUploadUrlMutation({ sessionToken });
      if (!urlRes.ok) {
        return urlRes;
      }
      try {
        const uploadRes = await fetch(urlRes.data.uploadUrl, {
          method: "POST",
          headers: { "Content-Type": normalizedType },
          body: file,
        });
        if (!uploadRes.ok) {
          return {
            ok: false,
            code: "UPLOAD_FAILED",
            error: "Failed to upload file to storage.",
          };
        }
        const json = (await uploadRes.json()) as { storageId?: Id<"_storage"> };
        if (!json.storageId) {
          return {
            ok: false,
            code: "UPLOAD_FAILED",
            error: "Storage server did not return a file ID.",
          };
        }
        return {
          ok: true,
          data: { storageId: json.storageId, fileName: file.name },
        };
      } catch {
        return {
          ok: false,
          code: "UPLOAD_FAILED",
          error: "Network error while uploading file.",
        };
      }
    },
    [sessionToken, generateUploadUrlMutation]
  );

  const setViewMode = useCallback((mode: AccountViewMode) => {
    writeStoredViewMode(mode);
  }, []);

  const value = useMemo<SessionAuthContextValue>(
    () => ({
      hydrated,
      sessionToken,
      user,
      isAuthenticated: Boolean(user),
      isAdmin: Boolean(user && (user.isAdmin || user.role === "admin")),
      isTutor: Boolean(user && user.role === "tutor"),
      viewMode,
      setViewMode,
      needsOnboarding: Boolean(
        user && !user.onboardedAt && !user.isAdmin && user.role !== "admin"
      ),
      requestEmailOtp,
      verifyEmailOtp,
      loginAdminWithKey,
      logout,
      updateOnboardingProfile,
      uploadFile,
    }),
    [
      hydrated,
      sessionToken,
      user,
      viewMode,
      setViewMode,
      requestEmailOtp,
      verifyEmailOtp,
      loginAdminWithKey,
      logout,
      updateOnboardingProfile,
      uploadFile,
    ]
  );

  return (
    <SessionAuthContext.Provider value={value}>
      {children}
    </SessionAuthContext.Provider>
  );
}

export function useSessionAuth(): SessionAuthContextValue {
  const ctx = useContext(SessionAuthContext);
  if (!ctx) {
    throw new Error("useSessionAuth must be used inside KolearaProvider");
  }
  return ctx;
}

export function KolearaProvider({ children }: { children: ReactNode }) {
  const client = useMemo(() => getOrCreateConvexClient(), []);
  return (
    <ConvexProvider client={client}>
      <SessionAuthInner>{children}</SessionAuthInner>
    </ConvexProvider>
  );
}
