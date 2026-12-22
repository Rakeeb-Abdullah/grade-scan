"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  Lock,
  Upload,
} from "lucide-react";
import type { Assignment, Submission } from "@/lib/types";
import { tryDirectPdfUpload } from "@/lib/client-upload";
import { useAuth } from "./AuthContext";
import { StatusBadge } from "./StatusBadge";

export function StudentDashboard() {
  const { user } = useAuth();
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedAssignmentId, setSelectedAssignmentId] = useState("");
  const [studentFile, setStudentFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchData = useCallback(async () => {
    try {
      const [aRes, sRes] = await Promise.all([
        fetch("/api/assignments", { cache: "no-store" }),
        fetch("/api/submissions", { cache: "no-store" }),
      ]);

      if (aRes.ok) {
        const aData = await aRes.json();
        const list: Assignment[] = aData.assignments ?? [];
        setAssignments(list);
        setSelectedAssignmentId((prev) =>
          prev && list.some((a) => a.id === prev) ? prev : (list[0]?.id ?? "")
        );
      }
      if (sRes.ok) {
        const sData = await sRes.json();
        setSubmissions(sData.submissions ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!selectedAssignmentId) {
      setError("Please select an assignment.");
      return;
    }
    if (!studentFile) {
      setError("Please select a scanned handwritten PDF to upload.");
      return;
    }

    setSubmitting(true);
    try {
      const submissionId = crypto.randomUUID();
      const upload = await tryDirectPdfUpload(
        studentFile,
        "submission",
        submissionId
      );

      let res: Response;
      if (upload.mode === "supabase") {
        res = await fetch("/api/submissions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: submissionId,
            assignmentId: selectedAssignmentId,
            studentPdfPath: upload.path,
            studentPdfName: upload.originalName,
          }),
        });
      } else {
        const formData = new FormData();
        formData.append("assignmentId", selectedAssignmentId);
        formData.append("student_pdf", studentFile);

        res = await fetch("/api/submissions", {
          method: "POST",
          body: formData,
        });
      }

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Upload failed.");
      }

      setStudentFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setSuccessMsg(
        "Submission uploaded! Your teacher will review and publish your score soon."
      );
      await fetchData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit PDF.");
    } finally {
      setSubmitting(false);
    }
  };

  const selectedAssignment = assignments.find(
    (a) => a.id === selectedAssignmentId
  );

  const assignmentTitleById = new Map(assignments.map((a) => [a.id, a.title]));

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-4 py-8 sm:px-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">
          Student Portal
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Signed in as{" "}
          <span className="font-medium text-zinc-100">{user?.name}</span>{" "}
          <span className="text-zinc-500">({user?.email})</span>. Upload your
          scanned handwritten PDF and view published feedback.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {successMsg}
        </div>
      )}

      {/* Submit Assignment Card */}
      <section className="relative overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-900/60 p-6 shadow-xl shadow-black/30 backdrop-blur-sm">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-indigo-500/40 to-transparent"
        />
        <h2 className="mb-4 text-sm font-semibold tracking-tight text-zinc-100">
          Submit Handwritten PDF
        </h2>

        {loading ? (
          <div className="flex items-center py-6 text-sm text-zinc-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-400" />
            Loading available assignments...
          </div>
        ) : assignments.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-950/50 p-6 text-center text-sm text-zinc-400">
            No assignments have been posted yet. Check back once your teacher
            creates one.
          </div>
        ) : (
          <form onSubmit={handleUpload} className="space-y-4">
            <div>
              <label
                htmlFor="assignment-select"
                className="mb-1.5 block text-xs font-medium text-zinc-400"
              >
                Select Assignment
              </label>
              <select
                id="assignment-select"
                value={selectedAssignmentId}
                onChange={(e) => setSelectedAssignmentId(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950/90 px-3.5 py-2.5 text-sm text-zinc-100 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              >
                {assignments.map((a) => (
                  <option key={a.id} value={a.id} className="bg-zinc-950">
                    {a.title}
                  </option>
                ))}
              </select>
            </div>

            {selectedAssignment && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-500/20 bg-indigo-500/5 px-4 py-3.5 text-xs">
                <div>
                  <span className="font-semibold text-zinc-100">
                    {selectedAssignment.title}
                  </span>
                  {selectedAssignment.description && (
                    <p className="mt-0.5 text-zinc-400">
                      {selectedAssignment.description}
                    </p>
                  )}
                  {selectedAssignment.showAnswerKeyAfterSubmission &&
                    !selectedAssignment.answerKeyPdfPath && (
                      <p className="mt-1 font-medium text-emerald-400">
                        Answer key unlocks automatically after you submit.
                      </p>
                    )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`/api/files/${selectedAssignment.questionPdfPath}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-1.5 font-medium text-indigo-300 transition hover:bg-indigo-500/20"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    View Question PDF
                  </a>
                  {selectedAssignment.answerKeyPdfPath && (
                    <a
                      href={`/api/files/${selectedAssignment.answerKeyPdfPath}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 font-medium text-zinc-950 transition hover:bg-emerald-400"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      View Answer Key
                    </a>
                  )}
                </div>
              </div>
            )}

            <div className="rounded-xl border border-dashed border-zinc-700/80 bg-zinc-950/50 p-4 transition hover:border-indigo-500/40">
              <label
                htmlFor="student-pdf"
                className="mb-2 block text-xs font-medium text-zinc-300"
              >
                Scanned Handwritten Submission (PDF)
              </label>
              <input
                ref={fileInputRef}
                id="student-pdf"
                type="file"
                accept="application/pdf,.pdf"
                required
                onChange={(e) => setStudentFile(e.target.files?.[0] ?? null)}
                className="block w-full text-xs text-zinc-400 file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-500/15 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-indigo-300 hover:file:bg-indigo-500/25"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-indigo-500/20 transition hover:bg-indigo-400 disabled:opacity-60"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                {submitting ? "Uploading & Grading..." : "Submit PDF"}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Student Submissions & Published Results */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">
          Your Submissions
        </h2>

        {submissions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 p-10 text-center text-sm text-zinc-500">
            You haven&apos;t submitted any assignments yet under{" "}
            <span className="font-medium text-zinc-300">{user?.email}</span>.
          </div>
        ) : (
          submissions.map((sub) => {
            const subAssignment = assignments.find(
              (a) => a.id === sub.assignmentId
            );
            const percentage =
              sub.maxScore > 0
                ? Math.round((sub.totalScore / sub.maxScore) * 100)
                : 0;

            return (
              <div
                key={sub.id}
                className="overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-900/60 shadow-lg shadow-black/25 backdrop-blur-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 px-5 py-4">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <h3 className="text-base font-semibold tracking-tight text-zinc-100">
                        {assignmentTitleById.get(sub.assignmentId) ??
                          "Assignment"}
                      </h3>
                      <StatusBadge status={sub.status} />
                    </div>
                    <p className="mt-1 text-xs text-zinc-500">
                      File: {sub.studentPdfName} · Submitted{" "}
                      {new Date(sub.createdAt).toLocaleString()}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <a
                      href={`/api/files/${sub.studentPdfPath}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-400 transition hover:text-indigo-300"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      View My PDF
                    </a>
                    {subAssignment?.answerKeyPdfPath && (
                      <a
                        href={`/api/files/${subAssignment.answerKeyPdfPath}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        View Answer Key
                      </a>
                    )}
                    {sub.status === "published" && (
                      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1.5 text-right">
                        <div className="font-mono text-base font-bold text-emerald-300">
                          {sub.totalScore} / {sub.maxScore}
                        </div>
                        <div className="text-[11px] font-medium text-emerald-400/90">
                          {percentage}%
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {sub.status !== "published" ? (
                  <div className="flex items-center gap-2.5 bg-zinc-950/40 px-5 py-4 text-xs text-zinc-400">
                    {sub.status === "pending" ? (
                      <>
                        <Clock className="h-4 w-4 text-amber-400" />
                        <span>
                          Your submission is pending grading. Check back soon!
                        </span>
                      </>
                    ) : (
                      <>
                        <Lock className="h-4 w-4 text-sky-400" />
                        <span>
                          Grading is complete and awaiting teacher review before
                          scores are published.
                        </span>
                      </>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4 p-5">
                    {sub.overallFeedback && (
                      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 text-sm text-zinc-300">
                        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                          Overall Feedback
                        </div>
                        {sub.overallFeedback}
                      </div>
                    )}

                    <div className="space-y-2.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                        Per-Question Breakdown
                      </div>
                      {sub.questions.map((q, idx) => (
                        <div
                          key={`${q.questionNumber}-${idx}`}
                          className="rounded-xl border border-zinc-800/80 bg-zinc-950/40 p-3.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-zinc-100">
                              {q.questionNumber}
                            </span>
                            <span className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-0.5 font-mono text-xs font-semibold text-zinc-200">
                              {q.score} / {q.maxScore}
                            </span>
                          </div>
                          <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
                            {q.feedback}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
