"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import React, { Suspense, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Send,
  Trash2,
} from "lucide-react";
import type { Assignment, QuestionGrade, Submission } from "@/lib/types";
import { StatusBadge } from "@/components/StatusBadge";
import { useAuth } from "@/components/AuthContext";
import { LoginView } from "@/components/LoginView";

type PdfTab = "student" | "question" | "answer_key";

/**
 * Deterministic client-side total preview using integer hundredths
 * (mirrors computeTotals in src/lib/grader.ts).
 */
function calculateLiveTotals(questions: QuestionGrade[]) {
  const totalHundredths = questions.reduce((acc, q) => {
    const max = Math.max(0, Number(q.maxScore) || 0);
    const score = Math.min(max, Math.max(0, Number(q.score) || 0));
    return acc + Math.round(score * 100);
  }, 0);
  const maxHundredths = questions.reduce(
    (acc, q) => acc + Math.round(Math.max(0, Number(q.maxScore) || 0) * 100),
    0
  );
  const totalScore = totalHundredths / 100;
  const maxScore = maxHundredths / 100;
  const pct = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;
  return { totalScore, maxScore, pct };
}

export default function TeacherSubmissionInspectorPage() {
  const { user, loading: authLoading } = useAuth();

  if (authLoading) {
    return (
      <div className="flex items-center justify-center py-24 text-sm text-zinc-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-400" />
        Checking session...
      </div>
    );
  }

  if (!user) {
    return <LoginView />;
  }

  if (user.role !== "teacher") {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-sm text-red-300">
          Only teachers can inspect and grade student submissions.
        </div>
        <Link
          href="/"
          className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-indigo-400 hover:text-indigo-300"
        >
          <ArrowLeft className="h-4 w-4" />
          Return to Student Portal
        </Link>
      </div>
    );
  }

  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-24 text-sm text-zinc-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-400" />
          Loading submission inspector...
        </div>
      }
    >
      <TeacherSubmissionInspectorContent />
    </Suspense>
  );
}

function TeacherSubmissionInspectorContent() {
  const params = useParams<{ id: string }>();
  const submissionId = params?.id;

  const [submission, setSubmission] = useState<Submission | null>(null);
  const [assignment, setAssignment] = useState<Assignment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [questions, setQuestions] = useState<QuestionGrade[]>([]);
  const [overallFeedback, setOverallFeedback] = useState("");
  const [activeTab, setActiveTab] = useState<PdfTab>("student");

  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [regrading, setRegrading] = useState(false);

  useEffect(() => {
    if (!submissionId) return;
    let active = true;

    (async () => {
      try {
        const res = await fetch(`/api/submissions/${submissionId}`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (!active) return;
        if (!res.ok) {
          throw new Error(data.error || "Submission not found.");
        }
        setSubmission(data.submission);
        setAssignment(data.assignment ?? null);
        setQuestions(data.submission.questions ?? []);
        setOverallFeedback(data.submission.overallFeedback ?? "");
        setError(null);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : "Failed to load submission."
        );
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [submissionId]);

  const liveTotals = useMemo(() => calculateLiveTotals(questions), [questions]);

  const activePdfUrl = useMemo(() => {
    if (!submission) return null;
    if (activeTab === "student") {
      return `/api/files/${submission.studentPdfPath}`;
    }
    if (activeTab === "question" && assignment) {
      return `/api/files/${assignment.questionPdfPath}`;
    }
    if (activeTab === "answer_key" && assignment) {
      return `/api/files/${assignment.answerKeyPdfPath}`;
    }
    return `/api/files/${submission.studentPdfPath}`;
  }, [activeTab, assignment, submission]);

  const updateQuestion = (index: number, patch: Partial<QuestionGrade>) => {
    setQuestions((prev) =>
      prev.map((q, i) => {
        if (i !== index) return q;
        const next = { ...q, ...patch };
        if (patch.maxScore !== undefined) {
          const safeMax = Math.max(0, Number(patch.maxScore) || 0);
          next.maxScore = safeMax;
          if (next.score > safeMax) {
            next.score = safeMax;
          }
        }
        if (patch.score !== undefined) {
          const safeMax = Math.max(0, Number(next.maxScore) || 0);
          const rawScore = Number(patch.score);
          next.score = Number.isFinite(rawScore)
            ? Math.min(safeMax, Math.max(0, rawScore))
            : 0;
        }
        return next;
      })
    );
  };

  const addQuestion = () => {
    setQuestions((prev) => [
      ...prev,
      {
        questionNumber: `Q${prev.length + 1}`,
        score: 0,
        maxScore: 10,
        feedback: "",
      },
    ]);
  };

  const removeQuestion = (index: number) => {
    setQuestions((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSave = async (publishAfterSave = false) => {
    if (!submissionId) return;
    setError(null);
    setNotice(null);
    if (publishAfterSave) {
      setPublishing(true);
    } else {
      setSaving(true);
    }

    try {
      const res = await fetch(`/api/submissions/${submissionId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          questions,
          overallFeedback,
          ...(publishAfterSave ? { status: "published" } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to save changes.");
      }
      setSubmission(data.submission);
      setQuestions(data.submission.questions);
      setOverallFeedback(data.submission.overallFeedback);
      setNotice(
        publishAfterSave
          ? "Scores saved and published to the student!"
          : "Score overrides saved."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save.");
    } finally {
      setSaving(false);
      setPublishing(false);
    }
  };

  const handleRegrade = async () => {
    if (!submissionId) return;
    setError(null);
    setNotice(null);
    setRegrading(true);
    try {
      const res = await fetch(`/api/submissions/${submissionId}/grade`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Re-grading failed.");
      }
      setSubmission(data.submission);
      setQuestions(data.submission.questions);
      setOverallFeedback(data.submission.overallFeedback);
      setNotice(
        `Re-graded successfully using ${data.submission.provider} provider.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Re-grading failed.");
    } finally {
      setRegrading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24 text-sm text-zinc-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-400" />
        Loading submission inspector...
      </div>
    );
  }

  if (!submission) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12">
        <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-sm text-red-300">
          {error || "Submission not found."}
        </div>
        <Link
          href="/"
          className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-indigo-400 hover:text-indigo-300"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Teacher Dashboard
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-[1500px] flex-col gap-4 px-4 py-5 sm:px-6">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800/90 bg-zinc-900/75 px-5 py-3.5 shadow-lg shadow-black/25 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </Link>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-base font-semibold text-zinc-100">
                {submission.studentName}
              </h1>
              <StatusBadge status={submission.status} />
            </div>
            <p className="text-xs text-zinc-500">
              {assignment?.title ?? "Assignment"} · {submission.studentPdfName}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-1 rounded-xl border border-zinc-800 bg-zinc-950/80 px-3.5 py-1.5 text-right">
            <div className="font-mono text-sm font-bold text-zinc-100">
              {liveTotals.totalScore} / {liveTotals.maxScore}
              <span className="ml-1.5 text-xs font-medium text-zinc-400">
                ({liveTotals.pct}%)
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={regrading}
            onClick={handleRegrade}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${regrading ? "animate-spin" : ""}`}
            />
            {regrading ? "Grading..." : "Re-grade"}
          </button>

          <button
            type="button"
            disabled={saving || publishing}
            onClick={() => handleSave(false)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/15 px-3 py-2 text-xs font-medium text-indigo-300 transition hover:bg-indigo-500/25 disabled:opacity-60"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            Save Overrides
          </button>

          <button
            type="button"
            disabled={saving || publishing}
            onClick={() => handleSave(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 shadow-lg shadow-emerald-500/15 transition hover:bg-emerald-400 disabled:opacity-60"
          >
            {publishing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            {submission.status === "published"
              ? "Update Published Scores"
              : "Publish Scores"}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-300">
          {error}
        </div>
      )}
      {submission.gradingError && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-200">
          Last grading attempt reported an error: {submission.gradingError}
        </div>
      )}
      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {notice}
        </div>
      )}

      {/* Split Pane: PDF Viewer (left) + Score Override Panel (right) */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left Pane: PDF Preview */}
        <div className="flex h-[78vh] flex-col overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-900/60 shadow-xl shadow-black/30 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 bg-zinc-900/90 px-4 py-2.5">
            <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950/80 p-0.5">
              <button
                type="button"
                onClick={() => setActiveTab("student")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  activeTab === "student"
                    ? "bg-indigo-500 text-white shadow-sm"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Student PDF
              </button>
              <button
                type="button"
                disabled={!assignment}
                onClick={() => setActiveTab("question")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:opacity-40 ${
                  activeTab === "question"
                    ? "bg-indigo-500 text-white shadow-sm"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Question Paper
              </button>
              <button
                type="button"
                disabled={!assignment}
                onClick={() => setActiveTab("answer_key")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:opacity-40 ${
                  activeTab === "answer_key"
                    ? "bg-indigo-500 text-white shadow-sm"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Answer Key
              </button>
            </div>

            {activePdfUrl && (
              <a
                href={activePdfUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-indigo-400 transition hover:text-indigo-300"
              >
                Open in new tab
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>

          {activePdfUrl ? (
            <iframe
              key={activePdfUrl}
              src={activePdfUrl}
              title="PDF Document Viewer"
              className="h-full w-full flex-1 bg-zinc-950"
            />
          ) : (
            <div className="flex flex-1 items-center justify-center text-sm text-zinc-500">
              No PDF available.
            </div>
          )}
        </div>

        {/* Right Pane: Per-Question Scores & Overrides */}
        <div className="flex h-[78vh] flex-col overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-900/60 shadow-xl shadow-black/30 lg:col-span-5">
          <div className="flex items-center justify-between border-b border-zinc-800/80 bg-zinc-900/90 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Per-Question Scores &amp; Feedback
              </h2>
              <p className="text-xs text-zinc-500">
                Edit any score to override; total is computed deterministically.
              </p>
            </div>
            <button
              type="button"
              onClick={addQuestion}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950/80 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800 hover:text-zinc-100"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Q
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            <div>
              <label
                htmlFor="overall-feedback"
                className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-zinc-500"
              >
                Overall Feedback
              </label>
              <textarea
                id="overall-feedback"
                rows={3}
                value={overallFeedback}
                onChange={(e) => setOverallFeedback(e.target.value)}
                placeholder="Summary comments for the student..."
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950/80 px-3.5 py-2.5 text-sm text-zinc-200 placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            {questions.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-950/40 p-6 text-center text-xs text-zinc-500">
                No per-question grades yet. Click{" "}
                <strong className="text-zinc-300">Re-grade</strong> or{" "}
                <strong className="text-zinc-300">Add Q</strong> to start
                grading.
              </div>
            ) : (
              questions.map((q, index) => (
                <div
                  key={index}
                  className="space-y-2.5 rounded-xl border border-zinc-800/90 bg-zinc-950/50 p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <input
                      type="text"
                      aria-label="Question label"
                      value={q.questionNumber}
                      onChange={(e) =>
                        updateQuestion(index, { questionNumber: e.target.value })
                      }
                      className="w-24 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs font-semibold text-zinc-100 focus:border-indigo-500 focus:outline-none"
                    />

                    <div className="flex items-center gap-1.5">
                      <label className="text-xs text-zinc-500">Score</label>
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        max={q.maxScore}
                        aria-label={`Score for ${q.questionNumber}`}
                        value={q.score}
                        onChange={(e) =>
                          updateQuestion(index, {
                            score: Number(e.target.value),
                          })
                        }
                        className="w-20 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-right font-mono text-sm font-semibold text-zinc-100 focus:border-indigo-500 focus:outline-none"
                      />
                      <span className="text-xs text-zinc-600">/</span>
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        aria-label={`Max score for ${q.questionNumber}`}
                        value={q.maxScore}
                        onChange={(e) =>
                          updateQuestion(index, {
                            maxScore: Number(e.target.value),
                          })
                        }
                        className="w-16 rounded-lg border border-zinc-800/80 bg-zinc-950 px-2 py-1 text-right font-mono text-xs font-medium text-zinc-400 focus:border-indigo-500 focus:text-zinc-100 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => removeQuestion(index)}
                        title="Remove question"
                        className="ml-1 rounded-lg p-1 text-zinc-500 transition hover:bg-red-500/15 hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <textarea
                    rows={2}
                    aria-label={`Feedback for ${q.questionNumber}`}
                    value={q.feedback}
                    onChange={(e) =>
                      updateQuestion(index, { feedback: e.target.value })
                    }
                    placeholder="Per-question feedback..."
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2 text-xs text-zinc-300 placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
