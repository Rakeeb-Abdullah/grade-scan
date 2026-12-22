import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { deleteAssignment, getAssignment, updateAssignment } from "@/lib/db";
import {
  deletePdfFiles,
  normalizeSafeRelativePath,
  savePdfFile,
  validateAndReadPdfUpload,
} from "@/lib/storage";

interface PatchAssignmentJsonBody {
  title?: string;
  description?: string;
  showAnswerKeyAfterSubmission?: boolean;
  questionPdfPath?: string;
  questionPdfName?: string;
  answerKeyPdfPath?: string;
  answerKeyPdfName?: string;
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401 }
    );
  }
  if (user.role !== "teacher") {
    return NextResponse.json(
      { error: "Only teachers can edit assignments." },
      { status: 403 }
    );
  }

  try {
    const { id } = await params;
    const existing = await getAssignment(id);
    if (!existing) {
      return NextResponse.json(
        { error: "Assignment not found." },
        { status: 404 }
      );
    }

    const contentType = request.headers.get("content-type") || "";
    const patch: Partial<{
      title: string;
      description: string;
      showAnswerKeyAfterSubmission: boolean;
      questionPdfPath: string;
      questionPdfName: string;
      answerKeyPdfPath: string;
      answerKeyPdfName: string;
    }> = {};

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();

      if (formData.has("title")) {
        const nextTitle = String(formData.get("title") ?? "").trim();
        if (!nextTitle) {
          return NextResponse.json(
            { error: "Assignment title cannot be empty." },
            { status: 400 }
          );
        }
        patch.title = nextTitle;
      }

      if (formData.has("description")) {
        patch.description = String(formData.get("description") ?? "").trim();
      }

      if (formData.has("showAnswerKeyAfterSubmission")) {
        patch.showAnswerKeyAfterSubmission =
          String(formData.get("showAnswerKeyAfterSubmission") ?? "") === "true";
      }

      const questionFile = formData.get("question_pdf");
      if (questionFile instanceof File && questionFile.size > 0) {
        const questionData = await validateAndReadPdfUpload(
          questionFile,
          "question_pdf"
        );
        patch.questionPdfPath = await savePdfFile(
          `assignments/${id}/question.pdf`,
          questionData.buffer
        );
        patch.questionPdfName = questionData.originalName;
      }

      const answerKeyFile = formData.get("answer_key_pdf");
      if (answerKeyFile instanceof File && answerKeyFile.size > 0) {
        const answerKeyData = await validateAndReadPdfUpload(
          answerKeyFile,
          "answer_key_pdf"
        );
        patch.answerKeyPdfPath = await savePdfFile(
          `assignments/${id}/answer_key.pdf`,
          answerKeyData.buffer
        );
        patch.answerKeyPdfName = answerKeyData.originalName;
      }
    } else {
      const body = (await request.json()) as PatchAssignmentJsonBody;

      if (typeof body.title === "string") {
        const nextTitle = body.title.trim();
        if (!nextTitle) {
          return NextResponse.json(
            { error: "Assignment title cannot be empty." },
            { status: 400 }
          );
        }
        patch.title = nextTitle;
      }

      if (typeof body.description === "string") {
        patch.description = body.description.trim();
      }

      if (typeof body.showAnswerKeyAfterSubmission === "boolean") {
        patch.showAnswerKeyAfterSubmission = body.showAnswerKeyAfterSubmission;
      }

      if (body.questionPdfPath) {
        patch.questionPdfPath = normalizeSafeRelativePath(body.questionPdfPath);
        if (body.questionPdfName) {
          patch.questionPdfName = String(body.questionPdfName);
        }
      }

      if (body.answerKeyPdfPath) {
        patch.answerKeyPdfPath = normalizeSafeRelativePath(
          body.answerKeyPdfPath
        );
        if (body.answerKeyPdfName) {
          patch.answerKeyPdfName = String(body.answerKeyPdfName);
        }
      }
    }

    const updated = await updateAssignment(id, (current) => ({
      ...current,
      ...patch,
    }));

    return NextResponse.json({ assignment: updated });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to update assignment.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401 }
    );
  }
  if (user.role !== "teacher") {
    return NextResponse.json(
      { error: "Only teachers can delete assignments." },
      { status: 403 }
    );
  }

  try {
    const { id } = await params;
    const deleted = await deleteAssignment(id);
    if (!deleted) {
      return NextResponse.json(
        { error: "Assignment not found." },
        { status: 404 }
      );
    }

    const filesToDelete = [
      deleted.assignment.questionPdfPath,
      deleted.assignment.answerKeyPdfPath,
      ...deleted.deletedSubmissions.map((s) => s.studentPdfPath),
    ];

    await deletePdfFiles(filesToDelete);

    return NextResponse.json({
      deleted: true,
      id,
      deletedSubmissionsCount: deleted.deletedSubmissions.length,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to delete assignment.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
