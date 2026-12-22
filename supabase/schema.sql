-- Run this once in your Supabase SQL Editor (https://supabase.com/dashboard -> SQL Editor)
-- Also create a PRIVATE Storage bucket named "gradescan-pdfs" (Storage -> New bucket -> Public: OFF).

create table if not exists public.users (
  id text primary key,
  email text unique not null,
  name text not null,
  picture text,
  role text not null check (role in ('teacher', 'student')),
  created_at timestamptz not null default now(),
  last_login_at timestamptz not null default now()
);

create table if not exists public.assignments (
  id uuid primary key,
  title text not null,
  description text not null default '',
  question_pdf_path text not null,
  question_pdf_name text not null,
  answer_key_pdf_path text not null,
  answer_key_pdf_name text not null,
  show_answer_key_after_submission boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.submissions (
  id uuid primary key,
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  student_id text not null,
  student_email text not null,
  student_name text not null,
  student_pdf_path text not null,
  student_pdf_name text not null,
  status text not null check (status in ('pending', 'graded', 'published')),
  questions jsonb not null default '[]'::jsonb,
  total_score numeric not null default 0,
  max_score numeric not null default 0,
  overall_feedback text not null default '',
  provider text check (provider in ('gemini', 'mock') or provider is null),
  grading_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz
);

create index if not exists idx_submissions_assignment_id
  on public.submissions (assignment_id);

create index if not exists idx_submissions_student_email
  on public.submissions (lower(student_email));

-- Ensure the server-side service_role has full access to these tables
grant usage on schema public to service_role;
grant all privileges on table public.users, public.assignments, public.submissions to service_role;

-- Create the private storage bucket for PDFs if it does not already exist
insert into storage.buckets (id, name, public)
values ('gradescan-pdfs', 'gradescan-pdfs', false)
on conflict (id) do nothing;
