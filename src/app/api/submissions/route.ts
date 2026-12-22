import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import {
  createSubmission,
  getAssignment,
  listSubmissions,
  updateSubmission,
} from "@/lib/db";
import { getGradeProvider } from "@/lib/grader";
import {
  normalizeSafeRelativePath,
  savePdfFile,
  validateAndReadPdfUpload,
} from "@/lib/storage";
import type { Submission } from "@/lib/types";

function redactForStudent(submission: Submission): Submission {
  if (submission.status === "published") {
    return submission;
  }
  return {
    ...submission,
    questions: [],
    totalScore: 0,
    maxScore: 0,
    overallFeedback: "",
    gradingError: null,
  };
}

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401 }
    );
  }

  const { searchParams } = new URL(request.url);
  const assignmentId = searchParams.get("assignmentId") || undefined;

  if (user.role === "teacher") {
    const submissions = await listSubmissions({ assignmentId });
    return NextResponse.json({ submissions });
  }

  // Students can only ever view their own submissions, redacted until published.
  const ownSubmissions = await listSubmissions({
    assignmentId,
    studentEmail: user.email,
  });
  return NextResponse.json({
    submissions: ownSubmissions.map(redactForStudent),
  });
}

interface DirectCreateSubmissionBody {
  id?: string;
  assignmentId?: string;
  studentPdfPath?: string;
  studentPdfName?: string;
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401 }
    );
  }

  try {
    const contentType = request.headers.get("content-type") || "";
    let id: string = crypto.randomUUID();
    let assignmentId = "";
    let studentPdfPath = "";
    let studentPdfName = "student.pdf";

    if (contentType.includes("application/json")) {
      // Mode A: Direct-to-Supabase upload metadata
      const body = (await request.json()) as DirectCreateSubmissionBody;
      id = body.id?.trim() || id;
      assignmentId = String(body.assignmentId ?? "").trim();
      if (!body.studentPdfPath) {
        return NextResponse.json(
          { error: "studentPdfPath is required." },
          { status: 400 }
        );
      }
      studentPdfPath = normalizeSafeRelativePath(body.studentPdfPath);
      studentPdfName = String(body.studentPdfName || "student.pdf");
    } else {
      // Mode B: Multipart FormData upload
      const formData = await request.formData();
      assignmentId = String(formData.get("assignmentId") ?? "").trim();
      const studentFile = formData.get("student_pdf");

      if (!(studentFile instanceof File)) {
        return NextResponse.json(
          { error: "student_pdf file is required." },
          { status: 400 }
        );
      }

      const studentPdf = await validateAndReadPdfUpload(
        studentFile,
        "student_pdf"
      );
      studentPdfPath = await savePdfFile(
        `submissions/${id}/student.pdf`,
        studentPdf.buffer
      );
      studentPdfName = studentPdf.originalName;
    }

    if (!assignmentId) {
      return NextResponse.json(
        { error: "assignmentId is required." },
        { status: 400 }
      );
    }

    const assignment = await getAssignment(assignmentId);
    if (!assignment) {
      return NextResponse.json(
        { error: "Selected assignment does not exist." },
        { status: 404 }
      );
    }

    const now = new Date().toISOString();
    const pendingSubmission: Submission = {
      id,
      assignmentId,
      studentId: user.id,
      studentEmail: user.email,
      studentName: user.name,
      studentPdfPath,
      studentPdfName,
      status: "pending",
      questions: [],
      totalScore: 0,
      maxScore: 0,
      overallFeedback: "",
      provider: null,
      gradingError: null,
      createdAt: now,
      updatedAt: now,
      publishedAt: null,
    };

    await createSubmission(pendingSubmission);

    const provider = getGradeProvider();
    try {
      const gradeResult = await provider.grade({
        assignmentTitle: assignment.title,
        assignmentDescription: assignment.description,
        questionPdfPath: assignment.questionPdfPath,
        answerKeyPdfPath: assignment.answerKeyPdfPath,
        studentPdfPath,
      });

      const graded = await updateSubmission(id, (existing) => ({
        ...existing,
        status: "graded",
        questions: gradeResult.questions,
        totalScore: gradeResult.totalScore,
        maxScore: gradeResult.maxScore,
        overallFeedback: gradeResult.overallFeedback,
        provider: gradeResult.provider,
        gradingError: null,
        updatedAt: new Date().toISOString(),
      }));

      const responseSubmission =
        user.role === "student" && graded ? redactForStudent(graded) : graded;
      return NextResponse.json(
        { submission: responseSubmission },
        { status: 201 }
      );
    } catch (gradingErr) {
      const errorMessage =
        gradingErr instanceof Error ? gradingErr.message : "Grading failed.";
      const failed = await updateSubmission(id, (existing) => ({
        ...existing,
        status: "pending",
        gradingError: errorMessage,
        updatedAt: new Date().toISOString(),
      }));

      const responseSubmission =
        user.role === "student" && failed ? redactForStudent(failed) : failed;
      return NextResponse.json(
        {
          submission: responseSubmission,
          warning: user.role === "teacher" ? errorMessage : undefined,
        },
        { status: 201 }
      );
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to submit PDF.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
