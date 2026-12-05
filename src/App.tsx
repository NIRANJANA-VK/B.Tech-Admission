import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Archive,
  Database,
  EyeOff,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Table2,
  Unlock,
  X,
} from 'lucide-react';
import {
  ALL_PORTALS,
  AdminMessage,
  AdmissionCategory,
  ArchivedSession,
  DEPARTMENTS,
  DepartmentCode,
  InstitutionWorkspace,
  ListType,
  PortalId,
  StudentRecord,
} from './types/admission';
import {
  buildDefaultCredentials,
  clearAcademicDataForDepartment,
  fillSampleAcademicDataForDepartment,
} from './data/seedData';
import { filterStudentsByBranch } from './utils/analytics';
import { exportToExcelWorkbook } from './utils/exportUtils';
import {
  CreateInstitutionPayload,
  InstitutionSetupModal,
} from './components/InstitutionSetupModal';
import { ChangePasswordModal } from './components/ChangePasswordModal';
import { PortalUnlockGate } from './components/PortalUnlockGate';
import { DrillDownModal } from './components/DrillDownModal';
import { AdmissionPortalView } from './components/AdmissionPortalView';
import { DepartmentPortalView } from './components/DepartmentPortalView';
import { SuperAdminDashboardView } from './components/SuperAdminDashboardView';
import { MessagingDrawer } from './components/MessagingDrawer';
import { ArchiveSessionModal } from './components/ArchiveSessionModal';
import { SupabaseSchemaModal } from './components/SupabaseSchemaModal';
import {
  AnimatedCounter,
  FloatingAmbientBackdrop,
  PortalTransition3D,
  TiltCard3D,
} from './components/Motion3D';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import {
  AdminMessageRow,
  InstitutionMemberRow,
  StudentRecordRow,
  archiveAndStartNewSessionInSupabase,
  createInstitutionInSupabase,
  deleteStudentInSupabase,
  fetchCurrentMembership,
  fetchInstitutionDirectory,
  fetchInstitutionWorkspaceData,
  insertStudentInSupabase,
  mapInstitutionRow,
  mapMessageRow,
  mapStudentRow,
  markMessagesReadInSupabase,
  restoreDemoSampleStudentsInSupabase,
  sendAdminMessageInSupabase,
  signInToPortal,
  signOutPortal,
  updatePortalPasswordInSupabase,
  updateStudentInSupabase,
} from './lib/supabaseService';

export type SupabaseConnectionStatus = 'unconfigured' | 'connecting' | 'connected' | 'error';

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (
    typeof err === 'object' &&
    err !== null &&
    'message' in err &&
    typeof (err as { message: unknown }).message === 'string' &&
    (err as { message: string }).message
  ) {
    return (err as { message: string }).message;
  }
  return fallback;
}

const PLACEHOLDER_INSTITUTION: InstitutionWorkspace = {
  id: 'setup-pending',
  collegeName: 'No Institution Configured Yet',
  collegeCode: 'SETUP',
  city: 'Run Setup Wizard',
  activeSessionYear: '2026-27',
  createdAt: '2026-01-01T00:00:00Z',
  credentials: buildDefaultCredentials('Admin@2026'),
};

export default function App() {
  // Multi-Institution Directory (from Supabase institutions via public directory RPC)
  const [institutions, setInstitutions] = useState<InstitutionWorkspace[]>([]);
  const [activeInstitutionId, setActiveInstitutionId] = useState<string>('');
  const [authMember, setAuthMember] = useState<InstitutionMemberRow | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isBooting, setIsBooting] = useState<boolean>(true);

  const supabaseStatus: SupabaseConnectionStatus = !isSupabaseConfigured
    ? 'unconfigured'
    : isBooting
    ? 'connecting'
    : syncError
    ? 'error'
    : 'connected';
  const supabaseError = syncError || '';

  // Student Records scoped by institutionId (loaded strictly for authenticated institution via RLS)
  const [studentsByInst, setStudentsByInst] = useState<Record<string, StudentRecord[]>>({});

  // Realtime Admin Messages scoped by institutionId
  const [messagesByInst, setMessagesByInst] = useState<Record<string, AdminMessage[]>>({});

  // Archived Academic Sessions scoped by institutionId
  const [archivesByInst, setArchivesByInst] = useState<Record<string, ArchivedSession[]>>({});

  // Currently selected Admin Portal (one of 9 portals: ADMISSION, CSE, CSDS, CSBS, CE, MECH, EC, EEE, DASHBOARD)
  const [activePortal, setActivePortal] = useState<PortalId>('ADMISSION');

  // Portal Lock/Unlock State per institution (derived from active Supabase Auth session)
  const [unlockedPortalsByInst, setUnlockedPortalsByInst] = useState<
    Record<string, PortalId[]>
  >({});

  // Debounce timers & pending field merges for rapid spreadsheet cell edits
  const pendingUpdatesRef = useRef<Record<string, Partial<StudentRecord>>>({});
  const updateTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const flushPendingStudentUpdates = async () => {
    const entries = Object.entries(pendingUpdatesRef.current);
    for (const [id, timer] of Object.entries(updateTimersRef.current)) {
      clearTimeout(timer);
      delete updateTimersRef.current[id];
    }
    pendingUpdatesRef.current = {};
    await Promise.all(
      entries.map(([studentId, updates]) =>
        updateStudentInSupabase(studentId, updates).catch((err) => {
          setSyncError(getErrorMessage(err, 'Failed to save student changes.'));
        })
      )
    );
  };

  const loadWorkspaceForInstitution = async (
    institutionId: string,
    member: InstitutionMemberRow
  ) => {
    const data = await fetchInstitutionWorkspaceData(institutionId);
    setInstitutions((prev) =>
      prev.map((inst) =>
        inst.id === institutionId
          ? mapInstitutionRow(
              {
                id: inst.id,
                college_name: inst.collegeName,
                college_code: inst.collegeCode,
                city: inst.city,
                active_session_year: inst.activeSessionYear,
                created_at: inst.createdAt,
              },
              data.members
            )
          : inst
      )
    );
    setStudentsByInst({ [institutionId]: data.students });
    setMessagesByInst({ [institutionId]: data.messages });
    setArchivesByInst({ [institutionId]: data.archives });
    setUnlockedPortalsByInst({
      [institutionId]:
        member.portal === 'DASHBOARD'
          ? ALL_PORTALS.map((p) => p.id)
          : [member.portal],
    });
  };

  // Boot: load institution directory + restore existing Supabase Auth session
  useEffect(() => {
    let cancelled = false;
    async function boot() {
      try {
        const [dir, member] = await Promise.all([
          fetchInstitutionDirectory(),
          fetchCurrentMembership(),
        ]);
        if (cancelled) return;
        setInstitutions(dir);

        if (member && dir.some((i) => i.id === member.institution_id)) {
          setAuthMember(member);
          setActiveInstitutionId(member.institution_id);
          if (member.portal !== 'DASHBOARD') {
            setActivePortal(member.portal);
          }
          await loadWorkspaceForInstitution(member.institution_id, member);
        } else if (dir.length > 0) {
          setActiveInstitutionId(dir[0].id);
        }
      } catch (err) {
        if (!cancelled) {
          setSyncError(
            getErrorMessage(err, 'Failed to connect to Supabase.')
          );
        }
      } finally {
        if (!cancelled) setIsBooting(false);
      }
    }
    boot();
    return () => {
      cancelled = true;
    };
  }, []);

  // Supabase Realtime sync for student_records and admin_messages scoped to authenticated institution
  useEffect(() => {
    const instId = authMember?.institution_id;
    if (!instId) return;

    const channel = supabase
      .channel(`acadmetrix-inst-${instId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'student_records',
          filter: `institution_id=eq.${instId}`,
        },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const added = mapStudentRow(payload.new as StudentRecordRow);
            setStudentsByInst((prev) => {
              const list = prev[instId] || [];
              if (list.some((s) => s.id === added.id)) return prev;
              return { ...prev, [instId]: [added, ...list] };
            });
          } else if (payload.eventType === 'UPDATE') {
            const updated = mapStudentRow(payload.new as StudentRecordRow);
            // Preserve locally pending edits while user is actively typing on this row
            if (pendingUpdatesRef.current[updated.id]) return;
            setStudentsByInst((prev) => ({
              ...prev,
              [instId]: (prev[instId] || []).map((s) =>
                s.id === updated.id ? updated : s
              ),
            }));
          } else if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as { id?: string })?.id;
            if (!deletedId) return;
            setStudentsByInst((prev) => ({
              ...prev,
              [instId]: (prev[instId] || []).filter((s) => s.id !== deletedId),
            }));
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'admin_messages',
          filter: `institution_id=eq.${instId}`,
        },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const added = mapMessageRow(payload.new as AdminMessageRow);
            setMessagesByInst((prev) => {
              const list = prev[instId] || [];
              if (list.some((m) => m.id === added.id)) return prev;
              return { ...prev, [instId]: [added, ...list] };
            });
          } else if (payload.eventType === 'UPDATE') {
            const updated = mapMessageRow(payload.new as AdminMessageRow);
            setMessagesByInst((prev) => ({
              ...prev,
              [instId]: (prev[instId] || []).map((m) =>
                m.id === updated.id ? updated : m
              ),
            }));
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [authMember?.institution_id]);

  // Read-only Archive Viewing Mode (null = live active session)
  const [activeArchiveViewId, setActiveArchiveViewId] = useState<string | null>(null);

  // Modals & Drawers State
  const [isInstitutionModalOpen, setIsInstitutionModalOpen] = useState(false);
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
  const [isMessagingOpen, setIsMessagingOpen] = useState(false);
  const [isArchiveModalOpen, setIsArchiveModalOpen] = useState(false);
  const [isSchemaModalOpen, setIsSchemaModalOpen] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  // Drill-Down Modal State (for interactive bar charts)
  const [drillDownState, setDrillDownState] = useState<{
    isOpen: boolean;
    title: string;
    subtitle: string;
    students: StudentRecord[];
  }>({
    isOpen: false,
    title: '',
    subtitle: '',
    students: [],
  });

  const hasInstitutions = institutions.length > 0;

  const activeInstitution = useMemo(
    () =>
      institutions.find((inst) => inst.id === activeInstitutionId) ||
      institutions[0] ||
      PLACEHOLDER_INSTITUTION,
    [institutions, activeInstitutionId]
  );

  const liveStudents = useMemo(
    () => studentsByInst[activeInstitution.id] || [],
    [studentsByInst, activeInstitution.id]
  );

  const currentArchives = useMemo(
    () => archivesByInst[activeInstitution.id] || [],
    [archivesByInst, activeInstitution.id]
  );

  const activeArchiveSession = useMemo(
    () => currentArchives.find((a) => a.id === activeArchiveViewId) || null,
    [currentArchives, activeArchiveViewId]
  );

  const displayedStudents = activeArchiveSession
    ? activeArchiveSession.students
    : liveStudents;

  const currentMessages = useMemo(
    () => messagesByInst[activeInstitution.id] || [],
    [messagesByInst, activeInstitution.id]
  );

  const unlockedPortals = useMemo(
    () => unlockedPortalsByInst[activeInstitution.id] || [],
    [unlockedPortalsByInst, activeInstitution.id]
  );

  const isCurrentPortalUnlocked = unlockedPortals.includes(activePortal);

  // Count unread messages for activePortal
  const unreadCountForPortal = useMemo(
    () =>
      currentMessages.filter(
        (m) =>
          (m.recipientPortal === 'ALL' || m.recipientPortal === activePortal) &&
          !m.readBy.includes(activePortal)
      ).length,
    [currentMessages, activePortal]
  );

  // Handlers for Multi-Institution Management (enforces institution isolation on switch)
  const handleSelectInstitution = async (institutionId: string) => {
    if (authMember && authMember.institution_id !== institutionId) {
      await signOutPortal();
      setAuthMember(null);
      setStudentsByInst({});
      setMessagesByInst({});
      setArchivesByInst({});
      setUnlockedPortalsByInst({});
    }
    setActiveInstitutionId(institutionId);
    setActiveArchiveViewId(null);
    setSyncError(null);
  };

  const handleCreateInstitution = async (payload: CreateInstitutionPayload) => {
    setSyncError(null);
    const { institution: createdInst, member } = await createInstitutionInSupabase(payload);
    setInstitutions((prev) => [...prev, createdInst]);
    setAuthMember(member);
    setActiveInstitutionId(createdInst.id);
    setActivePortal('DASHBOARD');
    setActiveArchiveViewId(null);
    await loadWorkspaceForInstitution(createdInst.id, member);
  };

  // Handlers for Portal Authentication & Password Management
  const handleUpdatePassword = async (
    portalId: PortalId,
    oldPassword: string,
    newPassword: string
  ) => {
    setSyncError(null);
    const username = activeInstitution.credentials[portalId].username;
    await updatePortalPasswordInSupabase(
      activeInstitution,
      username,
      oldPassword,
      newPassword
    );
    setInstitutions((prev) =>
      prev.map((inst) => {
        if (inst.id !== activeInstitution.id) return inst;
        return {
          ...inst,
          credentials: {
            ...inst.credentials,
            [portalId]: {
              ...inst.credentials[portalId],
              lastChangedAt: new Date().toISOString(),
            },
          },
        };
      })
    );
  };

  const handleUnlockPortal = async (
    portalId: PortalId,
    username: string,
    password: string
  ) => {
    setSyncError(null);
    const member = await signInToPortal(
      activeInstitution,
      portalId,
      username,
      password
    );
    setAuthMember(member);
    await loadWorkspaceForInstitution(activeInstitution.id, member);
  };

  const handleLockCurrentPortal = async () => {
    await flushPendingStudentUpdates();
    await signOutPortal();
    setAuthMember(null);
    setStudentsByInst({});
    setMessagesByInst({});
    setArchivesByInst({});
    setUnlockedPortalsByInst({});
    setActiveArchiveViewId(null);
  };

  const handleUnlockAllForDemo = async () => {
    setSyncError(null);
    const dashUsername =
      activeInstitution.credentials.DASHBOARD.username || 'dashboard_admin';
    const member = await signInToPortal(
      activeInstitution,
      'DASHBOARD',
      dashUsername,
      'Admin@2026'
    );
    setAuthMember(member);
    await loadWorkspaceForInstitution(activeInstitution.id, member);
  };

  // Handlers for Real-Time Synced Student Records (ADMISSION -> 7 Departments)
  const handleAddStudent = async (
    department: DepartmentCode,
    listType: ListType,
    name: string,
    phone: string,
    category: AdmissionCategory
  ) => {
    setSyncError(null);
    try {
      const created = await insertStudentInSupabase({
        institutionId: activeInstitution.id,
        sessionYear: activeInstitution.activeSessionYear,
        department,
        listType,
        name,
        phone,
        category,
      });
      setStudentsByInst((prev) => {
        const list = prev[activeInstitution.id] || [];
        if (list.some((s) => s.id === created.id)) return prev;
        return { ...prev, [activeInstitution.id]: [created, ...list] };
      });
    } catch (err) {
      setSyncError(getErrorMessage(err, 'Failed to add student.'));
    }
  };

  const handleUpdateStudentField = (
    studentId: string,
    updates: Partial<StudentRecord>
  ) => {
    setSyncError(null);
    setStudentsByInst((prev) => ({
      ...prev,
      [activeInstitution.id]: (prev[activeInstitution.id] || []).map((stu) =>
        stu.id === studentId ? { ...stu, ...updates } : stu
      ),
    }));

    pendingUpdatesRef.current[studentId] = {
      ...(pendingUpdatesRef.current[studentId] || {}),
      ...updates,
    };
    if (updateTimersRef.current[studentId]) {
      clearTimeout(updateTimersRef.current[studentId]);
    }
    updateTimersRef.current[studentId] = setTimeout(() => {
      const merged = pendingUpdatesRef.current[studentId];
      delete pendingUpdatesRef.current[studentId];
      delete updateTimersRef.current[studentId];
      if (!merged) return;
      updateStudentInSupabase(studentId, merged).catch((err) => {
        setSyncError(
          getErrorMessage(err, 'Failed to save student changes.')
        );
      });
    }, 350);
  };

  const handleDeleteStudent = async (studentId: string) => {
    setSyncError(null);
    if (updateTimersRef.current[studentId]) {
      clearTimeout(updateTimersRef.current[studentId]);
      delete updateTimersRef.current[studentId];
      delete pendingUpdatesRef.current[studentId];
    }
    try {
      await deleteStudentInSupabase(studentId);
      setStudentsByInst((prev) => ({
        ...prev,
        [activeInstitution.id]: (prev[activeInstitution.id] || []).filter(
          (stu) => stu.id !== studentId
        ),
      }));
    } catch (err) {
      setSyncError(
        getErrorMessage(err, 'Failed to delete student record.')
      );
    }
  };

  const handleFillSampleAcademicMarksForBranch = async (
    department: DepartmentCode
  ) => {
    setSyncError(null);
    const current = studentsByInst[activeInstitution.id] || [];
    const updatedList = fillSampleAcademicDataForDepartment(current, department);
    setStudentsByInst((prev) => ({
      ...prev,
      [activeInstitution.id]: updatedList,
    }));

    const branchRows = updatedList.filter((s) => s.department === department);
    try {
      await Promise.all(
        branchRows.map((s) =>
          updateStudentInSupabase(s.id, {
            whatsappNo: s.whatsappNo,
            board: s.board,
            physicsMarks: s.physicsMarks,
            chemistryMarks: s.chemistryMarks,
            mathsMarks: s.mathsMarks,
            totalMarks: s.totalMarks,
            isTotalManualOverride: false,
            plusTwoPercent: s.plusTwoPercent,
            keamScore: s.keamScore,
            keamRank: s.keamRank,
            remarks: s.remarks,
            updatedAt: s.updatedAt,
          })
        )
      );
    } catch (err) {
      setSyncError(
        getErrorMessage(err, 'Failed to auto-fill sample marks.')
      );
    }
  };

  const handleClearAcademicMarksForBranch = async (
    department: DepartmentCode
  ) => {
    setSyncError(null);
    const current = studentsByInst[activeInstitution.id] || [];
    const clearedList = clearAcademicDataForDepartment(current, department);
    setStudentsByInst((prev) => ({
      ...prev,
      [activeInstitution.id]: clearedList,
    }));

    const branchRows = clearedList.filter((s) => s.department === department);
    try {
      await Promise.all(
        branchRows.map((s) =>
          updateStudentInSupabase(s.id, {
            whatsappNo: '',
            board: '',
            physicsMarks: null,
            chemistryMarks: null,
            mathsMarks: null,
            totalMarks: null,
            isTotalManualOverride: false,
            plusTwoPercent: null,
            keamScore: null,
            keamRank: null,
            remarks: '',
            updatedAt: s.updatedAt,
          })
        )
      );
    } catch (err) {
      setSyncError(
        getErrorMessage(err, 'Failed to clear branch marks.')
      );
    }
  };

  // Handlers for Internal Admin Messaging
  const handleSendMessage = async (
    senderPortal: PortalId,
    recipientPortal: PortalId | 'ALL',
    subject: string,
    body: string,
    priority: 'Normal' | 'Urgent'
  ) => {
    setSyncError(null);
    const effectiveSender = authMember?.portal || senderPortal;
    try {
      const created = await sendAdminMessageInSupabase({
        institutionId: activeInstitution.id,
        senderPortal: effectiveSender,
        recipientPortal,
        subject,
        body,
        priority,
      });
      setMessagesByInst((prev) => {
        const list = prev[activeInstitution.id] || [];
        if (list.some((m) => m.id === created.id)) return prev;
        return { ...prev, [activeInstitution.id]: [created, ...list] };
      });
    } catch (err) {
      setSyncError(getErrorMessage(err, 'Failed to send message.'));
    }
  };

  const handleMarkAllReadForPortal = async (portal: PortalId) => {
    setSyncError(null);
    const list = messagesByInst[activeInstitution.id] || [];
    setMessagesByInst((prev) => ({
      ...prev,
      [activeInstitution.id]: (prev[activeInstitution.id] || []).map((m) =>
        m.readBy.includes(portal) ? m : { ...m, readBy: [...m.readBy, portal] }
      ),
    }));
    try {
      await markMessagesReadInSupabase(portal, list);
    } catch (err) {
      setSyncError(
        getErrorMessage(err, 'Failed to mark messages as read.')
      );
    }
  };

  // Handlers for Archive & Start New Session
  const handleArchiveAndStartNewSession = async (
    archiveLabel: string,
    nextSessionYear: string,
    notes: string,
    autoDownloadBackup: boolean
  ) => {
    setSyncError(null);
    await flushPendingStudentUpdates();

    if (autoDownloadBackup && liveStudents.length > 0) {
      exportToExcelWorkbook(
        activeInstitution,
        liveStudents,
        'DASHBOARD',
        `${activeInstitution.collegeCode}_Archive_Backup_${archiveLabel}`
      );
    }

    try {
      const newArchive = await archiveAndStartNewSessionInSupabase({
        institutionId: activeInstitution.id,
        archiveLabel,
        nextSessionYear,
        archivedBy: authMember?.portal || activePortal,
        notes,
        liveStudents,
      });
      setArchivesByInst((prev) => ({
        ...prev,
        [activeInstitution.id]: [newArchive, ...(prev[activeInstitution.id] || [])],
      }));
      setStudentsByInst((prev) => ({
        ...prev,
        [activeInstitution.id]: [],
      }));
      setInstitutions((prev) =>
        prev.map((inst) =>
          inst.id === activeInstitution.id
            ? { ...inst, activeSessionYear: nextSessionYear }
            : inst
        )
      );
      setActiveArchiveViewId(null);
    } catch (err) {
      setSyncError(
        getErrorMessage(
          err,
          'Only this institution’s DASHBOARD Super Admin can archive sessions.'
        )
      );
    }
  };

  const handleRestoreDemoSampleData = async () => {
    setSyncError(null);
    await flushPendingStudentUpdates();
    try {
      const restored = await restoreDemoSampleStudentsInSupabase(
        activeInstitution.id,
        activeInstitution.activeSessionYear
      );
      setStudentsByInst((prev) => ({
        ...prev,
        [activeInstitution.id]: restored,
      }));
      setActiveArchiveViewId(null);
    } catch (err) {
      setSyncError(
        getErrorMessage(err, 'Failed to restore demo sample data.')
      );
    }
  };

  const openDrillDown = (title: string, subtitle: string, students: StudentRecord[]) => {
    setDrillDownState({
      isOpen: true,
      title,
      subtitle,
      students,
    });
  };

  return (
    <div className="relative flex min-h-screen flex-col bg-[#F8FAFC] text-[#0F172A]">
      <FloatingAmbientBackdrop />

      {/* Top Bar Contract: 3-Zone Header */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-8 border-b border-slate-200/90 bg-white/88 px-6 py-3 shadow-[0_6px_24px_-14px_rgba(15,23,42,0.16)] backdrop-blur-md">
        {/* Zone 1: Single text element wordmark (with mobile drawer trigger) */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setIsMobileSidebarOpen(!isMobileSidebarOpen)}
            aria-label="Toggle Portal Navigation Sidebar"
            className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
          >
            {isMobileSidebarOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <motion.a
            href="#top"
            whileHover={{ scale: 1.015 }}
            whileTap={{ scale: 0.985 }}
            onClick={(e) => {
              e.preventDefault();
              setActivePortal('ADMISSION');
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            AcadMetrix B.Tech Platform
          </motion.a>
        </div>

        {/* Zone 2: 4–5 concise single-line text navigation links */}
        <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-600">
          <button
            type="button"
            onClick={() => setIsChangePasswordOpen(true)}
            className="hover:text-slate-900 hover:underline transition-colors whitespace-nowrap shrink-0"
          >
            Change Password ({activePortal})
          </button>
          <button
            type="button"
            onClick={() => setIsMessagingOpen(true)}
            className="hover:text-slate-900 hover:underline transition-colors whitespace-nowrap shrink-0"
          >
            Admin Comms {unreadCountForPortal > 0 ? `(${unreadCountForPortal})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setIsArchiveModalOpen(true)}
            className="hover:text-slate-900 hover:underline transition-colors whitespace-nowrap shrink-0"
          >
            Session Archives ({currentArchives.length})
          </button>
          <button
            type="button"
            onClick={() => setIsSchemaModalOpen(true)}
            className="hover:text-slate-900 hover:underline transition-colors whitespace-nowrap shrink-0"
          >
            Supabase SQL Schema
          </button>
          {isCurrentPortalUnlocked && (
            <button
              type="button"
              onClick={handleLockCurrentPortal}
              className="text-red-600 hover:text-red-700 hover:underline transition-colors whitespace-nowrap shrink-0"
            >
              Logout {activePortal}
            </button>
          )}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setIsInstitutionModalOpen(true)}
            className="btn-3d rounded-md bg-[#1E3A8A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-900 whitespace-nowrap shrink-0"
          >
            Switch Institution ({activeInstitution.collegeCode})
          </button>
        </div>
      </header>

      {/* Main Workspace Body (Sidebar + Viewport) */}
      <div className="relative z-10 flex flex-1">
        {/* Sidebar Navigation (All 9 Admin Portals Compact & Always Visible) */}
        <aside
          className={`fixed inset-y-0 left-0 z-20 w-64 shrink-0 transform overflow-y-auto border-r border-slate-200/90 bg-white/90 pt-14 backdrop-blur-md transition-transform lg:static lg:translate-x-0 lg:pt-0 ${
            isMobileSidebarOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <div className="flex min-h-full flex-col justify-between p-3.5">
            <div className="space-y-4">
              {/* Active Institution Summary Block (3D Tilt Card) */}
              <TiltCard3D
                maxTilt={6}
                lift={3}
                className="card-3d-surface rounded-lg border border-slate-200/90 bg-gradient-to-br from-white via-slate-50 to-blue-50/60 p-3"
              >
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-mono font-semibold text-[#1E3A8A]">
                    {activeInstitution.collegeCode}
                  </span>
                  <span className="font-mono">Batch {activeInstitution.activeSessionYear}</span>
                </div>
                <div className="mt-0.5 font-display text-xs font-bold text-slate-900">
                  {activeInstitution.collegeName}
                </div>
                <div className="mt-1.5 flex items-center justify-between border-t border-slate-200/80 pt-1.5 text-[11px] text-slate-600">
                  <span>Total Synced Records</span>
                  <span className="font-mono font-bold text-slate-900 tabular-nums">
                    <AnimatedCounter value={displayedStudents.length} />
                  </span>
                </div>
              </TiltCard3D>

              {/* Group 1: Central Admission & Super Admin Dashboard Portals */}
              <div>
                <div className="mb-1.5 px-2 text-[11px] font-semibold tracking-wider text-slate-400">
                  1. Central &amp; Super Admin (2)
                </div>
                <div className="space-y-1">
                  {(['ADMISSION', 'DASHBOARD'] as const).map((portalId) => {
                    const isSelected = activePortal === portalId;
                    const isUnlocked = unlockedPortals.includes(portalId);
                    return (
                      <motion.button
                        key={portalId}
                        type="button"
                        whileHover={{ x: 2 }}
                        whileTap={{ scale: 0.985 }}
                        onClick={() => {
                          setActivePortal(portalId);
                          setIsMobileSidebarOpen(false);
                        }}
                        className={`relative flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs font-semibold transition-colors ${
                          isSelected
                            ? 'text-white'
                            : 'text-slate-700 hover:bg-slate-100/80'
                        }`}
                      >
                        {isSelected && (
                          <motion.span
                            layoutId="sidebarActivePortal"
                            transition={{ type: 'spring', stiffness: 360, damping: 30 }}
                            className="absolute inset-0 rounded-md bg-[#1E3A8A] shadow-[0_6px_14px_-4px_rgba(30,58,138,0.48)]"
                          />
                        )}
                        <span className="relative z-10 flex items-center gap-2">
                          {portalId === 'DASHBOARD' ? (
                            <LayoutDashboard className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <Table2 className="h-3.5 w-3.5 shrink-0" />
                          )}
                          <span>{portalId}</span>
                        </span>
                        <span className="relative z-10 flex items-center gap-1.5 font-mono text-[11px]">
                          {portalId === 'ADMISSION' ? (
                            <span className={isSelected ? 'text-blue-100' : 'text-slate-400'}>
                              Central Entry
                            </span>
                          ) : (
                            <span className={isSelected ? 'text-blue-100' : 'text-slate-400'}>
                              Super Admin
                            </span>
                          )}
                          {isUnlocked ? (
                            <Unlock className="h-3 w-3 text-emerald-400" />
                          ) : (
                            <Lock className="h-3 w-3 opacity-75" />
                          )}
                        </span>
                      </motion.button>
                    );
                  })}
                </div>
              </div>

              {/* Group 2: All 7 Engineering Department Admin Portals (CSE, CSDS, CSBS, CE, MECH, EC, EEE) */}
              <div>
                <div className="mb-1.5 px-2 text-[11px] font-semibold tracking-wider text-slate-400">
                  2. Department Admin Portals (7)
                </div>
                <div className="space-y-1">
                  {DEPARTMENTS.map((dept) => {
                    const isSelected = activePortal === dept.code;
                    const isUnlocked = unlockedPortals.includes(dept.code);
                    const branchList = filterStudentsByBranch(displayedStudents, dept.code);
                    const regCount = branchList.filter((s) => s.listType === 'REGULAR').length;
                    const wlCount = branchList.filter((s) => s.listType === 'WL').length;

                    return (
                      <motion.button
                        key={dept.code}
                        type="button"
                        whileHover={{ x: 2 }}
                        whileTap={{ scale: 0.985 }}
                        onClick={() => {
                          setActivePortal(dept.code);
                          setIsMobileSidebarOpen(false);
                        }}
                        className={`relative flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                          isSelected
                            ? 'font-semibold text-white'
                            : 'font-medium text-slate-700 hover:bg-slate-100/80'
                        }`}
                      >
                        {isSelected && (
                          <motion.span
                            layoutId="sidebarActivePortal"
                            transition={{ type: 'spring', stiffness: 360, damping: 30 }}
                            className="absolute inset-0 rounded-md bg-[#1E3A8A] shadow-[0_6px_14px_-4px_rgba(30,58,138,0.48)]"
                          />
                        )}
                        <div className="relative z-10 flex items-center gap-2">
                          <span className="w-11 font-mono font-bold">{dept.code}</span>
                          <span
                            className={`truncate text-[11px] ${
                              isSelected ? 'text-blue-100' : 'text-slate-500'
                            }`}
                          >
                            {dept.shortName}
                          </span>
                        </div>

                        <div className="relative z-10 flex items-center gap-1.5 font-mono text-[11px] tabular-nums">
                          <span className={isSelected ? 'text-white' : 'text-slate-600'}>
                            {regCount}+{wlCount}WL
                          </span>
                          {isUnlocked ? (
                            <Unlock className="h-3 w-3 text-emerald-400" />
                          ) : (
                            <Lock className="h-3 w-3 opacity-70" />
                          )}
                        </div>
                      </motion.button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Sidebar Bottom Actions */}
            <div className="mt-4 space-y-1.5 border-t border-slate-200 pt-3 text-xs">
              <motion.button
                type="button"
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.985 }}
                onClick={() => setIsChangePasswordOpen(true)}
                className="flex w-full items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 font-medium text-slate-700 shadow-2xs hover:bg-slate-100"
              >
                <span className="flex items-center gap-2">
                  <KeyRound className="h-3.5 w-3.5 text-[#1E3A8A]" />
                  <span>Change {activePortal} Password</span>
                </span>
              </motion.button>

              <motion.button
                type="button"
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.985 }}
                onClick={() => setIsSchemaModalOpen(true)}
                className="flex w-full items-center justify-between rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 shadow-2xs hover:bg-slate-50"
              >
                <span className="flex items-center gap-2">
                  <Database className="h-3.5 w-3.5 text-slate-500" />
                  <span>Supabase SQL &amp; RLS</span>
                </span>
              </motion.button>
            </div>
          </div>
        </aside>

        {/* Main Content Viewport */}
        <main className="min-w-0 flex-1 p-5 lg:p-7">
          {/* Always-Visible 9-Portal Quick Switcher Bar (Ensures CSE, CSDS, CSBS, CE, MECH, EC, EEE, ADMISSION, and DASHBOARD are visible on every screen size) */}
          <div className="card-3d-surface mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200/90 bg-white/92 px-4 py-2.5 backdrop-blur-sm">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1.5 text-xs font-semibold text-slate-500">
                9 Admin Portals:
              </span>
              {ALL_PORTALS.map((portal) => {
                const isSelected = activePortal === portal.id;
                const isUnlocked = unlockedPortals.includes(portal.id);
                return (
                  <motion.button
                    key={portal.id}
                    type="button"
                    whileHover={{ y: -2 }}
                    whileTap={{ y: 1, scale: 0.97 }}
                    onClick={() => setActivePortal(portal.id)}
                    className={`relative flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      isSelected
                        ? 'border-[#1E3A8A] text-white shadow-[0_6px_14px_-4px_rgba(30,58,138,0.45)]'
                        : 'border-slate-200 bg-slate-50 text-slate-700 shadow-[0_2px_0_0_rgba(203,213,225,0.65)] hover:border-slate-300 hover:bg-white'
                    }`}
                  >
                    {isSelected && (
                      <motion.span
                        layoutId="quickPortalPill"
                        transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                        className="absolute inset-0 rounded-[5px] bg-[#1E3A8A]"
                      />
                    )}
                    <span className="relative z-10">{portal.label}</span>
                    {isUnlocked ? (
                      <Unlock
                        className={`relative z-10 h-3 w-3 ${
                          isSelected ? 'text-emerald-300' : 'text-emerald-600'
                        }`}
                      />
                    ) : (
                      <Lock
                        className={`relative z-10 h-3 w-3 ${
                          isSelected ? 'text-blue-200' : 'text-slate-400'
                        }`}
                      />
                    )}
                  </motion.button>
                );
              })}
            </div>

            {isCurrentPortalUnlocked && (
              <motion.button
                type="button"
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.97 }}
                onClick={handleLockCurrentPortal}
                className="flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100 whitespace-nowrap shrink-0"
              >
                <LogOut className="h-3 w-3" />
                <span>Lock / Logout {activePortal}</span>
              </motion.button>
            )}
          </div>

          {/* Read-Only Archive Viewing Banner */}
          {activeArchiveSession && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              className="card-3d-surface mb-6 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-amber-300 bg-amber-50 px-5 py-3 text-xs text-amber-950"
            >
              <div className="flex items-center gap-2">
                <Archive className="h-4 w-4 text-amber-800" />
                <span>
                  <strong>Read-Only Historical Archive Mode:</strong> Viewing archived batch{' '}
                  <strong className="font-mono">{activeArchiveSession.sessionYear}</strong> (
                  {activeArchiveSession.students.length} records · {activeArchiveSession.notes})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveArchiveViewId(null)}
                className="flex items-center gap-1.5 rounded bg-amber-900 px-3 py-1.5 font-semibold text-white hover:bg-amber-950"
              >
                <EyeOff className="h-3.5 w-3.5" />
                <span>Exit Archive &amp; Return to Active {activeInstitution.activeSessionYear}</span>
              </button>
            </motion.div>
          )}

          {/* Supabase Sync Error Banner (if RLS or network rejects an operation) */}
          {syncError && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
              <span>{syncError}</span>
              <button
                type="button"
                onClick={() => setSyncError(null)}
                className="rounded px-2 py-0.5 text-red-600 hover:bg-red-100"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Check if active portal is locked — requires respective Admin login */}
          <PortalTransition3D
            transitionKey={`${activeInstitution.id}-${activePortal}-${isCurrentPortalUnlocked}`}
          >
            {isBooting ? (
              <div className="mx-auto my-12 max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center text-xs font-medium text-slate-600 shadow-sm">
                Connecting to Supabase (`B.Tech Admission`)...
              </div>
            ) : !isCurrentPortalUnlocked ? (
              <PortalUnlockGate
                portalId={activePortal}
                credential={activeInstitution.credentials[activePortal]}
                collegeName={activeInstitution.collegeName}
                hasInstitutions={hasInstitutions}
                onUnlockSuccess={handleUnlockPortal}
                onUnlockAllForDemo={handleUnlockAllForDemo}
              />
            ) : activePortal === 'DASHBOARD' ? (
              <SuperAdminDashboardView
                institution={activeInstitution}
                students={displayedStudents}
                unreadMessageCount={unreadCountForPortal}
                onDrillDown={openDrillDown}
                onNavigateToPortal={(p) => setActivePortal(p)}
                onOpenMessaging={() => setIsMessagingOpen(true)}
                onOpenArchiveModal={() => setIsArchiveModalOpen(true)}
                onOpenSchemaModal={() => setIsSchemaModalOpen(true)}
              />
            ) : activePortal === 'ADMISSION' ? (
              <AdmissionPortalView
                institution={activeInstitution}
                students={displayedStudents}
                isReadOnlyArchive={Boolean(activeArchiveSession)}
                onAddStudent={handleAddStudent}
                onUpdateStudentField={handleUpdateStudentField}
                onDeleteStudent={handleDeleteStudent}
                onNavigateToPortal={(p) => setActivePortal(p)}
              />
            ) : (
              <DepartmentPortalView
                department={activePortal as DepartmentCode}
                institution={activeInstitution}
                allStudents={displayedStudents}
                isReadOnlyArchive={Boolean(activeArchiveSession)}
                onUpdateStudentField={handleUpdateStudentField}
                onFillSampleAcademicMarksForBranch={handleFillSampleAcademicMarksForBranch}
                onClearAcademicMarksForBranch={handleClearAcademicMarksForBranch}
                onDrillDownCategory={(_cat, list, label) =>
                  openDrillDown(
                    label,
                    `${activeInstitution.collegeName} (${activeInstitution.activeSessionYear})`,
                    list
                  )
                }
              />
            )}
          </PortalTransition3D>

          {/* Footer with Explicit Sync Status */}
          <footer className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-5 text-xs text-slate-500">
            <div className="flex flex-wrap items-center gap-2">
              <span>AcadMetrix Multi-Institution B.Tech Admission &amp; Analytics Platform</span>
              <span>·</span>
              {supabaseStatus === 'connected' ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  Supabase Connected &amp; Institution-Level RLS Active
                </span>
              ) : supabaseStatus === 'connecting' ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 font-medium text-[#1E3A8A]">
                  Connecting to Supabase...
                </span>
              ) : supabaseStatus === 'error' ? (
                <button
                  type="button"
                  onClick={() => setIsSchemaModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 font-medium text-red-700 hover:bg-red-100"
                >
                  Supabase Setup Needed (Click to View SQL &amp; Status)
                </button>
              ) : (
                <span>
                  LocalStorage Mode (Add <code className="font-mono">VITE_SUPABASE_ANON_KEY</code>{' '}
                  in <code className="font-mono">.env.local</code> for Supabase)
                </span>
              )}
            </div>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setIsSchemaModalOpen(true)}
                className="font-medium text-[#1E3A8A] hover:underline"
              >
                View Complete Supabase SQL Schema
              </button>
              <button
                type="button"
                onClick={() => setIsArchiveModalOpen(true)}
                className="font-medium text-slate-700 hover:underline"
              >
                Manage Session Archives
              </button>
            </div>
          </footer>
        </main>
      </div>

      {/* Modals & Drawers */}
      <InstitutionSetupModal
        isOpen={isInstitutionModalOpen}
        onClose={() => setIsInstitutionModalOpen(false)}
        institutions={institutions}
        activeInstitutionId={activeInstitution.id}
        onSelectInstitution={handleSelectInstitution}
        onCreateInstitution={handleCreateInstitution}
      />

      <ChangePasswordModal
        isOpen={isChangePasswordOpen}
        onClose={() => setIsChangePasswordOpen(false)}
        portalId={activePortal}
        credential={activeInstitution.credentials[activePortal]}
        collegeName={activeInstitution.collegeName}
        onUpdatePassword={handleUpdatePassword}
      />

      <DrillDownModal
        isOpen={drillDownState.isOpen}
        onClose={() => setDrillDownState((prev) => ({ ...prev, isOpen: false }))}
        title={drillDownState.title}
        subtitle={drillDownState.subtitle}
        students={drillDownState.students}
      />

      <MessagingDrawer
        isOpen={isMessagingOpen}
        onClose={() => setIsMessagingOpen(false)}
        activePortal={activePortal}
        collegeName={activeInstitution.collegeName}
        messages={currentMessages}
        onSendMessage={handleSendMessage}
        onMarkAllReadForPortal={handleMarkAllReadForPortal}
      />

      <ArchiveSessionModal
        isOpen={isArchiveModalOpen}
        onClose={() => setIsArchiveModalOpen(false)}
        institution={activeInstitution}
        currentStudents={liveStudents}
        archives={currentArchives}
        activeArchiveViewId={activeArchiveViewId}
        onArchiveAndStartNewSession={handleArchiveAndStartNewSession}
        onSelectArchiveToView={setActiveArchiveViewId}
        onRestoreDemoSampleData={handleRestoreDemoSampleData}
      />

      <SupabaseSchemaModal
        isOpen={isSchemaModalOpen}
        onClose={() => setIsSchemaModalOpen(false)}
        supabaseStatus={supabaseStatus}
        supabaseError={supabaseError}
      />
    </div>
  );
}
