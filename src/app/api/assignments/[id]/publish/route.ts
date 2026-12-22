import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getAssignment, publishGradedSubmissionsForAssignment } from "@/lib/db";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  if (user.role !== "teacher") {
    return NextResponse.json(
      { error: "Only teachers can publish scores." },
      { status: 403 }
    );
  }

  const { id } = await params;
  const assignment = await getAssignment(id);
  if (!assignment) {
    return NextResponse.json({ error: "Assignment not found." }, { status: 404 });
  }

  const publishedCount = await publishGradedSubmissionsForAssignment(id);
  return NextResponse.json({ publishedCount });
}
