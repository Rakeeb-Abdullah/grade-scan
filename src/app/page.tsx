"use client";

import { Loader2 } from "lucide-react";
import { useAuth } from "@/components/AuthContext";
import { LoginView } from "@/components/LoginView";
import { TeacherDashboard } from "@/components/TeacherDashboard";
import { StudentDashboard } from "@/components/StudentDashboard";

export default function HomePage() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex items-center justify-center py-28 text-sm text-zinc-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-400" />
        Checking session...
      </div>
    );
  }

  if (!user) {
    return <LoginView />;
  }

  return user.role === "teacher" ? <TeacherDashboard /> : <StudentDashboard />;
}
