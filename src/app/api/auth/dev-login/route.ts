import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  createSessionToken,
  getSessionCookieOptions,
  isGoogleAuthConfigured,
  resolveRoleForEmail,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import { upsertUser } from "@/lib/db";

/**
 * Local development sign-in fallback used ONLY when GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET
 * are not configured yet. Enforces the exact same strict TEACHER_EMAILS allowlist.
 */
export async function POST(request: Request) {
  if (isGoogleAuthConfigured()) {
    return NextResponse.json(
      { error: "Dev sign-in is disabled when Google OAuth is configured." },
      { status: 403 }
    );
  }

  try {
    const body = (await request.json()) as { email?: string; name?: string };
    const email = String(body.email ?? "").trim().toLowerCase();
    const name =
      String(body.name ?? "").trim() || email.split("@")[0] || "User";

    if (!email || !email.includes("@")) {
      return NextResponse.json(
        { error: "Please enter a valid email address." },
        { status: 400 }
      );
    }

    const id = `dev_${crypto
      .createHash("sha256")
      .update(email)
      .digest("hex")
      .slice(0, 16)}`;
    const role = resolveRoleForEmail(email);

    await upsertUser({ id, email, name, role });

    const token = createSessionToken({ id, email, name });
    const response = NextResponse.json({
      user: { id, email, name, role },
    });
    response.cookies.set(SESSION_COOKIE_NAME, token, getSessionCookieOptions());
    return response;
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
}
