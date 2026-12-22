import { NextResponse } from "next/server";
import { isGeminiConfigured } from "@/lib/grader";
import { isSupabaseConfigured } from "@/lib/supabase";

export async function GET() {
  const geminiConfigured = isGeminiConfigured();
  const supabaseConfigured = isSupabaseConfigured();
  return NextResponse.json({
    provider: geminiConfigured ? "gemini" : "mock",
    geminiConfigured,
    model: geminiConfigured
      ? process.env.GEMINI_MODEL || "gemini-3.5-flash-lite"
      : "mock-v1",
    storage: supabaseConfigured ? "supabase" : "local",
  });
}
