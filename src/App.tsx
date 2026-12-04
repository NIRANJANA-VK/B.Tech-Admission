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
  INITIAL_INSTITUTIONS,
  clearAcademicDataForDepartment,
  fillSampleAcademicDataForDepartment,
  generateInitialArchives,
  generateInitialMessages,
  generateSeedStudentsForInstitution,
} from './data/seedData';
import { filterStudentsByBranch } from './utils/analytics';
import { exportToExcelWorkbook } from './utils/exportUtils';
import { InstitutionSetupModal } from './components/InstitutionSetupModal';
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
import { loadFromStorage, saveToStorage } from './utils/storage';
import { isSupabaseConfigured } from './lib/supabase';
import {
  loadWorkspaceFromSupabase,
  subscribeToInstitutionRealtime,
  syncArchiveAndStartNewSession,
  syncCreateInstitution,
  syncDeleteStudent,
  syncMarkMessagesRead,
  syncSendMessage,
  syncUpdatePortalPassword,
  syncUpsertStudent,
  syncUpsertStudents,
} from './services/supabaseSync';

export type SupabaseConnectionStatus = 'unconfigured' | 'connecting' | 'connected' | 'error';

export default function App() {
  // Multi-Institution Workspaces (persisted in localStorage)
  const [institutions, setInstitutions] = useState<InstitutionWorkspace[]>(() =>
    loadFromStorage('institutions', INITIAL_INSTITUTIONS)
  );
  const [activeInstitutionId, setActiveInstitutionId] = useState<string>(() =>
    loadFromStorage('activeInstitutionId', INITIAL_INSTITUTIONS[0].id)
  );

  // Student Records scoped by institutionId (persisted in localStorage)
  const [studentsByInst, setStudentsByInst] = useState<Record<string, StudentRecord[]>>(() =>
    loadFromStorage('studentsByInst', {
      [INITIAL_INSTITUTIONS[0].id]: generateSeedStudentsForInstitution(
        INITIAL_INSTITUTIONS[0].id,
        INITIAL_INSTITUTIONS[0].activeSessionYear,
        true
      ),
      [INITIAL_INSTITUTIONS[1].id]: generateSeedStudentsForInstitution(
        INITIAL_INSTITUTIONS[1].id,
        INITIAL_INSTITUTIONS[1].activeSessionYear,
        true
      ),
    })
  );

  // Realtime Admin Messages scoped by institutionId (persisted in localStorage)
  const [messagesByInst, setMessagesByInst] = useState<Record<string, AdminMessage[]>>(() =>
    loadFromStorage('messagesByInst', {
      [INITIAL_INSTITUTIONS[0].id]: generateInitialMessages(INITIAL_INSTITUTIONS[0].id),
      [INITIAL_INSTITUTIONS[1].id]: generateInitialMessages(INITIAL_INSTITUTIONS[1].id),
    })
  );

  // Archived Academic Sessions scoped by institutionId (persisted in localStorage)
  const [archivesByInst, setArchivesByInst] = useState<Record<string, ArchivedSession[]>>(() =>
    loadFromStorage('archivesByInst', {
      [INITIAL_INSTITUTIONS[0].id]: generateInitialArchives(INITIAL_INSTITUTIONS[0].id),
      [INITIAL_INSTITUTIONS[1].id]: generateInitialArchives(INITIAL_INSTITUTIONS[1].id),
    })
  );

  // Currently selected Admin Portal (one of 9 portals: ADMISSION, CSE, CSDS, CSBS, CE, MECH, EC, EEE, DASHBOARD)
  const [activePortal, setActivePortal] = useState<PortalId>('ADMISSION');

  // Portal Lock/Unlock State per institution (persisted in localStorage)
  const [unlockedPortalsByInst, setUnlockedPortalsByInst] = useState<
    Record<string, PortalId[]>
  >(() =>
    loadFromStorage('unlockedPortalsByInst', {
      [INITIAL_INSTITUTIONS[0].id]: ['ADMISSION'],
      [INITIAL_INSTITUTIONS[1].id]: ['ADMISSION'],
    })
  );

  useEffect(() => {
    saveToStorage('institutions', institutions);
  }, [institutions]);

  useEffect(() => {
    saveToStorage('activeInstitutionId', activeInstitutionId);
  }, [activeInstitutionId]);

  useEffect(() => {
    saveToStorage('studentsByInst', studentsByInst);
  }, [studentsByInst]);

  useEffect(() => {
    saveToStorage('messagesByInst', messagesByInst);
  }, [messagesByInst]);

  useEffect(() => {
    saveToStorage('archivesByInst', archivesByInst);
  }, [archivesByInst]);

  useEffect(() => {
    saveToStorage('unlockedPortalsByInst', unlockedPortalsByInst);
  }, [unlockedPortalsByInst]);

  // Supabase connection state & live hydration + realtime subscriptions
  const [supabaseStatus, setSupabaseStatus] = useState<SupabaseConnectionStatus>(
    isSupabaseConfigured ? 'connecting' : 'unconfigured'
  );
  const [supabaseError, setSupabaseError] = useState<string>('');
  const studentSyncTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const runSupabaseSync = (fn: () => Promise<void>) => {
    if (!isSupabaseConfigured) return;
    fn().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Supabase sync failed';
      setSupabaseStatus('error');
      setSupabaseError(msg);
    });
  };

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setSupabaseStatus('unconfigured');
      return;
    }

    let cancelled = false;
    setSupabaseStatus('connecting');
    setSupabaseError('');

    loadWorkspaceFromSupabase()
      .then((loaded) => {
        if (cancelled) return;
        setInstitutions(loaded.institutions);
        setStudentsByInst(loaded.studentsByInst);
        setMessagesByInst(loaded.messagesByInst);
        setArchivesByInst(loaded.archivesByInst);
        setActiveInstitutionId((prev) =>
          loaded.institutions.some((i) => i.id === prev)
            ? prev
            : loaded.institutions[0]?.id || prev
        );
        setSupabaseStatus('connected');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to query Supabase tables. Run the SQL schema first.';
        setSupabaseStatus('error');
        setSupabaseError(msg);
      });

    return () => {
      cancelled = true;
    };
  }, []);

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

  const activeInstitution = useMemo(
    () =>
      institutions.find((inst) => inst.id === activeInstitutionId) || institutions[0],
    [institutions, activeInstitutionId]
  );

  // Subscribe to Supabase Realtime updates for the active institution
  useEffect(() => {
    if (!isSupabaseConfigured || supabaseStatus !== 'connected') return;

    return subscribeToInstitutionRealtime(activeInstitution.id, {
      onStudentUpsert: (incoming) => {
        setStudentsByInst((prev) => {
          const list = prev[activeInstitution.id] || [];
          const exists = list.some((s) => s.id === incoming.id);
          return {
            ...prev,
            [activeInstitution.id]: exists
              ? list.map((s) => (s.id === incoming.id ? incoming : s))
              : [incoming, ...list],
          };
        });
      },
      onStudentDelete: (deletedId) => {
        setStudentsByInst((prev) => ({
          ...prev,
          [activeInstitution.id]: (prev[activeInstitution.id] || []).filter(
            (s) => s.id !== deletedId
          ),
        }));
      },
      onMessageUpsert: (incomingMsg) => {
        setMessagesByInst((prev) => {
          const list = prev[activeInstitution.id] || [];
          const exists = list.some((m) => m.id === incomingMsg.id);
          return {
            ...prev,
            [activeInstitution.id]: exists
              ? list.map((m) => (m.id === incomingMsg.id ? incomingMsg : m))
              : [incomingMsg, ...list],
          };
        });
      },
    });
  }, [activeInstitution.id, supabaseStatus]);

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

  // Handlers for Multi-Institution Management
  const handleSelectInstitution = (institutionId: string) => {
    setActiveInstitutionId(institutionId);
    setActiveArchiveViewId(null);
  };

  const handleCreateInstitution = (
    newInst: InstitutionWorkspace,
    populateSampleData: boolean
  ) => {
    const initialStudents = populateSampleData
      ? generateSeedStudentsForInstitution(newInst.id, newInst.activeSessionYear, true)
      : [];
    const initialMessages = generateInitialMessages(newInst.id);

    setInstitutions((prev) => [...prev, newInst]);
    setStudentsByInst((prev) => ({
      ...prev,
      [newInst.id]: initialStudents,
    }));
    setMessagesByInst((prev) => ({
      ...prev,
      [newInst.id]: initialMessages,
    }));
    setArchivesByInst((prev) => ({
      ...prev,
      [newInst.id]: [],
    }));
    setUnlockedPortalsByInst((prev) => ({
      ...prev,
      [newInst.id]: ['ADMISSION'],
    }));
    setActiveInstitutionId(newInst.id);
    setActiveArchiveViewId(null);

    runSupabaseSync(() => syncCreateInstitution(newInst, initialStudents, initialMessages));
  };

  // Handlers for Portal Authentication & Password Management
  const handleUpdatePassword = (portalId: PortalId, newPasswordHash: string) => {
    const lastChangedAt = new Date().toISOString();
    setInstitutions((prev) =>
      prev.map((inst) => {
        if (inst.id !== activeInstitution.id) return inst;
        return {
          ...inst,
          credentials: {
            ...inst.credentials,
            [portalId]: {
              ...inst.credentials[portalId],
              passwordHash: newPasswordHash,
              lastChangedAt,
            },
          },
        };
      })
    );

    runSupabaseSync(() =>
      syncUpdatePortalPassword(activeInstitution.id, portalId, newPasswordHash, lastChangedAt)
    );
  };

  const handleUnlockPortal = (portalId: PortalId) => {
    setUnlockedPortalsByInst((prev) => {
      const current = prev[activeInstitution.id] || [];
      if (current.includes(portalId)) return prev;
      return {
        ...prev,
        [activeInstitution.id]: [...current, portalId],
      };
    });
  };

  const handleLockCurrentPortal = () => {
    setUnlockedPortalsByInst((prev) => {
      const current = prev[activeInstitution.id] || [];
      return {
        ...prev,
        [activeInstitution.id]: current.filter((id) => id !== activePortal),
      };
    });
  };

  const handleUnlockAllForDemo = () => {
    setUnlockedPortalsByInst((prev) => ({
      ...prev,
      [activeInstitution.id]: ALL_PORTALS.map((p) => p.id),
    }));
  };

  // Handlers for Real-Time Synced Student Records (ADMISSION -> 7 Departments)
  // CRITICAL: Only Sl. No, Name of Student, Phone Number, and Category (Merit/Management/NRI + Regular/WL)
  // are auto-filled from ADMISSION. All other department columns remain VACANT (null / '') until entered by that Department's Admin!
  const handleAddStudent = (
    department: DepartmentCode,
    listType: ListType,
    name: string,
    phone: string,
    category: AdmissionCategory
  ) => {
    const newRecord: StudentRecord = {
      id: `${activeInstitution.id}-stu-${Date.now()}`,
      institutionId: activeInstitution.id,
      sessionYear: activeInstitution.activeSessionYear,
      department,
      listType,
      name,
      phone,
      category,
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
      updatedAt: new Date().toISOString(),
    };

    setStudentsByInst((prev) => ({
      ...prev,
      [activeInstitution.id]: [newRecord, ...(prev[activeInstitution.id] || [])],
    }));

    runSupabaseSync(() => syncUpsertStudent(newRecord));
  };

  const handleUpdateStudentField = (
    studentId: string,
    updates: Partial<StudentRecord>
  ) => {
    let updatedRecord: StudentRecord | null = null;
    setStudentsByInst((prev) => {
      const nextList = (prev[activeInstitution.id] || []).map((stu) => {
        if (stu.id !== studentId) return stu;
        updatedRecord = { ...stu, ...updates };
        return updatedRecord;
      });
      return {
        ...prev,
        [activeInstitution.id]: nextList,
      };
    });

    if (isSupabaseConfigured) {
      const existingTimer = studentSyncTimersRef.current.get(studentId);
      if (existingTimer) clearTimeout(existingTimer);
      const timer = setTimeout(() => {
        studentSyncTimersRef.current.delete(studentId);
        if (updatedRecord) {
          runSupabaseSync(() => syncUpsertStudent(updatedRecord!));
        }
      }, 350);
      studentSyncTimersRef.current.set(studentId, timer);
    }
  };

  const handleDeleteStudent = (studentId: string) => {
    const existingTimer = studentSyncTimersRef.current.get(studentId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      studentSyncTimersRef.current.delete(studentId);
    }

    setStudentsByInst((prev) => ({
      ...prev,
      [activeInstitution.id]: (prev[activeInstitution.id] || []).filter(
        (stu) => stu.id !== studentId
      ),
    }));

    runSupabaseSync(() => syncDeleteStudent(studentId));
  };

  const handleFillSampleAcademicMarksForBranch = (department: DepartmentCode) => {
    let updatedBranchRecords: StudentRecord[] = [];
    setStudentsByInst((prev) => {
      const nextAll = fillSampleAcademicDataForDepartment(
        prev[activeInstitution.id] || [],
        department
      );
      updatedBranchRecords = nextAll.filter((s) => s.department === department);
      return {
        ...prev,
        [activeInstitution.id]: nextAll,
      };
    });
    runSupabaseSync(() => syncUpsertStudents(updatedBranchRecords));
  };

  const handleClearAcademicMarksForBranch = (department: DepartmentCode) => {
    let updatedBranchRecords: StudentRecord[] = [];
    setStudentsByInst((prev) => {
      const nextAll = clearAcademicDataForDepartment(
        prev[activeInstitution.id] || [],
        department
      );
      updatedBranchRecords = nextAll.filter((s) => s.department === department);
      return {
        ...prev,
        [activeInstitution.id]: nextAll,
      };
    });
    runSupabaseSync(() => syncUpsertStudents(updatedBranchRecords));
  };

  // Handlers for Internal Admin Messaging
  const handleSendMessage = (
    senderPortal: PortalId,
    recipientPortal: PortalId | 'ALL',
    subject: string,
    body: string,
    priority: 'Normal' | 'Urgent'
  ) => {
    const newMsg: AdminMessage = {
      id: `${activeInstitution.id}-msg-${Date.now()}`,
      institutionId: activeInstitution.id,
      senderPortal,
      recipientPortal,
      subject,
      body,
      priority,
      createdAt: new Date().toISOString(),
      readBy: [senderPortal],
    };

    setMessagesByInst((prev) => ({
      ...prev,
      [activeInstitution.id]: [newMsg, ...(prev[activeInstitution.id] || [])],
    }));

    runSupabaseSync(() => syncSendMessage(newMsg));
  };

  const handleMarkAllReadForPortal = (portal: PortalId) => {
    let changedMessages: AdminMessage[] = [];
    setMessagesByInst((prev) => {
      const nextList = (prev[activeInstitution.id] || []).map((m) => {
        if (m.readBy.includes(portal)) return m;
        const updated = { ...m, readBy: [...m.readBy, portal] };
        changedMessages.push(updated);
        return updated;
      });
      return {
        ...prev,
        [activeInstitution.id]: nextList,
      };
    });

    if (changedMessages.length > 0) {
      runSupabaseSync(() => syncMarkMessagesRead(changedMessages));
    }
  };

  // Handlers for Archive & Start New Session
  const handleArchiveAndStartNewSession = (
    archiveLabel: string,
    nextSessionYear: string,
    notes: string,
    autoDownloadBackup: boolean
  ) => {
    if (autoDownloadBackup && liveStudents.length > 0) {
      exportToExcelWorkbook(
        activeInstitution,
        liveStudents,
        'DASHBOARD',
        `${activeInstitution.collegeCode}_Archive_Backup_${archiveLabel}`
      );
    }

    const newArchive: ArchivedSession = {
      id: `${activeInstitution.id}-arch-${Date.now()}`,
      institutionId: activeInstitution.id,
      sessionYear: archiveLabel,
      archivedAt: new Date().toISOString(),
      archivedBy: activePortal,
      notes,
      students: liveStudents,
    };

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

    runSupabaseSync(() =>
      syncArchiveAndStartNewSession(newArchive, activeInstitution.id, nextSessionYear)
    );
  };

  const handleRestoreDemoSampleData = () => {
    const restored = generateSeedStudentsForInstitution(
      activeInstitution.id,
      activeInstitution.activeSessionYear,
      true
    );
    setStudentsByInst((prev) => ({
      ...prev,
      [activeInstitution.id]: restored,
    }));
    setActiveArchiveViewId(null);

    runSupabaseSync(() => syncUpsertStudents(restored));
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

          {/* Check if active portal is locked — requires respective Admin login */}
          <PortalTransition3D
            transitionKey={`${activeInstitution.id}-${activePortal}-${isCurrentPortalUnlocked}`}
          >
            {!isCurrentPortalUnlocked ? (
              <PortalUnlockGate
                portalId={activePortal}
                credential={activeInstitution.credentials[activePortal]}
                collegeName={activeInstitution.collegeName}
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
                  Supabase Connected &amp; Realtime Sync Active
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
