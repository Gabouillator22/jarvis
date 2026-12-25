create table conversations (id text primary key, created_at text not null);
create table messages (
  id text primary key, conversation_id text not null references conversations(id),
  role text not null, channel text not null, text text not null,
  latency text, interrupted integer not null default 0, created_at text not null
);
create index messages_time on messages(created_at);
create table memories (
  id integer primary key, content text not null, type text not null, source text not null,
  confidence real not null default 0.8, created_at text not null, forgotten_at text
);
create virtual table memories_fts using fts5(content, content='memories', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
create trigger memories_ai after insert on memories begin insert into memories_fts(rowid, content) values (new.id, new.content); end;
create table actions (
  id text primary key, tool text not null, connector text not null, level integer not null,
  status text not null check (status in ('proposed','approved','executing','done','failed','rejected','undone')),
  title text not null, args text not null, hash text not null, unique_key text not null unique,
  undo text, result text, created_at text not null, updated_at text not null
);
create table tool_calls (id integer primary key, connector text not null, tool text not null, ms integer not null, ok integer not null, created_at text not null);
create table cost_events (id integer primary key, provider text not null, unit text not null, units real not null, usd real not null, billed integer not null default 1, created_at text not null);
create table jobs (name text primary key, schedule text not null, enabled integer not null default 1);
create table job_runs (id integer primary key, name text not null, slot text not null, ran_at text not null, result text not null, unique(name, slot));
create table kv (key text primary key, value text not null);
