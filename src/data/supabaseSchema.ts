export const SUPABASE_POSTGRES_SCHEMA_SQL = `-- ============================================================================
-- ACADMETRIX: MULTI-INSTITUTION B.TECH ADMISSION & ANALYTICS PLATFORM
-- Safe Data-Preserving Migration + Schema, Institution-Level RLS & RPCs
-- (NO Global Super Admin — DASHBOARD role is strictly scoped to one college)
-- ============================================================================

-- 0. Safely preserve any existing legacy text-ID tables into TEMP tables before upgrading to UUID
DO $$
DECLARE
  v_inst_id_type TEXT;
BEGIN
  SELECT data_type INTO v_inst_id_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'institutions' AND column_name = 'id';

  IF v_inst_id_type = 'text' THEN
    IF to_regclass('public.institutions') IS NOT NULL THEN
      EXECUTE 'CREATE TEMP TABLE _mig_institutions AS SELECT * FROM public.institutions';
    END IF;
    IF to_regclass('public.student_records') IS NOT NULL THEN
      EXECUTE 'CREATE TEMP TABLE _mig_student_records AS SELECT * FROM public.student_records';
    END IF;
    IF to_regclass('public.admin_messages') IS NOT NULL THEN
      EXECUTE 'CREATE TEMP TABLE _mig_admin_messages AS SELECT * FROM public.admin_messages';
    END IF;
    IF to_regclass('public.archived_sessions') IS NOT NULL THEN
      EXECUTE 'CREATE TEMP TABLE _mig_archived_sessions AS SELECT * FROM public.archived_sessions';
    END IF;

    DROP TABLE IF EXISTS public.admin_messages CASCADE;
    DROP TABLE IF EXISTS public.archived_sessions CASCADE;
    DROP TABLE IF EXISTS public.student_records CASCADE;
    DROP TABLE IF EXISTS public.institution_members CASCADE;
    DROP TABLE IF EXISTS public.portal_credentials CASCADE;
    DROP TABLE IF EXISTS public.institutions CASCADE;
  ELSE
    DROP TABLE IF EXISTS public.portal_credentials CASCADE;
  END IF;
END $$;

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
CREATE TABLE IF NOT EXISTS public.institutions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  college_name TEXT NOT NULL UNIQUE,
  college_code TEXT NOT NULL UNIQUE,
  city TEXT NOT NULL DEFAULT '',
  active_session_year TEXT NOT NULL DEFAULT '2026-27',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Institution Portal Memberships (Links Supabase Auth users -> 1 Institution + 1 Portal)
CREATE TABLE IF NOT EXISTS public.institution_members (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  institution_id UUID NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  portal public.portal_id NOT NULL,
  username TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (institution_id, portal)
);

-- 5. Student Records (Nullable academic fields stay "Vacant" until Department enters marks)
CREATE TABLE IF NOT EXISTS public.student_records (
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
CREATE TABLE IF NOT EXISTS public.archived_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id UUID NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  session_year TEXT NOT NULL,
  archived_by public.portal_id NOT NULL DEFAULT 'DASHBOARD',
  notes TEXT NOT NULL DEFAULT '',
  student_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Internal Administrative Messages (Scoped per Institution)
CREATE TABLE IF NOT EXISTS public.admin_messages (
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

-- 8. Migrate any preserved legacy rows into the new UUID tables
DO $$
BEGIN
  IF to_regclass('pg_temp._mig_institutions') IS NOT NULL THEN
    INSERT INTO public.institutions (id, college_name, college_code, city, active_session_year, created_at)
    SELECT
      md5(id)::uuid,
      college_name,
      college_code,
      COALESCE(city, ''),
      COALESCE(active_session_year, '2026-27'),
      COALESCE(created_at, NOW())
    FROM pg_temp._mig_institutions
    ON CONFLICT DO NOTHING;
  END IF;

  IF to_regclass('pg_temp._mig_student_records') IS NOT NULL THEN
    INSERT INTO public.student_records (
      id, institution_id, session_year, department, list_type, name, phone, category,
      whatsapp_no, board, physics_marks, chemistry_marks, maths_marks, total_marks,
      is_total_manual_override, plus_two_percent, keam_score, keam_rank, remarks, updated_at
    )
    SELECT
      CASE WHEN id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           THEN id::uuid ELSE md5(id)::uuid END,
      md5(institution_id)::uuid,
      COALESCE(session_year, '2026-27'),
      department::text::public.department_code,
      COALESCE(list_type::text, 'REGULAR')::public.list_type,
      name,
      COALESCE(phone, ''),
      COALESCE(category::text, 'Merit')::public.admission_category,
      COALESCE(whatsapp_no, ''),
      NULLIF(board::text, '')::public.board_type,
      physics_marks,
      chemistry_marks,
      maths_marks,
      total_marks,
      COALESCE(is_total_manual_override, FALSE),
      plus_two_percent,
      keam_score,
      keam_rank,
      COALESCE(remarks, ''),
      COALESCE(updated_at, NOW())
    FROM pg_temp._mig_student_records
    WHERE COALESCE(is_archived, FALSE) = FALSE
    ON CONFLICT DO NOTHING;
  END IF;

  IF to_regclass('pg_temp._mig_archived_sessions') IS NOT NULL THEN
    INSERT INTO public.archived_sessions (id, institution_id, session_year, archived_by, notes, student_snapshot, archived_at)
    SELECT
      CASE WHEN id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           THEN id::uuid ELSE md5(id)::uuid END,
      md5(institution_id)::uuid,
      session_year,
      COALESCE(archived_by::text, 'DASHBOARD')::public.portal_id,
      COALESCE(notes, ''),
      COALESCE(student_snapshot, '[]'::jsonb),
      COALESCE(archived_at, NOW())
    FROM pg_temp._mig_archived_sessions
    ON CONFLICT DO NOTHING;
  END IF;

  IF to_regclass('pg_temp._mig_admin_messages') IS NOT NULL THEN
    INSERT INTO public.admin_messages (id, institution_id, sender_portal, recipient_portal, subject, body, priority, read_by, created_at)
    SELECT
      CASE WHEN id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           THEN id::uuid ELSE md5(id)::uuid END,
      md5(institution_id)::uuid,
      sender_portal::text::public.portal_id,
      recipient_portal,
      subject,
      body,
      COALESCE(priority, 'Normal'),
      COALESCE(read_by, ARRAY[]::TEXT[]),
      COALESCE(created_at, NOW())
    FROM pg_temp._mig_admin_messages
    ON CONFLICT DO NOTHING;
  END IF;
END $$;

-- 9. Performance & RLS Indexes
CREATE INDEX IF NOT EXISTS idx_inst_members_inst_portal
  ON public.institution_members (institution_id, portal);
CREATE INDEX IF NOT EXISTS idx_students_inst_session_dept_list
  ON public.student_records (institution_id, session_year, department, list_type);
CREATE INDEX IF NOT EXISTS idx_students_inst_category
  ON public.student_records (institution_id, category);
CREATE INDEX IF NOT EXISTS idx_students_keam_rank
  ON public.student_records (institution_id, department, keam_rank ASC);
CREATE INDEX IF NOT EXISTS idx_archives_inst_date
  ON public.archived_sessions (institution_id, archived_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_inst_created
  ON public.admin_messages (institution_id, created_at DESC);

-- 10. Auto-Calculate PCM Total Marks Trigger (Preserves NULL when all 3 marks are vacant)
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

DROP TRIGGER IF EXISTS before_student_upsert_pcm ON public.student_records;
CREATE TRIGGER before_student_upsert_pcm
  BEFORE INSERT OR UPDATE ON public.student_records
  FOR EACH ROW EXECUTE FUNCTION public.trg_compute_pcm_total();

-- 11. Private RLS Helper Functions (Derived strictly from auth.uid(), NO global admin)
CREATE OR REPLACE FUNCTION private.current_institution_id()
RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT institution_id FROM public.institution_members WHERE user_id = (SELECT auth.uid()) LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.current_portal()
RETURNS public.portal_id
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT portal FROM public.institution_members WHERE user_id = (SELECT auth.uid()) LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.is_inst_member(target_institution_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.institution_members
    WHERE user_id = (SELECT auth.uid()) AND institution_id = target_institution_id
  );
$$;

CREATE OR REPLACE FUNCTION private.has_portal_role(target_institution_id UUID, allowed_portals public.portal_id[])
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.institution_members
    WHERE user_id = (SELECT auth.uid()) AND institution_id = target_institution_id AND portal = ANY(allowed_portals)
  );
$$;

GRANT USAGE ON SCHEMA private TO authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.current_institution_id() TO authenticated;
GRANT EXECUTE ON FUNCTION private.current_portal() TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_inst_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.has_portal_role(UUID, public.portal_id[]) TO authenticated;

-- 12. Enable Row-Level Security & Table Grants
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

-- 13. RLS Policies (Institution-Level Isolation + Portal-Role Enforcement)
DROP POLICY IF EXISTS "inst_select_own" ON public.institutions;
CREATE POLICY "inst_select_own" ON public.institutions
  FOR SELECT TO authenticated USING ((SELECT private.is_inst_member(id)));

DROP POLICY IF EXISTS "inst_update_dashboard" ON public.institutions;
CREATE POLICY "inst_update_dashboard" ON public.institutions
  FOR UPDATE TO authenticated
  USING ((SELECT private.has_portal_role(id, ARRAY['DASHBOARD'::public.portal_id])))
  WITH CHECK ((SELECT private.has_portal_role(id, ARRAY['DASHBOARD'::public.portal_id])));

DROP POLICY IF EXISTS "members_select_own_inst" ON public.institution_members;
CREATE POLICY "members_select_own_inst" ON public.institution_members
  FOR SELECT TO authenticated USING ((SELECT private.is_inst_member(institution_id)));

DROP POLICY IF EXISTS "members_manage_dashboard" ON public.institution_members;
CREATE POLICY "members_manage_dashboard" ON public.institution_members
  FOR ALL TO authenticated
  USING ((SELECT private.has_portal_role(institution_id, ARRAY['DASHBOARD'::public.portal_id])))
  WITH CHECK ((SELECT private.has_portal_role(institution_id, ARRAY['DASHBOARD'::public.portal_id])));

DROP POLICY IF EXISTS "students_select_own_inst" ON public.student_records;
CREATE POLICY "students_select_own_inst" ON public.student_records
  FOR SELECT TO authenticated USING ((SELECT private.is_inst_member(institution_id)));

DROP POLICY IF EXISTS "students_insert_admission_or_dashboard" ON public.student_records;
CREATE POLICY "students_insert_admission_or_dashboard" ON public.student_records
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.has_portal_role(institution_id, ARRAY['ADMISSION'::public.portal_id, 'DASHBOARD'::public.portal_id])));

DROP POLICY IF EXISTS "students_update_scoped" ON public.student_records;
CREATE POLICY "students_update_scoped" ON public.student_records
  FOR UPDATE TO authenticated
  USING (
    (SELECT private.has_portal_role(institution_id, ARRAY['ADMISSION'::public.portal_id, 'DASHBOARD'::public.portal_id]))
    OR ((SELECT private.is_inst_member(institution_id)) AND department::text = (SELECT private.current_portal())::text)
  )
  WITH CHECK (
    (SELECT private.has_portal_role(institution_id, ARRAY['ADMISSION'::public.portal_id, 'DASHBOARD'::public.portal_id]))
    OR ((SELECT private.is_inst_member(institution_id)) AND department::text = (SELECT private.current_portal())::text)
  );

DROP POLICY IF EXISTS "students_delete_admission_or_dashboard" ON public.student_records;
CREATE POLICY "students_delete_admission_or_dashboard" ON public.student_records
  FOR DELETE TO authenticated
  USING ((SELECT private.has_portal_role(institution_id, ARRAY['ADMISSION'::public.portal_id, 'DASHBOARD'::public.portal_id])));

DROP POLICY IF EXISTS "archives_select_own_inst" ON public.archived_sessions;
CREATE POLICY "archives_select_own_inst" ON public.archived_sessions
  FOR SELECT TO authenticated USING ((SELECT private.is_inst_member(institution_id)));

DROP POLICY IF EXISTS "archives_insert_dashboard" ON public.archived_sessions;
CREATE POLICY "archives_insert_dashboard" ON public.archived_sessions
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.has_portal_role(institution_id, ARRAY['DASHBOARD'::public.portal_id])));

DROP POLICY IF EXISTS "messages_select_own_inst" ON public.admin_messages;
CREATE POLICY "messages_select_own_inst" ON public.admin_messages
  FOR SELECT TO authenticated USING ((SELECT private.is_inst_member(institution_id)));

DROP POLICY IF EXISTS "messages_insert_own_portal" ON public.admin_messages;
CREATE POLICY "messages_insert_own_portal" ON public.admin_messages
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_inst_member(institution_id)) AND sender_portal = (SELECT private.current_portal()));

DROP POLICY IF EXISTS "messages_update_read_by" ON public.admin_messages;
CREATE POLICY "messages_update_read_by" ON public.admin_messages
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_inst_member(institution_id)))
  WITH CHECK ((SELECT private.is_inst_member(institution_id)));

-- 14. Directory, Onboarding & Legacy-Claim RPCs
CREATE OR REPLACE FUNCTION public.list_institution_directory()
RETURNS TABLE (
  id UUID,
  college_name TEXT,
  college_code TEXT,
  city TEXT,
  active_session_year TEXT,
  created_at TIMESTAMPTZ
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT id, college_name, college_code, city, active_session_year, created_at
  FROM public.institutions
  ORDER BY created_at ASC;
$$;

REVOKE ALL ON FUNCTION public.list_institution_directory() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_institution_directory() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.is_institution_initialized(p_institution_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.institution_members WHERE institution_id = p_institution_id
  );
$$;

REVOKE ALL ON FUNCTION public.is_institution_initialized(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_institution_initialized(UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_institution_with_dashboard(
  p_college_name TEXT,
  p_college_code TEXT,
  p_city TEXT,
  p_active_session_year TEXT,
  p_dashboard_username TEXT
)
RETURNS public.institutions
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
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

CREATE OR REPLACE FUNCTION public.claim_uninitialized_institution(
  p_institution_id UUID,
  p_dashboard_username TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid UUID;
BEGIN
  v_uid := (SELECT auth.uid());
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.institutions WHERE id = p_institution_id) THEN
    RAISE EXCEPTION 'Institution not found';
  END IF;

  IF EXISTS (SELECT 1 FROM public.institution_members WHERE institution_id = p_institution_id) THEN
    RAISE EXCEPTION 'Institution already initialized';
  END IF;

  IF EXISTS (SELECT 1 FROM public.institution_members WHERE user_id = v_uid) THEN
    RAISE EXCEPTION 'User already belongs to another institution';
  END IF;

  INSERT INTO public.institution_members (user_id, institution_id, portal, username)
  VALUES (v_uid, p_institution_id, 'DASHBOARD'::public.portal_id, trim(p_dashboard_username));

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_uninitialized_institution(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_uninitialized_institution(UUID, TEXT) TO authenticated;

-- 15. Enable Realtime & Reload API Schema Cache
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.student_records;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.admin_messages;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

NOTIFY pgrst, 'reload schema';
`;
