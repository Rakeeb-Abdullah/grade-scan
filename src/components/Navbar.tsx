"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  FileCheck2,
  GraduationCap,
  LogOut,
  Sparkles,
  UserCheck,
  Wrench,
} from "lucide-react";
import { useAuth } from "./AuthContext";

interface StatusPayload {
  provider: "gemini" | "mock";
  geminiConfigured: boolean;
  model: string;
  storage?: "supabase" | "local";
}

export function Navbar() {
  const { user, logout } = useAuth();
  const [status, setStatus] = useState<StatusPayload | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/status")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: StatusPayload | null) => {
        if (active && data) setStatus(data);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  return (
    <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/80 backdrop-blur-xl">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="group flex items-center gap-2.5 text-zinc-100 transition hover:opacity-95"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-[0_0_20px_rgba(99,102,241,0.35)] ring-1 ring-white/15 transition group-hover:shadow-[0_0_24px_rgba(99,102,241,0.5)]">
              <FileCheck2 className="h-5 w-5" />
            </span>
            <div>
              <div className="text-sm font-semibold leading-tight tracking-tight text-zinc-50">
                GradeScan
              </div>
              <div className="text-[11px] text-zinc-400">
                Handwritten PDF Grader
              </div>
            </div>
          </Link>

          {status && (
            <span
              title={
                status.geminiConfigured
                  ? `Live Gemini PDF grading (${status.model})`
                  : "GEMINI_API_KEY not set — using $0 mock grader"
              }
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium sm:inline-flex ${
                status.geminiConfigured
                  ? "border-indigo-500/30 bg-indigo-500/10 text-indigo-300"
                  : "border-zinc-800 bg-zinc-900 text-zinc-400"
              }`}
            >
              {status.geminiConfigured ? (
                <Sparkles className="h-3 w-3 text-indigo-400" />
              ) : (
                <Wrench className="h-3 w-3 text-zinc-400" />
              )}
              {status.geminiConfigured
                ? `Gemini · ${status.model}`
                : "Mock Grader ($0)"}
            </span>
          )}
        </div>

        {user && (
          <div className="flex items-center gap-3">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                user.role === "teacher"
                  ? "border-indigo-500/30 bg-indigo-500/10 text-indigo-300"
                  : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              }`}
            >
              {user.role === "teacher" ? (
                <UserCheck className="h-3.5 w-3.5" />
              ) : (
                <GraduationCap className="h-3.5 w-3.5" />
              )}
              {user.role === "teacher" ? "Teacher" : "Student"}
            </span>

            <div className="flex items-center gap-2.5">
              {user.picture ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={user.picture}
                  alt={user.name}
                  referrerPolicy="no-referrer"
                  className="h-8 w-8 rounded-full object-cover ring-1 ring-zinc-700"
                />
              ) : (
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-800 text-xs font-semibold text-zinc-200 ring-1 ring-zinc-700">
                  {user.name.slice(0, 1).toUpperCase()}
                </span>
              )}
              <div className="hidden text-left sm:block">
                <div className="text-xs font-medium leading-tight text-zinc-100">
                  {user.name}
                </div>
                <div className="text-[11px] leading-tight text-zinc-500">
                  {user.email}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/90 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800 hover:text-zinc-100"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
