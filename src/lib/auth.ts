import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { SessionUser, UserRole } from "./types";

export const SESSION_COOKIE_NAME = "gradescan_session";
export const OAUTH_STATE_COOKIE_NAME = "gradescan_oauth_state";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

interface SessionPayload {
  id: string;
  email: string;
  name: string;
  picture?: string;
  exp: number;
}

export function isGoogleAuthConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim() &&
      process.env.GOOGLE_CLIENT_SECRET?.trim()
  );
}

/**
 * Strict allowlist: only emails listed in TEACHER_EMAILS get Teacher access.
 * All other authenticated accounts are assigned the Student role.
 */
export function resolveRoleForEmail(email: string): UserRole {
  const normalized = email.trim().toLowerCase();
  const rawList = process.env.TEACHER_EMAILS ?? "";
  const allowed = rawList
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

  return allowed.includes(normalized) ? "teacher" : "student";
}

function getSigningSecret(): string {
  const configured = process.env.AUTH_SECRET?.trim();
  if (configured) return configured;

  // Deterministic dev fallback derived from GOOGLE_CLIENT_SECRET or a local dev constant
  // so hot reloads don't immediately invalidate local sessions.
  const fallbackSeed =
    process.env.GOOGLE_CLIENT_SECRET?.trim() || "gradescan-local-dev-secret";
  return crypto.createHash("sha256").update(fallbackSeed).digest("hex");
}

function signToken(payloadBase64: string): string {
  return crypto
    .createHmac("sha256", getSigningSecret())
    .update(payloadBase64)
    .digest("base64url");
}

export function createSessionToken(
  user: Omit<SessionUser, "role">
): string {
  const payload: SessionPayload = {
    id: user.id,
    email: user.email.trim().toLowerCase(),
    name: user.name.trim() || user.email,
    picture: user.picture,
    exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const sig = signToken(encoded);
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionUser | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [encoded, providedSig] = parts;
  const expectedSig = signToken(encoded);

  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as SessionPayload;

    if (!payload.email || !payload.id || typeof payload.exp !== "number") {
      return null;
    }
    if (payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }

    // Re-evaluate role dynamically against TEACHER_EMAILS so allowlist changes apply immediately.
    const role = resolveRoleForEmail(payload.email);

    return {
      id: payload.id,
      email: payload.email,
      name: payload.name,
      picture: payload.picture,
      role,
    };
  } catch {
    return null;
  }
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  return verifySessionToken(token);
}

export function getSessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  };
}

export function getAppOrigin(request: Request): string {
  const envOrigin = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (envOrigin) {
    return envOrigin.replace(/\/+$/, "");
  }
  const url = new URL(request.url);
  return url.origin;
}
