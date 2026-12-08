-- Run this file in Supabase SQL Editor.
create extension if not exists pgcrypto;
create table if not exists public.games (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 title text not null check (char_length(title) between 1 and 80),
 description text not null check (char_length(description) between 1 and 1200),
 category text not null check (category in ('Браузерные','2D','3D','Другое')),
 platform text not null check (platform in ('Браузер','Windows','Android','Другое')),
 file_key text not null,
 file_name text not null,
 file_size bigint not null check (file_size > 0 and file_size <= 524288000),
 cover_url text,
 author_name text,
 status text not null default 'published' check (status in ('pending','published','rejected')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists games_public_created_idx on public.games(status, created_at desc);
create index if not exists games_owner_idx on public.games(owner_id);
alter table public.games enable row level security;
drop policy if exists "Anyone can read published games" on public.games;
create policy "Anyone can read published games" on public.games for select using (status='published' or auth.uid()=owner_id);
drop policy if exists "Users can create own games" on public.games;
create policy "Users can create own games" on public.games for insert to authenticated with check (auth.uid()=owner_id);
drop policy if exists "Owners can update own games" on public.games;
create policy "Owners can update own games" on public.games for update to authenticated using (auth.uid()=owner_id) with check (auth.uid()=owner_id);
drop policy if exists "Owners can delete own games" on public.games;
create policy "Owners can delete own games" on public.games for delete to authenticated using (auth.uid()=owner_id);
