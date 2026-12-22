import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { DATA_DIR } from "./storage";
import { getSupabaseAdmin, isSupabaseConfigured } from "./supabase";
import type {
  Assignment,
  DatabaseSchema,
  GraderProviderName,
  QuestionGrade,
  Submission,
  SubmissionStatus,
  UserRecord,
  UserRole,
} from "./types";

const DB_FILE = path.join(DATA_DIR, "db.json");

const EMPTY_DB: DatabaseSchema = {
  users: [],
  assignments: [],
  submissions: [],
};

// Simple in-process write queue to serialize concurrent local JSON file mutations.
let writeChain: Promise<void> = Promise.resolve();

async function ensureDbFile(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    await fs.access(DB_FILE);
  } catch {
    await fs.writeFile(DB_FILE, JSON.stringify(EMPTY_DB, null, 2), "utf8");
  }
}

async function readLocalDb(): Promise<DatabaseSchema> {
  await ensureDbFile();
  const raw = await fs.readFile(DB_FILE, "utf8");
  try {
    const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      assignments: Array.isArray(parsed.assignments) ? parsed.assignments : [],
      submissions: Array.isArray(parsed.submissions) ? parsed.submissions : [],
    };
  } catch {
    return { users: [], assignments: [], submissions: [] };
  }
}

async function writeLocalDb(data: DatabaseSchema): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tempFile = `${DB_FILE}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  await fs.writeFile(tempFile, JSON.stringify(data, null, 2), "utf8");
  await fs.rename(tempFile, DB_FILE);
}

async function withLocalWriteLock<T>(
  fn: (db: DatabaseSchema) => Promise<T> | T
): Promise<T> {
  let result!: T;
  const next = writeChain.then(async () => {
    const db = await readLocalDb();
    result = await fn(db);
    await writeLocalDb(db);
  });
  writeChain = next.catch(() => undefined);
  await next;
  return result;
}

// --- Supabase row mappers ---

interface UserRow {
  id: string;
  email: string;
  name: string;
  picture: string | null;
  role: UserRole;
  created_at: string;
  last_login_at: string;
}

interface AssignmentRow {
  id: string;
  title: string;
  description: string;
  question_pdf_path: string;
  question_pdf_name: string;
  answer_key_pdf_path: string;
  answer_key_pdf_name: string;
  show_answer_key_after_submission: boolean;
  created_at: string;
}

interface SubmissionRow {
  id: string;
  assignment_id: string;
  student_id: string;
  student_email: string;
  student_name: string;
  student_pdf_path: string;
  student_pdf_name: string;
  status: SubmissionStatus;
  questions: QuestionGrade[];
  total_score: number | string;
  max_score: number | string;
  overall_feedback: string;
  provider: GraderProviderName | null;
  grading_error: string | null;
  created_at: string;
  updated_at: string;
  published_at: string | null;
}

function mapUserRow(row: UserRow): UserRecord {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    picture: row.picture ?? undefined,
    role: row.role,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

function mapAssignmentRow(row: AssignmentRow): Assignment {
  return {
    id: row.id,
    title: row.title,
    description: row.description ?? "",
    questionPdfPath: row.question_pdf_path,
    questionPdfName: row.question_pdf_name,
    answerKeyPdfPath: row.answer_key_pdf_path,
    answerKeyPdfName: row.answer_key_pdf_name,
    showAnswerKeyAfterSubmission: Boolean(row.show_answer_key_after_submission),
    createdAt: row.created_at,
  };
}

function mapSubmissionRow(row: SubmissionRow): Submission {
  return {
    id: row.id,
    assignmentId: row.assignment_id,
    studentId: row.student_id,
    studentEmail: row.student_email,
    studentName: row.student_name,
    studentPdfPath: row.student_pdf_path,
    studentPdfName: row.student_pdf_name,
    status: row.status,
    questions: Array.isArray(row.questions) ? row.questions : [],
    totalScore: Number(row.total_score) || 0,
    maxScore: Number(row.max_score) || 0,
    overallFeedback: row.overall_feedback ?? "",
    provider: row.provider ?? null,
    gradingError: row.grading_error ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at ?? null,
  };
}

function toSubmissionRow(sub: Submission): SubmissionRow {
  return {
    id: sub.id,
    assignment_id: sub.assignmentId,
    student_id: sub.studentId,
    student_email: sub.studentEmail,
    student_name: sub.studentName,
    student_pdf_path: sub.studentPdfPath,
    student_pdf_name: sub.studentPdfName,
    status: sub.status,
    questions: sub.questions,
    total_score: sub.totalScore,
    max_score: sub.maxScore,
    overall_feedback: sub.overallFeedback,
    provider: sub.provider,
    grading_error: sub.gradingError,
    created_at: sub.createdAt,
    updated_at: sub.updatedAt,
    published_at: sub.publishedAt,
  };
}

// --- Public Repository API ---

export async function upsertUser(
  user: Omit<UserRecord, "createdAt" | "lastLoginAt">
): Promise<UserRecord> {
  const email = user.email.trim().toLowerCase();
  const now = new Date().toISOString();

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("users")
      .upsert(
        {
          id: user.id,
          email,
          name: user.name,
          picture: user.picture ?? null,
          role: user.role,
          last_login_at: now,
        },
        { onConflict: "email" }
      )
      .select()
      .single<UserRow>();

    if (error || !data) {
      throw new Error(`Failed to upsert user: ${error?.message ?? "Unknown"}`);
    }
    return mapUserRow(data);
  }

  return withLocalWriteLock((db) => {
    const idx = db.users.findIndex((u) => u.email === email);
    if (idx >= 0) {
      const updated: UserRecord = {
        ...db.users[idx],
        id: user.id,
        name: user.name,
        picture: user.picture,
        role: user.role,
        lastLoginAt: now,
      };
      db.users[idx] = updated;
      return updated;
    }

    const created: UserRecord = {
      id: user.id,
      email,
      name: user.name,
      picture: user.picture,
      role: user.role,
      createdAt: now,
      lastLoginAt: now,
    };
    db.users.push(created);
    return created;
  });
}

export async function listAssignments(): Promise<Assignment[]> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("assignments")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      throw new Error(`Failed to list assignments: ${error.message}`);
    }
    return ((data ?? []) as AssignmentRow[]).map(mapAssignmentRow);
  }

  const db = await readLocalDb();
  return [...db.assignments].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export async function getAssignment(id: string): Promise<Assignment | null> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("assignments")
      .select("*")
      .eq("id", id)
      .maybeSingle<AssignmentRow>();

    if (error) {
      throw new Error(`Failed to get assignment: ${error.message}`);
    }
    return data ? mapAssignmentRow(data) : null;
  }

  const db = await readLocalDb();
  return db.assignments.find((a) => a.id === id) ?? null;
}

export async function createAssignment(
  assignment: Assignment
): Promise<Assignment> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("assignments")
      .insert({
        id: assignment.id,
        title: assignment.title,
        description: assignment.description,
        question_pdf_path: assignment.questionPdfPath,
        question_pdf_name: assignment.questionPdfName,
        answer_key_pdf_path: assignment.answerKeyPdfPath,
        answer_key_pdf_name: assignment.answerKeyPdfName,
        show_answer_key_after_submission: Boolean(
          assignment.showAnswerKeyAfterSubmission
        ),
        created_at: assignment.createdAt,
      })
      .select()
      .single<AssignmentRow>();

    if (error || !data) {
      throw new Error(
        `Failed to create assignment: ${error?.message ?? "Unknown"}`
      );
    }
    return mapAssignmentRow(data);
  }

  return withLocalWriteLock((db) => {
    db.assignments.push(assignment);
    return assignment;
  });
}

export async function updateAssignment(
  id: string,
  updater: (existing: Assignment) => Assignment
): Promise<Assignment | null> {
  if (isSupabaseConfigured()) {
    const existing = await getAssignment(id);
    if (!existing) return null;
    const next = updater(existing);

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("assignments")
      .update({
        title: next.title,
        description: next.description,
        question_pdf_path: next.questionPdfPath,
        question_pdf_name: next.questionPdfName,
        answer_key_pdf_path: next.answerKeyPdfPath,
        answer_key_pdf_name: next.answerKeyPdfName,
        show_answer_key_after_submission: Boolean(
          next.showAnswerKeyAfterSubmission
        ),
      })
      .eq("id", id)
      .select()
      .single<AssignmentRow>();

    if (error || !data) {
      throw new Error(
        `Failed to update assignment: ${error?.message ?? "Unknown"}`
      );
    }
    return mapAssignmentRow(data);
  }

  return withLocalWriteLock((db) => {
    const idx = db.assignments.findIndex((a) => a.id === id);
    if (idx === -1) return null;
    const updated = updater(db.assignments[idx]);
    db.assignments[idx] = updated;
    return updated;
  });
}

export async function deleteAssignment(id: string): Promise<{
  assignment: Assignment;
  deletedSubmissions: Submission[];
} | null> {
  if (isSupabaseConfigured()) {
    const existing = await getAssignment(id);
    if (!existing) return null;

    const deletedSubmissions = await listSubmissions({ assignmentId: id });
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from("assignments").delete().eq("id", id);

    if (error) {
      throw new Error(`Failed to delete assignment: ${error.message}`);
    }
    return { assignment: existing, deletedSubmissions };
  }

  return withLocalWriteLock((db) => {
    const idx = db.assignments.findIndex((a) => a.id === id);
    if (idx === -1) return null;
    const [assignment] = db.assignments.splice(idx, 1);
    const deletedSubmissions = db.submissions.filter(
      (s) => s.assignmentId === id
    );
    db.submissions = db.submissions.filter((s) => s.assignmentId !== id);
    return { assignment, deletedSubmissions };
  });
}

export async function listSubmissions(filters?: {
  assignmentId?: string;
  studentEmail?: string;
}): Promise<Submission[]> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    let query = supabase
      .from("submissions")
      .select("*")
      .order("created_at", { ascending: false });

    if (filters?.assignmentId) {
      query = query.eq("assignment_id", filters.assignmentId);
    }
    if (filters?.studentEmail) {
      query = query.ilike("student_email", filters.studentEmail.trim());
    }

    const { data, error } = await query;
    if (error) {
      throw new Error(`Failed to list submissions: ${error.message}`);
    }
    return ((data ?? []) as SubmissionRow[]).map(mapSubmissionRow);
  }

  const db = await readLocalDb();
  let items = [...db.submissions];

  if (filters?.assignmentId) {
    items = items.filter((s) => s.assignmentId === filters.assignmentId);
  }
  if (filters?.studentEmail) {
    const needle = filters.studentEmail.trim().toLowerCase();
    items = items.filter(
      (s) => (s.studentEmail ?? "").trim().toLowerCase() === needle
    );
  }

  return items.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export async function getSubmission(id: string): Promise<Submission | null> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("submissions")
      .select("*")
      .eq("id", id)
      .maybeSingle<SubmissionRow>();

    if (error) {
      throw new Error(`Failed to get submission: ${error.message}`);
    }
    return data ? mapSubmissionRow(data) : null;
  }

  const db = await readLocalDb();
  return db.submissions.find((s) => s.id === id) ?? null;
}

export async function createSubmission(
  submission: Submission
): Promise<Submission> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("submissions")
      .insert(toSubmissionRow(submission))
      .select()
      .single<SubmissionRow>();

    if (error || !data) {
      throw new Error(
        `Failed to create submission: ${error?.message ?? "Unknown"}`
      );
    }
    return mapSubmissionRow(data);
  }

  return withLocalWriteLock((db) => {
    db.submissions.push(submission);
    return submission;
  });
}

export async function updateSubmission(
  id: string,
  updater: (existing: Submission) => Submission
): Promise<Submission | null> {
  if (isSupabaseConfigured()) {
    const existing = await getSubmission(id);
    if (!existing) return null;
    const next = updater(existing);

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("submissions")
      .update(toSubmissionRow(next))
      .eq("id", id)
      .select()
      .single<SubmissionRow>();

    if (error || !data) {
      throw new Error(
        `Failed to update submission: ${error?.message ?? "Unknown"}`
      );
    }
    return mapSubmissionRow(data);
  }

  return withLocalWriteLock((db) => {
    const idx = db.submissions.findIndex((s) => s.id === id);
    if (idx === -1) return null;
    const updated = updater(db.submissions[idx]);
    db.submissions[idx] = updated;
    return updated;
  });
}

export async function publishGradedSubmissionsForAssignment(
  assignmentId: string
): Promise<number> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const now = new Date().toISOString();
    const { data, error } = await supabase
      .from("submissions")
      .update({
        status: "published",
        published_at: now,
        updated_at: now,
      })
      .eq("assignment_id", assignmentId)
      .eq("status", "graded")
      .select("id");

    if (error) {
      throw new Error(`Failed to publish submissions: ${error.message}`);
    }
    return data?.length ?? 0;
  }

  return withLocalWriteLock((db) => {
    const now = new Date().toISOString();
    let count = 0;
    db.submissions = db.submissions.map((sub) => {
      if (sub.assignmentId === assignmentId && sub.status === "graded") {
        count += 1;
        return {
          ...sub,
          status: "published",
          publishedAt: now,
          updatedAt: now,
        };
      }
      return sub;
    });
    return count;
  });
}
