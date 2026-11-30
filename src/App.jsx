import { useState, useRef, useEffect, useMemo } from 'preact/hooks';
import { DEFAULT_SCHEDULE, GIT_SCHEDULE, DEFAULT_THEME } from './constants';
import { mergeThemeWithDefaults } from './utils/themeUtils';
import { ensureFontsLoaded } from './utils/fontLoader.js';
import { HeaderBar } from './components/HeaderBar';
import { LeftRail } from './components/LeftRail';
import { MobileBottomNav } from './components/MobileBottomNav';
import { LivePreview } from './components/LivePreview';
import { SchedulePage } from './components/SchedulePage';
import { ThemePanel } from './components/ThemePanel';
import { ExportModal } from './components/ExportModal';
import { SavedExportsModal } from './components/SavedExportsModal';
import { SetupModal } from './components/SetupModal';
import { ImportModal } from './components/ImportModal';
import { ProjectsModal } from './components/ProjectsModal';
import { SessionEditor } from './components/SessionEditor';
import { EmptyState } from './components/EmptyState';
import { ToastContainer } from './components/Toast';
import { HelpDrawer } from './components/HelpDrawer';
import { TourGuide } from './components/TourGuide';
import { AuroraBackground } from './components/AuroraBackground';
import { CommandBar } from './components/CommandBar';
import { validate } from './utils/validatorEngine';
import { getWeekCalendarDates } from './utils/dataUtils';
import { applyTextFix, applyTextFixes } from './utils/textReview';
import { applyQuickEditToSchedule, applyQuickEditToTheme, quickEditLabel } from './utils/quickEdit';
import { needsSectionMigration, migrateSectionModel } from './utils/sectionUtils';
import {
  getProjects,
  getActiveProjectId,
  setActiveProjectId,
  getActiveProject,
  saveProject,
  createProject,
  duplicateProject,
  renameProject,
  deleteProject
} from './utils/projectsManager';
import prompt1Text from './content/prompt-1-format.txt?raw';
import prompt2Text from './content/prompt-2-json.txt?raw';
import {
  exportSectionPdf,
  triggerPrintMode,
  renderElementToPng,
  renderElementToImage,
  dataUrlToBlob,
  parsePageRange,
  createPdfFromImages,
  exportBatchToZip,
  buildFilename,
  buildProjectFilename,
  buildProjectFileData,
  downloadDataUrl,
  downloadBlob
} from './utils/exportPdf';
import { exportCanvaPptx } from './utils/exportCanvaPptx';
import {
  describeScope,
  buildSavedExportRecord,
  reconstructSchedule,
  saveSavedExport,
  listSavedExports,
  getSavedExport,
  deleteSavedExport,
  sharedProjectTooLarge
} from './utils/savedExports';
import {
  loadFirebaseConfig,
  saveFirebaseConfigLocal,
  clearFirebaseConfigLocal,
  parseFirebaseConfig,
  createSharedExport,
  getSharedExport,
  updateSharedExport,
  buildShareUrl,
  parseSharedHash
} from './utils/firebaseShare';

export function App() {
  // Mobile breakpoint detector (< 768px)
  const [isMobile, setIsMobile] = useState(() => (typeof window !== 'undefined' ? window.innerWidth < 768 : false));
  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Ensure self-hosted Canva design fonts are loaded
  useEffect(() => {
    ensureFontsLoaded();
  }, []);

  // Projects Library State
  const [projects, setProjects] = useState(() => getProjects());
  const [activeProjectId, setActiveProjId] = useState(() => getActiveProjectId());
  const [isProjectsOpen, setIsProjectsOpen] = useState(false);
  const [isCommandBarOpen, setIsCommandBarOpen] = useState(false);

  // Global Ctrl+K / Cmd+K Command Palette listener
  useEffect(() => {
    const handleGlobalKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandBarOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  // Undo / Redo history stack per project
  const projectUndoStacks = useRef(new Map());

  // Project schedule initialized from active project
  const [schedule, setSchedule] = useState(() => {
    try {
      const active = getActiveProject();
      if (active?.schedule) {
        if (needsSectionMigration(active.schedule)) {
          return migrateSectionModel(active.schedule);
        }
        return active.schedule;
      }
    } catch (e) {
      console.warn('Failed to load active schedule:', e);
    }
    return DEFAULT_SCHEDULE;
  });

  // Backup for one-step undo of imported project
  const [previousScheduleBackup, setPreviousScheduleBackup] = useState(null);

  // Active theme initialized from active project
  const [theme, setTheme] = useState(() => {
    try {
      const active = getActiveProject();
      if (active?.theme) {
        return mergeThemeWithDefaults(active.theme);
      }
    } catch (e) {
      console.warn('Failed to load active theme:', e);
    }
    return DEFAULT_THEME;
  });

  // Undo / Redo history stack (at least 20 steps, keeps up to 50)
  const historyRef = useRef([theme]);
  const historyIndexRef = useRef(0);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  const updateCanUndoRedo = () => {
    setCanUndo(historyIndexRef.current > 0);
    setCanRedo(historyIndexRef.current < historyRef.current.length - 1);
  };

  const [selectedSectionId, setSelectedSectionId] = useState(() => schedule?.sections?.[0]?.id || '1');
  const [selectedWeekNum, setSelectedWeekNum] = useState(1);
  const [zoom, setZoom] = useState(0.5);

  // Step navigation (Desktop/Tablet: left rail steps 1-3)
  const [activeStep, setActiveStep] = useState(null); // 'data' | 'style' | 'export' | null
  // Mobile bottom tab: 'preview' | 'data' | 'style' | 'export'
  const [mobileTab, setMobileTab] = useState('preview');
  // Home / Overview landing page toggle (Phase 9: URL hash #/ for Home, #/app for Editor)
  const [isHomeView, setIsHomeView] = useState(() => {
    if (typeof window === 'undefined') return true;
    return window.location.hash !== '#/app';
  });

  useEffect(() => {
    if (typeof window !== 'undefined') {
      if (!window.location.hash || window.location.hash === '#') {
        window.location.hash = '#/';
      }
      const handleHashChange = () => {
        setIsHomeView(window.location.hash !== '#/app');
      };
      window.addEventListener('hashchange', handleHashChange);
      return () => window.removeEventListener('hashchange', handleHashChange);
    }
  }, []);

  // Modals & Panels state
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [isSetupOpen, setIsSetupOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [helpLang, setHelpLang] = useState('en');
  const [helpInitialTopic, setHelpInitialTopic] = useState(null);
  const [isTourOpen, setIsTourOpen] = useState(() => {
    try {
      if (typeof navigator !== 'undefined' && navigator.webdriver) {
        return false;
      }
      return !localStorage.getItem('medscope_tour_dismissed');
    } catch (e) {
      return false;
    }
  });

  const [highlightedSessionIndex, setHighlightedSessionIndex] = useState(null);
  const [isExporting, setIsExporting] = useState(false);
  // Floating quick-edit mode: the FAB in the preview toggles it, Alt+Q too.
  // While on, clicking any data-backed text on the page edits it inline.
  const [quickEdit, setQuickEdit] = useState(false);
  const [exportNotice, setExportNotice] = useState('');
  const [exportProgress, setExportProgress] = useState({ percent: 0, status: '' });
  const [pendingProjectFile, setPendingProjectFile] = useState(null);

  // Saved exports library (IndexedDB) + public sharing state
  const [isSavedExportsOpen, setIsSavedExportsOpen] = useState(false);
  const [savedExports, setSavedExports] = useState([]);
  const [savedExportsLoading, setSavedExportsLoading] = useState(false);
  const [firebaseConfigured, setFirebaseConfigured] = useState(false);
  // Active public-editing session: { id, name, projectId } — edits to the
  // active project sync back to the shared Firestore document.
  const [sharedSession, setSharedSession] = useState(null);
  const sharedSyncRef = useRef({ timer: null, lastHash: '' });
  const loadedSharedIdRef = useRef(null);
  const [offscreenParams, setOffscreenParams] = useState(null);
  const [selectedPreset, setSelectedPreset] = useState('GIT');

  // Toasts
  const [toasts, setToasts] = useState([]);
  const addToast = (toast) => {
    const id = Date.now() + Math.random().toString(36).substring(2, 6);
    setToasts(prev => [...prev, { id, ...toast }]);
  };
  const removeToast = (id) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  };

  // Persisted ignored warning signatures
  const [ignoredSignatures, setIgnoredSignatures] = useState(() => {
    try {
      const saved = localStorage.getItem('medscope_ignored_validation_issues');
      if (saved) return new Set(JSON.parse(saved));
    } catch (e) {}
    return new Set();
  });

  // Live validator engine evaluation
  const validationIssues = useMemo(() => {
    return validate(schedule, { ignoredSignatures });
  }, [schedule, ignoredSignatures]);

  const validationErrorsCount = validationIssues.filter(i => i.severity === 'error').length;
  const validationWarningsCount = validationIssues.filter(i => i.severity === 'warning').length;

  const handleToggleIgnoreWarning = (signature) => {
    setIgnoredSignatures(prev => {
      const next = new Set(prev);
      if (next.has(signature)) {
        next.delete(signature);
      } else {
        next.add(signature);
      }
      try {
        localStorage.setItem('medscope_ignored_validation_issues', JSON.stringify(Array.from(next)));
      } catch (e) {}
      return next;
    });
  };

  const handleApplyAutoFix = (fix) => {
    if (!fix || fix.type !== 'format_place') return;
    setSchedule(prev => {
      const next = JSON.parse(JSON.stringify(prev));
      const targetWeek = next.weeks.find(w => w.n === fix.week);
      if (targetWeek && targetWeek.sessions?.[fix.sessionIndex]) {
        targetWeek.sessions[fix.sessionIndex].place = fix.fixedValue;
      }
      return next;
    });
    addToast({
      type: 'success',
      title: 'Auto-Fix Applied',
      message: `Place formatted to "${fix.fixedValue}"`
    });
  };

  // One-step undo for Anti-Ahmed Hussein OCD review fixes. The theme undo
  // stack does not cover schedule edits, so review fixes keep a single
  // snapshot backup — the same pattern as the import undo below.
  const [reviewUndoBackup, setReviewUndoBackup] = useState(null);

  const handleApplyTextReviewFix = (fix) => {
    if (!fix) return;
    setReviewUndoBackup(schedule);
    setSchedule(prev => applyTextFix(prev, fix));
    addToast({
      type: 'success',
      title: 'Fix Applied',
      message: 'Review suggestion applied. Use "Undo last fix" in the Export modal to revert it.'
    });
  };

  const handleApplyAllTextReviewFixes = (fixes) => {
    if (!fixes || fixes.length === 0) return;
    setReviewUndoBackup(schedule);
    setSchedule(prev => applyTextFixes(prev, fixes));
    addToast({
      type: 'success',
      title: 'Safe Fixes Applied',
      message: `Applied ${fixes.length} safe fix${fixes.length === 1 ? '' : 'es'}. Use "Undo last fix" in the Export modal to revert.`
    });
  };

  const handleUndoTextReviewFix = () => {
    if (!reviewUndoBackup) return;
    setSchedule(reviewUndoBackup);
    setReviewUndoBackup(null);
    addToast({
      type: 'info',
      title: 'Undo Applied',
      message: 'Reverted the last review fix.'
    });
  };

  const handleJumpToIssue = (issue) => {
    if (isMobile) {
      setMobileTab('data');
    } else {
      setActiveStep('data');
    }
    if (issue.location?.week) setSelectedWeekNum(issue.location.week);
    if (issue.location?.sectionId) setSelectedSectionId(issue.location.sectionId);
    if (issue.location?.sessionIndex !== undefined) {
      setHighlightedSessionIndex(issue.location.sessionIndex);
      setTimeout(() => setHighlightedSessionIndex(null), 5000);
    }
  };

  const pageElementRef = useRef(null);
  const offscreenElementRef = useRef(null);

  // Persist schedule changes in localStorage and active project
  useEffect(() => {
    try {
      localStorage.setItem('medscope_schedule_data', JSON.stringify(schedule));
      const cur = getActiveProject();
      if (cur && cur.id === activeProjectId) {
        saveProject({ ...cur, schedule });
      }
    } catch (e) {
      console.warn('Failed to persist schedule data:', e);
    }
  }, [schedule, activeProjectId]);

  // Synchronize theme changes into state, history stack, and active project
  const handleThemeChange = (newThemeOrUpdater) => {
    setTheme(prev => {
      const evaluated = typeof newThemeOrUpdater === 'function' ? newThemeOrUpdater(prev) : newThemeOrUpdater;
      const next = mergeThemeWithDefaults(evaluated);

      // Slice off redo future and append
      const newHistory = historyRef.current.slice(0, historyIndexRef.current + 1);
      newHistory.push(next);
      if (newHistory.length > 50) {
        newHistory.shift();
      }
      historyRef.current = newHistory;
      historyIndexRef.current = newHistory.length - 1;
      updateCanUndoRedo();

      try {
        localStorage.setItem('medscope_active_theme', JSON.stringify(next));
        const cur = getActiveProject();
        if (cur && cur.id === activeProjectId) {
          saveProject({ ...cur, theme: next });
        }
      } catch (e) {
        console.warn('Failed to persist active theme:', e);
      }
      return next;
    });
  };

  // Projects Library Handlers
  const handleSwitchProject = (targetId) => {
    if (targetId === activeProjectId) return;

    // 1. Autosave current project before switching
  setReviewUndoBackup(null);
    const currentProj = projects.find(p => p.id === activeProjectId) || getActiveProject();
    if (currentProj) {
      saveProject({
        ...currentProj,
        schedule,
        theme,
        updatedAt: Date.now()
      });
    }

    // 2. Save current undo stack
    projectUndoStacks.current.set(activeProjectId, {
      history: historyRef.current,
      index: historyIndexRef.current
    });

    // 3. Load target project
    const allProjects = getProjects();
    const target = allProjects.find(p => p.id === targetId);
    if (!target) return;

    setActiveProjectId(targetId);
    setActiveProjId(targetId);
    // Leaving the shared project ends the public-editing session.
    if (sharedSession && sharedSession.projectId !== targetId) setSharedSession(null);
    const targetSched = needsSectionMigration(target.schedule) ? migrateSectionModel(target.schedule) : target.schedule;
    setSchedule(targetSched);
    setTheme(target.theme);
    setSelectedSectionId(targetSched?.sections?.[0]?.id || '1');
    setSelectedWeekNum(targetSched?.weeks?.[0]?.n || 1);

    // 4. Restore target undo stack
    if (projectUndoStacks.current.has(targetId)) {
      const { history, index } = projectUndoStacks.current.get(targetId);
      historyRef.current = history;
      historyIndexRef.current = index;
    } else {
      historyRef.current = [target.theme];
      historyIndexRef.current = 0;
    }
    updateCanUndoRedo();
    setProjects(allProjects);
    addToast({
      type: 'info',
      title: 'Project Switched',
      message: `Switched to project "${target.name}".`
    });
  };

  const handleCreateProject = (customName, customSchedule, customTheme) => {
    // 1. Autosave current project
    const currentProj = projects.find(p => p.id === activeProjectId) || getActiveProject();
    if (currentProj) {
      saveProject({ ...currentProj, schedule, theme });
      projectUndoStacks.current.set(activeProjectId, {
        history: historyRef.current,
        index: historyIndexRef.current
      });
    }

    // 2. Create new project in library
    setReviewUndoBackup(null);
    // A brand-new project is never the shared one (opening a shared saved
    // export re-establishes the session right after this call).
    setSharedSession(null);
    const schedToCreate = customSchedule || DEFAULT_SCHEDULE;
    const finalSched = needsSectionMigration(schedToCreate) ? migrateSectionModel(schedToCreate) : schedToCreate;
    const newProj = createProject({
      name: customName || 'Untitled Timetable',
      schedule: finalSched,
      theme: customTheme || theme || DEFAULT_THEME
    });

    const updatedProjects = getProjects();
    setProjects(updatedProjects);
    setActiveProjId(newProj.id);
    setSchedule(newProj.schedule);
    setTheme(newProj.theme);
    setSelectedSectionId(newProj.schedule?.sections?.[0]?.id || '1');
    setSelectedWeekNum(newProj.schedule?.weeks?.[0]?.n || 1);
    historyRef.current = [newProj.theme];
    historyIndexRef.current = 0;
    updateCanUndoRedo();

    addToast({
      type: 'success',
      title: 'New Project Created',
      message: `Created "${newProj.name}".`
    });
    return newProj;
  };

  const handleDuplicateProject = (id) => {
    const clone = duplicateProject(id);
    if (clone) {
      setProjects(getProjects());
      addToast({
        type: 'success',
        title: 'Project Duplicated',
        message: `Created copy "${clone.name}".`
      });
    }
  };

  const handleRenameProject = (id, newName) => {
    const updated = renameProject(id, newName);
    if (updated) {
      setProjects(getProjects());
      addToast({
        type: 'info',
        message: `Renamed project to "${newName}".`
      });
    }
  };

  const handleDeleteProject = (id) => {
    try {
      const newActiveId = deleteProject(id);
      const remaining = getProjects();
      setProjects(remaining);
      if (id === activeProjectId) {
        handleSwitchProject(newActiveId);
      }
      addToast({
        type: 'info',
        message: 'Project deleted.'
      });
    } catch (err) {
      addToast({ type: 'danger', message: err.message });
    }
  };

  // Verification mark status & toggle handler
  // Which week contains today (null when today is outside the module's weeks).
  // Recomputed when the schedule changes; the day only rolls over on reload,
  // which is fine for a timetable app.
  const todayWeekNum = useMemo(() => {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    for (const w of schedule?.weeks || []) {
      try {
        if (getWeekCalendarDates(schedule?.module, w).includes(today)) return w.n;
      } catch (e) { /* a malformed week just doesn't match */ }
    }
    return null;
  }, [schedule?.weeks, schedule?.module]);

  const isCurrentPageVerified = !!(schedule?.verifications?.[`${selectedWeekNum}_${selectedSectionId}`]);

  const handleToggleVerification = () => {
    const key = `${selectedWeekNum}_${selectedSectionId}`;
    setSchedule(prev => {
      const verifications = { ...(prev.verifications || {}) };
      const nextStatus = !verifications[key];
      if (nextStatus) {
        verifications[key] = true;
        addToast({
          type: 'success',
          title: 'Page Verified',
          message: `Marked Week ${selectedWeekNum} Section ${selectedSectionId} as verified against source.`
        });
      } else {
        delete verifications[key];
        addToast({
          type: 'info',
          message: `Unmarked Week ${selectedWeekNum} Section ${selectedSectionId}.`
        });
      }
      return { ...prev, verifications };
    });
  };

  // Mark every page key in the given list as verified (used by the Export
  // modal's "verify all in scope" button). Verifying is a trust action, so
  // the modal asks for confirmation first; this just applies the decision.
  const handleVerifyAllPages = (pageKeys) => {
    if (!Array.isArray(pageKeys) || pageKeys.length === 0) return;
    setSchedule(prev => {
      const verifications = { ...(prev.verifications || {}) };
      pageKeys.forEach(k => { verifications[k] = true; });
      return { ...prev, verifications };
    });
    addToast({ type: 'success', title: 'Pages Verified', message: `Marked ${pageKeys.length} page(s) as verified against source.` });
  };

  const handleUndo = () => {
    if (historyIndexRef.current > 0) {
      historyIndexRef.current -= 1;
      const target = historyRef.current[historyIndexRef.current];
      setTheme(target);
      updateCanUndoRedo();
      try {
        localStorage.setItem('medscope_active_theme', JSON.stringify(target));
      } catch (e) {}
      addToast({ type: 'info', message: 'Theme changes undone.' });
    }
  };

  const handleRedo = () => {
    if (historyIndexRef.current < historyRef.current.length - 1) {
      historyIndexRef.current += 1;
      const target = historyRef.current[historyIndexRef.current];
      setTheme(target);
      updateCanUndoRedo();
      try {
        localStorage.setItem('medscope_active_theme', JSON.stringify(target));
      } catch (e) {}
      addToast({ type: 'info', message: 'Theme changes redone.' });
    }
  };

  // Global keyboard shortcuts for Undo / Redo
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        if (e.shiftKey) {
          e.preventDefault();
          handleRedo();
        } else {
          e.preventDefault();
          handleUndo();
        }
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Floating quick-edit commit: routes the inline change through the SAME
  // update path the Edit menu uses — setSchedule for schedule data (which
  // App persists via its schedule effect, exactly like SessionEditor's
  // onUpdateSchedule) and handleThemeChange for theme-backed texts (same
  // as ThemePanel). No second save path exists.
  const handleQuickEdit = (target, value) => {
    if (!target) return;
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!trimmed) {
      addToast({ type: 'danger', title: 'Nothing to Save', message: 'Text cannot be empty.' });
      return;
    }
    if (target.kind === 'footer-left' || target.kind === 'footer-right' || target.kind === 'off-text') {
      const res = applyQuickEditToTheme(theme, target, trimmed);
      if (res.error) {
        addToast({ type: 'danger', title: 'Could Not Save', message: res.error });
        return;
      }
      handleThemeChange(res.theme);
      addToast({ type: 'success', title: 'Saved', message: `${quickEditLabel(target)} updated.` });
      return;
    }
    const res = applyQuickEditToSchedule(schedule, theme, target, trimmed);
    if (res.error) {
      addToast({ type: 'danger', title: 'Could Not Save', message: res.error });
      return;
    }
    setSchedule(res.schedule);
    if (res.theme) handleThemeChange(res.theme);
    addToast({ type: 'success', title: 'Saved', message: `${quickEditLabel(target)} updated.` });
  };

  // Navigation & action shortcuts: Alt+E opens Export, Alt+V toggles the
  // current page's verification mark, Alt+Q toggles floating quick-edit
  // mode, Ctrl/Cmd+ArrowLeft/Right moves a week. Escape exits quick-edit.
  // Skipped while typing or when any modal/drawer is open, so the keys never
  // fight the UI underneath. (Alt+arrows are deliberately NOT used: browsers
  // reserve them for Back/Forward history.)
  const anyOverlayOpen = isExportModalOpen || isImportOpen || isSetupOpen || isProjectsOpen || isCommandBarOpen || isHelpOpen;
  const weeksCount = schedule?.weeks?.length || 0;
  useEffect(() => {
    const handleShortcuts = (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT' || e.target.isContentEditable)) {
        return;
      }
      if (anyOverlayOpen) return;
      if (e.key === 'Escape' && quickEdit) {
        e.preventDefault();
        setQuickEdit(false);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setIsExportModalOpen(true);
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        handleToggleVerification();
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'q') {
        e.preventDefault();
        setQuickEdit((prev) => !prev);
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        setSelectedWeekNum((prev) => Math.max(1, prev - 1));
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        setSelectedWeekNum((prev) => Math.min(Math.max(1, weeksCount), prev + 1));
      }
    };
    window.addEventListener('keydown', handleShortcuts);
    return () => window.removeEventListener('keydown', handleShortcuts);
  }, [anyOverlayOpen, weeksCount, selectedWeekNum, selectedSectionId, quickEdit]);

  // Avoid running on mount to prevent overriding loaded localStorage theme
  const isFirstMountRef = useRef(true);
  useEffect(() => {
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      return;
    }
    if (schedule?.theme?.footerLeft || schedule?.theme?.footerRight) {
      handleThemeChange(prev => ({
        ...prev,
        footerLeft: schedule.theme.footerLeft || prev.footerLeft,
        footerRight: schedule.theme.footerRight || prev.footerRight,
      }));
    }
  }, [schedule]);

  // Find current active section
  const currentSection = schedule.sections?.find(s => s.id === selectedSectionId) || schedule.sections?.[0] || { id: 'A1', letter: 'A', number: 1 };
  // Find current active week
  const currentWeek = schedule.weeks?.find(w => w.n === selectedWeekNum) || schedule.weeks?.[0] || { n: 1, sessions: [] };

  // Calculate page number for the section
  const currentSectionIndex = (schedule.sections || []).findIndex(s => s.id === selectedSectionId);
  const pageNumber = currentSectionIndex >= 0 ? currentSectionIndex + 1 : 1;
  const totalPages = schedule.sections?.length || 1;

  // Empty state check
  const totalSessions = (schedule?.weeks || []).reduce((acc, w) => acc + (w.sessions?.length || 0), 0);
  const isEmpty = totalSessions === 0;

  // Export cancellation reference
  const exportAbortRef = useRef(false);
  const handleCancelExport = () => {
    exportAbortRef.current = true;
  };

  // Helper to render an arbitrary section & week into offscreen ref and capture dataUrl
  const captureOffscreen = async (sec, wk, pgNum, renderOptions, showOffDaysOverride) => {
    setOffscreenParams({
      section: sec,
      week: wk,
      pageNumber: pgNum,
      showOffDays: showOffDaysOverride !== undefined ? showOffDaysOverride : (schedule?.settings?.showOffDays ?? true)
    });
    await new Promise(r => setTimeout(r, 70));
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }
    const targetNode = offscreenElementRef.current?.querySelector('.schedule-page') || offscreenElementRef.current;
    return await renderElementToImage(targetNode, renderOptions);
  };

  // ------------------------------------------------------------------
  // Saved exports (local IndexedDB library + optional public sharing)
  // ------------------------------------------------------------------

  const reloadSavedExports = async () => {
    setSavedExportsLoading(true);
    try {
      setSavedExports(await listSavedExports());
    } catch (e) {
      console.warn('Failed to load saved exports:', e);
      setSavedExports([]);
    } finally {
      setSavedExportsLoading(false);
    }
  };

  // Load the library + Firebase status once on mount.
  useEffect(() => {
    reloadSavedExports();
    loadFirebaseConfig().then(cfg => setFirebaseConfigured(!!cfg)).catch(() => {});
  }, []);

  const getExportVisibilityPref = () => {
    try {
      return localStorage.getItem('medscope_export_visibility') === 'public' ? 'public' : 'local';
    } catch (e) {
      return 'local';
    }
  };

  // Publish a local record to Firestore. Returns the updated record.
  const publishRecord = async (record) => {
    const config = await loadFirebaseConfig();
    if (!config) throw new Error('Firebase is not configured — see Saved exports setup');
    if (sharedProjectTooLarge(record.project)) {
      throw new Error('This project is too large to share publicly (over ~900 KB)');
    }
    const { id } = await createSharedExport(fetch, config, record);
    const updated = { ...record, sharedId: id, updatedAt: Date.now() };
    await saveSavedExport(updated);
    setSavedExports(prev => prev.map(r => (r.id === record.id ? updated : r)));
    return updated;
  };

  // Record a finished export in the local library; publish it when the
  // user chose Public. Never throws — saving must never break an export.
  const recordExport = async ({ fileName, format, scope, pageCount, visibility }) => {
    try {
      const projectData = buildProjectFileData(schedule, theme);
      const record = buildSavedExportRecord({
        name: fileName,
        format,
        scopeLabel: describeScope(scope, currentSection, currentWeek, schedule),
        pageCount,
        project: projectData,
        projectFilename: buildProjectFilename(fileName),
        visibility: visibility === 'public' ? 'public' : 'local'
      });
      await saveSavedExport(record);
      setSavedExports(prev => [record, ...prev]);
      if (record.visibility === 'public') {
        try {
          const updated = await publishRecord(record);
          const link = buildShareUrl(updated.sharedId);
          try { await navigator.clipboard.writeText(link); } catch (e) {}
          addToast({ type: 'success', title: 'Public link copied', message: link });
        } catch (err) {
          addToast({
            type: 'warning',
            title: 'Saved locally only',
            message: `Public sharing needs Firebase setup: ${err.message}`
          });
        }
      }
      return record;
    } catch (err) {
      console.warn('Failed to save export record:', err);
      return null;
    }
  };

  const handleOpenSavedExports = () => {
    reloadSavedExports();
    setIsSavedExportsOpen(true);
  };

  const handleOpenSavedExport = (record) => {
    if (!record) return;
    const reconstructed = reconstructSchedule(record.project);
    if (!reconstructed) {
      addToast({ type: 'error', title: 'Could not open export', message: 'The saved timetable data could not be read.' });
      return;
    }
    const baseName = (record.name || 'timetable').replace(/\.[a-z0-9]+$/i, '');
    const proj = handleCreateProject(`${baseName} (saved)`, reconstructed.schedule, reconstructed.theme || theme);
    setIsSavedExportsOpen(false);
    window.location.hash = '#/app';
    setIsHomeView(false);
    if (record.visibility === 'public' && record.sharedId && proj) {
      sharedSyncRef.current.lastHash = JSON.stringify(buildProjectFileData(reconstructed.schedule, reconstructed.theme || theme));
      setSharedSession({ id: record.sharedId, name: record.name, projectId: proj.id });
      addToast({ type: 'info', title: 'Shared timetable opened', message: 'Edits will update the public copy.' });
    } else {
      addToast({ type: 'success', title: 'Export opened', message: `Opened "${record.name}" in the editor.` });
    }
  };

  const handleDownloadSavedExport = (record) => {
    if (!record) return;
    try {
      const jsonStr = JSON.stringify(record.project, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      downloadBlob(blob, record.projectFilename || buildProjectFilename(record.name));
      addToast({ type: 'success', title: 'Project file downloaded', message: `Downloaded ${record.projectFilename || record.name}.` });
    } catch (e) {
      addToast({ type: 'error', title: 'Download failed', message: e.message });
    }
  };

  const handleDeleteSavedExport = async (record) => {
    if (!record) return;
    try {
      await deleteSavedExport(record.id);
      setSavedExports(prev => prev.filter(r => r.id !== record.id));
      addToast({ type: 'info', message: `Deleted saved export "${record.name}".` });
    } catch (e) {
      addToast({ type: 'error', title: 'Delete failed', message: e.message });
    }
  };

  const handleCopySavedExportLink = async (record) => {
    if (!record?.sharedId) return;
    const link = buildShareUrl(record.sharedId);
    try {
      await navigator.clipboard.writeText(link);
      addToast({ type: 'success', title: 'Link copied', message: link });
    } catch (e) {
      addToast({ type: 'info', title: 'Share link', message: link });
    }
  };

  const handleShareSavedExport = async (record) => {
    if (!record) return;
    try {
      const updated = await publishRecord(record);
      const link = buildShareUrl(updated.sharedId);
      try { await navigator.clipboard.writeText(link); } catch (e) {}
      addToast({ type: 'success', title: 'Public link copied', message: link });
    } catch (err) {
      addToast({ type: 'error', title: 'Sharing failed', message: err.message });
    }
  };

  const handleSaveFirebaseConfig = async (text) => {
    try {
      const parsed = parseFirebaseConfig(text);
      if (!parsed) return { ok: false, error: 'Paste JSON with apiKey and projectId.' };
      saveFirebaseConfigLocal(parsed);
      setFirebaseConfigured(true);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  };

  const handleClearFirebaseConfig = () => {
    clearFirebaseConfigLocal();
    loadFirebaseConfig().then(cfg => setFirebaseConfigured(!!cfg)).catch(() => setFirebaseConfigured(false));
    addToast({ type: 'info', message: 'Firebase config removed from this device.' });
  };

  const handleMakePrivateCopy = () => {
    setSharedSession(null);
    addToast({ type: 'info', title: 'Private copy', message: 'This copy is now private — edits stay in this browser.' });
  };

  // Open a public shared link (#/shared/<id>): fetch the document, load it
  // as a local project, and keep edits syncing back to the shared copy.
  const loadSharedExport = async () => {
    const id = parseSharedHash(window.location.hash || '');
    if (!id || loadedSharedIdRef.current === id) return;
    loadedSharedIdRef.current = id;
    try {
      const config = await loadFirebaseConfig();
      if (!config) {
        addToast({
          type: 'warning',
          title: 'Sharing not set up',
          message: 'This shared link needs Firebase setup on this device. Ask the owner for the project file instead.'
        });
        return;
      }
      const doc = await getSharedExport(fetch, config, id);
      if (!doc || !doc.project) {
        addToast({ type: 'error', title: 'Shared link not found', message: 'This public timetable no longer exists.' });
        return;
      }
      const reconstructed = reconstructSchedule(doc.project);
      if (!reconstructed) {
        addToast({ type: 'error', title: 'Shared link invalid', message: 'The shared timetable data could not be read.' });
        return;
      }
      const proj = handleCreateProject(`${doc.name} (shared)`, reconstructed.schedule, reconstructed.theme || theme);
      if (proj) {
        sharedSyncRef.current.lastHash = JSON.stringify(buildProjectFileData(reconstructed.schedule, reconstructed.theme || theme));
        setSharedSession({ id, name: doc.name, projectId: proj.id });
      }
      window.location.hash = '#/app';
      setIsHomeView(false);
      addToast({ type: 'success', title: 'Shared timetable opened', message: 'Edits will update the public copy.' });
    } catch (err) {
      console.error('Failed to open shared export:', err);
      addToast({ type: 'error', title: 'Could not open shared link', message: err.message });
    }
  };

  const loadSharedRef = useRef(null);
  loadSharedRef.current = loadSharedExport;
  useEffect(() => {
    if (parseSharedHash(window.location.hash || '')) loadSharedRef.current?.();
    const handleSharedHashChange = () => {
      if (parseSharedHash(window.location.hash || '')) loadSharedRef.current?.();
    };
    window.addEventListener('hashchange', handleSharedHashChange);
    return () => window.removeEventListener('hashchange', handleSharedHashChange);
  }, []);

  // Sync edits back to the shared document while a shared session is
  // active (debounced; skipped when nothing actually changed).
  useEffect(() => {
    if (!sharedSession) return;
    const payload = JSON.stringify(buildProjectFileData(schedule, theme));
    if (payload === sharedSyncRef.current.lastHash) return;
    const timer = setTimeout(async () => {
      try {
        const config = await loadFirebaseConfig();
        if (!config) return;
        const project = JSON.parse(payload);
        if (sharedProjectTooLarge(project)) return;
        await updateSharedExport(fetch, config, sharedSession.id, project);
        sharedSyncRef.current.lastHash = payload;
      } catch (e) {
        console.warn('Shared sync failed:', e);
      }
    }, 2500);
    return () => clearTimeout(timer);
  }, [schedule, theme, sharedSession]);

  // 1-Click Quick Export PDF (Current Page)
  const handleExportPdf = async () => {
    if (!pageElementRef.current) return;
    // Never capture the page mid-edit: leave quick-edit mode first so no
    // inline input or hover outline can end up in the exported image.
    setQuickEdit(false);
    setIsExporting(true);
    setExportNotice('Preparing high-resolution PDF...');
    addToast({ type: 'info', title: 'Export Started', message: 'Generating high-resolution PDF...' });

    try {
      const moduleName = schedule.module?.title || 'Schedule';
      const termName = schedule.module?.term?.replace(/\s+/g, '_') || 'Term';
      const filename = `${moduleName}_${termName}_Section_${currentSection.id}_Week_${currentWeek.n}.pdf`;

      const targetNode = pageElementRef.current.querySelector('.schedule-page') || pageElementRef.current;
      await exportSectionPdf(targetNode, filename, {
        pageSize: theme?.geometry?.pageSize?.toLowerCase() || 'a4',
        canvasWidth: theme?.geometry?.canvasWidth || 1414,
        canvasHeight: theme?.geometry?.canvasHeight || 2000
      });

      let shouldSaveProject = true;
      try {
        const v = localStorage.getItem('medscope_export_save_project_file');
        shouldSaveProject = v === null ? true : v === 'true';
      } catch (e) {}

      if (shouldSaveProject) {
        const projectData = buildProjectFileData(schedule, theme);
        const projectFilename = buildProjectFilename(filename);
        const jsonBlob = new Blob([JSON.stringify(projectData, null, 2)], { type: 'application/json' });
        setPendingProjectFile({ blob: jsonBlob, filename: projectFilename });
        setTimeout(() => {
          try {
            downloadBlob(jsonBlob, projectFilename);
          } catch (e) {}
        }, 350);
      }

      setExportNotice(`Exported ${filename} successfully!`);
      addToast({ type: 'success', title: 'Export Finished', message: `Exported ${filename} successfully!` });
      await recordExport({ fileName: filename, format: 'pdf', scope: 'current', pageCount: 1, visibility: getExportVisibilityPref() });
      setTimeout(() => setExportNotice(''), 4000);
    } catch (err) {
      console.error('Export error:', err);
      addToast({ type: 'error', title: 'Export Failed', message: err.message, nextAction: 'Check section data and try again.' });
      setExportNotice('');
    } finally {
      setIsExporting(false);
    }
  };

  // Advanced Custom Export (Scopes, Multi-page PDF, ZIP batch, JPG/PNG images, Resolution presets, Naming patterns)
  const handleExecuteCustomExport = async (options) => {
    // Never capture the page mid-edit: leave quick-edit mode first so no
    // inline input or hover outline can end up in the exported image.
    setQuickEdit(false);
    setIsExporting(true);
    exportAbortRef.current = false;
    setExportProgress({ percent: 5, status: 'Preparing export configuration...' });
    addToast({ type: 'info', title: 'Export Started', message: 'Preparing timetable pages...' });

    try {
      const {
        scope,
        pageRange,
        activePageIndices,
        format, // 'pdf' | 'jpg' | 'png'
        multiPdfMode, // 'combined' | 'zip'
        downloadSeparateImages, // boolean
        pixelRatio, // 1.0 | 2.0
        pageSize,
        namingTemplate,
        quality,
        includeValidationReport,
        includeOffDays,
        saveProjectFile,
        visibility,
        validationReportText
      } = options;

      const ext = format === 'jpg' ? 'jpg' : format === 'png' ? 'png' : 'pdf';
      const isImage = format === 'jpg' || format === 'png';

      const renderOptions = {
        format: format === 'jpg' ? 'jpg' : 'png',
        pixelRatio: pixelRatio || 1.0,
        quality: quality || 0.92,
        backgroundColor: theme?.colors?.background || '#070a14'
      };

      const moduleName = schedule.module?.title || theme?.moduleTitle || 'Module';
      const termName = schedule.module?.term?.replace(/\s+/g, '_') || theme?.termText || 'Term';

      // Handle Canva (editable) - experimental single-page PPTX prototype
      if (format === 'canva') {
        setExportProgress({ percent: 35, status: 'Building editable Canva PPTX slide...' });
        const ctx = {
          module: moduleName,
          term: termName,
          group: currentSection.letter || 'A',
          section: currentSection.id,
          week: String(currentWeek.n)
        };
        const baseName = buildFilename(namingTemplate, ctx, 'pptx');
        const canvaFilename = baseName.replace(/\.pptx$/i, '_CANVA.pptx');

        await exportCanvaPptx(
          {
            moduleInfo: schedule.module,
            section: currentSection,
            week: currentWeek,
            theme,
            subjects: schedule.subjects || [],
            sessionTypes: schedule.sessionTypes || [],
            pageNumber,
            showOffDays: includeOffDays !== undefined ? includeOffDays : (schedule?.settings?.showOffDays ?? true)
          },
          canvaFilename
        );

        if (saveProjectFile) {
          const projectData = buildProjectFileData(schedule, theme);
          const projectFilename = buildProjectFilename(canvaFilename);
          const jsonBlob = new Blob([JSON.stringify(projectData, null, 2)], { type: 'application/json' });
          setPendingProjectFile({ blob: jsonBlob, filename: projectFilename });
          setTimeout(() => {
            try {
              downloadBlob(jsonBlob, projectFilename);
            } catch (e) {
              console.warn('Second download may have been blocked:', e);
            }
          }, 350);
        }

        setExportNotice(`Exported ${canvaFilename} successfully!`);
        addToast({ type: 'success', title: 'Canva PPTX Exported', message: `Exported ${canvaFilename} successfully!` });
        await recordExport({ fileName: canvaFilename, format: 'canva', scope: 'current', pageCount: 1, visibility });
        setExportProgress({ percent: 100, status: 'Complete!' });
        setIsExporting(false);
        // Close the modal like the image/PDF path does (it used to stay open
        // at 100% "Complete!" after a Canva export while every other format
        // closed itself).
        setTimeout(() => {
          setIsExportModalOpen(false);
          setOffscreenParams(null);
        }, 500);
        return;
      }

      // 1. Determine list of candidate pages based on scope
      const candidatePages = [];

      if (scope === 'current') {
        candidatePages.push({
          section: currentSection,
          week: currentWeek,
          pageNumber,
          ctx: {
            module: moduleName,
            term: termName,
            group: currentSection.letter || 'A',
            section: currentSection.id,
            week: String(currentWeek.n)
          }
        });
      } else if (scope === 'section_all_weeks') {
        (schedule.weeks || []).forEach(w => {
          candidatePages.push({
            section: currentSection,
            week: w,
            pageNumber,
            ctx: {
              module: moduleName,
              term: termName,
              group: currentSection.letter || 'A',
              section: currentSection.id,
              week: String(w.n)
            }
          });
        });
      } else if (scope === 'week_all_sections') {
        (schedule.sections || []).forEach((s, idx) => {
          candidatePages.push({
            section: s,
            week: currentWeek,
            pageNumber: idx + 1,
            ctx: {
              module: moduleName,
              term: termName,
              group: s.letter || 'A',
              section: s.id,
              week: String(currentWeek.n)
            }
          });
        });
      } else if (scope === 'all') {
        (schedule.sections || []).forEach((s, secIdx) => {
          (schedule.weeks || []).forEach(w => {
            candidatePages.push({
              section: s,
              week: w,
              pageNumber: secIdx + 1,
              ctx: {
                module: moduleName,
                term: termName,
                group: s.letter || 'A',
                section: s.id,
                week: String(w.n)
              }
            });
          });
        });
      }

      // 2. Filter pages by activePageIndices or parsePageRange
      const indices = Array.isArray(activePageIndices) && activePageIndices.length > 0
        ? activePageIndices
        : parsePageRange(pageRange, candidatePages.length);

      const pagesToRender = indices.map((idx) => {
        const item = candidatePages[idx - 1];
        if (!item) return null;
        return {
          ...item,
          filename: buildFilename(namingTemplate, item.ctx, ext)
        };
      }).filter(Boolean);

      const total = pagesToRender.length;
      if (total === 0) {
        setIsExporting(false);
        addToast({ type: 'warning', title: 'No Pages Selected', message: 'No valid pages found in selected range.' });
        return;
      }

      const capturedImages = [];
      const failedPages = [];

      // 3. Render each page one by one with live progress feedback and cancellation support
      for (let i = 0; i < total; i++) {
        if (exportAbortRef.current) {
          addToast({ type: 'info', title: 'Export Cancelled', message: `Export cancelled by user after ${i} page(s).` });
          break;
        }

        const item = pagesToRender[i];
        const percent = Math.round(10 + ((i + 1) / total) * 75);
        setExportProgress({
          percent,
          status: `Exporting ${i + 1} of ${total} (${item.section.id} • Week ${item.week.n})...`,
          current: i + 1,
          total
        });

        try {
          let dataUrl;
          if (scope === 'current' && (includeOffDays === undefined || includeOffDays === (schedule?.settings?.showOffDays ?? true))) {
            const targetNode = pageElementRef.current?.querySelector('.schedule-page') || pageElementRef.current;
            dataUrl = await renderElementToImage(targetNode, renderOptions);
          } else {
            dataUrl = await captureOffscreen(item.section, item.week, item.pageNumber, renderOptions, includeOffDays);
          }

          const blob = dataUrlToBlob(dataUrl);
          capturedImages.push({
            dataUrl,
            blob,
            filename: item.filename,
            section: item.section,
            week: item.week
          });
        } catch (pageErr) {
          console.error(`Failed to capture page ${i + 1} (${item.filename}):`, pageErr);
          failedPages.push(item.filename);
        }

        // Release event loop and memory between pages to keep UI responsive
        await new Promise(r => setTimeout(r, 20));
      }

      // Cancelled mid-export: stop here — do not download a partial bundle.
      // (Previously the code fell through and ZIP/downloaded whatever pages
      // had been captured, so "Cancel" still delivered a partial file.)
      if (exportAbortRef.current) {
        setIsExporting(false);
        setOffscreenParams(null);
        return;
      }

      if (capturedImages.length === 0) {
        throw new Error('All pages failed to render. Please check the timetable and try again.');
      }

      setExportProgress({ percent: 90, status: 'Compiling export package...' });

      // 4. Output Delivery
      if (capturedImages.length === 1) {
        const single = capturedImages[0];
        if (format === 'pdf') {
          const pdf = createPdfFromImages([single.dataUrl], {
            pageSize,
            canvasWidth: theme?.geometry?.canvasWidth || 1414,
            canvasHeight: theme?.geometry?.canvasHeight || 2000
          });
          pdf.save(single.filename);
        } else {
          downloadBlob(single.blob, single.filename);
        }

        if (saveProjectFile) {
          const projectData = buildProjectFileData(schedule, theme);
          const projectFilename = buildProjectFilename(single.filename);
          const jsonBlob = new Blob([JSON.stringify(projectData, null, 2)], { type: 'application/json' });
          setPendingProjectFile({ blob: jsonBlob, filename: projectFilename });
          setTimeout(() => {
            try {
              downloadBlob(jsonBlob, projectFilename);
            } catch (e) {
              console.warn('Second download may have been blocked:', e);
            }
          }, 350);
        }

        setExportNotice(`Exported ${single.filename} successfully!`);
        addToast({ type: 'success', title: 'Export Finished', message: `Exported ${single.filename} successfully!` });
        await recordExport({ fileName: single.filename, format, scope, pageCount: 1, visibility });
      } else {
        // Multi-page export
        if (format === 'pdf' && multiPdfMode === 'combined') {
          const allDataUrls = capturedImages.map(img => img.dataUrl);
          const pdf = createPdfFromImages(allDataUrls, {
            pageSize,
            canvasWidth: theme?.geometry?.canvasWidth || 1414,
            canvasHeight: theme?.geometry?.canvasHeight || 2000
          });

          let combinedName = `${moduleName}_${termName}_`;
          if (scope === 'section_all_weeks') {
            combinedName += `Section_${currentSection.id}_All_Weeks.pdf`;
          } else if (scope === 'week_all_sections') {
            combinedName += `Week_${currentWeek.n}_All_Sections.pdf`;
          } else {
            combinedName += `Complete_All_Sections_All_Weeks.pdf`;
          }
          pdf.save(combinedName);

          if (saveProjectFile) {
            const projectData = buildProjectFileData(schedule, theme);
            const projectFilename = buildProjectFilename(combinedName);
            const jsonBlob = new Blob([JSON.stringify(projectData, null, 2)], { type: 'application/json' });
            setPendingProjectFile({ blob: jsonBlob, filename: projectFilename });
            setTimeout(() => {
              try {
                downloadBlob(jsonBlob, projectFilename);
              } catch (e) {
                console.warn('Second download may have been blocked:', e);
              }
            }, 350);
          }

          setExportNotice(`Exported ${combinedName} (${capturedImages.length} pages) successfully!`);
          addToast({ type: 'success', title: 'Multi-Page PDF Ready', message: `Exported ${combinedName} (${capturedImages.length} pages) successfully!` });
          await recordExport({ fileName: combinedName, format, scope, pageCount: capturedImages.length, visibility });
        } else if (isImage && downloadSeparateImages) {
          // Download as separate individual images
          for (let k = 0; k < capturedImages.length; k++) {
            const img = capturedImages[k];
            downloadBlob(img.blob, img.filename);
            await new Promise(r => setTimeout(r, 250));
          }

          if (saveProjectFile) {
            const projectData = buildProjectFileData(schedule, theme);
            const projectFilename = buildProjectFilename(capturedImages[0].filename);
            const jsonBlob = new Blob([JSON.stringify(projectData, null, 2)], { type: 'application/json' });
            setPendingProjectFile({ blob: jsonBlob, filename: projectFilename });
            setTimeout(() => {
              try {
                downloadBlob(jsonBlob, projectFilename);
              } catch (e) {}
            }, 350);
          }

          setExportNotice(`Exported ${capturedImages.length} images successfully!`);
          addToast({ type: 'success', title: 'Images Exported', message: `Downloaded ${capturedImages.length} separate image files.` });
          await recordExport({ fileName: capturedImages[0].filename, format, scope, pageCount: capturedImages.length, visibility });
        } else {
          // ZIP Archive (Default for multiple images, or PDF in ZIP mode)
          let zipName = `${moduleName}_${termName}_`;
          if (scope === 'section_all_weeks') {
            zipName += `Section_${currentSection.id}_All_Weeks.zip`;
          } else if (scope === 'week_all_sections') {
            zipName += `Week_${currentWeek.n}_All_Sections.zip`;
          } else {
            zipName += `All_Sections_All_Weeks.zip`;
          }

          const filesToZip = [];
          for (const item of capturedImages) {
            if (format === 'pdf') {
              const pdf = createPdfFromImages([item.dataUrl], {
                pageSize,
                canvasWidth: theme?.geometry?.canvasWidth || 1414,
                canvasHeight: theme?.geometry?.canvasHeight || 2000
              });
              const pdfBlob = pdf.output('blob');
              filesToZip.push({ filename: item.filename, data: pdfBlob });
            } else {
              filesToZip.push({ filename: item.filename, data: item.blob });
            }
          }

          if (includeValidationReport && validationReportText) {
            filesToZip.push({ filename: 'validation_report.txt', data: validationReportText });
          }

          // Always add edit file inside the ZIP matching ZIP name
          if (saveProjectFile) {
            const projectData = buildProjectFileData(schedule, theme);
            const projectFilename = buildProjectFilename(zipName);
            filesToZip.push({
              filename: projectFilename,
              data: JSON.stringify(projectData, null, 2)
            });
          }

          await exportBatchToZip(filesToZip, zipName, (prog) => {
            setExportProgress(prog);
          });

          setExportNotice(`Exported ${zipName} (${capturedImages.length} files) successfully!`);
          addToast({ type: 'success', title: 'ZIP Archive Ready', message: `Exported ${zipName} (${capturedImages.length} files) successfully!` });
          await recordExport({ fileName: zipName, format, scope, pageCount: capturedImages.length, visibility });
        }
      }

      if (failedPages.length > 0) {
        addToast({
          type: 'warning',
          title: 'Export Warning',
          message: `${capturedImages.length} pages exported, but ${failedPages.length} failed (${failedPages.slice(0, 2).join(', ')}).`
        });
      }

      setExportProgress({ percent: 100, status: 'Export finished!' });
      setTimeout(() => {
        setIsExportModalOpen(false);
        setIsExporting(false);
        setOffscreenParams(null);
      }, 500);
      setTimeout(() => setExportNotice(''), 4000);
    } catch (err) {
      console.error('Custom export error:', err);
      addToast({ type: 'error', title: 'Custom Export Failed', message: err.message });
      setIsExporting(false);
      setOffscreenParams(null);
    }
  };

  // Import Project JSON
  const handleImportSchedule = (importedSchedule, mode = 'replace') => {
    setPreviousScheduleBackup(schedule);
    setReviewUndoBackup(null);
    const finalSched = needsSectionMigration(importedSchedule) ? migrateSectionModel(importedSchedule) : importedSchedule;
    setSchedule(finalSched);
    setSelectedSectionId(finalSched.sections?.[0]?.id || '1');
    setSelectedWeekNum(finalSched.weeks?.[0]?.n || 1);
    if (finalSched.theme && mode === 'replace') {
      handleThemeChange(finalSched.theme);
    }
    const modeDesc = mode === 'merge' ? 'Merged into' : 'Imported';
    const numWeeks = finalSched.weeks?.length || 0;
    const numSessions = (finalSched.weeks || []).reduce((acc, w) => acc + (w.sessions?.length || 0), 0);
    window.location.hash = '#/app';
    setIsHomeView(false);
    addToast({
      type: 'success',
      title: `${modeDesc} Project`,
      message: `${modeDesc} "${finalSched.module?.title || 'Schedule'}" (${numWeeks} weeks, ${numSessions} sessions).`
    });
  };

  // One-step undo of import
  const handleUndoImport = () => {
    if (previousScheduleBackup) {
      setSchedule(previousScheduleBackup);
      setPreviousScheduleBackup(null);
      addToast({
        type: 'info',
        title: 'Undo Applied',
        message: 'Reverted to previous project data successfully.'
      });
    }
  };

  // Export Project JSON (Data + Theme)
  const handleExportProjectJson = () => {
    const projectData = buildProjectFileData(schedule, theme);
    const jsonStr = JSON.stringify(projectData, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const baseName = (schedule.module?.title || 'timetable')
      .replace(/[\\/:*?"<>|]/g, '')
      .trim()
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '') || 'timetable';
    const filename = buildProjectFilename(baseName);
    downloadBlob(blob, filename);
    addToast({
      type: 'success',
      title: 'Project Backup Exported',
      message: `Downloaded ${filename}. Keep this safe to restore anytime.`
    });
  };

  // Handle Print Mode
  const handlePrintMode = () => {
    if (isMobile) {
      addToast({
        type: 'warn',
        title: 'Desktop Recommended',
        message: 'Print Mode is optimized for desktop browsers. Use Quick Export PDF instead.'
      });
      return;
    }
    triggerPrintMode();
  };

  // Handle Toggle Show OFF days
  const handleToggleShowOffDays = () => {
    let nextVal = false;
    setSchedule(prev => {
      const curVal = prev?.settings?.showOffDays ?? true;
      nextVal = !curVal;
      return {
        ...prev,
        settings: {
          ...prev?.settings,
          showOffDays: nextVal
        }
      };
    });
    addToast({
      type: 'info',
      title: 'Show OFF Days',
      message: `Show OFF days is now ${!curVal ? 'ON' : 'OFF'}`
    });
  };

  // Handle Preset switching (GIT)
  const handleSelectPreset = (preset) => {
    setSelectedPreset('GIT');
    setReviewUndoBackup(null);
    setSchedule(DEFAULT_SCHEDULE);
    setSelectedSectionId(DEFAULT_SCHEDULE.sections?.[0]?.id || '1');
    setSelectedWeekNum(1);
    handleThemeChange(prev => ({
      ...prev,
      moduleTitle: 'Gastrointestinal Tract',
      termText: '1st Term'
    }));
    addToast({
      type: 'info',
      title: 'Sample Loaded',
      message: 'Loaded GIT (all 12 sections) sample timetable.'
    });
  };

  // Reset to original fixture
  const handleResetFixture = () => {
    setSelectedPreset('GIT');
    setReviewUndoBackup(null);
    setSchedule(DEFAULT_SCHEDULE);
    handleThemeChange(DEFAULT_THEME);
    setSelectedSectionId(DEFAULT_SCHEDULE.sections?.[0]?.id || '1');
    setSelectedWeekNum(1);
    try {
      localStorage.removeItem('medscope_active_theme');
      localStorage.removeItem('medscope_schedule_data');
    } catch (e) {}
    addToast({
      type: 'info',
      title: 'Reset Completed',
      message: 'Reset timetable and theme to default reference fixture.'
    });
  };

  // Navigation between Home (#/) and Editor (#/app)
  const handleGoHome = () => {
    window.location.hash = '#/';
    setIsHomeView(true);
  };

  const handleOpenEditor = () => {
    window.location.hash = '#/app';
    setIsHomeView(false);
  };

  const handleOpenProjectFromHome = (targetId) => {
    if (targetId) {
      handleSwitchProject(targetId);
    }
    handleOpenEditor();
  };

  const handleLoadSampleFromHome = () => {
    handleSelectPreset('GIT');
    handleOpenEditor();
  };

  // Step selection handler from LeftRail
  const handleSelectStep = (stepId) => {
    handleOpenEditor();
    if (stepId === 'export') {
      setIsExportModalOpen(true);
      return;
    }
    setActiveStep(prev => (prev === stepId ? null : stepId));
  };

  // Mobile navigation tab handler
  const handleSelectMobileTab = (tabId) => {
    handleOpenEditor();
    setMobileTab(tabId);
    if (tabId === 'export') {
      setIsExportModalOpen(true);
    }
  };

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[#07080a] text-white relative">
      {/* Signature Animated Aurora Background */}
      <AuroraBackground isExporting={isExporting} />

      {/* 1. Floating Pill Top Navigation Bar */}
      <HeaderBar
        moduleTitle={schedule.module?.title || 'Gastrointestinal Tract'}
        termText={schedule.module?.term || '1st Term'}
        sections={schedule.sections || []}
        selectedSectionId={selectedSectionId}
        onSelectSection={setSelectedSectionId}
        weeks={schedule.weeks || []}
        selectedWeekNum={selectedWeekNum}
        onSelectWeek={setSelectedWeekNum}
        onOpenSetup={() => setIsSetupOpen(true)}
        onOpenProjects={() => setIsProjectsOpen(true)}
        onOpenImport={() => setIsImportOpen(true)}
        onOpenExportOptions={() => setIsExportModalOpen(true)}
        onExportPdf={handleExportPdf}
        onPrintMode={handlePrintMode}
        onResetFixture={handleResetFixture}
        onExportProjectJson={handleExportProjectJson}
        onOpenHelp={() => setIsHelpOpen(true)}
        selectedPreset={selectedPreset}
        onSelectPreset={handleSelectPreset}
        isExporting={isExporting}
        exportNotice={exportNotice}
        isPageVerified={isCurrentPageVerified}
        onToggleVerification={handleToggleVerification}
        onOpenCommandBar={() => setIsCommandBarOpen(true)}
        onGoHome={handleGoHome}
        todayWeekNum={todayWeekNum}
        onJumpToToday={() => { if (todayWeekNum !== null) setSelectedWeekNum(todayWeekNum); }}
      />

      {/* Shared-editing banner: this project is the public copy */}
      {sharedSession && (
        <div
          data-testid="shared-session-banner"
          className="bg-[#1a1710] border-b border-[#ffb347]/30 px-4 py-2 flex items-center justify-between gap-3 text-xs text-white z-40 shrink-0"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-[#90f0e0] animate-pulse shrink-0" />
            <span className="text-[#9c9c9d] truncate">
              Editing shared timetable <span className="text-[#ffb347] font-semibold">{sharedSession.name}</span> — changes sync to the public copy.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="shared-copy-link-btn"
              onClick={() => handleCopySavedExportLink({ sharedId: sharedSession.id })}
              className="px-3 py-1 bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] rounded text-xs font-medium transition"
            >
              Copy link
            </button>
            <button
              type="button"
              data-testid="shared-make-private-btn"
              onClick={handleMakePrivateCopy}
              className="px-3 py-1 bg-[#ffb347] hover:bg-[#ffa726] text-black font-semibold rounded text-xs transition"
            >
              Make a private copy
            </button>
          </div>
        </div>
      )}

      {/* Fallback banner if browser blocked project file download */}
      {pendingProjectFile && (
        <div
          data-testid="project-download-fallback-banner"
          className="bg-[#1a1710] border-b border-[#ffb347]/30 px-4 py-2 flex items-center justify-between gap-3 text-xs text-white z-40 shrink-0"
        >
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-[#ffb347] animate-pulse" />
            <span className="text-[#9c9c9d]">If your browser blocked the second download, click to save your project file:</span>
            <span className="font-mono text-[#ffb347] font-semibold hidden sm:inline">{pendingProjectFile.filename}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="save-project-file-btn"
              onClick={() => {
                downloadBlob(pendingProjectFile.blob, pendingProjectFile.filename);
                setPendingProjectFile(null);
              }}
              className="px-3 py-1 bg-[#ffb347] hover:bg-[#ffa726] text-black font-semibold rounded text-xs transition"
            >
              Save project file
            </button>
            <button
              type="button"
              onClick={() => setPendingProjectFile(null)}
              className="p-1 text-[#9c9c9d] hover:text-white"
              title="Dismiss"
            >
              ×
            </button>
          </div>
        </div>
      )}

      {/* 2. Main Middle Workspace Area */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative work-area">
        {/* Left Workflow Rail (Desktop / Tablet) */}
        <LeftRail
          activeStep={activeStep}
          onSelectStep={handleSelectStep}
        />

        {/* Center Canvas / Preview Area or Mobile Full-screen Tabs */}
        {isMobile && mobileTab === 'data' ? (
          /* Mobile Data View: Card-based Session Editor */
          <div className="flex-1 h-full flex flex-col overflow-hidden pb-16">
            <SessionEditor
              schedule={schedule}
              selectedWeekNum={selectedWeekNum}
              onSelectWeek={setSelectedWeekNum}
              selectedSectionId={selectedSectionId}
              onSelectSection={setSelectedSectionId}
              onUpdateSchedule={setSchedule}
              highlightedSessionIndex={highlightedSessionIndex}
              onOpenSetup={() => setIsSetupOpen(true)}
              onOpenImport={() => setIsImportOpen(true)}
            />
          </div>
        ) : isMobile && mobileTab === 'style' ? (
          /* Mobile Style View: Full-screen Theme Sheet */
          <div className="flex-1 h-full flex flex-col overflow-hidden pb-16">
            <ThemePanel
              isOpen={true}
              onClose={() => setMobileTab('preview')}
              theme={theme}
              onThemeChange={handleThemeChange}
              onUndo={handleUndo}
              onRedo={handleRedo}
              canUndo={canUndo}
              canRedo={canRedo}
              subjects={schedule.subjects || []}
              onSubjectsChange={(updatedSubjects) => {
                setSchedule(prev => ({ ...prev, subjects: updatedSubjects }));
              }}
            />
          </div>
        ) : (
          /* Default Canvas Preview Area */
          <div className="flex-1 min-w-0 min-h-0 flex h-full overflow-hidden relative">
            {isEmpty || isHomeView ? (
              <EmptyState
                projects={projects}
                activeProjectId={activeProjectId}
                onOpenProject={handleOpenProjectFromHome}
                onOpenImport={() => {
                  setIsImportOpen(true);
                }}
                onLoadSample={handleLoadSampleFromHome}
                onOpenCanvas={handleOpenEditor}
                onCopyPrompt1={() => {
                  addToast({
                    type: 'success',
                    title: 'Copied Prompt 1 (Format)',
                    message: 'Paste into ChatGPT or Claude with your faculty PDF.'
                  });
                }}
                onCopyPrompt2={() => {
                  addToast({
                    type: 'success',
                    title: 'Copied Prompt 2 (JSON)',
                    message: 'Paste into AI chat to generate your timetable JSON.'
                  });
                }}
                onOpenSavedExports={handleOpenSavedExports}
                savedExportsCount={savedExports.length}
              />
            ) : (
              <LivePreview
                pageElementRef={pageElementRef}
                zoom={activeStep === 'data' ? Math.min(zoom, 0.42) : zoom}
                onZoomChange={setZoom}
                onFitToScreen={() => setZoom(activeStep === 'data' ? 0.42 : 0.5)}
                pageNumber={pageNumber}
                totalPages={totalPages}
                sections={schedule.sections || []}
                selectedSectionId={selectedSectionId}
                onSelectSection={setSelectedSectionId}
                weeks={schedule.weeks || []}
                selectedWeekNum={selectedWeekNum}
                onSelectWeek={setSelectedWeekNum}
                isPageVerified={isCurrentPageVerified}
                onToggleVerification={handleToggleVerification}
                quickEdit={quickEdit}
                onToggleQuickEdit={() => setQuickEdit((prev) => !prev)}
              >
                <SchedulePage
                  moduleInfo={schedule.module}
                  section={currentSection}
                  week={currentWeek}
                  theme={theme}
                  subjects={schedule.subjects}
                  sessionTypes={schedule.sessionTypes}
                  pageNumber={pageNumber}
                  showOffDays={schedule?.settings?.showOffDays ?? true}
                  quickEdit={quickEdit}
                  onQuickEdit={handleQuickEdit}
                />
              </LivePreview>
            )}

            {/* Desktop / Tablet Active Step Panels */}
            {/* Step 1: Data Editor Split Panel (~460px side panel on xl >=1280px, overlay drawer below 1280px) */}
            {!isMobile && activeStep === 'data' && (
              <>
                <div
                  className="fixed inset-0 bg-black/60 backdrop-blur-xs z-40 xl:hidden"
                  onClick={() => setActiveStep(null)}
                  aria-hidden="true"
                />
                <div className="fixed inset-y-0 right-0 z-40 w-[460px] max-w-[90vw] h-full flex flex-col border-l border-[var(--border)] bg-[var(--surface)] shadow-2xl xl:relative xl:inset-auto xl:z-20 xl:w-[460px] xl:max-w-none overflow-x-hidden animate-in slide-in-from-right-4 duration-200">
                  <SessionEditor
                    schedule={schedule}
                    selectedWeekNum={selectedWeekNum}
                    onSelectWeek={setSelectedWeekNum}
                    selectedSectionId={selectedSectionId}
                    onSelectSection={setSelectedSectionId}
                    onUpdateSchedule={setSchedule}
                    highlightedSessionIndex={highlightedSessionIndex}
                    onOpenSetup={() => setIsSetupOpen(true)}
                    onOpenImport={() => setIsImportOpen(true)}
                    onClose={() => setActiveStep(null)}
                  />
                </div>
              </>
            )}


            {/* Step 2: Style (Theme Panel) Drawer */}
            {!isMobile && (
              <ThemePanel
                isOpen={activeStep === 'style'}
                onClose={() => setActiveStep(null)}
                theme={theme}
                onThemeChange={handleThemeChange}
                onUndo={handleUndo}
                onRedo={handleRedo}
                canUndo={canUndo}
                canRedo={canRedo}
                subjects={schedule.subjects || []}
                onSubjectsChange={(updatedSubjects) => {
                  setSchedule(prev => ({ ...prev, subjects: updatedSubjects }));
                }}
              />
            )}
          </div>
        )}
      </div>

      {/* 3. Mobile Bottom Navigation Bar (< 768px) */}
      <MobileBottomNav
        activeTab={mobileTab}
        onSelectTab={handleSelectMobileTab}
      />

      {/* 4. Modals & Drawers */}
      {/* Help & Knowledge Base Drawer */}
      <HelpDrawer
        isOpen={isHelpOpen}
        onClose={() => setIsHelpOpen(false)}
        helpLang={helpLang}
        onChangeHelpLang={setHelpLang}
        initialTopic={helpInitialTopic}
        onStartTour={() => setIsTourOpen(true)}
      />

      {/* Interactive Onboarding Tour Guide */}
      <TourGuide
        isOpen={isTourOpen}
        onClose={() => setIsTourOpen(false)}
      />

      {/* Toast Notification Container */}
      <ToastContainer
        toasts={toasts}
        onDismiss={removeToast}
      />

      {/* Setup Configuration Modal */}
      <SetupModal
        isOpen={isSetupOpen}
        onClose={() => setIsSetupOpen(false)}
        schedule={schedule}
        onSaveSchedule={(updated) => {
          setSchedule(updated);
          addToast({ type: 'success', title: 'Setup Saved', message: 'Module information and settings updated.' });
        }}
      />

      {/* Projects Library Modal */}
      <ProjectsModal
        isOpen={isProjectsOpen}
        onClose={() => setIsProjectsOpen(false)}
        projects={projects}
        activeProjectId={activeProjectId}
        onSwitchProject={handleSwitchProject}
        onCreateProject={() => handleCreateProject()}
        onDuplicateProject={handleDuplicateProject}
        onRenameProject={handleRenameProject}
        onDeleteProject={handleDeleteProject}
        onOpenSetup={() => {
          setIsProjectsOpen(false);
          setIsSetupOpen(true);
        }}
      />

      {/* Import / JSON Modal */}
      <ImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        currentSchedule={schedule}
        onImportSchedule={handleImportSchedule}
        canUndoImport={!!previousScheduleBackup}
        onUndoImport={handleUndoImport}
        onShowToast={addToast}
        onLoadSampleAsProject={(name, sched) => handleCreateProject(name, sched)}
      />

      {/* Custom Export Options Modal */}
      <ExportModal
        isOpen={isExportModalOpen}
        onClose={() => {
          setIsExportModalOpen(false);
          if (isMobile && mobileTab === 'export') setMobileTab('preview');
        }}
        schedule={schedule}
        selectedSection={currentSection}
        selectedWeek={currentWeek}
        theme={theme}
        onExecuteExport={handleExecuteCustomExport}
        onCancelExport={handleCancelExport}
        isExporting={isExporting}
        exportProgress={exportProgress}
        validationIssues={validationIssues}
        pendingProjectFile={pendingProjectFile}
        onSaveProjectFile={() => {
          if (pendingProjectFile) {
            downloadBlob(pendingProjectFile.blob, pendingProjectFile.filename);
            setPendingProjectFile(null);
          }
        }}
        onJumpToSession={(issue) => {
          setIsExportModalOpen(false);
          handleJumpToIssue(issue);
        }}
        activeProjectId={activeProjectId}
        onApplyTextReviewFix={handleApplyTextReviewFix}
        onApplyAllTextReviewFixes={handleApplyAllTextReviewFixes}
        onUndoTextReviewFix={handleUndoTextReviewFix}
        canUndoTextReviewFix={!!reviewUndoBackup}
        onVerifyAllPages={handleVerifyAllPages}
        onOpenSavedExports={handleOpenSavedExports}
        firebaseConfigured={firebaseConfigured}
      />

      {/* Saved Exports Library Modal */}
      <SavedExportsModal
        isOpen={isSavedExportsOpen}
        onClose={() => setIsSavedExportsOpen(false)}
        records={savedExports}
        loading={savedExportsLoading}
        onOpenExport={handleOpenSavedExport}
        onDownloadExport={handleDownloadSavedExport}
        onDeleteExport={handleDeleteSavedExport}
        onCopyLink={handleCopySavedExportLink}
        onShareExport={handleShareSavedExport}
        firebaseConfigured={firebaseConfigured}
        onSaveFirebaseConfig={handleSaveFirebaseConfig}
        onClearFirebaseConfig={handleClearFirebaseConfig}
      />

      {/* 5. Command Bar Palette (Ctrl+K / Cmd+K) */}
      <CommandBar
        isOpen={isCommandBarOpen}
        onClose={() => setIsCommandBarOpen(false)}
        sections={schedule.sections || []}
        selectedSectionId={selectedSectionId}
        onSelectSection={setSelectedSectionId}
        weeks={schedule.weeks || []}
        selectedWeekNum={selectedWeekNum}
        onSelectWeek={setSelectedWeekNum}
        onOpenImport={() => setIsImportOpen(true)}
        onOpenSetup={() => setIsSetupOpen(true)}
        onOpenProjects={() => setIsProjectsOpen(true)}
        onOpenExportOptions={() => setIsExportModalOpen(true)}
        onExportPdf={handleExportPdf}
        onToggleVerification={handleToggleVerification}
        isPageVerified={isCurrentPageVerified}
        onSelectPreset={handleSelectPreset}
        onPrintMode={handlePrintMode}
        onGoHome={handleGoHome}
        onToggleShowOffDays={handleToggleShowOffDays}
      />

      {/* 5. Offscreen DOM Element for High-Resolution Batch Captures */}
      <div
        ref={offscreenElementRef}
        style={{
          position: 'fixed',
          left: '-10000px',
          top: '0',
          width: `${theme?.geometry?.canvasWidth || 1414}px`,
          height: `${theme?.geometry?.canvasHeight || 2000}px`,
          zIndex: -9999,
          pointerEvents: 'none',
          overflow: 'hidden'
        }}
      >
        {offscreenParams && (
          <SchedulePage
            moduleInfo={schedule.module}
            section={offscreenParams.section}
            week={offscreenParams.week}
            theme={theme}
            subjects={schedule.subjects}
            sessionTypes={schedule.sessionTypes}
            pageNumber={offscreenParams.pageNumber}
            showOffDays={offscreenParams.showOffDays ?? (schedule?.settings?.showOffDays ?? true)}
          />
        )}
      </div>

      {/* 6. Print Mode Container: Prints ALL weeks of selected section, one A4 page per week */}
      <div className="print-all-weeks-container" aria-hidden="true">
        {(schedule.weeks || []).map((week, idx) => (
          <div key={week.n} className="print-page-wrapper">
            <SchedulePage
              moduleInfo={schedule.module}
              section={currentSection}
              week={week}
              theme={theme}
              subjects={schedule.subjects}
              sessionTypes={schedule.sessionTypes}
              pageNumber={idx + 1}
              showOffDays={schedule?.settings?.showOffDays ?? true}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
