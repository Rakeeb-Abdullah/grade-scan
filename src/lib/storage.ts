import fs from "node:fs/promises";
import path from "node:path";
import {
  getSupabaseAdmin,
  getSupabaseBucket,
  isSupabaseConfigured,
} from "./supabase";

export const DATA_DIR = path.join(process.cwd(), "data");
export const UPLOADS_DIR = path.join(DATA_DIR, "uploads");

/**
 * Saves a PDF buffer to Supabase Private Storage when configured,
 * or to local disk under data/uploads/ otherwise.
 * Returns the normalized POSIX-style relative path.
 */
export async function savePdfFile(
  relativePath: string,
  buffer: Buffer
): Promise<string> {
  const normalized = normalizeSafeRelativePath(relativePath);

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const bucket = getSupabaseBucket();
    const { error } = await supabase.storage
      .from(bucket)
      .upload(normalized, buffer, {
        contentType: "application/pdf",
        upsert: true,
      });

    if (error) {
      throw new Error(`Supabase storage upload failed: ${error.message}`);
    }
    return normalized;
  }

  const fullPath = resolveUploadPath(normalized);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, buffer);
  return normalized;
}

/**
 * Reads a stored PDF file from Supabase Private Storage when configured,
 * or from local disk under data/uploads/ otherwise.
 */
export async function readPdfFile(relativePath: string): Promise<Buffer> {
  const normalized = normalizeSafeRelativePath(relativePath);

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const bucket = getSupabaseBucket();
    const { data, error } = await supabase.storage
      .from(bucket)
      .download(normalized);

    if (error || !data) {
      throw new Error(
        `Supabase storage download failed: ${error?.message ?? "File not found"}`
      );
    }

    const arrayBuffer = await data.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }

  const fullPath = resolveUploadPath(normalized);
  return fs.readFile(fullPath);
}

/**
 * Deletes one or more PDF files from Supabase Storage or local disk.
 * Ignores missing files so cleanup never blocks record deletion.
 */
export async function deletePdfFiles(relativePaths: string[]): Promise<void> {
  const validPaths = relativePaths
    .map((p) => p?.trim())
    .filter((p): p is string => Boolean(p))
    .map((p) => {
      try {
        return normalizeSafeRelativePath(p);
      } catch {
        return null;
      }
    })
    .filter((p): p is string => Boolean(p));

  if (validPaths.length === 0) return;

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const bucket = getSupabaseBucket();
    await supabase.storage.from(bucket).remove(validPaths);
    return;
  }

  await Promise.all(
    validPaths.map(async (rel) => {
      try {
        const fullPath = resolveUploadPath(rel);
        await fs.unlink(fullPath);
      } catch {
        // Ignore missing files on disk.
      }
    })
  );
}

/**
 * Creates a short-lived signed upload URL for direct browser-to-Supabase PDF uploads.
 * Bypasses Vercel's 4.5 MB serverless function request body limit.
 */
export async function createSignedPdfUploadUrl(relativePath: string): Promise<{
  signedUrl: string;
  token: string;
  path: string;
}> {
  const normalized = normalizeSafeRelativePath(relativePath);
  const supabase = getSupabaseAdmin();
  const bucket = getSupabaseBucket();

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUploadUrl(normalized, { upsert: true });

  if (error || !data) {
    throw new Error(
      `Failed to create signed upload URL: ${error?.message ?? "Unknown error"}`
    );
  }

  return {
    signedUrl: data.signedUrl,
    token: data.token,
    path: normalized,
  };
}

/**
 * Safely resolves a relative path inside UPLOADS_DIR, rejecting any traversal attempts.
 */
export function resolveUploadPath(relativePath: string): string {
  const normalized = normalizeSafeRelativePath(relativePath);
  const resolved = path.resolve(UPLOADS_DIR, normalized);
  const rootWithSep = UPLOADS_DIR.endsWith(path.sep)
    ? UPLOADS_DIR
    : `${UPLOADS_DIR}${path.sep}`;

  if (resolved !== UPLOADS_DIR && !resolved.startsWith(rootWithSep)) {
    throw new Error("Invalid file path: traversal outside uploads directory.");
  }
  return resolved;
}

export function normalizeSafeRelativePath(relativePath: string): string {
  const cleaned = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("..")) {
    throw new Error("Invalid relative file path.");
  }
  return cleaned;
}

/**
 * Validates that an uploaded Web File looks like a PDF and returns its Buffer.
 */
export async function validateAndReadPdfUpload(
  file: File,
  fieldLabel: string
): Promise<{ buffer: Buffer; originalName: string }> {
  const originalName = file.name || `${fieldLabel}.pdf`;
  const isPdfMime = file.type === "application/pdf";
  const isPdfExt = originalName.toLowerCase().endsWith(".pdf");

  if (!isPdfMime && !isPdfExt) {
    throw new Error(`${fieldLabel} must be a PDF file.`);
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  if (buffer.length === 0) {
    throw new Error(`${fieldLabel} is empty.`);
  }

  // Basic PDF magic bytes check (%PDF-)
  const header = buffer.subarray(0, 5).toString("ascii");
  if (!header.startsWith("%PDF-")) {
    throw new Error(`${fieldLabel} does not appear to be a valid PDF file.`);
  }

  return { buffer, originalName };
}
