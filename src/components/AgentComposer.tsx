import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowUp,
  ChevronDown,
  Compass,
  CornerDownRight,
  FileCode2,
  Globe,
  ListOrdered,
  Paperclip,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Wrench,
  X,
  History,
} from 'lucide-react';
import type { DesktopBrowserPickedElement } from '../desktop';
import type { SessionSummaryItem } from '../desktop';
import type { AgentDesignProfile } from '../agentDesignProfiles';
import type { AgentBehaviorConfig } from '../agentBehaviors';
import {
  AGENT_OUTPUT_PROFILES,
  outputProfileLabel,
  outputProfileShortLabel,
  sanitizeCustomOutputPrompt,
  type AgentOutputProfile,
} from '../agentOutputProfiles';
import { thinkingLabel } from './openCodeModels';
import { useAgentSessionState } from './useAgentSessionState';
import {
  CLEANUP_PROMPT_TEMPLATE,
  FIX_PROMPT_TEMPLATE,
  REVIEW_PROMPT_TEMPLATE,
  TEST_PROMPT_TEMPLATE,
  WEBSITE_PROMPT_TEMPLATE,
  findTemplateGaps,
  matchSlashCommands,
} from './agentPromptTemplates';
import {
  SessionMentionMenu,
  buildMentionCandidates,
  type WorkspaceMentionFile,
} from './SessionMentionMenu';

const IMAGE_FILE_PATTERN = /\.(?:png|jpe?g|webp|gif|bmp|avif|svg)$/i;
const imagePreviewCache = new WeakMap<File, string>();

/** Object URL for image attachments so the composer shows the picture, not the filename. */
function attachmentPreviewUrl(file: File): string | null {
  const isImage = (file.type ? file.type.startsWith('image/') : false) || IMAGE_FILE_PATTERN.test(file.name);
  if (!isImage) return null;
  const cached = imagePreviewCache.get(file);
  if (cached) return cached;
  const url = URL.createObjectURL(file);
  imagePreviewCache.set(file, url);
  return url;
}

export type AccessMode = 'Plan' | 'Full access' | 'Controlled';
export type AgentSpecialty = '3d-website';

export type AgentComposerHandle = {
  focus: () => void;
  focusRange: (start: number, end: number) => void;
  getDraft: () => string;
  setDraft: (value: string) => void;
  clearInput: () => void;
  clearFileInput: () => void;
  resetSlashDismissed: () => void;
  getFiles: () => File[];
  addDroppedFiles: (files: File[]) => void;
  getBrowserElements: () => DesktopBrowserPickedElement[];
  loadQueuedMessage: (prompt: string, attachments: File[]) => void;
  mergeBrowserElement: (element: DesktopBrowserPickedElement) => DesktopBrowserPickedElement[];
  appendInstruction: (instruction: string, element?: DesktopBrowserPickedElement) => DesktopBrowserPickedElement[];
  runSlashCommand: (command: string) => void;
};

function fileIdentity(file: File) {
  return `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
}

function dragIncludesFiles(event: DragEvent<HTMLElement> | globalThis.DragEvent) {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

export interface AgentComposerProps {
  activeTaskId: string | null;
  workspaces: string[];
  hasTurns: boolean;
  runningRequestId: string | null;
  runningTaskId: string | null;
  activeModelId: string;
  activeModelName?: string;
  activeThinkingVariant: string | null;
  activeProviderLabel: string;
  designProfileLabelText: string;
  accessMode: AccessMode;
  onAccessModeChange: (mode: AccessMode) => void;
  designProfile: AgentDesignProfile;
  onDesignProfileChange: (profile: AgentDesignProfile) => void;
  outputProfile: AgentOutputProfile;
  customOutputPrompt: string;
  onSaveOutputStyle: (profile: AgentOutputProfile, customPrompt?: string) => void;
  modelTemperature: number;
  tempSupported: boolean;
  onModelTemperatureChange: (value: number) => void;
  uiElements: AgentBehaviorConfig['uiElements'];
  autoStepDownNotice: { taskId: string; text: string } | null;
  onRestoreMax: () => void;
  onDismissAutoStepDown: () => void;
  onKeepMaxAlways: () => void;
  onNotice: (message: string) => void;
  onOpenModelPicker: () => void;
  onCompact: () => void;
  onOpenCheckpoints: () => void;
  onOpenRewind?: () => void;
  promptHistory?: string[];
  restoredDraft?: { taskId: string | null; prompt: string; files?: File[]; seq: number } | null;
  onConsumeRestoredDraft?: (seq: number) => void;
  onSteer: (text: string) => Promise<boolean>;
  onQueueMessage: (prompt: string, attachments: File[]) => void;
  onSendPrompt: (prompt?: string, attachments?: File[], browserElements?: DesktopBrowserPickedElement[]) => void;
  onPrepareWorkerNow?: () => void;
  onComposerActiveChange?: (active: boolean) => void;
  onOverlayOpenChange?: (open: boolean) => void;
}

const SLASH_TEMPLATE_MAP: Record<string, string> = {
  '/cleanup': CLEANUP_PROMPT_TEMPLATE,
  '/review': REVIEW_PROMPT_TEMPLATE,
  '/test': TEST_PROMPT_TEMPLATE,
  '/fix': FIX_PROMPT_TEMPLATE,
};

function renderSlashIcon(command: string) {
  if (command.includes('cleanup')) return <Trash2 size={14} />;
  if (command.includes('promptalize')) return <Sparkles size={14} />;
  if (command.includes('create')) return <FileCode2 size={14} />;
  if (command.includes('review')) return <FileCode2 size={14} />;
  if (command.includes('test')) return <Terminal size={14} />;
  if (command.includes('fix')) return <Wrench size={14} />;
  if (command.includes('rollback') || command.includes('rewind')) return <History size={14} />;
  if (command.includes('3d') || command.includes('website')) return <Globe size={14} />;
  return <CornerDownRight size={14} />;
}

export const AgentComposer = forwardRef<AgentComposerHandle, AgentComposerProps>(
  function AgentComposer(props, ref) {
    const {
      activeTaskId,
      workspaces,
      hasTurns,
      runningRequestId,
      runningTaskId,
      activeModelId,
      activeModelName,
      activeThinkingVariant,
      activeProviderLabel,
      designProfileLabelText,
      accessMode,
      onAccessModeChange,
      designProfile,
      onDesignProfileChange,
      outputProfile,
      customOutputPrompt,
      onSaveOutputStyle,
      modelTemperature,
      tempSupported,
      onModelTemperatureChange,
      uiElements,
      autoStepDownNotice,
      onRestoreMax,
      onDismissAutoStepDown,
      onKeepMaxAlways,
      onNotice,
      onOpenModelPicker,
      onCompact,
      onOpenCheckpoints,
      onOpenRewind,
      promptHistory = [],
      restoredDraft,
      onConsumeRestoredDraft,
      onSteer,
      onQueueMessage,
      onSendPrompt,
      onPrepareWorkerNow,
      onComposerActiveChange,
      onOverlayOpenChange,
    } = props;

    const [draft, setDraft] = useAgentSessionState(activeTaskId, '');
    const [files, setFiles] = useAgentSessionState<File[]>(activeTaskId, []);
    const [browserElements, setBrowserElements] = useState<DesktopBrowserPickedElement[]>([]);
    const [slashMenuDismissed, setSlashMenuDismissed] = useState(false);
    const [slashCommandIndex, setSlashCommandIndex] = useState(0);
    const [isPromptalizing, setIsPromptalizing] = useState(false);
    const [isDraggingFiles, setIsDraggingFiles] = useState(false);

    const [sessionMentionOpen, setSessionMentionOpen] = useState(false);
    const [sessionMentionQuery, setSessionMentionQuery] = useState('');
    const [sessionMentionTriggerIndex, setSessionMentionTriggerIndex] = useState(-1);
    const [sessionMentionIndex, setSessionMentionIndex] = useState(0);
    const [availableSessions, setAvailableSessions] = useState<SessionSummaryItem[]>([]);
    const [mentionWorkspaceFiles, setMentionWorkspaceFiles] = useState<WorkspaceMentionFile[]>([]);
    const workspaceMentionCacheRef = useRef<{ key: string; files: WorkspaceMentionFile[]; at: number; inflightKey?: string }>({
      key: '',
      files: [],
      at: 0,
    });
    const sessionMentionCacheRef = useRef<{ key: string; sessions: SessionSummaryItem[]; at: number; inflightKey?: string }>({
      key: '',
      sessions: [],
      at: 0,
    });
    const composerLayoutRef = useRef<{ taskId?: string | null; width: number; draft: string; length: number; newlines: number; height: number; overflow: 'auto' | 'hidden' }>({
      taskId: undefined,
      width: -1,
      draft: '',
      length: -1,
      newlines: 0,
      height: -1,
      overflow: 'hidden',
    });

    const [accessMenuOpen, setAccessMenuOpen] = useState(false);
    const [designMenuOpen, setDesignMenuOpen] = useState(false);
    const [outputMenuOpen, setOutputMenuOpen] = useState(false);
    const [tempMenuOpen, setTempMenuOpen] = useState(false);
    const [customOutputDraft, setCustomOutputDraft] = useState(customOutputPrompt);
    const [tempDraft, setTempDraft] = useState('');

    const composerRef = useRef<HTMLTextAreaElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const dragDepthRef = useRef(0);
    const accessMenuRef = useRef<HTMLDivElement>(null);
    const designMenuRef = useRef<HTMLDivElement>(null);
    const outputMenuRef = useRef<HTMLDivElement>(null);
    const tempMenuRef = useRef<HTMLDivElement>(null);
    const composerFocusedRef = useRef(false);
    const lastActiveNotifiedRef = useRef(false);
    const lastEscapeAtRef = useRef(0);
    const appliedRestoredSeqRef = useRef(0);
    const historyCursorRef = useRef<number | null>(null);
    const stashedDraftRef = useRef('');

    const draftRef = useRef(draft);
    draftRef.current = draft;
    const filesRef = useRef(files);
    filesRef.current = files;
    const browserElementsRef = useRef(browserElements);
    browserElementsRef.current = browserElements;

    useEffect(() => {
      if (!restoredDraft || restoredDraft.seq <= appliedRestoredSeqRef.current) return;
      if (restoredDraft.taskId !== activeTaskId) return;
      appliedRestoredSeqRef.current = restoredDraft.seq;
      if (restoredDraft.files?.length) setFiles([...restoredDraft.files]);
      setDraft(restoredDraft.prompt);
      onConsumeRestoredDraft?.(restoredDraft.seq);
      requestAnimationFrame(() => composerRef.current?.focus());
    }, [restoredDraft, activeTaskId, setDraft, onConsumeRestoredDraft]);

    useEffect(() => {
      setCustomOutputDraft(customOutputPrompt);
    }, [customOutputPrompt]);

    useEffect(() => {
      setBrowserElements([]);
      setSessionMentionOpen(false);
      historyCursorRef.current = null;
      stashedDraftRef.current = '';
      dragDepthRef.current = 0;
      setIsDraggingFiles(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }, [activeTaskId]);

    useEffect(() => {
      const resetDrag = () => {
        dragDepthRef.current = 0;
        setIsDraggingFiles(false);
      };
      const preventWindowFileDrop = (event: globalThis.DragEvent) => {
        if (!dragIncludesFiles(event)) return;
        event.preventDefault();
        resetDrag();
      };
      window.addEventListener('dragover', preventWindowFileDrop);
      window.addEventListener('drop', preventWindowFileDrop);
      window.addEventListener('dragend', resetDrag);
      return () => {
        window.removeEventListener('dragover', preventWindowFileDrop);
        window.removeEventListener('drop', preventWindowFileDrop);
        window.removeEventListener('dragend', resetDrag);
      };
    }, []);

    const hasDraft = draft.trim().length > 0;
    useEffect(() => {
      const nextActive = composerFocusedRef.current || hasDraft;
      if (nextActive !== lastActiveNotifiedRef.current) {
        lastActiveNotifiedRef.current = nextActive;
        onComposerActiveChange?.(nextActive);
      }
    }, [hasDraft, onComposerActiveChange]);

    const overlayOpen = accessMenuOpen || designMenuOpen || outputMenuOpen || tempMenuOpen;
    useEffect(() => {
      onOverlayOpenChange?.(overlayOpen);
    }, [overlayOpen, onOverlayOpenChange]);

    useEffect(() => {
      if (!overlayOpen) return;
      const closeOutside = (event: PointerEvent) => {
        if (accessMenuOpen && !accessMenuRef.current?.contains(event.target as Node)) setAccessMenuOpen(false);
        if (designMenuOpen && !designMenuRef.current?.contains(event.target as Node)) setDesignMenuOpen(false);
        if (outputMenuOpen && !outputMenuRef.current?.contains(event.target as Node)) setOutputMenuOpen(false);
        if (tempMenuOpen && !tempMenuRef.current?.contains(event.target as Node)) setTempMenuOpen(false);
      };
      const closeOnEscape = (event: globalThis.KeyboardEvent) => {
        if (event.key === 'Escape') {
          setAccessMenuOpen(false);
          setDesignMenuOpen(false);
          setOutputMenuOpen(false);
          setTempMenuOpen(false);
        }
      };
      document.addEventListener('pointerdown', closeOutside);
      document.addEventListener('keydown', closeOnEscape);
      return () => {
        document.removeEventListener('pointerdown', closeOutside);
        document.removeEventListener('keydown', closeOnEscape);
      };
    }, [overlayOpen, accessMenuOpen, designMenuOpen, outputMenuOpen, tempMenuOpen]);

    useLayoutEffect(() => {
      const textarea = composerRef.current;
      if (!textarea) return;
      const SINGLE_LINE_HEIGHT = 34;
      const maxHeight = 260;
      const prev = composerLayoutRef.current;
      const width = textarea.clientWidth;
      if (!draft) {
        if (prev.height !== SINGLE_LINE_HEIGHT) {
          textarea.style.height = `${SINGLE_LINE_HEIGHT}px`;
        }
        if (prev.overflow !== 'hidden') {
          textarea.style.overflowY = 'hidden';
        }
        if (textarea.scrollTop !== 0) textarea.scrollTop = 0;
        composerLayoutRef.current = { taskId: activeTaskId, width, draft: '', length: 0, newlines: 0, height: SINGLE_LINE_HEIGHT, overflow: 'hidden' };
        return;
      }
      const sameBox = prev.taskId === activeTaskId && prev.width === width;
      if (sameBox && prev.draft === draft) return;
      let newlines = 0;
      for (let i = 0; i < draft.length; i += 1) {
        if (draft.charCodeAt(i) === 10) newlines += 1;
      }
      const growing = sameBox && draft.length > prev.length && newlines >= prev.newlines;
      if (growing && prev.height >= maxHeight && prev.overflow === 'auto') {
        composerLayoutRef.current = { taskId: activeTaskId, width, draft, length: draft.length, newlines, height: prev.height, overflow: 'auto' };
        return;
      }
      const previousScrollTop = textarea.scrollTop;
      if (!growing || prev.height <= 0) {
        textarea.style.height = 'auto';
      }
      const contentHeight = textarea.scrollHeight;
      const nextHeight = newlines === 0 && contentHeight < SINGLE_LINE_HEIGHT + 22
        ? SINGLE_LINE_HEIGHT
        : Math.min(maxHeight, Math.max(SINGLE_LINE_HEIGHT, contentHeight));
      const nextOverflow: 'auto' | 'hidden' = contentHeight > maxHeight ? 'auto' : 'hidden';
      if (!growing || prev.height <= 0 || nextHeight !== prev.height) {
        textarea.style.height = `${nextHeight}px`;
      }
      if (nextOverflow !== prev.overflow) {
        textarea.style.overflowY = nextOverflow;
      }
      textarea.scrollTop = contentHeight > maxHeight ? previousScrollTop : 0;
      composerLayoutRef.current = { taskId: activeTaskId, width, draft, length: draft.length, newlines, height: nextHeight, overflow: nextOverflow };
    }, [draft, activeTaskId]);

    const matchingSlashCommands = useMemo(
      () => matchSlashCommands(draft, slashMenuDismissed),
      [draft, slashMenuDismissed],
    );
    const slashMenuOpen = matchingSlashCommands.length > 0;
    const safeSlashCommandIndex = Math.min(slashCommandIndex, Math.max(0, matchingSlashCommands.length - 1));

    const checkMentionTrigger = (text: string, cursorPos: number) => {
      const beforeCursor = text.slice(0, cursorPos);
      const lastAt = beforeCursor.lastIndexOf('@');
      if (lastAt === -1) {
        setSessionMentionOpen(false);
        return;
      }
      if (lastAt > 0 && !/\s/.test(text[lastAt - 1])) {
        setSessionMentionOpen(false);
        return;
      }
      const query = beforeCursor.slice(lastAt + 1);
      if (query.includes('\n') || query.includes(']') || query.length > 50) {
        setSessionMentionOpen(false);
        return;
      }
      setSessionMentionTriggerIndex(lastAt);
      const cleanQuery = query.replace(/^[\["']+/, '');
      setSessionMentionQuery(cleanQuery);
      setSessionMentionIndex(0);
      setSessionMentionOpen(true);
      const sessionKey = activeTaskId ?? '';
      const sessionCache = sessionMentionCacheRef.current;
      if (window.orvixDesktop?.listSessions) {
        if (sessionCache.key === sessionKey && Date.now() - sessionCache.at < 10_000) {
          setAvailableSessions(current => (current === sessionCache.sessions ? current : sessionCache.sessions));
        } else if (sessionCache.inflightKey !== sessionKey) {
          sessionMentionCacheRef.current = { ...sessionCache, inflightKey: sessionKey };
          void window.orvixDesktop.listSessions(activeTaskId).then(items => {
            if (Array.isArray(items)) {
              sessionMentionCacheRef.current = { key: sessionKey, sessions: items, at: Date.now() };
              setAvailableSessions(items);
            } else if (sessionMentionCacheRef.current.inflightKey === sessionKey) {
              sessionMentionCacheRef.current.inflightKey = undefined;
            }
          }).catch(() => {
            if (sessionMentionCacheRef.current.inflightKey === sessionKey) {
              sessionMentionCacheRef.current.inflightKey = undefined;
            }
          });
        }
      }
      const cacheKey = `${activeTaskId ?? ''}:${workspaces.join('|')}`;
      const cache = workspaceMentionCacheRef.current;
      if (activeTaskId && workspaces.length > 0 && window.orvixDesktop?.listAgentWorkspaceFiles) {
        if (cache.key === cacheKey && Date.now() - cache.at < 10_000) {
          setMentionWorkspaceFiles(current => (current === cache.files ? current : cache.files));
        } else if (cache.inflightKey !== cacheKey) {
          workspaceMentionCacheRef.current = { ...cache, inflightKey: cacheKey };
          void Promise.allSettled(
            workspaces.slice(0, 3).map(root => window.orvixDesktop!.listAgentWorkspaceFiles(activeTaskId, root)),
          ).then(results => {
            const collected: WorkspaceMentionFile[] = [];
            for (const r of results) {
              if (r.status === 'fulfilled') {
                for (const f of r.value.files) {
                  collected.push({ path: f.path, relativePath: f.relativePath || f.path });
                }
              }
            }
            workspaceMentionCacheRef.current = { key: cacheKey, files: collected, at: Date.now() };
            setMentionWorkspaceFiles(collected);
          }).catch(() => {
            if (workspaceMentionCacheRef.current.inflightKey === cacheKey) {
              workspaceMentionCacheRef.current.inflightKey = undefined;
            }
          });
        }
      } else if (mentionWorkspaceFiles.length > 0) {
        setMentionWorkspaceFiles([]);
      }
    };

    const insertMentionText = (insertion: string) => {
      const textarea = composerRef.current;
      const cursorPos = textarea?.selectionStart ?? draft.length;
      const atIndex = sessionMentionTriggerIndex >= 0 ? sessionMentionTriggerIndex : draft.lastIndexOf('@');
      if (atIndex < 0) return;
      const beforeAt = draft.slice(0, atIndex);
      const afterCursor = draft.slice(cursorPos);
      const nextDraft = `${beforeAt}${insertion}${afterCursor}`;
      setDraft(nextDraft);
      setSessionMentionOpen(false);
      requestAnimationFrame(() => {
        if (textarea) {
          textarea.focus();
          const nextPos = atIndex + insertion.length;
          textarea.setSelectionRange(nextPos, nextPos);
        }
      });
    };

    const selectMentionSession = (session: SessionSummaryItem) => {
      insertMentionText(`@["${session.title}"] `);
    };

    const selectMentionFile = (file: WorkspaceMentionFile) => {
      const rel = (file.relativePath || file.path).replace(/\\/g, '/');
      insertMentionText(/\s/.test(rel) ? `@"${rel}" ` : `@${rel} `);
    };

    const mentionCandidates = useMemo(
      () => (sessionMentionOpen ? buildMentionCandidates(availableSessions, sessionMentionQuery, mentionWorkspaceFiles) : []),
      [sessionMentionOpen, availableSessions, sessionMentionQuery, mentionWorkspaceFiles],
    );

    const handlePromptalize = useCallback(async () => {
      if (isPromptalizing) return;
      const raw = draftRef.current.trim();
      const clean = raw.replace(/^\/promptalize(?:\s+|$)/i, '').trim();
      if (!clean) {
        onNotice('Type your raw ideas or prompt after /promptalize (e.g. /promptalize snake game in html)');
        composerRef.current?.focus();
        return;
      }

      setIsPromptalizing(true);
      try {
        const response = await window.orvixDesktop?.promptalize({
          prompt: clean,
          modelId: activeModelId,
          variant: activeThinkingVariant,
        });

        if (response?.ok && response.prompt) {
          setDraft(response.prompt);
          onNotice('');
          requestAnimationFrame(() => {
            if (composerRef.current) {
              composerRef.current.focus();
              composerRef.current.selectionStart = composerRef.current.value.length;
              composerRef.current.selectionEnd = composerRef.current.value.length;
            }
          });
        } else {
          onNotice(response?.error || 'Promptalize was unable to optimize the prompt.');
        }
      } catch (err) {
        onNotice(err instanceof Error ? err.message : 'Promptalize encountered an error.');
      } finally {
        setIsPromptalizing(false);
      }
    }, [isPromptalizing, activeModelId, activeThinkingVariant, setDraft, onNotice]);

    const selectSlashCommand = useCallback((cmd: string) => {
      if (cmd === '/compact') {
        setSlashMenuDismissed(true);
        setDraft('');
        onCompact();
        return;
      }
      if (cmd === '/rollback') {
        setSlashMenuDismissed(true);
        setDraft('');
        onOpenCheckpoints();
        return;
      }
      if (cmd === '/rewind') {
        setSlashMenuDismissed(true);
        setDraft('');
        onOpenRewind?.();
        return;
      }
      if (cmd === '/promptalize') {
        setDraft('/promptalize ');
        setSlashMenuDismissed(true);
        onNotice('');
        requestAnimationFrame(() => composerRef.current?.focus());
        return;
      }
      if (cmd === '/create-new') {
        setDraft(WEBSITE_PROMPT_TEMPLATE);
        setSlashMenuDismissed(true);
        onNotice('');
        requestAnimationFrame(() => {
          if (!composerRef.current) return;
          composerRef.current.focus();
          const gaps = findTemplateGaps(WEBSITE_PROMPT_TEMPLATE);
          if (gaps.length > 0) {
            composerRef.current.setSelectionRange(gaps[0].start, gaps[0].end);
          }
        });
        return;
      }
      if (cmd === '/3d-website') {
        setDraft('/3d-website ');
        setSlashMenuDismissed(true);
        onNotice('');
        requestAnimationFrame(() => composerRef.current?.focus());
        return;
      }
      if (cmd === '/swarm') {
        setDraft('/swarm ');
        setSlashMenuDismissed(true);
        onNotice('');
        requestAnimationFrame(() => composerRef.current?.focus());
        return;
      }
      if (cmd in SLASH_TEMPLATE_MAP) {
        const template = SLASH_TEMPLATE_MAP[cmd];
        setDraft(template);
        setSlashMenuDismissed(true);
        onNotice('');
        requestAnimationFrame(() => composerRef.current?.focus());
      }
    }, [onCompact, onOpenCheckpoints, onOpenRewind, onNotice, setDraft]);

    useImperativeHandle(ref, () => ({
      focus() {
        composerRef.current?.focus();
      },
      focusRange(start: number, end: number) {
        composerRef.current?.focus();
        composerRef.current?.setSelectionRange(start, end);
      },
      getDraft() {
        return draftRef.current;
      },
      setDraft(value: string) {
        setDraft(value);
      },
      clearInput() {
        setDraft('');
        historyCursorRef.current = null;
        stashedDraftRef.current = '';
        setSlashMenuDismissed(false);
        setFiles([]);
        setBrowserElements([]);
        if (fileInputRef.current) fileInputRef.current.value = '';
      },
      clearFileInput() {
        if (fileInputRef.current) fileInputRef.current.value = '';
      },
      resetSlashDismissed() {
        setSlashMenuDismissed(false);
      },
      getFiles() {
        return filesRef.current;
      },
      getBrowserElements() {
        return browserElementsRef.current;
      },
      loadQueuedMessage(prompt: string, attachments: File[]) {
        setDraft(prompt);
        setFiles(attachments);
        requestAnimationFrame(() => composerRef.current?.focus());
      },
      mergeBrowserElement(element: DesktopBrowserPickedElement) {
        const current = browserElementsRef.current;
        return current.some(item => item.selector === element.selector && item.url === element.url)
          ? current
          : [...current, element];
      },
      appendInstruction(instruction: string, element?: DesktopBrowserPickedElement) {
        let next = browserElementsRef.current;
        if (element) {
          next = next.some(item => item.selector === element.selector && item.url === element.url)
            ? next
            : [...next, element];
          setBrowserElements(next);
        }
        if (instruction) {
          setDraft(current => (current.trim() ? `${current.trim()}\n${instruction}` : instruction));
        }
        composerRef.current?.focus();
        return next;
      },
      runSlashCommand(command: string) {
        selectSlashCommand(command);
      },
      addDroppedFiles(files: File[]) {
        addFiles(files);
      },
    }), [selectSlashCommand, setDraft, setFiles, onNotice]);

    const addFiles = (selected: FileList | File[] | null) => {
      const incoming = Array.from(selected ?? []);
      if (!incoming.length) return;
      const seen = new Set(filesRef.current.map(fileIdentity));
      const unique = incoming.filter(file => {
        const identity = fileIdentity(file);
        if (seen.has(identity)) return false;
        seen.add(identity);
        return true;
      });
      if (!unique.length) {
        onNotice('Those files are already attached.');
        return;
      }
      const combined = [...filesRef.current, ...unique];
      setFiles(combined);
    };

    const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
      if (!dragIncludesFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      dragDepthRef.current += 1;
      setIsDraggingFiles(true);
    };

    const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
      if (!dragIncludesFiles(event) && !event.dataTransfer?.files?.length) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };

    const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
      if (!isDraggingFiles) return;
      event.preventDefault();
      event.stopPropagation();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setIsDraggingFiles(false);
    };

    const handleDrop = (event: DragEvent<HTMLDivElement>) => {
      const dropped = Array.from(event.dataTransfer?.files ?? []);
      if (!dragIncludesFiles(event) && !dropped.length) return;
      event.preventDefault();
      event.stopPropagation();
      dragDepthRef.current = 0;
      setIsDraggingFiles(false);
      if (dropped.length) addFiles(dropped);
    };

    const triggerQueue = () => {
      const prompt = draftRef.current.trim();
      const attached = filesRef.current;
      if (!prompt && attached.length === 0) return;
      onQueueMessage(prompt, [...attached]);
      setDraft('');
      setFiles([]);
      if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const triggerSteer = async () => {
      const text = draftRef.current.trim();
      const ok = await onSteer(text);
      if (ok) {
        setDraft('');
      }
    };

    const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (sessionMentionOpen) {
        if (event.key === 'Escape') {
          event.preventDefault();
          setSessionMentionOpen(false);
          return;
        }
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setSessionMentionIndex(i => (i + 1) % Math.max(1, mentionCandidates.length));
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setSessionMentionIndex(i => (i - 1 + Math.max(1, mentionCandidates.length)) % Math.max(1, mentionCandidates.length));
          return;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          if (mentionCandidates.length > 0) {
            event.preventDefault();
            const chosen = mentionCandidates[sessionMentionIndex] || mentionCandidates[0];
            if (chosen.kind === 'file') selectMentionFile(chosen.file);
            else selectMentionSession(chosen.session);
            return;
          }
        }
      }
      if (slashMenuOpen && matchingSlashCommands.length > 0) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setSlashCommandIndex(i => (i + 1) % matchingSlashCommands.length);
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setSlashCommandIndex(i => (i - 1 + matchingSlashCommands.length) % matchingSlashCommands.length);
          return;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          event.preventDefault();
          selectSlashCommand(matchingSlashCommands[safeSlashCommandIndex].command);
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          setSlashMenuDismissed(true);
          return;
        }
      }
      if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !slashMenuOpen && !sessionMentionOpen) {
        const gaps = findTemplateGaps(draft);
        if (gaps.length > 0) {
          event.preventDefault();
          const cursorPos = composerRef.current?.selectionStart ?? 0;
          if (event.shiftKey) {
            const prevGap = [...gaps].reverse().find(g => g.end <= cursorPos || g.start < cursorPos);
            const target = prevGap || gaps[gaps.length - 1];
            composerRef.current?.setSelectionRange(target.start, target.end);
          } else {
            const nextGap = gaps.find(g => g.start >= (composerRef.current?.selectionEnd ?? cursorPos));
            const target = nextGap || gaps[0];
            composerRef.current?.setSelectionRange(target.start, target.end);
          }
          return;
        }
      }
      if (!overlayOpen && !slashMenuOpen && !sessionMentionOpen) {
        const textarea = composerRef.current;
        const selStart = textarea?.selectionStart ?? 0;
        const selEnd = textarea?.selectionEnd ?? 0;
        const isSingleLine = !draft.includes('\n');
        if (
          event.key === 'ArrowUp' &&
          promptHistory.length > 0 &&
          ((!draft && selStart === 0 && selEnd === 0) ||
            (historyCursorRef.current !== null && (isSingleLine || (selStart === 0 && selEnd === 0))))
        ) {
          event.preventDefault();
          if (historyCursorRef.current === null) {
            stashedDraftRef.current = draft;
            historyCursorRef.current = promptHistory.length - 1;
          } else {
            historyCursorRef.current = Math.max(0, historyCursorRef.current - 1);
          }
          const nextText = promptHistory[historyCursorRef.current] ?? '';
          setDraft(nextText);
          requestAnimationFrame(() => {
            if (composerRef.current) {
              composerRef.current.setSelectionRange(nextText.length, nextText.length);
            }
          });
          return;
        }
        if (
          event.key === 'ArrowDown' &&
          historyCursorRef.current !== null &&
          (isSingleLine || (selStart === draft.length && selEnd === draft.length))
        ) {
          event.preventDefault();
          if (historyCursorRef.current < promptHistory.length - 1) {
            historyCursorRef.current += 1;
            const nextText = promptHistory[historyCursorRef.current] ?? '';
            setDraft(nextText);
            requestAnimationFrame(() => {
              if (composerRef.current) {
                composerRef.current.setSelectionRange(nextText.length, nextText.length);
              }
            });
          } else {
            historyCursorRef.current = null;
            const restored = stashedDraftRef.current;
            setDraft(restored);
            requestAnimationFrame(() => {
              if (composerRef.current) {
                composerRef.current.setSelectionRange(restored.length, restored.length);
              }
            });
          }
          return;
        }
      }
      if (event.key === 'Escape' && !overlayOpen && !slashMenuOpen && !sessionMentionOpen && !draft.trim() && hasTurns) {
        const now = Date.now();
        if (now - lastEscapeAtRef.current <= 700) {
          event.preventDefault();
          event.stopPropagation();
          lastEscapeAtRef.current = 0;
          onOpenRewind?.();
          return;
        }
        lastEscapeAtRef.current = now;
        return;
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        const trimmed = draft.trim().toLowerCase();
        if (/^\/promptalize(?:\s|$)/i.test(draft.trim())) {
          void handlePromptalize();
          return;
        }
        if (trimmed === '/rollback') {
          selectSlashCommand('/rollback');
          return;
        }
        if (trimmed === '/rewind') {
          selectSlashCommand('/rewind');
          return;
        }
        if (runningRequestId) {
          triggerQueue();
          return;
        }
        onSendPrompt(draftRef.current, filesRef.current, browserElementsRef.current);
      }
    };

    return (
      <div className="agent-composer-block">
        {slashMenuOpen && (
          <div id="agent-slash-suggestions" className="agent-slash-menu" role="listbox" aria-label="Agent commands">
            {matchingSlashCommands.map((cmd, idx) => (
              <button
                key={cmd.command}
                type="button"
                role="option"
                aria-selected={idx === safeSlashCommandIndex}
                className={`agent-slash-option${idx === safeSlashCommandIndex ? ' is-selected' : ''}`}
                onMouseDown={event => event.preventDefault()}
                onClick={() => selectSlashCommand(cmd.command)}
              >
                <span className="agent-slash-icon">{renderSlashIcon(cmd.command)}</span>
                <span className="agent-slash-name">{cmd.label.replace(/^\//, '')}</span>
                <span className="agent-slash-description">{cmd.description}</span>
              </button>
            ))}
          </div>
        )}
        {sessionMentionOpen && (
          <SessionMentionMenu
            sessions={availableSessions}
            workspaceFiles={mentionWorkspaceFiles}
            candidates={mentionCandidates}
            filterQuery={sessionMentionQuery}
            selectedIndex={sessionMentionIndex}
            onSelect={selectMentionSession}
            onSelectFile={selectMentionFile}
            onClose={() => setSessionMentionOpen(false)}
          />
        )}
        {autoStepDownNotice && autoStepDownNotice.taskId === activeTaskId && (
          <div className="agent-auto-step-down-pill" role="status" aria-live="polite">
            <div className="agent-auto-step-down-content">
              <Sparkles size={13} className="agent-auto-step-down-icon" />
              <span className="agent-auto-step-down-text">
                Website built with <strong>Design MAX</strong>. Continue designing sections in <strong>MAX</strong> or edit in <strong>Default</strong>.
              </span>
            </div>
            <div className="agent-auto-step-down-actions">
              <button
                type="button"
                className="agent-auto-step-down-btn"
                title="Design sections in MAX with Bento grids, kinetic typography & GSAP motion"
                onClick={onRestoreMax}
              >
                <RotateCcw size={11} />
                <span>Design in MAX</span>
              </button>
              <button
                type="button"
                className="agent-auto-step-down-btn"
                title="Always keep Design MAX active across turns (disables auto step-down in Settings)"
                onClick={onKeepMaxAlways}
              >
                <span>Keep MAX always</span>
              </button>
              <button
                type="button"
                className="agent-auto-step-down-dismiss"
                aria-label="Dismiss notice"
                title="Dismiss notice"
                onClick={onDismissAutoStepDown}
              >
                <X size={12} />
              </button>
            </div>
          </div>
        )}
        <div
          className={`agent-composer${isDraggingFiles ? ' is-dragging-files' : ''}`}
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {files.length > 0 && (
            <div className="agent-attachments" role="group" aria-label="Attachments">
              {files.map((file, index) => {
                const preview = attachmentPreviewUrl(file);
                const removeFile = () => setFiles(current => current.filter((_, itemIndex) => itemIndex !== index));
                const key = `${file.name}-${index}`;
                return preview ? (
                  <figure className="agent-attachment is-image" key={key} title={file.name}>
                    <img src={preview} alt={file.name} loading="lazy" />
                    <figcaption>{file.name}</figcaption>
                    <button type="button" className="agent-attachment-remove" aria-label={`Remove ${file.name}`} onClick={removeFile}>
                      <X size={11} />
                    </button>
                  </figure>
                ) : (
                  <span className="agent-attachment is-file" key={key} title={file.name}>
                    <Paperclip size={12} />
                    <span className="agent-attachment-name">{file.name}</span>
                    <button type="button" className="agent-attachment-remove" aria-label={`Remove ${file.name}`} onClick={removeFile}>
                      <X size={11} />
                    </button>
                  </span>
                );
              })}
            </div>
          )}
          <textarea
            ref={composerRef}
            value={draft}
            onFocus={() => {
              composerFocusedRef.current = true;
              if (!lastActiveNotifiedRef.current) {
                lastActiveNotifiedRef.current = true;
                onComposerActiveChange?.(true);
              }
              onPrepareWorkerNow?.();
            }}
            onBlur={() => {
              composerFocusedRef.current = false;
              const nextActive = draftRef.current.trim().length > 0;
              if (nextActive !== lastActiveNotifiedRef.current) {
                lastActiveNotifiedRef.current = nextActive;
                onComposerActiveChange?.(nextActive);
              }
            }}
            onChange={event => {
              const nextVal = event.target.value;
              historyCursorRef.current = null;
              setDraft(nextVal);
              setSlashMenuDismissed(false);
              checkMentionTrigger(nextVal, event.target.selectionStart ?? nextVal.length);
            }}
            onClick={event => {
              const textarea = event.currentTarget;
              checkMentionTrigger(textarea.value, textarea.selectionStart ?? textarea.value.length);
            }}
            onKeyUp={event => {
              if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
                const textarea = event.currentTarget;
                checkMentionTrigger(textarea.value, textarea.selectionStart ?? textarea.value.length);
              }
            }}
            onKeyDown={onComposerKeyDown}
            disabled={isPromptalizing}
            placeholder={
              isPromptalizing
                ? 'Optimizing prompt...'
                : hasTurns
                  ? 'Continue the task, or ask for a change… (@file, /command, Ctrl+K)'
                  : 'Describe what you want to build, fix, or explore… (@file, /command, Ctrl+K)'
            }
            aria-label="Agent prompt"
            aria-haspopup="listbox"
            aria-expanded={slashMenuOpen}
            aria-controls={slashMenuOpen ? 'agent-slash-suggestions' : undefined}
            rows={1}
          />
          {browserElements.length > 0 && (
            <div className="agent-element-boxes" aria-label="Selected website areas">
              {browserElements.map((el, index) => (
                <div key={`el-${el.selector}-${index}`} className="agent-element-box" title={`${el.selector}\n${el.url}`}>
                  {el.previewDataUrl ? (
                    <img className="agent-element-box-thumb" src={el.previewDataUrl} alt={`Selected ${el.label}`} />
                  ) : (
                    <span className="agent-element-box-icon"><Compass size={14} /></span>
                  )}
                  <div className="agent-element-box-meta">
                    <div className="agent-element-box-head">
                      <code className="agent-element-box-tag">&lt;{el.label}&gt;</code>
                      <span className="agent-element-box-dims">{el.rect.width}×{el.rect.height}</span>
                    </div>
                    <span className="agent-element-box-sub">{el.text || el.selector}</span>
                  </div>
                  <button
                    type="button"
                    className="agent-element-box-remove"
                    aria-label={`Remove ${el.label}`}
                    title="Remove selected area"
                    onClick={() => setBrowserElements(current => current.filter((_, itemIndex) => itemIndex !== index))}
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="agent-composer-toolbar">
            <div className="agent-composer-left">
              <input ref={fileInputRef} type="file" multiple hidden onChange={event => addFiles(event.target.files)} />
              {uiElements.showAttachmentsButton && (
                <button
                  className="agent-icon-button"
                  aria-label="Add attachments"
                  title="Add attachments, or drag files onto the composer"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Plus size={15} />
                </button>
              )}
              {uiElements.showAccessModeControl && (
                <div className="agent-access-wrap" ref={accessMenuRef}>
                  <button
                    type="button"
                    className={`agent-access${accessMode === 'Plan' ? ' is-plan' : accessMode === 'Full access' ? ' is-full' : ''}`}
                    aria-label={`Access mode: ${accessMode}`}
                    aria-haspopup="menu"
                    aria-expanded={accessMenuOpen}
                    onClick={() => setAccessMenuOpen(open => !open)}
                  >
                    <span className="agent-access-icon">!</span>
                    {accessMode === 'Full access' ? 'Full' : accessMode}
                  </button>
                  {accessMenuOpen && (
                    <div className="agent-access-menu" role="menu" aria-label="Choose access mode">
                      {(['Plan', 'Full access', 'Controlled'] as const).map(option => (
                        <button
                          key={option}
                          type="button"
                          role="menuitemradio"
                          aria-checked={accessMode === option}
                          className={accessMode === option ? 'selected' : ''}
                          onClick={() => {
                            onAccessModeChange(option);
                            setAccessMenuOpen(false);
                          }}
                        >
                          <span>{option === 'Full access' ? 'Full' : option}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {uiElements.showDesignProfileControl && (
                <div className="agent-access-wrap agent-design-review-wrap" ref={designMenuRef}>
                  <button
                    type="button"
                    className="agent-design-review"
                    aria-label={`Website design profile: ${designProfileLabelText}`}
                    aria-haspopup="menu"
                    aria-expanded={designMenuOpen}
                    disabled={Boolean(runningRequestId)}
                    onClick={() => setDesignMenuOpen(open => !open)}
                  >
                    {designProfileLabelText}
                  </button>
                  {designMenuOpen && (
                    <div className="agent-access-menu agent-design-profile-menu" role="menu" aria-label="Choose website design profile">
                      {([
                        { value: 'none', label: 'None' },
                        { value: 'normal', label: 'Default' },
                        { value: 'medium', label: 'Design Medium' },
                        { value: 'app', label: 'Design App' },
                        { value: 'max', label: 'Design MAX' },
                      ] as const).map(option => (
                        <button
                          key={option.value}
                          type="button"
                          role="menuitemradio"
                          aria-checked={designProfile === option.value}
                          className={designProfile === option.value ? 'selected' : ''}
                          onClick={() => {
                            onDesignProfileChange(option.value);
                            setDesignMenuOpen(false);
                          }}
                        >
                          <span>{option.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {uiElements.showOutputStyleControl && (
                <div className="agent-access-wrap agent-output-style-wrap" ref={outputMenuRef}>
                  <button
                    type="button"
                    className={`agent-access agent-output-style${outputProfile === 'custom' ? ' is-custom' : ''}`}
                    aria-label={`Response style profile: ${outputProfileLabel(outputProfile)}`}
                    title={`Response style: ${outputProfileLabel(outputProfile)}${customOutputPrompt ? ' (with custom instructions)' : ''}`}
                    aria-haspopup="menu"
                    aria-expanded={outputMenuOpen}
                    disabled={Boolean(runningRequestId)}
                    onClick={() => setOutputMenuOpen(open => !open)}
                  >
                    <span>{outputProfileShortLabel(outputProfile)}</span>
                  </button>
                  {outputMenuOpen && (
                    <div className="agent-access-menu agent-output-style-menu" role="menu" aria-label="Choose response output style">
                      {AGENT_OUTPUT_PROFILES.map(option => (
                        <button
                          key={option.value}
                          type="button"
                          role="menuitemradio"
                          aria-checked={outputProfile === option.value}
                          className={outputProfile === option.value ? 'selected' : ''}
                          onClick={() => {
                            onSaveOutputStyle(option.value);
                            setOutputMenuOpen(false);
                          }}
                        >
                          <span>{option.label}</span>
                          <small>{option.summary}</small>
                        </button>
                      ))}
                      <form
                        className="agent-temp-custom agent-output-custom"
                        onSubmit={event => {
                          event.preventDefault();
                          const sanitized = sanitizeCustomOutputPrompt(customOutputDraft);
                          const nextProfile = sanitized
                            ? (outputProfile === 'concise' ? 'custom' : outputProfile)
                            : (outputProfile === 'custom' ? 'concise' : outputProfile);
                          setCustomOutputDraft(sanitized);
                          onSaveOutputStyle(nextProfile, sanitized);
                          setOutputMenuOpen(false);
                        }}
                      >
                        <input
                          type="text"
                          value={customOutputDraft}
                          placeholder="Custom tone rule (optional)..."
                          aria-label="Custom response style rule"
                          maxLength={1200}
                          onChange={event => setCustomOutputDraft(event.target.value)}
                        />
                        <button type="submit"><span>Apply</span></button>
                      </form>
                      <button
                        type="button"
                        className="agent-output-manage-link"
                        onClick={() => {
                          setOutputMenuOpen(false);
                          window.dispatchEvent(new CustomEvent('orvix:navigate', { detail: { page: 'settings', settingsTab: 'agent' } }));
                        }}
                      >
                        <span>Customize all behaviors in Settings →</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
              {uiElements.showTemperatureControl && (
                <div className="agent-access-wrap" ref={tempMenuRef}>
                  <button
                    type="button"
                    className="agent-access"
                    aria-label={tempSupported ? `Model temperature: ${modelTemperature.toFixed(2)}` : 'Model temperature unavailable for this model'}
                    title={tempSupported ? `Model temperature: ${modelTemperature.toFixed(2)}` : 'This model uses fixed sampling — temperature cannot be changed'}
                    aria-haspopup="menu"
                    aria-expanded={tempMenuOpen}
                    disabled={!tempSupported}
                    onClick={() => setTempMenuOpen(open => !open)}
                  >
                    Temp {modelTemperature.toFixed(2)}
                  </button>
                  {tempMenuOpen && (
                    <div className="agent-access-menu" role="menu" aria-label="Choose model temperature">
                      {([0, 0.1, 0.3, 0.5, 0.7, 1] as const).map(value => (
                        <button
                          key={value}
                          type="button"
                          role="menuitemradio"
                          aria-checked={modelTemperature === value}
                          className={modelTemperature === value ? 'selected' : ''}
                          onClick={() => {
                            onModelTemperatureChange(value);
                            setTempDraft('');
                            setTempMenuOpen(false);
                          }}
                        >
                          <span>{value.toFixed(2)}</span>
                        </button>
                      ))}
                      <form
                        className="agent-temp-custom"
                        onSubmit={event => {
                          event.preventDefault();
                          const parsed = Number(tempDraft);
                          if (!Number.isFinite(parsed)) return;
                          const clamped = Math.min(1, Math.max(0, Math.round(parsed * 100) / 100));
                          onModelTemperatureChange(clamped);
                          setTempDraft('');
                          setTempMenuOpen(false);
                        }}
                      >
                        <input
                          type="number"
                          min={0}
                          max={1}
                          step={0.05}
                          value={tempDraft}
                          placeholder={modelTemperature.toFixed(2)}
                          aria-label="Custom temperature 0 to 1"
                          onChange={event => setTempDraft(event.target.value)}
                        />
                        <button type="submit"><span>Set</span></button>
                      </form>
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="agent-composer-right">
              <button
                type="button"
                className="agent-provider-label"
                aria-label="Choose model"
                aria-haspopup="menu"
                onClick={onOpenModelPicker}
              >
                <span>{activeModelName ?? 'Choose a model'}</span>
                <small>
                  {activeProviderLabel}
                  {activeProviderLabel && activeThinkingVariant ? ' · ' : ''}
                  {activeThinkingVariant ? thinkingLabel(activeThinkingVariant) : ''}
                </small>
                <ChevronDown size={13} />
              </button>
              {runningRequestId && runningTaskId === activeTaskId ? (
                <div className="agent-running-actions">
                  {draft.trim() && (
                    <button
                      type="button"
                      className="agent-steer-btn"
                      title="Steer agent immediately with this instruction (interrupts active tool batch and pivots)"
                      aria-label="Steer agent immediately"
                      onClick={() => void triggerSteer()}
                    >
                      <Compass size={13} />
                      <span>Steer</span>
                    </button>
                  )}
                  {(draft.trim() || files.length > 0) && (
                    <button
                      type="button"
                      className="agent-queue-btn"
                      title="Queue this message to run automatically after current turn completes"
                      aria-label="Queue message for next turn"
                      onClick={triggerQueue}
                    >
                      <ListOrdered size={13} />
                      <span>Queue</span>
                    </button>
                  )}
                  <button
                    className="agent-send agent-stop"
                    aria-label="Stop response"
                    title="Stop response"
                    onClick={() => {
                      if (runningTaskId) {
                        window.orvixDesktop?.logLive?.('warn', '[Agent] UI stop requested', { taskId: runningTaskId });
                        window.orvixDesktop?.cancelAgent(runningTaskId, 'ui-stop');
                      }
                    }}
                  >
                    <Square size={14} fill="currentColor" />
                  </button>
                </div>
              ) : (
                <button
                  className="agent-send"
                  aria-label="Send prompt"
                  title={runningRequestId ? 'Another task is running' : 'Send prompt'}
                  disabled={Boolean(runningRequestId) || isPromptalizing || (!draft.trim() && files.length === 0 && browserElements.length === 0)}
                  onClick={() => onSendPrompt(draftRef.current, filesRef.current, browserElementsRef.current)}
                >
                  <ArrowUp size={18} />
                </button>
              )}
            </div>
            {isDraggingFiles && (
              <div className="agent-drop-overlay" aria-hidden="true">
                <div className="agent-drop-overlay-inner">
                  <Paperclip size={18} />
                  <strong>Drop files to attach</strong>
                  <span>Images and documents are added to this message</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  },
);

export default AgentComposer;
