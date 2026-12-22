import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { createSignedPdfUploadUrl } from "@/lib/storage";
import { isSupabaseConfigured } from "@/lib/supabase";

type UploadKind = "assignment_question" | "assignment_answer_key" | "submission";

interface SignUploadBody {
  kind: UploadKind;
  resourceId?: string;
}

/**
 * Generates short-lived signed upload URLs for direct browser-to-Supabase PDF uploads
 * (bypassing Vercel's 4.5 MB serverless body limit).
 * When Supabase is not configured, returns { mode: "local" } so the client uses FormData.
 */
export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401 }
    );
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.json({ mode: "local" as const });
  }

  try {
    const body = (await request.json()) as SignUploadBody;
    const kind = body.kind;
    const resourceId = body.resourceId?.trim() || crypto.randomUUID();

    if (
      (kind === "assignment_question" || kind === "assignment_answer_key") &&
      user.role !== "teacher"
    ) {
      return NextResponse.json(
        { error: "Only teachers can upload assignment PDFs." },
        { status: 403 }
      );
    }

    let relativePath: string;
    if (kind === "assignment_question") {
      relativePath = `assignments/${resourceId}/question.pdf`;
    } else if (kind === "assignment_answer_key") {
      relativePath = `assignments/${resourceId}/answer_key.pdf`;
    } else if (kind === "submission") {
      relativePath = `submissions/${resourceId}/student.pdf`;
    } else {
      return NextResponse.json(
        { error: "Invalid upload kind." },
        { status: 400 }
      );
    }

    const signed = await createSignedPdfUploadUrl(relativePath);
    return NextResponse.json({
      mode: "supabase" as const,
      resourceId,
      ...signed,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to prepare cloud upload.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
