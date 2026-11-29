"use client";

import { useState, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/features/auth/useAuth";
import { useConversations } from "@/features/chat/useChat";

const PUBLIC_NAV_ITEMS = [
  { label: "Home", href: "/" },
  { label: "About", href: "/#about" },
  { label: "How It Works", href: "/#how-it-works" },
  { label: "FAQ", href: "/#faq" },
] as const;

type NavItem = { label: string; href: string };

function HeaderBar({
  activePathname,
  authMode,
  navItems,
  rightSlot,
  mobileButton,
  mobileDrawer,
}: {
  activePathname: string | null;
  authMode: "guest" | "authenticated";
  navItems: readonly NavItem[];
  rightSlot: ReactNode;
  mobileButton?: ReactNode;
  mobileDrawer?: ReactNode;
}) {
  const isGuest = authMode === "guest";
  return (
    <header
      data-site-header=""
      data-auth={authMode}
      data-pathname={activePathname ?? "ssr"}
      className="relative z-30"
    >
      <div
        className={`${
          isGuest ? "site-header-inner pt-4 pb-2 sm:pt-5" : "py-3.5 sm:py-4"
        } mx-auto flex max-w-[1360px] items-center justify-between gap-4 px-5 sm:px-8 md:gap-6 lg:px-10`}
      >
        <Link
          href="/"
          className="inline-flex shrink-0 items-center rounded-lg transition-opacity hover:opacity-90"
        >
          <Image
            src="/logo-koleara.svg"
            alt="KOLEARA"
            width={214}
            height={104}
            priority
            className={
              isGuest
                ? "site-logo h-12 w-auto sm:h-14 md:h-[60px]"
                : "h-11 w-auto sm:h-12 md:h-[52px]"
            }
          />
        </Link>

        <nav
          aria-label="Main navigation"
          className={
            isGuest
              ? "site-navigation hidden shrink-0 items-center gap-6 md:flex"
              : "hidden shrink-0 items-center gap-4 lg:gap-7 md:flex"
          }
        >
          {navItems.map((item) => {
            const active =
              item.href === "/"
                ? activePathname === "/"
                : Boolean(activePathname?.startsWith(item.href));
            const isAdminLink = item.href === "/admin";
            return (
              <Link
                key={item.label}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={
                  isAdminLink
                    ? `inline-flex min-h-9 shrink-0 items-center justify-center whitespace-nowrap rounded-full border px-4 py-1 text-[14px] font-semibold transition-colors ${
                        active
                          ? "border-[#215273] bg-[#215273] text-white"
                          : "border-[#3979A5] bg-[#EAF2F7] text-[#215273] hover:bg-[#DCEAF3]"
                      }`
                    : `relative inline-flex min-h-11 items-center justify-center whitespace-nowrap text-[15px] transition-colors ${
                        active
                          ? "font-semibold text-[#3979A5] after:absolute after:bottom-[-1px] after:left-1/2 after:h-[2px] after:w-9 after:-translate-x-1/2 after:rounded-full after:bg-[#3979A5]"
                          : "font-normal text-[#A3ADB1] hover:text-[#285B7B]"
                      }`
                }
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div
          className={
            isGuest
              ? "site-auth hidden shrink-0 items-center gap-3 md:flex"
              : "hidden min-w-0 items-center gap-3 lg:gap-4 md:flex"
          }
        >
          {rightSlot}
        </div>

        {mobileButton}
      </div>
      {mobileDrawer}
    </header>
  );
}

function GuestAuthLinks() {
  return (
    <>
      <Link
        href="/login"
        className="site-login inline-flex min-h-11 items-center whitespace-nowrap px-2 text-[15px] font-semibold text-[#262626] transition-colors hover:text-[#3979A5]"
      >
        Login
      </Link>
      <Link
        href="/signup"
        className="site-signup inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-[14px] bg-[#D99C9C] px-5 py-2 text-[15px] font-semibold text-white transition-[background-color,transform] duration-150 hover:-translate-y-0.5 hover:bg-[#CA8989] active:translate-y-0"
      >
        Sign Up
      </Link>
    </>
  );
}

export function HeaderFallback() {
  return (
    <HeaderBar
      activePathname={null}
      authMode="guest"
      navItems={PUBLIC_NAV_ITEMS}
      rightSlot={<GuestAuthLinks />}
    />
  );
}

export function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, isAdmin, isTutor, logout } = useAuth();
  const { totalUnread } = useConversations();
  const [menuOpenPath, setMenuOpenPath] = useState<string | null>(null);
  const mobileMenuOpen = menuOpenPath === pathname;

  const navItems: NavItem[] = user
    ? [
        { label: "Find Tutor", href: "/cari" },
        { label: "My Sessions", href: "/sesi" },
        isTutor
          ? { label: "Tutor Dashboard", href: "/dashboard-tutor" }
          : { label: "Become Tutor", href: "/jadi-tutor" },
        ...(isAdmin ? [{ label: "Admin", href: "/admin" }] : []),
      ]
    : [...PUBLIC_NAV_ITEMS];

  const handleLogout = async () => {
    await logout();
    setMenuOpenPath(null);
    router.push("/");
  };

  return (
    <HeaderBar
      activePathname={pathname}
      authMode={user ? "authenticated" : "guest"}
      navItems={navItems}
      rightSlot={
        user ? (
          <>
            <Link
              href="/chat"
              className="inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap px-2 text-[15px] font-medium text-[#285B7B] transition-colors hover:text-[#3979A5]"
            >
              <span>Chat</span>
              {totalUnread > 0 ? (
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#D99C9C] px-1.5 text-[11px] font-semibold text-white tabular-nums">
                  {totalUnread}
                </span>
              ) : null}
            </Link>
            <Link
              href="/onboarding"
              className="inline-flex min-h-11 min-w-0 max-w-[180px] items-center text-[14px] font-medium text-[#5B686D] transition-colors hover:text-[#3979A5] lg:max-w-[280px] xl:max-w-[340px]"
              title={`${user.name} — Edit profile`}
            >
              <span className="block truncate">{user.name}</span>
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-[14px] border border-[#D89B9B] px-5 py-2 text-[15px] font-semibold text-[#262626] transition-colors hover:bg-[#F8EEEE]"
            >
              Logout
            </button>
          </>
        ) : (
          <GuestAuthLinks />
        )
      }
      mobileButton={
        <button
          type="button"
          aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
          aria-expanded={mobileMenuOpen}
          aria-controls="mobile-navigation"
          onKeyDown={(event) => {
            if (event.key === "Escape") setMenuOpenPath(null);
          }}
          onClick={() => setMenuOpenPath(mobileMenuOpen ? null : pathname)}
          className="site-menu-toggle inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#E3E7E9] px-3.5 text-[14px] font-semibold text-[#263238] transition-colors hover:bg-[#F5F5F7] active:bg-[#EAECEF] md:hidden"
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            {mobileMenuOpen ? (
              <path d="M18 6 6 18M6 6l12 12" />
            ) : (
              <path d="M4 7h16M4 12h16M4 17h16" />
            )}
          </svg>
          <span className="hidden min-[360px]:inline">
            {mobileMenuOpen ? "Close" : "Menu"}
          </span>
        </button>
      }
      mobileDrawer={
        mobileMenuOpen ? (
          <div
            id="mobile-navigation"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setMenuOpenPath(null);
                document
                  .querySelector<HTMLButtonElement>(
                    '[aria-controls="mobile-navigation"]'
                  )
                  ?.focus();
              }
            }}
            className="site-mobile-menu border-b border-[#EAEAEA] bg-white px-5 pb-5 pt-2 shadow-sm sm:px-8 md:hidden"
          >
            <nav aria-label="Mobile navigation" className="flex flex-col gap-1">
              {navItems.map((item) => {
                const active =
                  item.href === "/"
                    ? pathname === "/"
                    : Boolean(pathname?.startsWith(item.href));
                return (
                  <Link
                    key={item.label}
                    href={item.href}
                    onClick={() => setMenuOpenPath(null)}
                    className={`inline-flex min-h-11 items-center rounded-xl px-3 text-[16px] ${
                      active
                        ? "bg-[#EAF2F7] font-semibold text-[#3979A5]"
                        : "font-normal text-[#6E6E73] hover:bg-[#F5F5F7]"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>

            <div className="mt-3 flex flex-col gap-2.5 border-t border-[#EAEAEA] pt-3">
              {user ? (
                <>
                  <Link
                    href="/chat"
                    onClick={() => setMenuOpenPath(null)}
                    className="inline-flex min-h-11 items-center justify-between gap-2 rounded-xl px-3 text-[15px] font-medium text-[#285B7B]"
                  >
                    <span className="min-w-0 truncate">Chat ({user.name})</span>
                    {totalUnread > 0 ? (
                      <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[#D99C9C] px-1.5 text-[11px] font-semibold text-white tabular-nums">
                        {totalUnread}
                      </span>
                    ) : null}
                  </Link>
                  <Link
                    href="/onboarding"
                    onClick={() => setMenuOpenPath(null)}
                    className="inline-flex min-h-11 items-center rounded-xl px-3 text-[15px] font-medium text-[#5B686D]"
                  >
                    Edit ITS Profile
                  </Link>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-[14px] border border-[#D89B9B] px-5 text-[15px] font-semibold text-[#262626]"
                  >
                    Logout
                  </button>
                </>
              ) : (
                <>
                  <Link
                    href="/login"
                    onClick={() => setMenuOpenPath(null)}
                    className="inline-flex min-h-11 w-full items-center justify-center rounded-[14px] border border-[#EAEAEA] text-[16px] font-semibold text-[#262626]"
                  >
                    Login
                  </Link>
                  <Link
                    href="/signup"
                    onClick={() => setMenuOpenPath(null)}
                    className="inline-flex min-h-11 w-full items-center justify-center rounded-[15px] bg-[#D99C9C] text-[16px] font-semibold text-white"
                  >
                    Sign Up
                  </Link>
                </>
              )}
            </div>
          </div>
        ) : null
      }
    />
  );
}
