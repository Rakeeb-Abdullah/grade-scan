import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getAssignment, getSubmission, updateSubmission } from "@/lib/db";
import { computeTotals } from "@/lib/grader";
import type { QuestionGrade, SubmissionStatus } from "@/lib/types";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { id } = await params;
  const submission = await getSubmission(id);
  if (!submission) {
    return NextResponse.json({ error: "Submission not found." }, { status: 404 });
  }

  if (
    user.role !== "teacher" &&
    submission.studentEmail.toLowerCase() !== user.email.toLowerCase()
  ) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const assignment = await getAssignment(submission.assignmentId);

  if (user.role !== "teacher") {
    const safeSubmission =
      submission.status === "published"
        ? submission
        : {
            ...submission,
            questions: [],
            totalScore: 0,
            maxScore: 0,
            overallFeedback: "",
            gradingError: null,
          };
    const safeAssignment = assignment
      ? { ...assignment, answerKeyPdfPath: "", answerKeyPdfName: "" }
      : null;
    return NextResponse.json({
      submission: safeSubmission,
      assignment: safeAssignment,
    });
  }

  return NextResponse.json({ submission, assignment });
}

interface PatchSubmissionBody {
  questions?: QuestionGrade[];
  overallFeedback?: string;
  status?: SubmissionStatus;
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  if (user.role !== "teacher") {
    return NextResponse.json(
      { error: "Only teachers can override or publish scores." },
      { status: 403 }
    );
  }

  try {
    const { id } = await params;
    const body = (await request.json()) as PatchSubmissionBody;

    const existing = await getSubmission(id);
    if (!existing) {
      return NextResponse.json(
        { error: "Submission not found." },
        { status: 404 }
      );
    }

    const updated = await updateSubmission(id, (current) => {
      const now = new Date().toISOString();
      const next = { ...current, updatedAt: now };

      if (Array.isArray(body.questions)) {
        const totals = computeTotals(body.questions);
        next.questions = totals.questions;
        next.totalScore = totals.totalScore;
        next.maxScore = totals.maxScore;
        if (next.status === "pending") {
          next.status = "graded";
        }
      }

      if (typeof body.overallFeedback === "string") {
        next.overallFeedback = body.overallFeedback;
      }

      if (
        body.status === "pending" ||
        body.status === "graded" ||
        body.status === "published"
      ) {
        next.status = body.status;
        if (body.status === "published") {
          next.publishedAt = now;
        }
      }

      return next;
    });

    return NextResponse.json({ submission: updated });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to update submission.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
