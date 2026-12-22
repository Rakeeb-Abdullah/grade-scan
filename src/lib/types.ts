export type UserRole = "teacher" | "student";

export type SubmissionStatus = "pending" | "graded" | "published";

export type GraderProviderName = "gemini" | "mock";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  picture?: string;
  role: UserRole;
}

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  picture?: string;
  role: UserRole;
  createdAt: string;
  lastLoginAt: string;
}

export interface QuestionGrade {
  questionNumber: string;
  score: number;
  maxScore: number;
  feedback: string;
}

export interface GradeResult {
  questions: QuestionGrade[];
  totalScore: number;
  maxScore: number;
  overallFeedback: string;
  provider: GraderProviderName;
}

export interface Assignment {
  id: string;
  title: string;
  description: string;
  questionPdfPath: string;
  questionPdfName: string;
  answerKeyPdfPath: string;
  answerKeyPdfName: string;
  showAnswerKeyAfterSubmission?: boolean;
  createdAt: string;
}

export interface Submission {
  id: string;
  assignmentId: string;
  studentId: string;
  studentEmail: string;
  studentName: string;
  studentPdfPath: string;
  studentPdfName: string;
  status: SubmissionStatus;
  questions: QuestionGrade[];
  totalScore: number;
  maxScore: number;
  overallFeedback: string;
  provider: GraderProviderName | null;
  gradingError: string | null;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
}

export interface DatabaseSchema {
  users: UserRecord[];
  assignments: Assignment[];
  submissions: Submission[];
}
