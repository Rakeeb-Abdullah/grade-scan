export type DirectUploadKind =
  | "assignment_question"
  | "assignment_answer_key"
  | "submission";

export type DirectUploadResult =
  | { mode: "local" }
  | {
      mode: "supabase";
      resourceId: string;
      path: string;
      originalName: string;
    };

/**
 * Attempts to upload a PDF directly to Supabase Storage using a signed URL
 * (bypassing Vercel's 4.5 MB API request body limit).
 * Returns { mode: "local" } when running without Supabase configured.
 */
export async function tryDirectPdfUpload(
  file: File,
  kind: DirectUploadKind,
  resourceId?: string
): Promise<DirectUploadResult> {
  const signRes = await fetch("/api/uploads/sign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, resourceId }),
  });

  const signData = await signRes.json();
  if (!signRes.ok) {
    throw new Error(signData.error || "Failed to initialize PDF upload.");
  }

  if (signData.mode === "local") {
    return { mode: "local" };
  }

  const uploadRes = await fetch(signData.signedUrl, {
    method: "PUT",
    headers: {
      "Content-Type": "application/pdf",
    },
    body: file,
  });

  if (!uploadRes.ok) {
    throw new Error("Failed to upload PDF directly to cloud storage.");
  }

  return {
    mode: "supabase",
    resourceId: signData.resourceId,
    path: signData.path,
    originalName: file.name || "document.pdf",
  };
}
