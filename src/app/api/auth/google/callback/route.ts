import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  createSessionToken,
  getAppOrigin,
  getSessionCookieOptions,
  isGoogleAuthConfigured,
  OAUTH_STATE_COOKIE_NAME,
  resolveRoleForEmail,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import { upsertUser } from "@/lib/db";

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
}

interface GoogleUserInfo {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

export async function GET(request: Request) {
  const origin = getAppOrigin(request);

  if (!isGoogleAuthConfigured()) {
    return NextResponse.redirect(
      new URL("/?auth_error=google_not_configured", origin)
    );
  }

  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const oauthError = url.searchParams.get("error");

  if (oauthError) {
    return NextResponse.redirect(
      new URL(`/?auth_error=${encodeURIComponent(oauthError)}`, origin)
    );
  }

  const cookieStore = await cookies();
  const expectedState = cookieStore.get(OAUTH_STATE_COOKIE_NAME)?.value;

  if (!code || !state || !expectedState || state !== expectedState) {
    return NextResponse.redirect(
      new URL("/?auth_error=invalid_oauth_state", origin)
    );
  }

  try {
    const redirectUri = `${origin}/api/auth/google/callback`;
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID!.trim(),
        client_secret: process.env.GOOGLE_CLIENT_SECRET!.trim(),
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    const tokenData = (await tokenRes.json()) as GoogleTokenResponse;
    if (!tokenRes.ok || !tokenData.access_token) {
      throw new Error(tokenData.error || "Failed to exchange OAuth code.");
    }

    const userRes = await fetch(
      "https://www.googleapis.com/oauth2/v3/userinfo",
      {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      }
    );

    const profile = (await userRes.json()) as GoogleUserInfo;
    if (!userRes.ok || !profile.sub || !profile.email) {
      throw new Error("Failed to fetch Google user profile.");
    }

    const email = profile.email.trim().toLowerCase();
    const name = profile.name?.trim() || email.split("@")[0];
    const role = resolveRoleForEmail(email);

    await upsertUser({
      id: profile.sub,
      email,
      name,
      picture: profile.picture,
      role,
    });

    const sessionToken = createSessionToken({
      id: profile.sub,
      email,
      name,
      picture: profile.picture,
    });

    const response = NextResponse.redirect(new URL("/", origin));
    response.cookies.set(
      SESSION_COOKIE_NAME,
      sessionToken,
      getSessionCookieOptions()
    );
    response.cookies.delete(OAUTH_STATE_COOKIE_NAME);
    return response;
  } catch (error) {
    const reason =
      error instanceof Error ? error.message : "google_callback_failed";
    return NextResponse.redirect(
      new URL(`/?auth_error=${encodeURIComponent(reason)}`, origin)
    );
  }
}
