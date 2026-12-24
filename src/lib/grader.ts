import { GoogleGenAI, Type } from "@google/genai";
import { readPdfFile } from "./storage";
import type {
  GradeResult,
  GraderProviderName,
  QuestionGrade,
} from "./types";

export interface GradeInput {
  assignmentTitle: string;
  assignmentDescription?: string;
  questionPdfPath: string;
  answerKeyPdfPath: string;
  studentPdfPath: string;
}

export interface GradeProvider {
  readonly name: GraderProviderName;
  grade(input: GradeInput): Promise<GradeResult>;
}

/**
 * Rounds a number to at most 2 decimal places to avoid IEEE-754 floating-point drift.
 */
function roundScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

/**
 * Deterministic TypeScript calculation for totalScore and maxScore.
 * Never trusts LLM arithmetic; also normalizes/clamps each question's score to [0, maxScore].
 */
export function computeTotals(rawQuestions: QuestionGrade[]): {
  questions: QuestionGrade[];
  totalScore: number;
  maxScore: number;
} {
  const questions = rawQuestions.map((q, index) => {
    const safeMax = roundScore(Math.max(0, Number(q.maxScore) || 0));
    const rawScore = Number(q.score);
    const clamped = Math.min(safeMax, Math.max(0, Number.isFinite(rawScore) ? rawScore : 0));

    return {
      questionNumber: String(q.questionNumber || `Q${index + 1}`).trim(),
      score: roundScore(clamped),
      maxScore: safeMax,
      feedback: String(q.feedback ?? "").trim(),
    };
  });

  // Sum in integer hundredths to avoid floating point accumulation errors.
  const totalHundredths = questions.reduce(
    (acc, q) => acc + Math.round(q.score * 100),
    0
  );
  const maxHundredths = questions.reduce(
    (acc, q) => acc + Math.round(q.maxScore * 100),
    0
  );

  return {
    questions,
    totalScore: totalHundredths / 100,
    maxScore: maxHundredths / 100,
  };
}

export interface RawGeminiQuestionCap {
  parentQuestion: string;
  statedMaxScore: number;
}

export interface RawGeminiQuestion {
  questionNumber: string;
  parentQuestion?: string;
  score: number;
  maxScore: number;
  feedback: string;
}

interface RawGeminiGradePayload {
  questionCaps?: RawGeminiQuestionCap[];
  questions: RawGeminiQuestion[];
  overallFeedback: string;
}

const SUMMARY_LABELS = new Set([
  "total",
  "grandtotal",
  "subtotal",
  "overall",
  "sum",
  "totalscore",
  "totalmarks",
]);

/**
 * Normalizes a question identifier for comparison (e.g. "Question 5 (a) (i)" -> "q5(a)(i)").
 */
export function normalizeQuestionKey(raw: string): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/^question\s*/i, "q")
    .replace(/^q[\s.]+/i, "q")
    .replace(/\s+/g, "");
}

function isSummaryLabel(raw: string): boolean {
  const normalized = normalizeQuestionKey(raw).replace(/[^a-z]/g, "");
  return SUMMARY_LABELS.has(normalized);
}

/**
 * Returns true if `parentKey` is a strict hierarchical ancestor of `childKey`
 * (e.g. "q5" -> "q5(a)", "q5(a)" -> "q5(a)(i)"), while avoiding false positives
 * like "q1" -> "q10" or "q5(a)i" -> "q5(a)ii".
 */
export function isParentQuestionKey(parentKey: string, childKey: string): boolean {
  if (!parentKey || !childKey || parentKey === childKey) return false;
  if (!childKey.startsWith(parentKey)) return false;

  const lastParentChar = parentKey[parentKey.length - 1];
  const nextChildChar = childKey[parentKey.length];

  if (/[0-9]/.test(lastParentChar)) {
    return !/[0-9]/.test(nextChildChar);
  }
  if (/[a-z]/.test(lastParentChar)) {
    return /[([.\-_/0-9]/.test(nextChildChar);
  }
  return true;
}

/**
 * Extracts the top-level question key (e.g. "Q5(a)(i)" -> "q5", "2.b" -> "q2").
 */
export function inferTopLevelQuestionKey(questionNumber: string): string {
  const norm = normalizeQuestionKey(questionNumber);
  const match = norm.match(/^(?:q)?(\d+)/);
  if (match) {
    return `q${match[1]}`;
  }
  return norm;
}

/**
 * Proportionally scales integer hundredths values so their sum never exceeds `capHundredths`,
 * using largest-remainder rounding to preserve exact totals.
 */
function scaleHundredthsToCap(values: number[], capHundredths: number): number[] {
  const total = values.reduce((acc, v) => acc + v, 0);
  if (total <= capHundredths || total <= 0) {
    return values;
  }

  const exact = values.map((v) => (v * capHundredths) / total);
  const floored = exact.map((v) => Math.floor(v));
  let remainder = capHundredths - floored.reduce((acc, v) => acc + v, 0);

  const order = exact
    .map((v, idx) => ({ idx, frac: v - floored[idx] }))
    .sort((a, b) => b.frac - a.frac);

  for (let i = 0; i < order.length && remainder > 0; i++) {
    floored[order[i].idx] += 1;
    remainder -= 1;
  }

  return floored;
}

export interface ReconcileResult {
  questions: QuestionGrade[];
  totalScore: number;
  maxScore: number;
  violations: string[];
}

/**
 * Sanitizes raw LLM-graded questions and deterministically enforces marking-scheme caps:
 * 1. Strips summary/total rows and deduplicates repeated questionNumber entries.
 * 2. Strips redundant parent rows when child sub-parts are present (prevents double-counting).
 * 3. Detects and enforces whole-question maximums (`questionCaps`) so no question or group
 *    of sub-parts can ever exceed the marking scheme's maximum.
 * 4. Computes deterministic totals in integer hundredths.
 */
export function reconcileGradedQuestions(
  rawQuestions: RawGeminiQuestion[],
  questionCaps: RawGeminiQuestionCap[] = []
): ReconcileResult {
  const violations: string[] = [];

  // 1. Filter out summary rows and check for per-item score > maxScore violations.
  const filtered: Array<RawGeminiQuestion & { _key: string }> = [];
  for (let i = 0; i < rawQuestions.length; i++) {
    const q = rawQuestions[i];
    const label = String(q.questionNumber || `Q${i + 1}`).trim();
    if (isSummaryLabel(label)) {
      violations.push(`Removed summary row "${label}" to avoid double-counting.`);
      continue;
    }

    const rawMax = Number(q.maxScore);
    const rawScore = Number(q.score);
    if (Number.isFinite(rawScore) && Number.isFinite(rawMax) && rawScore > rawMax + 0.01) {
      violations.push(
        `Question "${label}" was awarded ${rawScore} marks, exceeding its maxScore of ${rawMax}.`
      );
    }

    filtered.push({
      ...q,
      questionNumber: label,
      _key: normalizeQuestionKey(label),
    });
  }

  // 2. Deduplicate identical questionNumber entries (e.g. from alternative methods).
  const dedupedMap = new Map<string, RawGeminiQuestion & { _key: string }>();
  for (const item of filtered) {
    const existing = dedupedMap.get(item._key);
    if (!existing) {
      dedupedMap.set(item._key, item);
      continue;
    }

    violations.push(
      `Duplicate entry for "${item.questionNumber}" detected; keeping the single best-scoring entry.`
    );
    const existingMax = roundScore(Math.max(0, Number(existing.maxScore) || 0));
    const itemMax = roundScore(Math.max(0, Number(item.maxScore) || 0));
    const chosenMax =
      existingMax > 0 && itemMax > 0
        ? Math.min(existingMax, itemMax)
        : Math.max(existingMax, itemMax);
    const existingScore = Math.min(chosenMax, Math.max(0, Number(existing.score) || 0));
    const itemScore = Math.min(chosenMax, Math.max(0, Number(item.score) || 0));

    if (itemScore > existingScore) {
      dedupedMap.set(item._key, { ...item, score: itemScore, maxScore: chosenMax });
    } else {
      dedupedMap.set(item._key, { ...existing, score: existingScore, maxScore: chosenMax });
    }
  }

  const deduped = Array.from(dedupedMap.values());

  // 3. Remove parent/summary rows whenever child sub-parts exist in the same output.
  const allKeys = deduped.map((d) => d._key);
  const leafItems = deduped.filter((item) => {
    const hasChild = allKeys.some((otherKey) => isParentQuestionKey(item._key, otherKey));
    if (hasChild) {
      violations.push(
        `Removed parent row "${item.questionNumber}" because its sub-parts are already listed separately.`
      );
      return false;
    }
    return true;
  });

  // 4. Build a lookup map for whole-question maximums from the marking scheme.
  const capMap = new Map<string, { label: string; capHundredths: number }>();
  for (const cap of questionCaps) {
    const stated = roundScore(Math.max(0, Number(cap.statedMaxScore) || 0));
    if (stated <= 0) continue;
    const capHundredths = Math.round(stated * 100);
    const normKey = normalizeQuestionKey(cap.parentQuestion);
    const topKey = inferTopLevelQuestionKey(cap.parentQuestion);
    if (normKey && !capMap.has(normKey)) {
      capMap.set(normKey, { label: cap.parentQuestion.trim(), capHundredths });
    }
    if (topKey && !capMap.has(topKey)) {
      capMap.set(topKey, { label: cap.parentQuestion.trim(), capHundredths });
    }
  }

  // 5. Group leaf items by parent question and enforce whole-question caps.
  const working = leafItems.map((item) => {
    const safeMax = roundScore(Math.max(0, Number(item.maxScore) || 0));
    const safeScore = roundScore(
      Math.min(safeMax, Math.max(0, Number.isFinite(Number(item.score)) ? Number(item.score) : 0))
    );
    const parentNorm = item.parentQuestion
      ? normalizeQuestionKey(item.parentQuestion)
      : "";
    const inferredTop = inferTopLevelQuestionKey(item.questionNumber);
    const matchedCapKey =
      (parentNorm && capMap.has(parentNorm) ? parentNorm : null) ??
      (capMap.has(inferredTop) ? inferredTop : null) ??
      (capMap.has(item._key) ? item._key : null);

    return {
      questionNumber: item.questionNumber,
      scoreHundredths: Math.round(safeScore * 100),
      maxHundredths: Math.round(safeMax * 100),
      feedback: String(item.feedback ?? "").trim(),
      capKey: matchedCapKey,
    };
  });

  // Group indices by capKey
  const groups = new Map<string, number[]>();
  working.forEach((entry, idx) => {
    if (!entry.capKey) return;
    const list = groups.get(entry.capKey) ?? [];
    list.push(idx);
    groups.set(entry.capKey, list);
  });

  for (const [capKey, indices] of groups.entries()) {
    const capInfo = capMap.get(capKey);
    if (!capInfo) continue;

    const sumMax = indices.reduce((acc, idx) => acc + working[idx].maxHundredths, 0);
    const sumScore = indices.reduce((acc, idx) => acc + working[idx].scoreHundredths, 0);

    if (sumMax > capInfo.capHundredths + 1) {
      violations.push(
        `Sub-parts of "${capInfo.label}" have maxScores summing to ${sumMax / 100}, exceeding the scheme maximum of ${capInfo.capHundredths / 100}.`
      );
      const scaledMaxes = scaleHundredthsToCap(
        indices.map((idx) => Math.min(working[idx].maxHundredths, capInfo.capHundredths)),
        capInfo.capHundredths
      );
      indices.forEach((idx, pos) => {
        working[idx].maxHundredths = scaledMaxes[pos];
        working[idx].scoreHundredths = Math.min(
          working[idx].scoreHundredths,
          working[idx].maxHundredths
        );
      });
    } else if (sumScore > capInfo.capHundredths + 1) {
      violations.push(
        `Sub-parts of "${capInfo.label}" have scores summing to ${sumScore / 100}, exceeding the scheme maximum of ${capInfo.capHundredths / 100}.`
      );
      const scaledScores = scaleHundredthsToCap(
        indices.map((idx) => working[idx].scoreHundredths),
        capInfo.capHundredths
      );
      indices.forEach((idx, pos) => {
        working[idx].scoreHundredths = Math.min(scaledScores[pos], working[idx].maxHundredths);
      });
    }
  }

  const normalizedQuestions: QuestionGrade[] = working.map((w) => ({
    questionNumber: w.questionNumber,
    score: w.scoreHundredths / 100,
    maxScore: w.maxHundredths / 100,
    feedback: w.feedback,
  }));

  const totals = computeTotals(normalizedQuestions);
  return {
    ...totals,
    violations,
  };
}

const GEMINI_GRADE_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    questionCaps: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          parentQuestion: { type: Type.STRING },
          statedMaxScore: { type: Type.NUMBER },
        },
        required: ["parentQuestion", "statedMaxScore"],
      },
    },
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          parentQuestion: { type: Type.STRING },
          questionNumber: { type: Type.STRING },
          score: { type: Type.NUMBER },
          maxScore: { type: Type.NUMBER },
          feedback: { type: Type.STRING },
        },
        required: [
          "parentQuestion",
          "questionNumber",
          "score",
          "maxScore",
          "feedback",
        ],
      },
    },
    overallFeedback: { type: Type.STRING },
  },
  required: ["questionCaps", "questions", "overallFeedback"],
};

/**
 * Gemini native-PDF multimodal structured JSON grader.
 * Passes question_pdf, answer_key_pdf, and student_pdf directly as application/pdf inlineData.
 */
export class GeminiGradeProvider implements GradeProvider {
  readonly name = "gemini" as const;
  private readonly apiKey: string;
  private readonly model: string;

  constructor(apiKey: string, model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite") {
    this.apiKey = apiKey;
    this.model = model;
  }

  async grade(input: GradeInput): Promise<GradeResult> {
    const [questionBuf, answerKeyBuf, studentBuf] = await Promise.all([
      readPdfFile(input.questionPdfPath),
      readPdfFile(input.answerKeyPdfPath),
      readPdfFile(input.studentPdfPath),
    ]);

    const ai = new GoogleGenAI({ apiKey: this.apiKey });

    const pdfParts = [
      { text: "Document 1 — Question Paper PDF:" },
      {
        inlineData: {
          mimeType: "application/pdf",
          data: questionBuf.toString("base64"),
        },
      },
      { text: "Document 2 — Answer Key / Marking Scheme PDF:" },
      {
        inlineData: {
          mimeType: "application/pdf",
          data: answerKeyBuf.toString("base64"),
        },
      },
      { text: "Document 3 — Student Scanned Handwritten Submission PDF:" },
      {
        inlineData: {
          mimeType: "application/pdf",
          data: studentBuf.toString("base64"),
        },
      },
    ];

    const prompt = [
      `You are an expert, fair academic grader evaluating a student's scanned handwritten PDF submission.`,
      `Assignment Title: ${input.assignmentTitle}`,
      input.assignmentDescription ? `Assignment Notes: ${input.assignmentDescription}` : "",
      `You are provided with three PDF documents in order:`,
      `1. Question Paper PDF`,
      `2. Official Answer Key / Marking Scheme PDF`,
      `3. Student's Scanned Handwritten Submission PDF`,
      ``,
      `CRITICAL MARKING-SCHEME RULES (FOLLOW STRICTLY):`,
      `1. FIRST populate "questionCaps": for each top-level question (e.g., "Q1", "Q2", "Q5"), determine its exact total maximum marks ("statedMaxScore") from the Question Paper and Marking Scheme.`,
      `   - NEVER double-count alternative methods ("OR", "Alternative method", "Method 1 / Method 2"): only one method counts toward a question's maximum.`,
      `   - NEVER count printed subtotals, cumulative totals, or section totals as additional marks.`,
      `   - ALWAYS respect explicit caps in the scheme (e.g. "max 2 marks", "any 3 points", "(total 15)").`,
      `2. NEXT populate "questions" with ONLY leaf-level sub-questions (e.g., "Q5(a)(i)", "Q5(a)(ii)").`,
      `   - NEVER output both a parent/summary row (like "Q5" or "Q5(a)") AND its sub-parts — that double-counts marks.`,
      `   - NEVER output duplicate rows for the same questionNumber or a "Total" row.`,
      `   - Set "parentQuestion" on each item to match its top-level question in "questionCaps" (e.g., "Q5").`,
      `   - Set each item's "maxScore" to the exact mark allocation for THAT specific leaf sub-part in the marking scheme — NEVER put the whole question's total as a sub-part's maxScore.`,
      `   - For every item: 0 <= score <= maxScore.`,
      `   - The sum of "maxScore" across all leaf items with the same "parentQuestion" MUST equal (and NEVER exceed) that question's "statedMaxScore" in "questionCaps".`,
      `   - The sum of "score" across all leaf items with the same "parentQuestion" MUST NEVER exceed that question's "statedMaxScore".`,
      `3. Grade the student's handwritten work fairly, awarding partial credit where steps match the marking scheme. If the student uses an alternative valid method, award marks for only the single highest-scoring method (capped at that part's maxScore).`,
      `4. Provide concise, constructive feedback referencing the student's written steps, plus a brief "overallFeedback" summary.`,
      `5. Do NOT compute a grand total score; totals are calculated deterministically by the application.`,
    ]
      .filter(Boolean)
      .join("\n");

    const response = await ai.models.generateContent({
      model: this.model,
      contents: [
        {
          role: "user",
          parts: [{ text: prompt }, ...pdfParts],
        },
      ],
      config: {
        temperature: 0.1,
        responseMimeType: "application/json",
        responseSchema: GEMINI_GRADE_RESPONSE_SCHEMA,
      },
    });

    const text = response.text;
    if (!text) {
      throw new Error("Gemini returned an empty grading response.");
    }

    const parsed = JSON.parse(text) as RawGeminiGradePayload;
    if (!Array.isArray(parsed.questions) || parsed.questions.length === 0) {
      throw new Error("Gemini response did not include any graded questions.");
    }

    let finalPayload = parsed;
    let reconciled = reconcileGradedQuestions(parsed.questions, parsed.questionCaps);

    // If the initial pass violated any marking-scheme cap or double-counting rule,
    // run one targeted self-correction pass before applying deterministic enforcement.
    if (reconciled.violations.length > 0) {
      try {
        const correctionPrompt = [
          `Your previous grading output had marking-scheme cap or double-counting discrepancies:`,
          ...reconciled.violations.map((v) => `- ${v}`),
          ``,
          `Previous JSON output:`,
          JSON.stringify(parsed),
          ``,
          `Re-check the Question Paper PDF and Answer Key / Marking Scheme PDF carefully and return a corrected JSON response.`,
          `- Verify each top-level question's exact total maximum marks ("statedMaxScore") in "questionCaps".`,
          `- Output ONLY leaf-level sub-questions (no parent/summary rows, no duplicates, no double-counted alternative methods or subtotals).`,
          `- Ensure every leaf item satisfies 0 <= score <= maxScore, and that the sum of leaf maxScores (and scores) for each parentQuestion strictly matches and NEVER exceeds its "statedMaxScore".`,
        ].join("\n");

        const retryResponse = await ai.models.generateContent({
          model: this.model,
          contents: [
            {
              role: "user",
              parts: [{ text: correctionPrompt }, ...pdfParts],
            },
          ],
          config: {
            temperature: 0.0,
            responseMimeType: "application/json",
            responseSchema: GEMINI_GRADE_RESPONSE_SCHEMA,
          },
        });

        if (retryResponse.text) {
          const retryParsed = JSON.parse(retryResponse.text) as RawGeminiGradePayload;
          if (Array.isArray(retryParsed.questions) && retryParsed.questions.length > 0) {
            finalPayload = retryParsed;
            reconciled = reconcileGradedQuestions(
              retryParsed.questions,
              retryParsed.questionCaps
            );
          }
        }
      } catch {
        // Fall back to the deterministically cap-enforced result from the first pass.
      }
    }

    return {
      questions: reconciled.questions,
      totalScore: reconciled.totalScore,
      maxScore: reconciled.maxScore,
      overallFeedback: String(finalPayload.overallFeedback || "").trim(),
      provider: this.name,
    };
  }
}

/**
 * Zero-cost deterministic mock grader used automatically when GEMINI_API_KEY is not configured.
 * Allows full end-to-end testing of upload, inspection, score override, and publishing workflows.
 */
export class MockGradeProvider implements GradeProvider {
  readonly name = "mock" as const;

  async grade(input: GradeInput): Promise<GradeResult> {
    // Brief delay to make the grading transition feel realistic in the UI.
    await new Promise((resolve) => setTimeout(resolve, 400));

    const mockQuestions: QuestionGrade[] = [
      {
        questionNumber: "Q1",
        score: 9.5,
        maxScore: 10,
        feedback:
          "Clear handwritten derivation and correct final value. Minor notation omission on the final unit label.",
      },
      {
        questionNumber: "Q2",
        score: 7.5,
        maxScore: 10,
        feedback:
          "Setup and formula selection match the answer key, but an arithmetic sign flip in step 3 affected the final result. Partial credit awarded.",
      },
      {
        questionNumber: "Q3",
        score: 10,
        maxScore: 10,
        feedback:
          "Complete and well-structured proof matching all rubric checkpoints.",
      },
      {
        questionNumber: "Q4",
        score: 6,
        maxScore: 10,
        feedback:
          "Correctly identified the boundary condition, though the concluding explanation was cut short. Review the answer key for the full justification.",
      },
    ];

    const totals = computeTotals(mockQuestions);

    return {
      questions: totals.questions,
      totalScore: totals.totalScore,
      maxScore: totals.maxScore,
      overallFeedback: `[Mock Grader — set GEMINI_API_KEY for live AI PDF grading] Solid overall effort on "${input.assignmentTitle}". Strong conceptual grasp on Q1 and Q3; double-check intermediate sign steps in Q2 and expand written justifications on Q4.`,
      provider: this.name,
    };
  }
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

/**
 * Returns the active GradeProvider based on environment configuration.
 */
export function getGradeProvider(): GradeProvider {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (apiKey) {
    return new GeminiGradeProvider(apiKey);
  }
  return new MockGradeProvider();
}
