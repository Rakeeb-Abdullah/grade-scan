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

interface RawGeminiGradePayload {
  questions: Array<{
    questionNumber: string;
    score: number;
    maxScore: number;
    feedback: string;
  }>;
  overallFeedback: string;
}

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

    const prompt = [
      `You are an expert, fair academic grader evaluating a student's scanned handwritten PDF submission.`,
      `Assignment Title: ${input.assignmentTitle}`,
      input.assignmentDescription ? `Assignment Notes: ${input.assignmentDescription}` : "",
      `You are provided with three PDF documents in order:`,
      `1. Question Paper PDF`,
      `2. Official Answer Key / Rubric PDF`,
      `3. Student's Scanned Handwritten Submission PDF`,
      ``,
      `Instructions:`,
      `- Carefully read every question in the Question Paper and the expected solution/points in the Answer Key.`,
      `- Inspect the student's handwritten work carefully. Award partial credit where reasoning/steps are partially correct.`,
      `- For every question, output its questionNumber (e.g. "Q1", "Q2"), numeric score, numeric maxScore, and concise, constructive feedback referencing the student's written steps.`,
      `- Also provide a brief overallFeedback summary.`,
      `- Do NOT compute a total score; totals are calculated deterministically by the application.`,
    ]
      .filter(Boolean)
      .join("\n");

    const response = await ai.models.generateContent({
      model: this.model,
      contents: [
        {
          role: "user",
          parts: [
            { text: prompt },
            { text: "Document 1 — Question Paper PDF:" },
            {
              inlineData: {
                mimeType: "application/pdf",
                data: questionBuf.toString("base64"),
              },
            },
            { text: "Document 2 — Answer Key / Rubric PDF:" },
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
          ],
        },
      ],
      config: {
        temperature: 0.1,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            questions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  questionNumber: { type: Type.STRING },
                  score: { type: Type.NUMBER },
                  maxScore: { type: Type.NUMBER },
                  feedback: { type: Type.STRING },
                },
                required: ["questionNumber", "score", "maxScore", "feedback"],
              },
            },
            overallFeedback: { type: Type.STRING },
          },
          required: ["questions", "overallFeedback"],
        },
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

    const totals = computeTotals(parsed.questions);

    return {
      questions: totals.questions,
      totalScore: totals.totalScore,
      maxScore: totals.maxScore,
      overallFeedback: String(parsed.overallFeedback || "").trim(),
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
