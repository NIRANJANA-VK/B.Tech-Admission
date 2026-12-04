export const SUPABASE_POSTGRES_SCHEMA_SQL = `-- ============================================================================
-- ACADMETRIX: MULTI-INSTITUTION B.TECH ADMISSION & ANALYTICS PLATFORM
-- Clean Reset + Schema, Triggers, Realtime & Strict Institution-Level RLS
-- (NO Global Super Admin — DASHBOARD role is strictly scoped to one college)
-- ============================================================================

-- 0. Clean up any partial/mismatched tables from earlier queries
DROP TABLE IF EXISTS public.admin_messages CASCADE;
DROP TABLE IF EXISTS public.archived_sessions CASCADE;
DROP TABLE IF EXISTS public.student_records CASCADE;
DROP TABLE IF EXISTS public.institution_members CASCADE;
DROP TABLE IF EXISTS public.portal_credentials CASCADE;
DROP TABLE IF EXISTS public.institutions CASCADE;

-- 1. Extensions & Private Schema (private schema is NOT exposed to Data API)
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE SCHEMA IF NOT EXISTS private;

-- 2. Enumerated Types (matches src/types/admission.ts)
DO $$ BEGIN
  CREATE TYPE public.department_code AS ENUM ('CSE', 'CSDS', 'CSBS', 'CE', 'MECH', 'EC', 'EEE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.portal_id AS ENUM ('ADMISSION', 'CSE', 'CSDS', 'CSBS', 'CE', 'MECH', 'EC', 'EEE', 'DASHBOARD');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.list_type AS ENUM ('REGULAR', 'WL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.admission_category AS ENUM ('Merit', 'Management', 'NRI');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.board_type AS ENUM ('CBSE', 'State', 'ICSE', 'Other');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 3. Institutions (Multi-Tenant Root)
CREATE TABLE public.institutions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  college_name TEXT NOT NULL UNIQUE,
  college_code TEXT NOT NULL UNIQUE,
  city TEXT NOT NULL DEFAULT '',
  active_session_year TEXT NOT NULL DEFAULT '2026-27',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Institution Portal Memberships (Links Supabase Auth users -> 1 Institution + 1 Portal)
CREATE TABLE public.institution_members (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  institution_id UUID NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  portal public.portal_id NOT NULL,
  username TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institution_id, portal)
);

-- 5. Student Records (Nullable academic fields stay "Vacant" until Department enters marks)
CREATE TABLE public.student_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  session_year TEXT NOT NULL DEFAULT '2026-27',
  department public.department_code NOT NULL,
  list_type public.list_type NOT NULL DEFAULT 'REGULAR',
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  category public.admission_category NOT NULL DEFAULT 'Merit',
  whatsapp_no TEXT NOT NULL DEFAULT '',
  board public.board_type,
  physics_marks NUMERIC(5,2) CHECK (physics_marks IS NULL OR (physics_marks >= 0 AND physics_marks <= 100)),
  chemistry_marks NUMERIC(5,2) CHECK (chemistry_marks IS NULL OR (chemistry_marks >= 0 AND chemistry_marks <= 100)),
  maths_marks NUMERIC(5,2) CHECK (maths_marks IS NULL OR (maths_marks >= 0 AND maths_marks <= 100)),
  total_marks NUMERIC(6,2),
  is_total_manual_override BOOLEAN NOT NULL DEFAULT FALSE,
  plus_two_percent NUMERIC(5,2) CHECK (plus_two_percent IS NULL OR (plus_two_percent >= 0 AND plus_two_percent <= 100)),
  keam_score NUMERIC(6,2),
  keam_rank INTEGER CHECK (keam_rank IS NULL OR keam_rank >= 0),
  remarks TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Archived Academic Sessions (Read-Only Snapshots per Institution)
CREATE TABLE public.archived_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  session_year TEXT NOT NULL,
  archived_by public.portal_id NOT NULL DEFAULT 'DASHBOARD',
  notes TEXT NOT NULL DEFAULT '',
  student_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Internal Administrative Messages (Scoped per Institution)
CREATE TABLE public.admin_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  sender_portal public.portal_id NOT NULL,
  recipient_portal TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Normal', 'Urgent')),
  read_by TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Performance & RLS Indexes
CREATE INDEX idx_inst_members_inst_portal
  ON public.institution_members (institution_id, portal);
CREATE INDEX idx_students_inst_session_dept_list
  ON public.student_records (institution_id, session_year, department, list_type);
CREATE INDEX idx_students_inst_category
  ON public.student_records (institution_id, category);
CREATE INDEX idx_students_keam_rank
  ON public.student_records (institution_id, department, keam_rank ASC);
CREATE INDEX idx_archives_inst_date
  ON public.archived_sessions (institution_id, archived_at DESC);
CREATE INDEX idx_messages_inst_created
  ON public.admin_messages (institution_id, created_at DESC);

-- 9. Auto-Calculate PCM Total Marks Trigger (Preserves NULL when all 3 marks are vacant)
CREATE OR REPLACE FUNCTION public.trg_compute_pcm_total()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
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
$$;

CREATE TRIGGER before_student_upsert_pcm
  BEFORE INSERT OR UPDATE ON public.student_records
  FOR EACH ROW EXECUTE FUNCTION public.trg_compute_pcm_total();

-- 10. Private RLS Helper Functions (Derived strictly from auth.uid(), NO global admin)
CREATE OR REPLACE FUNCTION private.current_institution_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT institution_id
  FROM public.institution_members
  WHERE user_id = (SELECT auth.uid())
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.current_portal()
RETURNS public.portal_id
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT portal
  FROM public.institution_members
  WHERE user_id = (SELECT auth.uid())
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.is_inst_member(target_institution_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.institution_members
    WHERE user_id = (SELECT auth.uid())
      AND institution_id = target_institution_id
  );
$$;

CREATE OR REPLACE FUNCTION private.has_portal_role(
  target_institution_id UUID,
  allowed_portals public.portal_id[]
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.institution_members
    WHERE user_id = (SELECT auth.uid())
      AND institution_id = target_institution_id
      AND portal = ANY(allowed_portals)
  );
$$;

GRANT USAGE ON SCHEMA private TO authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.current_institution_id() TO authenticated;
GRANT EXECUTE ON FUNCTION private.current_portal() TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_inst_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.has_portal_role(UUID, public.portal_id[]) TO authenticated;

-- 11. Enable Row-Level Security on All Public Tables
ALTER TABLE public.institutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.institution_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archived_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_messages ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.institutions, public.institution_members, public.student_records, public.archived_sessions, public.admin_messages FROM anon;
GRANT SELECT, UPDATE ON public.institutions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.institution_members TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.student_records TO authenticated;
GRANT SELECT, INSERT ON public.archived_sessions TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.admin_messages TO authenticated;

-- 12. RLS Policies (Institution-Level Isolation + Portal-Role Enforcement)
CREATE POLICY "inst_select_own" ON public.institutions
  FOR SELECT TO authenticated
  USING ((SELECT private.is_inst_member(id)));

CREATE POLICY "inst_update_dashboard" ON public.institutions
  FOR UPDATE TO authenticated
  USING ((SELECT private.has_portal_role(id, ARRAY['DASHBOARD'::public.portal_id])))
  WITH CHECK ((SELECT private.has_portal_role(id, ARRAY['DASHBOARD'::public.portal_id])));

CREATE POLICY "members_select_own_inst" ON public.institution_members
  FOR SELECT TO authenticated
  USING ((SELECT private.is_inst_member(institution_id)));

CREATE POLICY "members_manage_dashboard" ON public.institution_members
  FOR ALL TO authenticated
  USING ((SELECT private.has_portal_role(institution_id, ARRAY['DASHBOARD'::public.portal_id])))
  WITH CHECK ((SELECT private.has_portal_role(institution_id, ARRAY['DASHBOARD'::public.portal_id])));

CREATE POLICY "students_select_own_inst" ON public.student_records
  FOR SELECT TO authenticated
  USING ((SELECT private.is_inst_member(institution_id)));

CREATE POLICY "students_insert_admission_or_dashboard" ON public.student_records
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT private.has_portal_role(
      institution_id,
      ARRAY['ADMISSION'::public.portal_id, 'DASHBOARD'::public.portal_id]
    ))
  );

CREATE POLICY "students_update_scoped" ON public.student_records
  FOR UPDATE TO authenticated
  USING (
    (SELECT private.has_portal_role(
      institution_id,
      ARRAY['ADMISSION'::public.portal_id, 'DASHBOARD'::public.portal_id]
    ))
    OR (
      (SELECT private.is_inst_member(institution_id))
      AND department::text = (SELECT private.current_portal())::text
    )
  )
  WITH CHECK (
    (SELECT private.has_portal_role(
      institution_id,
      ARRAY['ADMISSION'::public.portal_id, 'DASHBOARD'::public.portal_id]
    ))
    OR (
      (SELECT private.is_inst_member(institution_id))
      AND department::text = (SELECT private.current_portal())::text
    )
  );

CREATE POLICY "students_delete_admission_or_dashboard" ON public.student_records
  FOR DELETE TO authenticated
  USING (
    (SELECT private.has_portal_role(
      institution_id,
      ARRAY['ADMISSION'::public.portal_id, 'DASHBOARD'::public.portal_id]
    ))
  );

CREATE POLICY "archives_select_own_inst" ON public.archived_sessions
  FOR SELECT TO authenticated
  USING ((SELECT private.is_inst_member(institution_id)));

CREATE POLICY "archives_insert_dashboard" ON public.archived_sessions
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT private.has_portal_role(institution_id, ARRAY['DASHBOARD'::public.portal_id]))
  );

CREATE POLICY "messages_select_own_inst" ON public.admin_messages
  FOR SELECT TO authenticated
  USING ((SELECT private.is_inst_member(institution_id)));

CREATE POLICY "messages_insert_own_portal" ON public.admin_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT private.is_inst_member(institution_id))
    AND sender_portal = (SELECT private.current_portal())
  );

CREATE POLICY "messages_update_read_by" ON public.admin_messages
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_inst_member(institution_id)))
  WITH CHECK ((SELECT private.is_inst_member(institution_id)));

-- 13. Directory & Onboarding RPCs
CREATE OR REPLACE FUNCTION public.list_institution_directory()
RETURNS TABLE (
  id UUID,
  college_name TEXT,
  college_code TEXT,
  city TEXT,
  active_session_year TEXT,
  created_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT id, college_name, college_code, city, active_session_year, created_at
  FROM public.institutions
  ORDER BY created_at ASC;
$$;

REVOKE ALL ON FUNCTION public.list_institution_directory() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_institution_directory() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_institution_with_dashboard(
  p_college_name TEXT,
  p_college_code TEXT,
  p_city TEXT,
  p_active_session_year TEXT,
  p_dashboard_username TEXT
)
RETURNS public.institutions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID;
  v_inst public.institutions;
BEGIN
  v_uid := (SELECT auth.uid());
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to initialize an institution';
  END IF;

  IF EXISTS (SELECT 1 FROM public.institution_members WHERE user_id = v_uid) THEN
    RAISE EXCEPTION 'Current account already belongs to an institution';
  END IF;

  INSERT INTO public.institutions (college_name, college_code, city, active_session_year)
  VALUES (
    trim(p_college_name),
    upper(trim(p_college_code)),
    COALESCE(trim(p_city), ''),
    COALESCE(NULLIF(trim(p_active_session_year), ''), '2026-27')
  )
  RETURNING * INTO v_inst;

  INSERT INTO public.institution_members (user_id, institution_id, portal, username)
  VALUES (v_uid, v_inst.id, 'DASHBOARD'::public.portal_id, trim(p_dashboard_username));

  RETURN v_inst;
END;
$$;

REVOKE ALL ON FUNCTION public.create_institution_with_dashboard(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_institution_with_dashboard(TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 14. Enable Supabase Realtime
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.student_records;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.admin_messages;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
`;
