-- HEICO Early Careers database setup. Paste this whole file into the Supabase SQL Editor and click Run.

create table if not exists public.submissions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null check (char_length(name) between 1 and 100),
  email text not null check (char_length(email) between 3 and 150),
  phone text not null check (char_length(phone) between 7 and 30),
  linkedin text check (linkedin is null or char_length(linkedin) <= 200),
  query text check (query is null or char_length(query) <= 400),
  answers jsonb,
  match_name text check (match_name is null or char_length(match_name) <= 100),
  also_match text check (also_match is null or char_length(also_match) <= 100),
  resume_path text check (resume_path is null or char_length(resume_path) <= 200),
  resume_name text check (resume_name is null or char_length(resume_name) <= 100)
);

alter table public.submissions enable row level security;

-- Students (anyone) can add an entry but can never read, change or delete entries.
drop policy if exists "students can submit" on public.submissions;
create policy "students can submit" on public.submissions
  for insert to anon, authenticated with check (true);

-- Only signed-in admins can read and delete entries.
drop policy if exists "admins can read" on public.submissions;
create policy "admins can read" on public.submissions
  for select to authenticated using (true);

drop policy if exists "admins can delete" on public.submissions;
create policy "admins can delete" on public.submissions
  for delete to authenticated using (true);

-- Private storage bucket for resumes: 5 MB limit, PDF/DOC/DOCX only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('resumes', 'resumes', false, 5242880, array[
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set public = false, file_size_limit = 5242880,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "students can upload resumes" on storage.objects;
create policy "students can upload resumes" on storage.objects
  for insert to anon, authenticated with check (bucket_id = 'resumes');

drop policy if exists "admins can read resumes" on storage.objects;
create policy "admins can read resumes" on storage.objects
  for select to authenticated using (bucket_id = 'resumes');

drop policy if exists "admins can delete resumes" on storage.objects;
create policy "admins can delete resumes" on storage.objects
  for delete to authenticated using (bucket_id = 'resumes');
