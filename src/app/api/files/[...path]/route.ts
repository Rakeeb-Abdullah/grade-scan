import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getAssignment, getSubmission, listSubmissions } from "@/lib/db";
import { readPdfFile } from "@/lib/storage";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  try {
    const { path: segments } = await params;
    if (!segments || segments.length === 0) {
      return NextResponse.json({ error: "Missing file path." }, { status: 400 });
    }

    const relativePath = segments.join("/");

    // Enforce file-level access control for students:
    // - Allowed: assignments/<id>/question.pdf
    // - Allowed: assignments/<id>/answer_key.pdf ONLY if assignment.showAnswerKeyAfterSubmission is enabled
    //            AND the student has submitted to that assignment
    // - Allowed: submissions/<id>/student.pdf ONLY if owned by the logged-in student
    if (user.role !== "teacher") {
      const isQuestionPdf =
        segments.length === 3 &&
        segments[0] === "assignments" &&
        segments[2] === "question.pdf";

      const isAnswerKeyPdf =
        segments.length === 3 &&
        segments[0] === "assignments" &&
        segments[2] === "answer_key.pdf";

      const isStudentPdf =
        segments.length === 3 &&
        segments[0] === "submissions" &&
        segments[2] === "student.pdf";

      if (isStudentPdf) {
        const submission = await getSubmission(segments[1]);
        if (
          !submission ||
          submission.studentEmail.toLowerCase() !== user.email.toLowerCase()
        ) {
          return NextResponse.json({ error: "Forbidden." }, { status: 403 });
        }
      } else if (isAnswerKeyPdf) {
        const assignmentId = segments[1];
        const assignment = await getAssignment(assignmentId);
        if (!assignment?.showAnswerKeyAfterSubmission) {
          return NextResponse.json({ error: "Forbidden." }, { status: 403 });
        }
        const studentSubs = await listSubmissions({
          assignmentId,
          studentEmail: user.email,
        });
        if (studentSubs.length === 0) {
          return NextResponse.json({ error: "Forbidden." }, { status: 403 });
        }
      } else if (!isQuestionPdf) {
        return NextResponse.json({ error: "Forbidden." }, { status: 403 });
      }
    }

    const buffer = await readPdfFile(relativePath);
    const filename = segments[segments.length - 1] || "document.pdf";

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${filename.replace(/"/g, "")}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return NextResponse.json({ error: "File not found." }, { status: 404 });
  }
}
