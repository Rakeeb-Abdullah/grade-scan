"use client";

import Link from "next/link";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Eye,
  FileText,
  FolderPlus,
  Loader2,
  Pencil,
  Save,
  Send,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { Assignment, Submission } from "@/lib/types";
import { tryDirectPdfUpload } from "@/lib/client-upload";
import { StatusBadge } from "./StatusBadge";

export function TeacherDashboard() {
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);

  // Create form state
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [questionFile, setQuestionFile] = useState<File | null>(null);
  const [answerKeyFile, setAnswerKeyFile] = useState<File | null>(null);
  const [showAnswerKeyAfterSubmission, setShowAnswerKeyAfterSubmission] =
    useState(false);
  const [creating, setCreating] = useState(false);

  // Edit modal state
  const [editingAssignment, setEditingAssignment] = useState<Assignment | null>(
    null
  );
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editShowAnswerKey, setEditShowAnswerKey] = useState(false);
  const [editQuestionFile, setEditQuestionFile] = useState<File | null>(null);
  const [editAnswerKeyFile, setEditAnswerKeyFile] = useState<File | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete confirmation state
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Action feedback state
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [publishingAssignmentId, setPublishingAssignmentId] = useState<
    string | null
  >(null);
  const [togglingAssignmentId, setTogglingAssignmentId] = useState<
    string | null
  >(null);

  const questionInputRef = useRef<HTMLInputElement>(null);
  const answerKeyInputRef = useRef<HTMLInputElement>(null);

  const fetchData = useCallback(async () => {
    try {
      const [aRes, sRes] = await Promise.all([
        fetch("/api/assignments", { cache: "no-store" }),
        fetch("/api/submissions", { cache: "no-store" }),
      ]);
      if (aRes.ok) {
        const aData = await aRes.json();
        setAssignments(aData.assignments ?? []);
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

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!title.trim()) {
      setError("Please enter an assignment title.");
      return;
    }
    if (!questionFile || !answerKeyFile) {
      setError("Please upload both a Question PDF and an Answer Key PDF.");
      return;
    }

    setCreating(true);
    try {
      const assignmentId = crypto.randomUUID();
      const qUpload = await tryDirectPdfUpload(
        questionFile,
        "assignment_question",
        assignmentId
      );

      let res: Response;
      if (qUpload.mode === "supabase") {
        const aUpload = await tryDirectPdfUpload(
          answerKeyFile,
          "assignment_answer_key",
          assignmentId
        );
        if (aUpload.mode !== "supabase") {
          throw new Error("Cloud upload mode mismatch.");
        }

        res = await fetch("/api/assignments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: assignmentId,
            title: title.trim(),
            description: description.trim(),
            showAnswerKeyAfterSubmission,
            questionPdfPath: qUpload.path,
            questionPdfName: qUpload.originalName,
            answerKeyPdfPath: aUpload.path,
            answerKeyPdfName: aUpload.originalName,
          }),
        });
      } else {
        const formData = new FormData();
        formData.append("title", title.trim());
        formData.append("description", description.trim());
        formData.append(
          "showAnswerKeyAfterSubmission",
          String(showAnswerKeyAfterSubmission)
        );
        formData.append("question_pdf", questionFile);
        formData.append("answer_key_pdf", answerKeyFile);

        res = await fetch("/api/assignments", {
          method: "POST",
          body: formData,
        });
      }

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to create assignment.");
      }

      setTitle("");
      setDescription("");
      setQuestionFile(null);
      setAnswerKeyFile(null);
      setShowAnswerKeyAfterSubmission(false);
      if (questionInputRef.current) questionInputRef.current.value = "";
      if (answerKeyInputRef.current) answerKeyInputRef.current.value = "";
      setSuccessMsg(`Created assignment "${data.assignment.title}".`);
      await fetchData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setCreating(false);
    }
  };

  const openEditModal = (assignment: Assignment) => {
    setEditingAssignment(assignment);
    setEditTitle(assignment.title);
    setEditDescription(assignment.description ?? "");
    setEditShowAnswerKey(Boolean(assignment.showAnswerKeyAfterSubmission));
    setEditQuestionFile(null);
    setEditAnswerKeyFile(null);
    setError(null);
    setSuccessMsg(null);
  };

  const closeEditModal = () => {
    if (savingEdit) return;
    setEditingAssignment(null);
    setEditQuestionFile(null);
    setEditAnswerKeyFile(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAssignment) return;
    setError(null);
    setSuccessMsg(null);

    if (!editTitle.trim()) {
      setError("Assignment title cannot be empty.");
      return;
    }

    setSavingEdit(true);
    try {
      const id = editingAssignment.id;
      let res: Response;

      if (editQuestionFile || editAnswerKeyFile) {
        const probeFile = editQuestionFile ?? editAnswerKeyFile!;
        const probeKind = editQuestionFile
          ? "assignment_question"
          : "assignment_answer_key";
        const firstUpload = await tryDirectPdfUpload(probeFile, probeKind, id);

        if (firstUpload.mode === "supabase") {
          const payload: Record<string, unknown> = {
            title: editTitle.trim(),
            description: editDescription.trim(),
            showAnswerKeyAfterSubmission: editShowAnswerKey,
          };

          if (editQuestionFile) {
            payload.questionPdfPath = firstUpload.path;
            payload.questionPdfName = firstUpload.originalName;
          } else if (editAnswerKeyFile) {
            payload.answerKeyPdfPath = firstUpload.path;
            payload.answerKeyPdfName = firstUpload.originalName;
          }

          if (editQuestionFile && editAnswerKeyFile) {
            const secondUpload = await tryDirectPdfUpload(
              editAnswerKeyFile,
              "assignment_answer_key",
              id
            );
            if (secondUpload.mode !== "supabase") {
              throw new Error("Cloud upload mode mismatch.");
            }
            payload.answerKeyPdfPath = secondUpload.path;
            payload.answerKeyPdfName = secondUpload.originalName;
          }

          res = await fetch(`/api/assignments/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
        } else {
          const formData = new FormData();
          formData.append("title", editTitle.trim());
          formData.append("description", editDescription.trim());
          formData.append(
            "showAnswerKeyAfterSubmission",
            String(editShowAnswerKey)
          );
          if (editQuestionFile) {
            formData.append("question_pdf", editQuestionFile);
          }
          if (editAnswerKeyFile) {
            formData.append("answer_key_pdf", editAnswerKeyFile);
          }

          res = await fetch(`/api/assignments/${id}`, {
            method: "PATCH",
            body: formData,
          });
        }
      } else {
        res = await fetch(`/api/assignments/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: editTitle.trim(),
            description: editDescription.trim(),
            showAnswerKeyAfterSubmission: editShowAnswerKey,
          }),
        });
      }

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to update assignment.");
      }

      setEditingAssignment(null);
      setSuccessMsg(`Updated assignment "${data.assignment.title}".`);
      await fetchData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update assignment."
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteAssignment = async (assignment: Assignment) => {
    setDeletingId(assignment.id);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetch(`/api/assignments/${assignment.id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to delete assignment.");
      }
      setConfirmDeleteId(null);
      setSuccessMsg(`Deleted "${assignment.title}".`);
      await fetchData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to delete assignment."
      );
    } finally {
      setDeletingId(null);
    }
  };

  const handleToggleAnswerKeyVisibility = async (assignment: Assignment) => {
    const nextValue = !assignment.showAnswerKeyAfterSubmission;
    setTogglingAssignmentId(assignment.id);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetch(`/api/assignments/${assignment.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ showAnswerKeyAfterSubmission: nextValue }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to update assignment setting.");
      }
      setSuccessMsg(
        nextValue
          ? `Students can now view the Answer Key after submitting "${assignment.title}".`
          : `Answer Key hidden from students for "${assignment.title}".`
      );
      await fetchData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update setting."
      );
    } finally {
      setTogglingAssignmentId(null);
    }
  };

  const handleBulkPublish = async (assignmentId: string) => {
    setPublishingAssignmentId(assignmentId);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetch(`/api/assignments/${assignmentId}/publish`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to publish scores.");
      }
      setSuccessMsg(
        `Published ${data.publishedCount} graded submission${
          data.publishedCount === 1 ? "" : "s"
        }.`
      );
      await fetchData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to publish.");
    } finally {
      setPublishingAssignmentId(null);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">
            Teacher Workspace
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Create, edit, or delete assignments, inspect handwritten PDFs,
            override scores, and publish grades.
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs text-zinc-400">
          <span className="rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-1.5">
            <strong className="font-semibold text-zinc-100">
              {assignments.length}
            </strong>{" "}
            assignments
          </span>
          <span className="rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-1.5">
            <strong className="font-semibold text-zinc-100">
              {submissions.length}
            </strong>{" "}
            submissions
          </span>
        </div>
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

      {/* Create Assignment Card */}
      <section className="relative overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-900/60 p-6 shadow-xl shadow-black/30 backdrop-blur-sm">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-indigo-500/40 to-transparent"
        />
        <div className="mb-5 flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/25">
            <FolderPlus className="h-4 w-4" />
          </span>
          <h2 className="text-sm font-semibold tracking-tight text-zinc-100">
            Create New Assignment
          </h2>
        </div>

        <form onSubmit={handleCreateAssignment} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label
                htmlFor="assignment-title"
                className="mb-1.5 block text-xs font-medium text-zinc-400"
              >
                Assignment Title *
              </label>
              <input
                id="assignment-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Calculus Midterm — Integration"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950/80 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            <div>
              <label
                htmlFor="assignment-desc"
                className="mb-1.5 block text-xs font-medium text-zinc-400"
              >
                Rubric / Grading Notes (optional)
              </label>
              <input
                id="assignment-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g., Award half credit for correct setup"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950/80 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-dashed border-zinc-700/80 bg-zinc-950/50 p-4 transition hover:border-indigo-500/40">
              <label
                htmlFor="question-pdf"
                className="mb-2 flex items-center gap-1.5 text-xs font-medium text-zinc-300"
              >
                <FileText className="h-4 w-4 text-indigo-400" />
                Question Paper PDF *
              </label>
              <input
                ref={questionInputRef}
                id="question-pdf"
                type="file"
                accept="application/pdf,.pdf"
                required
                onChange={(e) => setQuestionFile(e.target.files?.[0] ?? null)}
                className="block w-full text-xs text-zinc-400 file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-500/15 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-indigo-300 hover:file:bg-indigo-500/25"
              />
            </div>

            <div className="rounded-xl border border-dashed border-zinc-700/80 bg-zinc-950/50 p-4 transition hover:border-emerald-500/40">
              <label
                htmlFor="answer-key-pdf"
                className="mb-2 flex items-center gap-1.5 text-xs font-medium text-zinc-300"
              >
                <FileText className="h-4 w-4 text-emerald-400" />
                Answer Key PDF *
              </label>
              <input
                ref={answerKeyInputRef}
                id="answer-key-pdf"
                type="file"
                accept="application/pdf,.pdf"
                required
                onChange={(e) => setAnswerKeyFile(e.target.files?.[0] ?? null)}
                className="block w-full text-xs text-zinc-400 file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-500/15 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-emerald-300 hover:file:bg-emerald-500/25"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs font-medium text-zinc-300">
              <input
                type="checkbox"
                checked={showAnswerKeyAfterSubmission}
                onChange={(e) =>
                  setShowAnswerKeyAfterSubmission(e.target.checked)
                }
                className="h-4 w-4 rounded border-zinc-700 bg-zinc-950 text-indigo-500 focus:ring-indigo-500/40"
              />
              Allow students to view Answer Key PDF after submitting
            </label>

            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-indigo-500/20 transition hover:bg-indigo-400 disabled:opacity-60"
            >
              {creating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Upload className="h-4 w-4" />
              )}
              {creating ? "Creating..." : "Create Assignment"}
            </button>
          </div>
        </form>
      </section>

      {/* Assignments & Submissions List */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">
          Assignments &amp; Student Submissions
        </h2>

        {loading ? (
          <div className="flex items-center justify-center rounded-2xl border border-zinc-800/80 bg-zinc-900/50 py-14 text-sm text-zinc-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-400" />
            Loading assignments...
          </div>
        ) : assignments.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 p-12 text-center">
            <p className="text-sm font-medium text-zinc-300">
              No assignments yet
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              Create your first assignment above so students can sign in and
              upload their scanned handwritten PDFs.
            </p>
          </div>
        ) : (
          assignments.map((assignment) => {
            const assignmentSubs = submissions.filter(
              (s) => s.assignmentId === assignment.id
            );
            const gradedCount = assignmentSubs.filter(
              (s) => s.status === "graded"
            ).length;
            const isConfirmingDelete = confirmDeleteId === assignment.id;
            const isDeleting = deletingId === assignment.id;

            return (
              <div
                key={assignment.id}
                className="overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-900/60 shadow-lg shadow-black/25 backdrop-blur-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-800/80 bg-zinc-900/90 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <h3 className="text-base font-semibold tracking-tight text-zinc-100">
                      {assignment.title}
                    </h3>
                    {assignment.description && (
                      <p className="mt-0.5 text-xs text-zinc-400">
                        {assignment.description}
                      </p>
                    )}
                    <div className="mt-2.5 flex flex-wrap items-center gap-4 text-xs">
                      <a
                        href={`/api/files/${assignment.questionPdfPath}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 font-medium text-indigo-400 transition hover:text-indigo-300"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Question PDF ({assignment.questionPdfName})
                      </a>
                      <a
                        href={`/api/files/${assignment.answerKeyPdfPath}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 font-medium text-emerald-400 transition hover:text-emerald-300"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Answer Key ({assignment.answerKeyPdfName})
                      </a>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={togglingAssignmentId === assignment.id}
                      onClick={() => handleToggleAnswerKeyVisibility(assignment)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-60 ${
                        assignment.showAnswerKeyAfterSubmission
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                          : "border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                      }`}
                    >
                      {togglingAssignmentId === assignment.id && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      {assignment.showAnswerKeyAfterSubmission
                        ? "Answers After Submit: ON"
                        : "Answers After Submit: OFF"}
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditModal(assignment)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800 hover:text-zinc-100"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit
                    </button>

                    {isConfirmingDelete ? (
                      <div className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 p-1">
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => handleDeleteAssignment(assignment)}
                          className="inline-flex items-center gap-1 rounded-md bg-red-500 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-red-400 disabled:opacity-60"
                        >
                          {isDeleting && (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          )}
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-md px-2 py-1 text-xs font-medium text-zinc-300 hover:text-zinc-100"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(assignment.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-1.5 text-xs font-medium text-zinc-400 transition hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                      </button>
                    )}

                    {gradedCount > 0 && (
                      <button
                        type="button"
                        disabled={publishingAssignmentId === assignment.id}
                        onClick={() => handleBulkPublish(assignment.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-medium text-zinc-950 shadow-lg shadow-emerald-500/15 transition hover:bg-emerald-400 disabled:opacity-60"
                      >
                        {publishingAssignmentId === assignment.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        Publish Scores ({gradedCount})
                      </button>
                    )}
                  </div>
                </div>

                {assignmentSubs.length === 0 ? (
                  <div className="px-5 py-6 text-xs text-zinc-500">
                    No student submissions yet for this assignment.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-zinc-800/80 text-left text-sm">
                      <thead className="bg-zinc-950/40 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                        <tr>
                          <th className="px-5 py-3">Student</th>
                          <th className="px-5 py-3">Submitted PDF</th>
                          <th className="px-5 py-3">Status</th>
                          <th className="px-5 py-3">Score</th>
                          <th className="px-5 py-3">Grader</th>
                          <th className="px-5 py-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/60">
                        {assignmentSubs.map((sub) => (
                          <tr
                            key={sub.id}
                            className="transition hover:bg-zinc-800/35"
                          >
                            <td className="px-5 py-3.5">
                              <div className="font-medium text-zinc-100">
                                {sub.studentName}
                              </div>
                              {sub.studentEmail && (
                                <div className="text-xs text-zinc-500">
                                  {sub.studentEmail}
                                </div>
                              )}
                            </td>
                            <td className="px-5 py-3.5 text-xs text-zinc-400">
                              {sub.studentPdfName}
                            </td>
                            <td className="px-5 py-3.5">
                              <StatusBadge status={sub.status} />
                            </td>
                            <td className="px-5 py-3.5 font-mono text-sm font-semibold text-zinc-100">
                              {sub.maxScore > 0
                                ? `${sub.totalScore} / ${sub.maxScore}`
                                : "—"}
                            </td>
                            <td className="px-5 py-3.5 text-xs capitalize text-zinc-400">
                              {sub.provider ?? "—"}
                            </td>
                            <td className="px-5 py-3.5 text-right">
                              <Link
                                href={`/teacher/submissions/${sub.id}`}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700/80 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-indigo-500/50 hover:bg-indigo-500/10 hover:text-indigo-300"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                Inspect &amp; Grade
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })
        )}
      </section>

      {/* Edit Assignment Modal */}
      {editingAssignment && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-assignment-heading"
        >
          <div className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl shadow-black/70">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-indigo-500/60 to-transparent"
            />
            <div className="mb-5 flex items-center justify-between">
              <h3
                id="edit-assignment-heading"
                className="text-base font-semibold text-zinc-100"
              >
                Edit Assignment
              </h3>
              <button
                type="button"
                onClick={closeEditModal}
                className="rounded-lg p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div>
                <label
                  htmlFor="edit-title"
                  className="mb-1.5 block text-xs font-medium text-zinc-400"
                >
                  Assignment Title *
                </label>
                <input
                  id="edit-title"
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950/90 px-3.5 py-2.5 text-sm text-zinc-100 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-desc"
                  className="mb-1.5 block text-xs font-medium text-zinc-400"
                >
                  Rubric / Grading Notes
                </label>
                <textarea
                  id="edit-desc"
                  rows={2}
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950/90 px-3.5 py-2 text-sm text-zinc-100 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div className="space-y-3">
                <div className="rounded-xl border border-dashed border-zinc-700/80 bg-zinc-950/60 p-3.5">
                  <label
                    htmlFor="edit-question-pdf"
                    className="mb-1.5 block text-xs font-medium text-zinc-300"
                  >
                    Replace Question PDF (optional · current:{" "}
                    <span className="text-zinc-400">
                      {editingAssignment.questionPdfName}
                    </span>
                    )
                  </label>
                  <input
                    id="edit-question-pdf"
                    type="file"
                    accept="application/pdf,.pdf"
                    onChange={(e) =>
                      setEditQuestionFile(e.target.files?.[0] ?? null)
                    }
                    className="block w-full text-xs text-zinc-400 file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-500/15 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-indigo-300 hover:file:bg-indigo-500/25"
                  />
                </div>

                <div className="rounded-xl border border-dashed border-zinc-700/80 bg-zinc-950/60 p-3.5">
                  <label
                    htmlFor="edit-answer-key-pdf"
                    className="mb-1.5 block text-xs font-medium text-zinc-300"
                  >
                    Replace Answer Key PDF (optional · current:{" "}
                    <span className="text-zinc-400">
                      {editingAssignment.answerKeyPdfName}
                    </span>
                    )
                  </label>
                  <input
                    id="edit-answer-key-pdf"
                    type="file"
                    accept="application/pdf,.pdf"
                    onChange={(e) =>
                      setEditAnswerKeyFile(e.target.files?.[0] ?? null)
                    }
                    className="block w-full text-xs text-zinc-400 file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-500/15 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-emerald-300 hover:file:bg-emerald-500/25"
                  />
                </div>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs font-medium text-zinc-300">
                <input
                  type="checkbox"
                  checked={editShowAnswerKey}
                  onChange={(e) => setEditShowAnswerKey(e.target.checked)}
                  className="h-4 w-4 rounded border-zinc-700 bg-zinc-950 text-indigo-500 focus:ring-indigo-500/40"
                />
                Allow students to view Answer Key PDF after submitting
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={closeEditModal}
                  className="rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-2 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-medium text-white shadow-lg shadow-indigo-500/20 transition hover:bg-indigo-400 disabled:opacity-60"
                >
                  {savingEdit ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  {savingEdit ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
