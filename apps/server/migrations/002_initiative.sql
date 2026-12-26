-- Initiative : ce que Jarvis remarque seul. Lecture seule, rien n'est envoyé.
create table snapshots (
  key text primary key, source text not null, version text not null, data text not null,
  pending integer not null default 1, seen_at text not null
);
create table sweeps (
  id integer primary key, slot text not null, at text not null, changes integer not null default 0,
  calls integer not null default 0, result text not null
);
create table surfaced (
  id integer primary key, sweep_id integer not null references sweeps(id), kind text not null, entity text not null, fact text not null,
  sources text not null, deadline text, value integer not null, confidence real not null, next_step text not null, draft text,
  score real not null, decision text not null check (decision in ('now','hold','drop')), reason text not null,
  outcome text check (outcome in ('yes','no')), at text not null
);
create table notes (
  id integer primary key, text text not null, source text not null, created_at text not null, expires_at text not null
);
-- Sujets ou personnes à taire, posés par Gabriel uniquement.
create table preferences (scope text not null check (scope in ('kind','entity')), value text not null, until text, primary key (scope, value));
