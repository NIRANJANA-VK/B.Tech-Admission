import { supabase } from '../lib/supabase';
import {
  ALL_PORTALS,
  AdminMessage,
  AdmissionCategory,
  ArchivedSession,
  BoardType,
  DepartmentCode,
  InstitutionWorkspace,
  ListType,
  PortalCredential,
  PortalId,
  StudentRecord,
} from '../types/admission';
import {
  INITIAL_INSTITUTIONS,
  buildDefaultCredentials,
  generateInitialArchives,
  generateInitialMessages,
  generateSeedStudentsForInstitution,
} from '../data/seedData';

interface DbInstitutionRow {
  id: string;
  college_name: string;
  college_code: string;
  city: string;
  active_session_year: string;
  created_at: string;
}

interface DbCredentialRow {
  id?: string;
  institution_id: string;
  portal: PortalId;
  username: string;
  password_hash: string;
  last_changed_at: string;
}

interface DbStudentRow {
  id: string;
  institution_id: string;
  session_year: string;
  department: DepartmentCode;
  list_type: ListType;
  name: string;
  phone: string;
  category: AdmissionCategory;
  whatsapp_no: string;
  board: Exclude<BoardType, ''> | null;
  physics_marks: number | null;
  chemistry_marks: number | null;
  maths_marks: number | null;
  total_marks: number | null;
  is_total_manual_override: boolean;
  plus_two_percent: number | null;
  keam_score: number | null;
  keam_rank: number | null;
  remarks: string;
  is_archived: boolean;
  updated_at: string;
}

interface DbMessageRow {
  id: string;
  institution_id: string;
  sender_portal: PortalId;
  recipient_portal: string;
  subject: string;
  body: string;
  priority: 'Normal' | 'Urgent';
  read_by: PortalId[];
  created_at: string;
}

interface DbArchiveRow {
  id: string;
  institution_id: string;
  session_year: string;
  archived_by: PortalId;
  notes: string;
  student_snapshot: StudentRecord[];
  archived_at: string;
}

function toNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

export function mapDbStudentToRecord(row: DbStudentRow): StudentRecord {
  return {
    id: row.id,
    institutionId: row.institution_id,
    sessionYear: row.session_year,
    department: row.department,
    listType: row.list_type,
    name: row.name,
    phone: row.phone || '',
    category: row.category,
    whatsappNo: row.whatsapp_no || '',
    board: (row.board || '') as BoardType,
    physicsMarks: toNullableNumber(row.physics_marks),
    chemistryMarks: toNullableNumber(row.chemistry_marks),
    mathsMarks: toNullableNumber(row.maths_marks),
    totalMarks: toNullableNumber(row.total_marks),
    isTotalManualOverride: Boolean(row.is_total_manual_override),
    plusTwoPercent: toNullableNumber(row.plus_two_percent),
    keamScore: toNullableNumber(row.keam_score),
    keamRank: toNullableNumber(row.keam_rank),
    remarks: row.remarks || '',
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

export function mapRecordToDbStudent(stu: StudentRecord, isArchived = false): DbStudentRow {
  return {
    id: stu.id,
    institution_id: stu.institutionId,
    session_year: stu.sessionYear,
    department: stu.department,
    list_type: stu.listType,
    name: stu.name,
    phone: stu.phone || '',
    category: stu.category,
    whatsapp_no: stu.whatsappNo || '',
    board: stu.board === '' ? null : stu.board,
    physics_marks: stu.physicsMarks,
    chemistry_marks: stu.chemistryMarks,
    maths_marks: stu.mathsMarks,
    total_marks: stu.totalMarks,
    is_total_manual_override: Boolean(stu.isTotalManualOverride),
    plus_two_percent: stu.plusTwoPercent,
    keam_score: stu.keamScore,
    keam_rank: stu.keamRank !== null ? Math.round(stu.keamRank) : null,
    remarks: stu.remarks || '',
    is_archived: isArchived,
    updated_at: stu.updatedAt || new Date().toISOString(),
  };
}

export function mapDbMessageToModel(row: DbMessageRow): AdminMessage {
  return {
    id: row.id,
    institutionId: row.institution_id,
    senderPortal: row.sender_portal,
    recipientPortal: row.recipient_portal as PortalId | 'ALL',
    subject: row.subject,
    body: row.body,
    priority: row.priority === 'Urgent' ? 'Urgent' : 'Normal',
    readBy: Array.isArray(row.read_by) ? row.read_by : [],
    createdAt: row.created_at,
  };
}

export interface LoadedSupabaseWorkspace {
  institutions: InstitutionWorkspace[];
  studentsByInst: Record<string, StudentRecord[]>;
  messagesByInst: Record<string, AdminMessage[]>;
  archivesByInst: Record<string, ArchivedSession[]>;
  seeded: boolean;
}

async function seedInitialWorkspaceToSupabase(): Promise<LoadedSupabaseWorkspace> {
  if (!supabase) {
    throw new Error('Supabase client is not configured');
  }

  const instRows: DbInstitutionRow[] = INITIAL_INSTITUTIONS.map((inst) => ({
    id: inst.id,
    college_name: inst.collegeName,
    college_code: inst.collegeCode,
    city: inst.city,
    active_session_year: inst.activeSessionYear,
    created_at: inst.createdAt,
  }));

  const { error: instErr } = await supabase
    .from('institutions')
    .upsert(instRows, { onConflict: 'id' });
  if (instErr) throw instErr;

  const credRows: DbCredentialRow[] = [];
  const studentsByInst: Record<string, StudentRecord[]> = {};
  const messagesByInst: Record<string, AdminMessage[]> = {};
  const archivesByInst: Record<string, ArchivedSession[]> = {};

  const studentRows: DbStudentRow[] = [];
  const messageRows: DbMessageRow[] = [];
  const archiveRows: DbArchiveRow[] = [];

  for (const inst of INITIAL_INSTITUTIONS) {
    for (const p of ALL_PORTALS) {
      const cred = inst.credentials[p.id];
      credRows.push({
        id: `${inst.id}-cred-${p.id}`,
        institution_id: inst.id,
        portal: p.id,
        username: cred.username,
        password_hash: cred.passwordHash,
        last_changed_at: cred.lastChangedAt,
      });
    }

    const students = generateSeedStudentsForInstitution(inst.id, inst.activeSessionYear, true);
    studentsByInst[inst.id] = students;
    students.forEach((s) => studentRows.push(mapRecordToDbStudent(s, false)));

    const messages = generateInitialMessages(inst.id);
    messagesByInst[inst.id] = messages;
    messages.forEach((m) =>
      messageRows.push({
        id: m.id,
        institution_id: m.institutionId,
        sender_portal: m.senderPortal,
        recipient_portal: m.recipientPortal,
        subject: m.subject,
        body: m.body,
        priority: m.priority,
        read_by: m.readBy,
        created_at: m.createdAt,
      })
    );

    const archives = generateInitialArchives(inst.id);
    archivesByInst[inst.id] = archives;
    archives.forEach((a) =>
      archiveRows.push({
        id: a.id,
        institution_id: a.institutionId,
        session_year: a.sessionYear,
        archived_by: a.archivedBy,
        notes: a.notes,
        student_snapshot: a.students,
        archived_at: a.archivedAt,
      })
    );
  }

  const { error: credErr } = await supabase
    .from('portal_credentials')
    .upsert(credRows, { onConflict: 'institution_id,portal' });
  if (credErr) throw credErr;

  if (studentRows.length > 0) {
    const { error: stuErr } = await supabase
      .from('student_records')
      .upsert(studentRows, { onConflict: 'id' });
    if (stuErr) throw stuErr;
  }

  if (messageRows.length > 0) {
    const { error: msgErr } = await supabase
      .from('admin_messages')
      .upsert(messageRows, { onConflict: 'id' });
    if (msgErr) throw msgErr;
  }

  if (archiveRows.length > 0) {
    const { error: archErr } = await supabase
      .from('archived_sessions')
      .upsert(archiveRows, { onConflict: 'id' });
    if (archErr) throw archErr;
  }

  return {
    institutions: INITIAL_INSTITUTIONS,
    studentsByInst,
    messagesByInst,
    archivesByInst,
    seeded: true,
  };
}

export async function loadWorkspaceFromSupabase(): Promise<LoadedSupabaseWorkspace> {
  if (!supabase) {
    throw new Error('Supabase client is not configured');
  }

  const { data: instData, error: instErr } = await supabase
    .from('institutions')
    .select('*')
    .order('created_at', { ascending: true });

  if (instErr) throw instErr;

  if (!instData || instData.length === 0) {
    return seedInitialWorkspaceToSupabase();
  }

  const [credRes, stuRes, msgRes, archRes] = await Promise.all([
    supabase.from('portal_credentials').select('*'),
    supabase
      .from('student_records')
      .select('*')
      .eq('is_archived', false)
      .order('updated_at', { ascending: false }),
    supabase.from('admin_messages').select('*').order('created_at', { ascending: false }),
    supabase.from('archived_sessions').select('*').order('archived_at', { ascending: false }),
  ]);

  if (credRes.error) throw credRes.error;
  if (stuRes.error) throw stuRes.error;
  if (msgRes.error) throw msgRes.error;
  if (archRes.error) throw archRes.error;

  const credsByInst: Record<string, Record<PortalId, PortalCredential>> = {};
  for (const row of (credRes.data || []) as DbCredentialRow[]) {
    if (!credsByInst[row.institution_id]) {
      credsByInst[row.institution_id] = buildDefaultCredentials();
    }
    credsByInst[row.institution_id][row.portal] = {
      portalId: row.portal,
      username: row.username,
      passwordHash: row.password_hash,
      lastChangedAt: row.last_changed_at,
    };
  }

  const institutions: InstitutionWorkspace[] = (instData as DbInstitutionRow[]).map((row) => ({
    id: row.id,
    collegeName: row.college_name,
    collegeCode: row.college_code,
    city: row.city || '',
    activeSessionYear: row.active_session_year,
    createdAt: row.created_at,
    credentials: credsByInst[row.id] || buildDefaultCredentials(),
  }));

  const studentsByInst: Record<string, StudentRecord[]> = {};
  const messagesByInst: Record<string, AdminMessage[]> = {};
  const archivesByInst: Record<string, ArchivedSession[]> = {};

  for (const inst of institutions) {
    studentsByInst[inst.id] = [];
    messagesByInst[inst.id] = [];
    archivesByInst[inst.id] = [];
  }

  for (const row of (stuRes.data || []) as DbStudentRow[]) {
    if (!studentsByInst[row.institution_id]) studentsByInst[row.institution_id] = [];
    studentsByInst[row.institution_id].push(mapDbStudentToRecord(row));
  }

  for (const row of (msgRes.data || []) as DbMessageRow[]) {
    if (!messagesByInst[row.institution_id]) messagesByInst[row.institution_id] = [];
    messagesByInst[row.institution_id].push(mapDbMessageToModel(row));
  }

  for (const row of (archRes.data || []) as DbArchiveRow[]) {
    if (!archivesByInst[row.institution_id]) archivesByInst[row.institution_id] = [];
    archivesByInst[row.institution_id].push({
      id: row.id,
      institutionId: row.institution_id,
      sessionYear: row.session_year,
      archivedAt: row.archived_at,
      archivedBy: row.archived_by,
      notes: row.notes || '',
      students: Array.isArray(row.student_snapshot) ? row.student_snapshot : [],
    });
  }

  return {
    institutions,
    studentsByInst,
    messagesByInst,
    archivesByInst,
    seeded: false,
  };
}

export async function syncCreateInstitution(
  inst: InstitutionWorkspace,
  initialStudents: StudentRecord[],
  initialMessages: AdminMessage[]
): Promise<void> {
  if (!supabase) return;

  const { error: instErr } = await supabase.from('institutions').upsert(
    {
      id: inst.id,
      college_name: inst.collegeName,
      college_code: inst.collegeCode,
      city: inst.city,
      active_session_year: inst.activeSessionYear,
      created_at: inst.createdAt,
    },
    { onConflict: 'id' }
  );
  if (instErr) throw instErr;

  const credRows: DbCredentialRow[] = ALL_PORTALS.map((p) => ({
    id: `${inst.id}-cred-${p.id}`,
    institution_id: inst.id,
    portal: p.id,
    username: inst.credentials[p.id].username,
    password_hash: inst.credentials[p.id].passwordHash,
    last_changed_at: inst.credentials[p.id].lastChangedAt,
  }));

  const { error: credErr } = await supabase
    .from('portal_credentials')
    .upsert(credRows, { onConflict: 'institution_id,portal' });
  if (credErr) throw credErr;

  if (initialStudents.length > 0) {
    await syncUpsertStudents(initialStudents);
  }

  if (initialMessages.length > 0) {
    const { error: msgErr } = await supabase.from('admin_messages').upsert(
      initialMessages.map((m) => ({
        id: m.id,
        institution_id: m.institutionId,
        sender_portal: m.senderPortal,
        recipient_portal: m.recipientPortal,
        subject: m.subject,
        body: m.body,
        priority: m.priority,
        read_by: m.readBy,
        created_at: m.createdAt,
      })),
      { onConflict: 'id' }
    );
    if (msgErr) throw msgErr;
  }
}

export async function syncUpdatePortalPassword(
  institutionId: string,
  portalId: PortalId,
  passwordHash: string,
  lastChangedAt: string
): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase
    .from('portal_credentials')
    .update({ password_hash: passwordHash, last_changed_at: lastChangedAt })
    .eq('institution_id', institutionId)
    .eq('portal', portalId);
  if (error) throw error;
}

export async function syncUpsertStudent(student: StudentRecord): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase
    .from('student_records')
    .upsert(mapRecordToDbStudent(student, false), { onConflict: 'id' });
  if (error) throw error;
}

export async function syncUpsertStudents(students: StudentRecord[]): Promise<void> {
  if (!supabase || students.length === 0) return;
  const { error } = await supabase
    .from('student_records')
    .upsert(
      students.map((s) => mapRecordToDbStudent(s, false)),
      { onConflict: 'id' }
    );
  if (error) throw error;
}

export async function syncDeleteStudent(studentId: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('student_records').delete().eq('id', studentId);
  if (error) throw error;
}

export async function syncSendMessage(msg: AdminMessage): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('admin_messages').upsert(
    {
      id: msg.id,
      institution_id: msg.institutionId,
      sender_portal: msg.senderPortal,
      recipient_portal: msg.recipientPortal,
      subject: msg.subject,
      body: msg.body,
      priority: msg.priority,
      read_by: msg.readBy,
      created_at: msg.createdAt,
    },
    { onConflict: 'id' }
  );
  if (error) throw error;
}

export async function syncMarkMessagesRead(messages: AdminMessage[]): Promise<void> {
  if (!supabase || messages.length === 0) return;
  await Promise.all(
    messages.map((m) =>
      supabase!
        .from('admin_messages')
        .update({ read_by: m.readBy })
        .eq('id', m.id)
    )
  );
}

export async function syncArchiveAndStartNewSession(
  archive: ArchivedSession,
  institutionId: string,
  nextSessionYear: string
): Promise<void> {
  if (!supabase) return;

  const { error: archErr } = await supabase.from('archived_sessions').upsert(
    {
      id: archive.id,
      institution_id: archive.institutionId,
      session_year: archive.sessionYear,
      archived_by: archive.archivedBy,
      notes: archive.notes,
      student_snapshot: archive.students,
      archived_at: archive.archivedAt,
    },
    { onConflict: 'id' }
  );
  if (archErr) throw archErr;

  const { error: stuErr } = await supabase
    .from('student_records')
    .delete()
    .eq('institution_id', institutionId)
    .eq('is_archived', false);
  if (stuErr) throw stuErr;

  const { error: instErr } = await supabase
    .from('institutions')
    .update({ active_session_year: nextSessionYear })
    .eq('id', institutionId);
  if (instErr) throw instErr;
}

export function subscribeToInstitutionRealtime(
  institutionId: string,
  callbacks: {
    onStudentUpsert: (student: StudentRecord) => void;
    onStudentDelete: (studentId: string) => void;
    onMessageUpsert: (message: AdminMessage) => void;
  }
): () => void {
  if (!supabase) return () => {};

  const channel = supabase
    .channel(`acadmetrix-${institutionId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'student_records',
        filter: `institution_id=eq.${institutionId}`,
      },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          const oldRow = payload.old as Partial<DbStudentRow>;
          if (oldRow?.id) callbacks.onStudentDelete(oldRow.id);
          return;
        }
        const row = payload.new as DbStudentRow;
        if (row && !row.is_archived) {
          callbacks.onStudentUpsert(mapDbStudentToRecord(row));
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'admin_messages',
        filter: `institution_id=eq.${institutionId}`,
      },
      (payload) => {
        if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
          const row = payload.new as DbMessageRow;
          if (row?.id) callbacks.onMessageUpsert(mapDbMessageToModel(row));
        }
      }
    )
    .subscribe();

  return () => {
    void supabase?.removeChannel(channel);
  };
}

