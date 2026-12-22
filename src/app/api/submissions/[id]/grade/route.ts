import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getAssignment, getSubmission, updateSubmission } from "@/lib/db";
import { getGradeProvider } from "@/lib/grader";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  if (user.role !== "teacher") {
    return NextResponse.json(
      { error: "Only teachers can re-grade submissions." },
      { status: 403 }
    );
  }

  const { id } = await params;
  const submission = await getSubmission(id);
  if (!submission) {
    return NextResponse.json({ error: "Submission not found." }, { status: 404 });
  }

  const assignment = await getAssignment(submission.assignmentId);
  if (!assignment) {
    return NextResponse.json({ error: "Assignment not found." }, { status: 404 });
  }

  const provider = getGradeProvider();

  try {
    const gradeResult = await provider.grade({
      assignmentTitle: assignment.title,
      assignmentDescription: assignment.description,
      questionPdfPath: assignment.questionPdfPath,
      answerKeyPdfPath: assignment.answerKeyPdfPath,
      studentPdfPath: submission.studentPdfPath,
    });

    const updated = await updateSubmission(id, (existing) => ({
      ...existing,
      status: existing.status === "published" ? "published" : "graded",
      questions: gradeResult.questions,
      totalScore: gradeResult.totalScore,
      maxScore: gradeResult.maxScore,
      overallFeedback: gradeResult.overallFeedback,
      provider: gradeResult.provider,
      gradingError: null,
      updatedAt: new Date().toISOString(),
    }));

    return NextResponse.json({ submission: updated });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Re-grading failed.";
    await updateSubmission(id, (existing) => ({
      ...existing,
      gradingError: message,
      updatedAt: new Date().toISOString(),
    }));
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
