import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import {
  createAssignment,
  listAssignments,
  listSubmissions,
} from "@/lib/db";
import {
  normalizeSafeRelativePath,
  savePdfFile,
  validateAndReadPdfUpload,
} from "@/lib/storage";
import type { Assignment } from "@/lib/types";

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401 }
    );
  }

  const assignments = await listAssignments();
  if (user.role === "student") {
    const ownSubmissions = await listSubmissions({ studentEmail: user.email });
    const submittedIds = new Set(ownSubmissions.map((s) => s.assignmentId));

    const sanitized = assignments.map((a) => {
      const canViewAnswerKey =
        Boolean(a.showAnswerKeyAfterSubmission) && submittedIds.has(a.id);

      return {
        ...a,
        answerKeyPdfPath: canViewAnswerKey ? a.answerKeyPdfPath : "",
        answerKeyPdfName: canViewAnswerKey ? a.answerKeyPdfName : "",
      };
    });
    return NextResponse.json({ assignments: sanitized });
  }

  return NextResponse.json({ assignments });
}

interface DirectCreateAssignmentBody {
  id?: string;
  title?: string;
  description?: string;
  showAnswerKeyAfterSubmission?: boolean;
  questionPdfPath?: string;
  questionPdfName?: string;
  answerKeyPdfPath?: string;
  answerKeyPdfName?: string;
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401 }
    );
  }
  if (user.role !== "teacher") {
    return NextResponse.json(
      { error: "Only teachers can create assignments." },
      { status: 403 }
    );
  }

  try {
    const contentType = request.headers.get("content-type") || "";

    // Mode A: Direct-to-Supabase upload metadata (bypasses Vercel 4.5 MB body limit)
    if (contentType.includes("application/json")) {
      const body = (await request.json()) as DirectCreateAssignmentBody;
      const title = String(body.title ?? "").trim();
      const description = String(body.description ?? "").trim();
      const showAnswerKeyAfterSubmission = Boolean(
        body.showAnswerKeyAfterSubmission
      );

      if (!title) {
        return NextResponse.json(
          { error: "Assignment title is required." },
          { status: 400 }
        );
      }

      if (!body.questionPdfPath || !body.answerKeyPdfPath) {
        return NextResponse.json(
          { error: "Both question and answer key PDF paths are required." },
          { status: 400 }
        );
      }

      const id = body.id?.trim() || crypto.randomUUID();
      const assignment: Assignment = {
        id,
        title,
        description,
        questionPdfPath: normalizeSafeRelativePath(body.questionPdfPath),
        questionPdfName: String(body.questionPdfName || "question.pdf"),
        answerKeyPdfPath: normalizeSafeRelativePath(body.answerKeyPdfPath),
        answerKeyPdfName: String(body.answerKeyPdfName || "answer_key.pdf"),
        showAnswerKeyAfterSubmission,
        createdAt: new Date().toISOString(),
      };

      const created = await createAssignment(assignment);
      return NextResponse.json({ assignment: created }, { status: 201 });
    }

    // Mode B: Multipart FormData upload (local disk mode or small direct API calls)
    const formData = await request.formData();
    const title = String(formData.get("title") ?? "").trim();
    const description = String(formData.get("description") ?? "").trim();
    const showAnswerKeyAfterSubmission =
      String(formData.get("showAnswerKeyAfterSubmission") ?? "") === "true";
    const questionFile = formData.get("question_pdf");
    const answerKeyFile = formData.get("answer_key_pdf");

    if (!title) {
      return NextResponse.json(
        { error: "Assignment title is required." },
        { status: 400 }
      );
    }

    if (!(questionFile instanceof File) || !(answerKeyFile instanceof File)) {
      return NextResponse.json(
        { error: "Both question_pdf and answer_key_pdf files are required." },
        { status: 400 }
      );
    }

    const [questionData, answerKeyData] = await Promise.all([
      validateAndReadPdfUpload(questionFile, "question_pdf"),
      validateAndReadPdfUpload(answerKeyFile, "answer_key_pdf"),
    ]);

    const id = crypto.randomUUID();
    const [questionPdfPath, answerKeyPdfPath] = await Promise.all([
      savePdfFile(`assignments/${id}/question.pdf`, questionData.buffer),
      savePdfFile(`assignments/${id}/answer_key.pdf`, answerKeyData.buffer),
    ]);

    const assignment: Assignment = {
      id,
      title,
      description,
      questionPdfPath,
      questionPdfName: questionData.originalName,
      answerKeyPdfPath,
      answerKeyPdfName: answerKeyData.originalName,
      showAnswerKeyAfterSubmission,
      createdAt: new Date().toISOString(),
    };

    const created = await createAssignment(assignment);
    return NextResponse.json({ assignment: created }, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to create assignment.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
