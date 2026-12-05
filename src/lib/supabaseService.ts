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
  generateInitialMessages,
  generateSeedStudentsForInstitution,
} from '../data/seedData';
import {
  buildPortalAuthEmail,
  createEphemeralSupabaseClient,
  supabase,
} from './supabase';

export interface InstitutionDirectoryRow {
  id: string;
  college_name: string;
  college_code: string;
  city: string;
  active_session_year: string;
  created_at: string;
}

export interface InstitutionMemberRow {
  user_id: string;
  institution_id: string;
  portal: PortalId;
  username: string;
  created_at: string;
}

export interface StudentRecordRow {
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
  updated_at: string;
}

export interface AdminMessageRow {
  id: string;
  institution_id: string;
  sender_portal: PortalId;
  recipient_portal: PortalId | 'ALL';
  subject: string;
  body: string;
  priority: 'Normal' | 'Urgent';
  read_by: PortalId[];
  created_at: string;
}

export interface ArchivedSessionRow {
  id: string;
  institution_id: string;
  session_year: string;
  archived_by: PortalId;
  notes: string;
  student_snapshot: StudentRecord[];
  archived_at: string;
}

function buildCredentialsMap(
  members: InstitutionMemberRow[] = [],
  fallbackUsernames?: Record<PortalId, string>
): Record<PortalId, PortalCredential> {
  const creds = {} as Record<PortalId, PortalCredential>;
  for (const p of ALL_PORTALS) {
    const member = members.find((m) => m.portal === p.id);
    creds[p.id] = {
      portalId: p.id,
      username:
        member?.username ||
        fallbackUsernames?.[p.id] ||
        `${p.id.toLowerCase()}_admin`,
      passwordHash: '',
      lastChangedAt: member?.created_at || new Date().toISOString(),
    };
  }
  return creds;
}

export function mapInstitutionRow(
  row: InstitutionDirectoryRow,
  members: InstitutionMemberRow[] = [],
  fallbackUsernames?: Record<PortalId, string>
): InstitutionWorkspace {
  return {
    id: row.id,
    collegeName: row.college_name,
    collegeCode: row.college_code,
    city: row.city,
    activeSessionYear: row.active_session_year,
    createdAt: row.created_at,
    credentials: buildCredentialsMap(members, fallbackUsernames),
  };
}

export function mapStudentRow(row: StudentRecordRow): StudentRecord {
  return {
    id: row.id,
    institutionId: row.institution_id,
    sessionYear: row.session_year,
    department: row.department,
    listType: row.list_type,
    name: row.name,
    phone: row.phone,
    category: row.category,
    whatsappNo: row.whatsapp_no || '',
    board: row.board || '',
    physicsMarks: row.physics_marks === null ? null : Number(row.physics_marks),
    chemistryMarks:
      row.chemistry_marks === null ? null : Number(row.chemistry_marks),
    mathsMarks: row.maths_marks === null ? null : Number(row.maths_marks),
    totalMarks: row.total_marks === null ? null : Number(row.total_marks),
    isTotalManualOverride: Boolean(row.is_total_manual_override),
    plusTwoPercent:
      row.plus_two_percent === null ? null : Number(row.plus_two_percent),
    keamScore: row.keam_score === null ? null : Number(row.keam_score),
    keamRank: row.keam_rank === null ? null : Number(row.keam_rank),
    remarks: row.remarks || '',
    updatedAt: row.updated_at,
  };
}

export function mapMessageRow(row: AdminMessageRow): AdminMessage {
  return {
    id: row.id,
    institutionId: row.institution_id,
    senderPortal: row.sender_portal,
    recipientPortal: row.recipient_portal,
    subject: row.subject,
    body: row.body,
    priority: row.priority,
    readBy: row.read_by || [],
    createdAt: row.created_at,
  };
}

export function mapArchiveRow(row: ArchivedSessionRow): ArchivedSession {
  return {
    id: row.id,
    institutionId: row.institution_id,
    sessionYear: row.session_year,
    archivedAt: row.archived_at,
    archivedBy: row.archived_by,
    notes: row.notes || '',
    students: Array.isArray(row.student_snapshot) ? row.student_snapshot : [],
  };
}

function mapStudentUpdatesToDb(
  updates: Partial<StudentRecord>
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  if ('name' in updates) payload.name = updates.name;
  if ('phone' in updates) payload.phone = updates.phone;
  if ('category' in updates) payload.category = updates.category;
  if ('department' in updates) payload.department = updates.department;
  if ('listType' in updates) payload.list_type = updates.listType;
  if ('whatsappNo' in updates) payload.whatsapp_no = updates.whatsappNo ?? '';
  if ('board' in updates) {
    payload.board = updates.board ? updates.board : null;
  }
  if ('physicsMarks' in updates) payload.physics_marks = updates.physicsMarks;
  if ('chemistryMarks' in updates) payload.chemistry_marks = updates.chemistryMarks;
  if ('mathsMarks' in updates) payload.maths_marks = updates.mathsMarks;
  if ('totalMarks' in updates) payload.total_marks = updates.totalMarks;
  if ('isTotalManualOverride' in updates) {
    payload.is_total_manual_override = updates.isTotalManualOverride;
  }
  if ('plusTwoPercent' in updates) {
    payload.plus_two_percent = updates.plusTwoPercent;
  }
  if ('keamScore' in updates) payload.keam_score = updates.keamScore;
  if ('keamRank' in updates) payload.keam_rank = updates.keamRank;
  if ('remarks' in updates) payload.remarks = updates.remarks ?? '';
  if ('updatedAt' in updates) payload.updated_at = updates.updatedAt;
  return payload;
}

export async function fetchInstitutionDirectory(): Promise<InstitutionWorkspace[]> {
  const { data, error } = await supabase.rpc('list_institution_directory');
  if (error) throw error;
  const rows = (data || []) as InstitutionDirectoryRow[];
  return rows.map((row) => mapInstitutionRow(row));
}

export async function fetchCurrentMembership(): Promise<InstitutionMemberRow | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.user) return null;

  const { data, error } = await supabase
    .from('institution_members')
    .select('*')
    .eq('user_id', session.user.id)
    .maybeSingle();

  if (error) throw error;
  return (data as InstitutionMemberRow | null) || null;
}

export async function fetchInstitutionWorkspaceData(institutionId: string): Promise<{
  members: InstitutionMemberRow[];
  students: StudentRecord[];
  messages: AdminMessage[];
  archives: ArchivedSession[];
}> {
  const [membersRes, studentsRes, messagesRes, archivesRes] = await Promise.all([
    supabase
      .from('institution_members')
      .select('*')
      .eq('institution_id', institutionId),
    supabase
      .from('student_records')
      .select('*')
      .eq('institution_id', institutionId)
      .order('updated_at', { ascending: false }),
    supabase
      .from('admin_messages')
      .select('*')
      .eq('institution_id', institutionId)
      .order('created_at', { ascending: false }),
    supabase
      .from('archived_sessions')
      .select('*')
      .eq('institution_id', institutionId)
      .order('archived_at', { ascending: false }),
  ]);

  if (membersRes.error) throw membersRes.error;
  if (studentsRes.error) throw studentsRes.error;
  if (messagesRes.error) throw messagesRes.error;
  if (archivesRes.error) throw archivesRes.error;

  return {
    members: (membersRes.data || []) as InstitutionMemberRow[],
    students: ((studentsRes.data || []) as StudentRecordRow[]).map(mapStudentRow),
    messages: ((messagesRes.data || []) as AdminMessageRow[]).map(mapMessageRow),
    archives: ((archivesRes.data || []) as ArchivedSessionRow[]).map(mapArchiveRow),
  };
}

async function provisionMigratedInstitutionMembers(
  institution: InstitutionWorkspace
): Promise<void> {
  await supabase.auth.signOut();

  const dashUsername =
    institution.credentials.DASHBOARD.username || 'dashboard_admin';
  const dashEmail = buildPortalAuthEmail(dashUsername, institution.collegeCode);

  const { error: dashErr } = await supabase.auth.signUp({
    email: dashEmail,
    password: 'Admin@2026',
  });
  if (dashErr) {
    throw new Error(
      dashErr.message || 'Failed to initialize DASHBOARD Super Admin account.'
    );
  }

  const { error: claimErr } = await supabase.rpc(
    'claim_uninitialized_institution',
    {
      p_institution_id: institution.id,
      p_dashboard_username: dashUsername,
    }
  );
  if (claimErr) {
    await supabase.auth.signOut();
    throw new Error(
      claimErr.message || 'Failed to claim migrated institution.'
    );
  }

  const otherPortals = ALL_PORTALS.filter((p) => p.id !== 'DASHBOARD');
  const ephemeral = createEphemeralSupabaseClient();
  const memberInserts: Array<{
    user_id: string;
    institution_id: string;
    portal: PortalId;
    username: string;
  }> = [];

  for (const portal of otherPortals) {
    const uname = `${portal.id.toLowerCase()}_admin`;
    const email = buildPortalAuthEmail(uname, institution.collegeCode);
    const { data: pData, error: pErr } = await ephemeral.auth.signUp({
      email,
      password: 'Admin@2026',
    });
    if (pErr || !pData.user) {
      throw new Error(
        pErr?.message || `Failed to create ${portal.id} Auth account.`
      );
    }
    memberInserts.push({
      user_id: pData.user.id,
      institution_id: institution.id,
      portal: portal.id,
      username: uname,
    });
  }

  const { error: membersErr } = await supabase
    .from('institution_members')
    .insert(memberInserts);
  if (membersErr) {
    throw new Error(
      membersErr.message || 'Failed to map portal accounts to institution.'
    );
  }
}

export async function signInToPortal(
  institution: InstitutionWorkspace,
  targetPortal: PortalId,
  username: string,
  password: string
): Promise<InstitutionMemberRow> {
  const email = buildPortalAuthEmail(username, institution.collegeCode);
  let { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  // If this institution was migrated from legacy data (0 Auth members yet) and user logs in with default Admin@2026,
  // provision its 9 real Supabase Auth accounts once and claim it under strict institution-level RLS.
  if (error && password === 'Admin@2026') {
    const { data: isInit } = await supabase.rpc('is_institution_initialized', {
      p_institution_id: institution.id,
    });
    if (isInit === false) {
      await provisionMigratedInstitutionMembers(institution);
      if (targetPortal !== 'DASHBOARD') {
        await supabase.auth.signOut();
      }
      const retry = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      data = retry.data;
      error = retry.error;
    }
  }

  if (error) {
    throw new Error(error.message || 'Invalid portal username or password.');
  }
  if (!data.user) {
    throw new Error('Authentication did not return a valid session.');
  }

  const { data: memberData, error: memberError } = await supabase
    .from('institution_members')
    .select('*')
    .eq('user_id', data.user.id)
    .maybeSingle();

  if (memberError || !memberData) {
    await supabase.auth.signOut();
    throw new Error(
      memberError?.message ||
        'This account is not linked to any institution portal in institution_members.'
    );
  }

  const member = memberData as InstitutionMemberRow;

  // Enforce institution-level isolation + portal role match
  if (member.institution_id !== institution.id) {
    await supabase.auth.signOut();
    throw new Error(
      `Access denied: this account belongs to a different institution, not ${institution.collegeCode}.`
    );
  }

  if (member.portal !== targetPortal && member.portal !== 'DASHBOARD') {
    await supabase.auth.signOut();
    throw new Error(
      `Access denied: this login is for ${member.portal}, not ${targetPortal}.`
    );
  }

  return member;
}

export async function signOutPortal(): Promise<void> {
  await supabase.auth.signOut();
}

export async function updatePortalPasswordInSupabase(
  institution: InstitutionWorkspace,
  username: string,
  oldPassword: string,
  newPassword: string
): Promise<void> {
  const email = buildPortalAuthEmail(username, institution.collegeCode);
  const authClient = createEphemeralSupabaseClient();

  const { error: verifyErr } = await authClient.auth.signInWithPassword({
    email,
    password: oldPassword,
  });
  if (verifyErr) {
    throw new Error('Old password verification failed.');
  }

  const { error: updateErr } = await authClient.auth.updateUser({
    password: newPassword,
  });
  if (updateErr) {
    throw new Error(updateErr.message || 'Failed to update portal password.');
  }
}

export async function createInstitutionInSupabase(params: {
  collegeName: string;
  collegeCode: string;
  city: string;
  sessionYear: string;
  portalCreds: Record<PortalId, { username: string; password: string }>;
  populateSample: boolean;
}): Promise<{
  institution: InstitutionWorkspace;
  member: InstitutionMemberRow;
}> {
  const {
    collegeName,
    collegeCode,
    city,
    sessionYear,
    portalCreds,
    populateSample,
  } = params;

  // Clear any prior college session before creating and signing into the new college
  await supabase.auth.signOut();

  const dashboardCred = portalCreds.DASHBOARD;
  const dashboardEmail = buildPortalAuthEmail(dashboardCred.username, collegeCode);

  const { data: dashSignUp, error: dashErr } = await supabase.auth.signUp({
    email: dashboardEmail,
    password: dashboardCred.password,
  });
  if (dashErr || !dashSignUp.user) {
    throw new Error(
      dashErr?.message || 'Failed to create DASHBOARD Super Admin account.'
    );
  }

  const { data: instData, error: rpcErr } = await supabase.rpc(
    'create_institution_with_dashboard',
    {
      p_college_name: collegeName,
      p_college_code: collegeCode,
      p_city: city,
      p_active_session_year: sessionYear,
      p_dashboard_username: dashboardCred.username,
    }
  );
  if (rpcErr || !instData) {
    await supabase.auth.signOut();
    throw new Error(
      rpcErr?.message || 'Failed to register institution in Supabase.'
    );
  }

  const instRow = instData as InstitutionDirectoryRow;
  const otherPortals = ALL_PORTALS.filter((p) => p.id !== 'DASHBOARD');
  const ephemeral = createEphemeralSupabaseClient();
  const memberInserts: Array<{
    user_id: string;
    institution_id: string;
    portal: PortalId;
    username: string;
  }> = [];

  for (const portal of otherPortals) {
    const cred = portalCreds[portal.id];
    const email = buildPortalAuthEmail(cred.username, instRow.college_code);
    const { data: pData, error: pErr } = await ephemeral.auth.signUp({
      email,
      password: cred.password,
    });
    if (pErr || !pData.user) {
      throw new Error(
        pErr?.message || `Failed to create ${portal.id} Auth account.`
      );
    }
    memberInserts.push({
      user_id: pData.user.id,
      institution_id: instRow.id,
      portal: portal.id,
      username: cred.username.trim(),
    });
  }

  const { data: insertedMembers, error: membersErr } = await supabase
    .from('institution_members')
    .insert(memberInserts)
    .select('*');

  if (membersErr) {
    throw new Error(
      membersErr.message || 'Failed to map portal accounts to institution.'
    );
  }

  if (populateSample) {
    const seedStudents = generateSeedStudentsForInstitution(
      instRow.id,
      instRow.active_session_year,
      true
    );
    const studentRows = seedStudents.map((s) => ({
      institution_id: instRow.id,
      session_year: s.sessionYear,
      department: s.department,
      list_type: s.listType,
      name: s.name,
      phone: s.phone,
      category: s.category,
      whatsapp_no: '',
      board: null,
      physics_marks: null,
      chemistry_marks: null,
      maths_marks: null,
      total_marks: null,
      is_total_manual_override: false,
      plus_two_percent: null,
      keam_score: null,
      keam_rank: null,
      remarks: '',
    }));

    const { error: seedErr } = await supabase
      .from('student_records')
      .insert(studentRows);
    if (seedErr) throw seedErr;
  }

  // Initial welcome announcement from DASHBOARD (matches RLS sender_portal = current_portal())
  const welcomeMsgs = generateInitialMessages(instRow.id)
    .filter((m) => m.senderPortal === 'DASHBOARD')
    .map((m) => ({
      institution_id: instRow.id,
      sender_portal: 'DASHBOARD' as PortalId,
      recipient_portal: m.recipientPortal,
      subject: m.subject,
      body: m.body,
      priority: m.priority,
      read_by: ['DASHBOARD'],
    }));

  if (welcomeMsgs.length > 0) {
    await supabase.from('admin_messages').insert(welcomeMsgs);
  }

  const dashboardMember: InstitutionMemberRow = {
    user_id: dashSignUp.user.id,
    institution_id: instRow.id,
    portal: 'DASHBOARD',
    username: dashboardCred.username.trim(),
    created_at: new Date().toISOString(),
  };

  const allMembers = [
    dashboardMember,
    ...((insertedMembers || []) as InstitutionMemberRow[]),
  ];

  return {
    institution: mapInstitutionRow(instRow, allMembers),
    member: dashboardMember,
  };
}

export async function insertStudentInSupabase(params: {
  institutionId: string;
  sessionYear: string;
  department: DepartmentCode;
  listType: ListType;
  name: string;
  phone: string;
  category: AdmissionCategory;
}): Promise<StudentRecord> {
  const { data, error } = await supabase
    .from('student_records')
    .insert({
      institution_id: params.institutionId,
      session_year: params.sessionYear,
      department: params.department,
      list_type: params.listType,
      name: params.name,
      phone: params.phone,
      category: params.category,
      whatsapp_no: '',
      board: null,
      physics_marks: null,
      chemistry_marks: null,
      maths_marks: null,
      total_marks: null,
      is_total_manual_override: false,
      plus_two_percent: null,
      keam_score: null,
      keam_rank: null,
      remarks: '',
    })
    .select('*')
    .single();

  if (error) throw error;
  return mapStudentRow(data as StudentRecordRow);
}

export async function updateStudentInSupabase(
  studentId: string,
  updates: Partial<StudentRecord>
): Promise<StudentRecord> {
  const payload = mapStudentUpdatesToDb(updates);
  const { data, error } = await supabase
    .from('student_records')
    .update(payload)
    .eq('id', studentId)
    .select('*')
    .single();

  if (error) throw error;
  return mapStudentRow(data as StudentRecordRow);
}

export async function deleteStudentInSupabase(studentId: string): Promise<void> {
  const { error } = await supabase
    .from('student_records')
    .delete()
    .eq('id', studentId);

  if (error) throw error;
}

export async function sendAdminMessageInSupabase(params: {
  institutionId: string;
  senderPortal: PortalId;
  recipientPortal: PortalId | 'ALL';
  subject: string;
  body: string;
  priority: 'Normal' | 'Urgent';
}): Promise<AdminMessage> {
  const { data, error } = await supabase
    .from('admin_messages')
    .insert({
      institution_id: params.institutionId,
      sender_portal: params.senderPortal,
      recipient_portal: params.recipientPortal,
      subject: params.subject,
      body: params.body,
      priority: params.priority,
      read_by: [params.senderPortal],
    })
    .select('*')
    .single();

  if (error) throw error;
  return mapMessageRow(data as AdminMessageRow);
}

export async function markMessagesReadInSupabase(
  portal: PortalId,
  messages: AdminMessage[]
): Promise<void> {
  const unread = messages.filter((m) => !m.readBy.includes(portal));
  await Promise.all(
    unread.map((m) =>
      supabase
        .from('admin_messages')
        .update({ read_by: [...m.readBy, portal] })
        .eq('id', m.id)
    )
  );
}

export async function archiveAndStartNewSessionInSupabase(params: {
  institutionId: string;
  archiveLabel: string;
  nextSessionYear: string;
  archivedBy: PortalId;
  notes: string;
  liveStudents: StudentRecord[];
}): Promise<ArchivedSession> {
  const { data, error } = await supabase
    .from('archived_sessions')
    .insert({
      institution_id: params.institutionId,
      session_year: params.archiveLabel,
      archived_by: params.archivedBy,
      notes: params.notes,
      student_snapshot: params.liveStudents,
    })
    .select('*')
    .single();

  if (error) throw error;

  const { error: clearErr } = await supabase
    .from('student_records')
    .delete()
    .eq('institution_id', params.institutionId);
  if (clearErr) throw clearErr;

  const { error: instErr } = await supabase
    .from('institutions')
    .update({ active_session_year: params.nextSessionYear })
    .eq('id', params.institutionId);
  if (instErr) throw instErr;

  return mapArchiveRow(data as ArchivedSessionRow);
}

export async function restoreDemoSampleStudentsInSupabase(
  institutionId: string,
  sessionYear: string
): Promise<StudentRecord[]> {
  const seed = generateSeedStudentsForInstitution(institutionId, sessionYear, true);
  const rows = seed.map((s) => ({
    institution_id: institutionId,
    session_year: s.sessionYear,
    department: s.department,
    list_type: s.listType,
    name: s.name,
    phone: s.phone,
    category: s.category,
    whatsapp_no: '',
    board: null,
    physics_marks: null,
    chemistry_marks: null,
    maths_marks: null,
    total_marks: null,
    is_total_manual_override: false,
    plus_two_percent: null,
    keam_score: null,
    keam_rank: null,
    remarks: '',
  }));

  const { error: delErr } = await supabase
    .from('student_records')
    .delete()
    .eq('institution_id', institutionId);
  if (delErr) throw delErr;

  const { data, error } = await supabase
    .from('student_records')
    .insert(rows)
    .select('*');
  if (error) throw error;

  return ((data || []) as StudentRecordRow[]).map(mapStudentRow);
}
