export const SUPABASE_POSTGRES_SCHEMA_SQL = `-- ============================================================================
-- ACADMETRIX: MULTI-INSTITUTION B.TECH ADMISSION & ANALYTICS PLATFORM
-- Complete Supabase PostgreSQL Schema, Indexes, Realtime & RLS Policies
-- Safe to run multiple times in Supabase SQL Editor.
-- ============================================================================

-- 1. Enable Required Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 2. Custom Enumerated Types
DO $$ BEGIN
  CREATE TYPE department_code AS ENUM ('CSE', 'CSDS', 'CSBS', 'CE', 'MECH', 'EC', 'EEE');
  CREATE TYPE portal_id AS ENUM ('ADMISSION', 'CSE', 'CSDS', 'CSBS', 'CE', 'MECH', 'EC', 'EEE', 'DASHBOARD');
  CREATE TYPE list_type AS ENUM ('REGULAR', 'WL');
  CREATE TYPE admission_category AS ENUM ('Merit', 'Management', 'NRI');
  CREATE TYPE board_type AS ENUM ('CBSE', 'State', 'ICSE', 'Other');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 3. Institutions Table (Multi-Tenant Root)
CREATE TABLE IF NOT EXISTS public.institutions (
  id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
  college_name TEXT NOT NULL UNIQUE,
  college_code TEXT NOT NULL UNIQUE,
  city TEXT NOT NULL DEFAULT '',
  active_session_year TEXT NOT NULL DEFAULT '2026-27',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Portal Credentials Table (9 Admin Portals per Institution)
CREATE TABLE IF NOT EXISTS public.portal_credentials (
  id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
  institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  portal portal_id NOT NULL,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  last_changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institution_id, portal)
);

-- 5. Student Records Table (Auto-Synced between ADMISSION and 7 Department Portals)
-- Academic fields default to NULL (Vacant) until entered by the respective Department Admin.
CREATE TABLE IF NOT EXISTS public.student_records (
  id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
  institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  session_year TEXT NOT NULL DEFAULT '2026-27',
  department department_code NOT NULL,
  list_type list_type NOT NULL DEFAULT 'REGULAR',
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  category admission_category NOT NULL DEFAULT 'Merit',
  whatsapp_no TEXT NOT NULL DEFAULT '',
  board board_type NULL DEFAULT NULL,
  physics_marks NUMERIC(5,2) NULL DEFAULT NULL CHECK (physics_marks IS NULL OR (physics_marks >= 0 AND physics_marks <= 100)),
  chemistry_marks NUMERIC(5,2) NULL DEFAULT NULL CHECK (chemistry_marks IS NULL OR (chemistry_marks >= 0 AND chemistry_marks <= 100)),
  maths_marks NUMERIC(5,2) NULL DEFAULT NULL CHECK (maths_marks IS NULL OR (maths_marks >= 0 AND maths_marks <= 100)),
  total_marks NUMERIC(6,2) NULL DEFAULT NULL,
  is_total_manual_override BOOLEAN NOT NULL DEFAULT FALSE,
  plus_two_percent NUMERIC(5,2) NULL DEFAULT NULL CHECK (plus_two_percent IS NULL OR (plus_two_percent >= 0 AND plus_two_percent <= 100)),
  keam_score NUMERIC(6,2) NULL DEFAULT NULL,
  keam_rank INTEGER NULL DEFAULT NULL,
  remarks TEXT NOT NULL DEFAULT '',
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Archived Sessions Table (Read-Only Historical Snapshots)
CREATE TABLE IF NOT EXISTS public.archived_sessions (
  id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
  institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  session_year TEXT NOT NULL,
  archived_by portal_id NOT NULL DEFAULT 'DASHBOARD',
  notes TEXT NOT NULL DEFAULT '',
  student_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Internal Administrative Communication Channel (Supabase Realtime)
CREATE TABLE IF NOT EXISTS public.admin_messages (
  id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
  institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  sender_portal portal_id NOT NULL,
  recipient_portal TEXT NOT NULL, -- 'ALL', 'ADMISSION', 'CSE', etc.
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'Normal',
  read_by TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Performance Indexes
CREATE INDEX IF NOT EXISTS idx_students_inst_dept_list
  ON public.student_records (institution_id, session_year, department, list_type);
CREATE INDEX IF NOT EXISTS idx_students_inst_category
  ON public.student_records (institution_id, category);
CREATE INDEX IF NOT EXISTS idx_students_keam_rank
  ON public.student_records (institution_id, department, keam_rank ASC);
CREATE INDEX IF NOT EXISTS idx_messages_inst_created
  ON public.admin_messages (institution_id, created_at DESC);

-- 9. Auto-Calculate PCM Total Marks Trigger (Preserves NULL when all 3 subjects are Vacant)
CREATE OR REPLACE FUNCTION public.trg_compute_pcm_total()
RETURNS TRIGGER AS $$
BEGIN
  IF NOT NEW.is_total_manual_override THEN
    IF NEW.physics_marks IS NULL AND NEW.chemistry_marks IS NULL AND NEW.maths_marks IS NULL THEN
      NEW.total_marks := NULL;
    ELSE
      NEW.total_marks := COALESCE(NEW.physics_marks, 0) + COALESCE(NEW.chemistry_marks, 0) + COALESCE(NEW.maths_marks, 0);
    END IF;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS before_student_upsert_pcm ON public.student_records;
CREATE TRIGGER before_student_upsert_pcm
  BEFORE INSERT OR UPDATE ON public.student_records
  FOR EACH ROW EXECUTE FUNCTION public.trg_compute_pcm_total();

-- 10. Row-Level Security (RLS)
ALTER TABLE public.institutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archived_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_messages ENABLE ROW LEVEL SECURITY;

-- Policies allowing the Vite client (anon/authenticated) to read & write workspace records.
-- For production Supabase Auth, replace USING (true) with JWT institution_id checks.
DROP POLICY IF EXISTS "Workspace access on institutions" ON public.institutions;
CREATE POLICY "Workspace access on institutions"
  ON public.institutions FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Workspace access on portal_credentials" ON public.portal_credentials;
CREATE POLICY "Workspace access on portal_credentials"
  ON public.portal_credentials FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Workspace access on student_records" ON public.student_records;
CREATE POLICY "Workspace access on student_records"
  ON public.student_records FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Workspace access on archived_sessions" ON public.archived_sessions;
CREATE POLICY "Workspace access on archived_sessions"
  ON public.archived_sessions FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Workspace access on admin_messages" ON public.admin_messages;
CREATE POLICY "Workspace access on admin_messages"
  ON public.admin_messages FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

-- 11. Enable Supabase Realtime for Live Sync & Messaging
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.student_records;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.admin_messages;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
`;
