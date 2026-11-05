-- Runs once on first Postgres start. Kept apart from n8n's own database.
-- Notion stays the source of truth for meetings and tasks; this database only holds
-- what Notion cannot do atomically.
CREATE DATABASE automation;

\connect automation

-- First INSERT wins. Guards against double taps, duplicate uploads and repeated reminders.
CREATE TABLE claims (
  key        text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Lets error-handler find the meeting of a failed execution: the Error Trigger
-- payload carries no input data from the run that failed.
CREATE TABLE meeting_runs (
  execution_id   text PRIMARY KEY,
  kind           text NOT NULL,
  title          text,
  notion_page_id text,
  chat_id        text,
  claim_key      text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
