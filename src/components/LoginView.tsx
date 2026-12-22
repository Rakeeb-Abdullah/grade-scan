"use client";

import React, { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { FileCheck2, Loader2, ShieldCheck } from "lucide-react";
import { useAuth } from "./AuthContext";

function GoogleIcon() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

function AuthErrorBanner() {
  const searchParams = useSearchParams();
  const authError = searchParams.get("auth_error");
  if (!authError) return null;

  return (
    <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
      Sign-in failed: <span className="font-mono">{authError}</span>
    </div>
  );
}

export function LoginView() {
  const { googleConfigured, refreshAuth } = useAuth();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDevLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/dev-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, name }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Sign-in failed.");
      }
      await refreshAuth();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-md flex-col justify-center px-4 py-12">
      <div className="relative overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-900/75 p-8 shadow-2xl shadow-black/60 backdrop-blur-xl">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-indigo-500/60 to-transparent"
        />

        <div className="mb-7 flex flex-col items-center text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-[0_0_28px_rgba(99,102,241,0.4)] ring-1 ring-white/15">
            <FileCheck2 className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-50">
            Sign in to GradeScan
          </h1>
          <p className="mt-1.5 text-sm text-zinc-400">
            Access your Teacher Workspace or Student Portal with Google.
          </p>
        </div>

        <Suspense fallback={null}>
          <AuthErrorBanner />
        </Suspense>

        {error && (
          <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
            {error}
          </div>
        )}

        {googleConfigured ? (
          <a
            href="/api/auth/google"
            className="flex w-full items-center justify-center gap-3 rounded-xl border border-zinc-700/80 bg-zinc-100 px-4 py-3 text-sm font-semibold text-zinc-900 shadow-lg shadow-black/20 transition hover:bg-white"
          >
            <GoogleIcon />
            Continue with Google
          </a>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3.5 text-xs text-amber-200">
              <p className="font-semibold text-amber-300">
                Google OAuth not configured yet
              </p>
              <p className="mt-1 leading-relaxed text-amber-200/80">
                Add <code className="font-mono text-amber-100">GOOGLE_CLIENT_ID</code> and{" "}
                <code className="font-mono text-amber-100">GOOGLE_CLIENT_SECRET</code> to{" "}
                <code className="font-mono text-amber-100">.env.local</code> with redirect URI{" "}
                <code className="font-mono text-amber-100">
                  http://localhost:3000/api/auth/google/callback
                </code>
                . Until then, test locally below:
              </p>
            </div>

            <form onSubmit={handleDevLogin} className="space-y-3">
              <div>
                <label
                  htmlFor="dev-email"
                  className="mb-1.5 block text-xs font-medium text-zinc-400"
                >
                  Email address
                </label>
                <input
                  id="dev-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="student@school.edu"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950/80 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label
                  htmlFor="dev-name"
                  className="mb-1.5 block text-xs font-medium text-zinc-400"
                >
                  Full name (optional)
                </label>
                <input
                  id="dev-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950/80 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-500 px-4 py-2.5 text-sm font-medium text-white shadow-lg shadow-indigo-500/20 transition hover:bg-indigo-400 disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                Continue (Local Dev Mode)
              </button>
            </form>
          </div>
        )}

        <div className="mt-6 flex items-start gap-2.5 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5 text-xs text-zinc-400">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" />
          <p className="leading-relaxed">
            <strong className="text-zinc-200">Role access:</strong> Emails in{" "}
            <code className="font-mono text-zinc-300">TEACHER_EMAILS</code> sign
            in as <strong className="text-zinc-200">Teacher</strong>. All other
            accounts sign in as{" "}
            <strong className="text-zinc-200">Student</strong>.
          </p>
        </div>
      </div>
    </div>
  );
}
