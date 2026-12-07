const { contextBridge, ipcRenderer } = require("electron");

const desktop = {
  minimize: () => ipcRenderer.invoke("orvix:minimize"),
  toggleMaximize: () => ipcRenderer.invoke("orvix:toggle-maximize"),
  isMaximized: () => ipcRenderer.invoke("orvix:is-maximized"),
  onWindowRestore: callback => {
    const listener = () => callback();
    ipcRenderer.on("orvix:window-restored", listener);
    return () => ipcRenderer.removeListener("orvix:window-restored", listener);
  },
  onMaximizeChange: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("orvix:maximize-changed", listener);
    return () => ipcRenderer.removeListener("orvix:maximize-changed", listener);
  },
  close: () => ipcRenderer.invoke("orvix:close"),
  confirmClose: () => ipcRenderer.invoke("orvix:confirm-close"),
  getUpdateState: () => ipcRenderer.invoke('orvix:update-state'),
  checkForUpdates: () => ipcRenderer.invoke('orvix:update-check'),
  downloadUpdate: () => ipcRenderer.invoke('orvix:update-download'),
  installUpdate: () => ipcRenderer.invoke('orvix:update-install'),
  onUpdateState: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('orvix:update-state', listener);
    return () => ipcRenderer.removeListener('orvix:update-state', listener);
  },
  onCloseRequested: callback => {
    const listener = () => callback();
    ipcRenderer.on("orvix:close-requested", listener);
    return () => ipcRenderer.removeListener("orvix:close-requested", listener);
  },
  listCompanionMemories: () => ipcRenderer.invoke('orvix:memory-list'),
  saveCompanionMemory: input => ipcRenderer.invoke('orvix:memory-save', input),
  forgetCompanionMemory: id => ipcRenderer.invoke('orvix:memory-forget', id),
  clearCompanionMemories: () => ipcRenderer.invoke('orvix:memory-clear'),
  configureCompanionMemory: input => ipcRenderer.invoke('orvix:memory-configure', input),
  recallCompanionMemories: input => ipcRenderer.invoke('orvix:memory-recall', input),
  onCompanionMemoryChanged: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('orvix:memory-changed', listener);
    return () => ipcRenderer.removeListener('orvix:memory-changed', listener);
  },
  listScreenSources: () => ipcRenderer.invoke('orvix:screen-sources'),
  selectScreenSource: id => ipcRenderer.invoke('orvix:screen-select',id),
  setPetCaptureExcluded: (active,lease) => ipcRenderer.invoke('orvix:screen-pet-exclusion',active,lease),
  getScreenCaptureGuard: lease => ipcRenderer.invoke('orvix:screen-capture-guard',lease),
  onScreenCaptureStopped: callback => {const listener=()=>callback();ipcRenderer.on('orvix:screen-capture-stopped',listener);return ()=>ipcRenderer.removeListener('orvix:screen-capture-stopped',listener);},
  getPetScreenBounds: () => ipcRenderer.invoke("orvix:pet-screen-bounds"),
  movePetWindow: (x, y) => ipcRenderer.send("orvix:pet-move", x, y),
  onPetPosition: callback => { const listener=(_event,value)=>callback(value);ipcRenderer.on('orvix:pet-position',listener);return ()=>ipcRenderer.removeListener('orvix:pet-position',listener); },
  updatePetOutput: value => ipcRenderer.send("orvix:pet-output-update", value),
  onPetOutput: callback => { const listener = (_event, value) => callback(value); ipcRenderer.on("orvix:pet-output", listener); ipcRenderer.send("orvix:pet-output-ready"); return () => ipcRenderer.removeListener("orvix:pet-output", listener); },
  setPetInteractive: interactive => ipcRenderer.send("orvix:pet-interactive", interactive),
  closePetWindow: () => ipcRenderer.send("orvix:pet-close"),
  getPetAgentRunning: () => ipcRenderer.invoke("orvix:pet-get-agent-running"),
  onPetAgentRunning: callback => {
    const listener = (_event, isRunning) => callback(Boolean(isRunning));
    ipcRenderer.on("orvix:pet-agent-running", listener);
    return () => ipcRenderer.removeListener("orvix:pet-agent-running", listener);
  },
  getOpenCodeStatus: () => ipcRenderer.invoke("orvix:opencode-status"),
  getAgentWorkers: () => ipcRenderer.invoke('orvix:agent-workers'),
  getOpenCodeKeepAlive: () => ipcRenderer.invoke('orvix:opencode-keepalive'),
  setOpenCodeKeepAlive: (value, taskId) => ipcRenderer.invoke('orvix:opencode-keepalive', value, taskId),
  prepareAgentWorker: (taskId, directory, modelId, buildTemperature) => ipcRenderer.invoke('orvix:agent-worker-prepare', taskId, directory, modelId, buildTemperature),
  restartAgentWorker: (taskId, directory, modelId, buildTemperature) => ipcRenderer.invoke('orvix:agent-worker-restart', taskId, directory, modelId, buildTemperature),
  getOpenCodeModels: force => ipcRenderer.invoke('orvix:opencode-models', force),
  onOpenCodeCatalog: callback => { const listener = (_event, catalog) => callback(catalog); ipcRenderer.on('orvix:opencode-catalog', listener); return () => ipcRenderer.removeListener('orvix:opencode-catalog', listener); },
  getKiloModels: force => ipcRenderer.invoke('orvix:kilo-models', force),
  createLiveToken: (profile, depth, recovery) => ipcRenderer.invoke("orvix:live-token", profile, depth, recovery),
  setVoiceRefresh: (profile, active) => ipcRenderer.send("orvix:voice-refresh", profile, active),
  getWeather: input => ipcRenderer.invoke("orvix:weather", input),
  getUserProfile: () => ipcRenderer.invoke("orvix:profile-get"),
  saveUserProfile: profile => ipcRenderer.invoke("orvix:profile-save", profile),
  cancelFastRead: id => ipcRenderer.invoke("orvix:cancel-fast-read", id),
  searchWeb: input => ipcRenderer.invoke("orvix:search", input),
  listSearchKeys: () => ipcRenderer.invoke('orvix:search-keys-list'),
  addSearchKey: input => ipcRenderer.invoke('orvix:search-keys-add', input),
  updateSearchKey: (id, input) => ipcRenderer.invoke('orvix:search-keys-update', id, input),
  deleteSearchKey: id => ipcRenderer.invoke('orvix:search-keys-delete', id),
  onSearchKeysChanged: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('orvix:search-keys-changed', listener);
    return () => ipcRenderer.removeListener('orvix:search-keys-changed', listener);
  },
  readSearchPage: input => ipcRenderer.invoke("orvix:read-search-page", input),
  searchClass10Textbook: input => ipcRenderer.invoke("orvix:class10-book-search", input),
  readClass10TextbookPages: input => ipcRenderer.invoke("orvix:class10-book-pages", input),
  onTextbookProgress: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("orvix:textbook-progress", listener);
    return () => ipcRenderer.removeListener("orvix:textbook-progress", listener);
  },
  readFile: input => ipcRenderer.invoke("orvix:live-read-file", input),
  openFastExplorer: input => ipcRenderer.invoke('orvix:fast-open-explorer', input),
  fastFileWindow: input => ipcRenderer.invoke('orvix:fast-file-window', input),
  writeFile: input => ipcRenderer.invoke("orvix:live-write-file", input),
  manageClipboard: input => ipcRenderer.invoke("orvix:clipboard", input),
  listDirectory: input => ipcRenderer.invoke("orvix:list-directory", input),
  searchFiles: input => ipcRenderer.invoke("orvix:search-files", input),
  searchContent: input => ipcRenderer.invoke("orvix:search-content", input),
  manageWindow: input => ipcRenderer.invoke("orvix:manage-window", input),
  youtubeAction: input => ipcRenderer.invoke("orvix:youtube-action", input),
  browserObserve: input => ipcRenderer.invoke("orvix:browser-observe", input),
  browserAct: input => ipcRenderer.invoke("orvix:browser-act", input),
  browserOpen: input => ipcRenderer.invoke("orvix:browser-open", input),
  browserCreateTab: input => ipcRenderer.invoke("orvix:browser-create-tab", input),
  browserCloseTab: input => ipcRenderer.invoke("orvix:browser-close-tab", input),
  browserActivateTab: input => ipcRenderer.invoke("orvix:browser-activate-tab", input),
  browserNavigate: input => ipcRenderer.invoke("orvix:browser-navigate", input),
  browserBack: input => ipcRenderer.invoke("orvix:browser-back", input),
  browserForward: input => ipcRenderer.invoke("orvix:browser-forward", input),
  browserReload: input => ipcRenderer.invoke("orvix:browser-reload", input),
  browserStop: input => ipcRenderer.invoke("orvix:browser-stop", input),
  browserFind: input => ipcRenderer.invoke("orvix:browser-find", input),
  browserStopFind: input => ipcRenderer.invoke("orvix:browser-stop-find", input),
  browserSetZoom: input => ipcRenderer.invoke("orvix:browser-set-zoom", input),
  browserPickElement: input => ipcRenderer.invoke("orvix:browser-pick-element", input),
  browserCancelPick: input => ipcRenderer.invoke("orvix:browser-cancel-pick", input),
  browserSetBounds: input => ipcRenderer.invoke("orvix:browser-set-bounds", input),
  browserSetBoundsFast: input => ipcRenderer.send("orvix:browser-set-bounds-fast", input),
  browserSetVisible: input => ipcRenderer.invoke("orvix:browser-set-visible", input),
  browserGetState: input => ipcRenderer.invoke("orvix:browser-get-state", input),
  browserSetForeground: input => ipcRenderer.invoke("orvix:browser-set-foreground", input),
  browserCloseTask: input => ipcRenderer.invoke("orvix:browser-close-task", input),
  browserCloseAll: () => ipcRenderer.invoke("orvix:browser-close-all"),
  browserCommand: input => ipcRenderer.invoke("orvix:browser-command", input),
  onBrowserState: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('orvix:browser-state', listener);
    return () => ipcRenderer.removeListener('orvix:browser-state', listener);
  },
  getFastSettings: () => ipcRenderer.invoke('orvix:fast-settings'),
  getStartupSettings: () => ipcRenderer.invoke('orvix:startup-settings'),
  setStartupAtLogin: enabled => ipcRenderer.invoke('orvix:startup-settings-set', enabled),
  getDesktopBarState: () => ipcRenderer.invoke('orvix:desktop-bar-state'),
  setDesktopBarEnabled: enabled => ipcRenderer.invoke('orvix:desktop-bar-set', enabled),
  getPetState: () => ipcRenderer.invoke('orvix:pet-settings-state'),
  setPetEnabled: enabled => ipcRenderer.invoke('orvix:pet-settings-set', enabled),
  getPcMonitorState: () => ipcRenderer.invoke('orvix:pc-monitor-settings-state'),
  setPcMonitorEnabled: enabled => ipcRenderer.invoke('orvix:pc-monitor-settings-set', enabled),
  getRemoteAccessState: () => ipcRenderer.invoke('orvix:remote-status'),
  getMobileLiveInfo: () => ipcRenderer.invoke('orvix:mobile-live-info'),
  enableRemoteAccess: () => ipcRenderer.invoke('orvix:remote-enable'),
  disableRemoteAccess: () => ipcRenderer.invoke('orvix:remote-disable'),
  createRemotePairing: () => ipcRenderer.invoke('orvix:remote-pair'),
  revokeRemoteSessions: () => ipcRenderer.invoke('orvix:remote-revoke-all'),
  onDesktopBarStateChanged: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('orvix:desktop-bar-state-changed', listener);
    return () => ipcRenderer.removeListener('orvix:desktop-bar-state-changed', listener);
  },
  onPetStateChanged: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('orvix:pet-settings-changed', listener);
    return () => ipcRenderer.removeListener('orvix:pet-settings-changed', listener);
  },
  onPcMonitorStateChanged: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('orvix:pc-monitor-settings-changed', listener);
    return () => ipcRenderer.removeListener('orvix:pc-monitor-settings-changed', listener);
  },
  configureFast: input => ipcRenderer.invoke('orvix:fast-configure', input),
  updateFastTask: input => ipcRenderer.invoke('orvix:fast-task', input),
  getFastTask: id => ipcRenderer.invoke('orvix:fast-task-state', id),
  registerFastPlan: (id,input) => ipcRenderer.invoke('orvix:fast-plan',id,input),
  reviewFastCompletion: (id,input) => ipcRenderer.invoke('orvix:fast-review',id,input),
  getFastContext: id => ipcRenderer.invoke('orvix:fast-context',id),
  beginFastEvidence: (id,tool,input) => ipcRenderer.invoke('orvix:fast-evidence-start',id,tool,input),
  recordFastEvidence: (id,token,tool,input,result) => ipcRenderer.invoke('orvix:fast-evidence-result',id,token,tool,input,result),
  setFastDelivery: (id,state) => ipcRenderer.invoke('orvix:fast-delivery',id,state),
  executeFast: (taskId, kind, input) => ipcRenderer.invoke('orvix:fast-execute', taskId, kind, input),
  cancelFastTask: taskId => ipcRenderer.send('orvix:fast-cancel', taskId),
  approveFastAction: (id, accepted) => ipcRenderer.invoke('orvix:fast-approve', id, accepted),
  setFastApprovalQueue: enabled => ipcRenderer.invoke('orvix:fast-approval-queue', enabled),
  resumeApprovedFastAction: id => ipcRenderer.invoke('orvix:fast-resume-approved', id),
  onFastWorkEvent: callback => { const listener = (_event, value) => callback(value); ipcRenderer.on('orvix:fast-work-event', listener); return () => ipcRenderer.removeListener('orvix:fast-work-event', listener); },
  systemControl: input => ipcRenderer.invoke('orvix:system-control', input),
  startFastBackground: input => ipcRenderer.invoke('orvix:fast-background-start', input),
  getFastBackgroundStatus: jobId => ipcRenderer.invoke('orvix:fast-background-status', jobId),
  steerFastBackground: (jobId, instruction) => ipcRenderer.invoke('orvix:fast-background-steer', jobId, instruction),
  cancelFastBackground: jobId => ipcRenderer.invoke('orvix:fast-background-cancel', jobId),
  onFastBackgroundEvent: callback => { const listener = (_event, value) => callback(value); ipcRenderer.on('orvix:fast-background-event', listener); return () => ipcRenderer.removeListener('orvix:fast-background-event', listener); },
  getBrowserStatus: () => ipcRenderer.invoke("orvix:browser-status"),
  cancelBrowserRequests: ids => ipcRenderer.send("orvix:browser-cancel", ids),
  getPcSnapshot: () => ipcRenderer.invoke("orvix:pc-snapshot"),
  onSessionState: listener => {const callback=(_event,value)=>listener(value);ipcRenderer.on('orvix:session-state',callback);return()=>ipcRenderer.removeListener('orvix:session-state',callback);},
  listTinyAgents: () => ipcRenderer.invoke("orvix:tiny-agents-list"),
  listTinyWorkflows: () => ipcRenderer.invoke('orvix:tiny-workflows-list'),
  tinyWorkflowCapabilities: () => ipcRenderer.invoke('orvix:tiny-workflows-capabilities'),
  inspectTinyWorkflow: input => ipcRenderer.invoke('orvix:tiny-workflows-inspect',input),
  tinyWorkflowHistory: input => ipcRenderer.invoke('orvix:tiny-workflows-history',input),
  draftTinyWorkflow: input => ipcRenderer.invoke('orvix:tiny-workflows-draft',input),
  manageTinyWorkflow: input => ipcRenderer.invoke('orvix:tiny-workflows-manage',input),
  recordTinyWorkflowVoiceInput: input => ipcRenderer.invoke('orvix:tiny-workflows-human-input',input),
  onTinyWorkflowEvent: callback => {const listener=(_event,value)=>callback(value);ipcRenderer.on('orvix:tiny-workflow-event',listener);return ()=>ipcRenderer.removeListener('orvix:tiny-workflow-event',listener);},
  listConstructionLocks: () => ipcRenderer.invoke('orvix:construction-lock-list'),
  previewConstructionLock: input => ipcRenderer.invoke('orvix:construction-lock-preview',input),
  controlConstructionLock: input => ipcRenderer.invoke('orvix:construction-lock-control',input),
  startConstructionLock: input => ipcRenderer.invoke('orvix:construction-lock-start', input),
  unlockConstructionLock: id => ipcRenderer.invoke('orvix:construction-lock-unlock', id),
  openConstructionRecovery: () => ipcRenderer.invoke('orvix:construction-lock-recovery'),
  createTinyStagingCopy: input => ipcRenderer.invoke('orvix:tiny-staging-create', input),
  tinyRuntimeHealth: () => ipcRenderer.invoke('orvix:tiny-runtime-health'),
  controlTinyRuntime: input => ipcRenderer.invoke('orvix:tiny-runtime-control', input),
  onTinyRuntimeControl: callback => {const listener=(_event,value)=>callback(value);ipcRenderer.on('orvix:tiny-runtime-control',listener);return()=>ipcRenderer.removeListener('orvix:tiny-runtime-control',listener);},
  onWindowBackgrounded: callback => {const listener=()=>callback();ipcRenderer.on('orvix:window-backgrounded',listener);return()=>ipcRenderer.removeListener('orvix:window-backgrounded',listener);},
  draftTinyAgent: input => ipcRenderer.invoke("orvix:tiny-agents-draft", input),
  approveTinyAgent: id => ipcRenderer.invoke("orvix:tiny-agents-approve", id),
  setTinyAgentEnabled: (id, enabled) => ipcRenderer.invoke("orvix:tiny-agents-enabled", id, enabled),
  deleteTinyAgent: id => ipcRenderer.invoke("orvix:tiny-agents-delete", id),
  cancelTinyAgentShutdown: () => ipcRenderer.invoke("orvix:tiny-agents-cancel-shutdown"),
  retryTinyAgentNotification: id => ipcRenderer.invoke('orvix:tiny-agents-retry-notification', id),
  previewTinyAgent: input => ipcRenderer.invoke('orvix:tiny-agents-preview', input),
  snoozeTinyAgent: (id, seconds) => ipcRenderer.invoke('orvix:tiny-agents-snooze', id, seconds),
  duplicateTinyAgent: id => ipcRenderer.invoke('orvix:tiny-agents-duplicate', id),
  pickTinyAgentPath: kind => ipcRenderer.invoke('orvix:tiny-agents-pick-path', kind),
  testNotification: () => ipcRenderer.invoke('orvix:notification-test'),
  getAgentNotifications: () => ipcRenderer.invoke('orvix:agent-notifications-read'),
  markAgentNotificationRead: id => ipcRenderer.invoke('orvix:agent-notifications-mark-read', id),
  markAllAgentNotificationsRead: () => ipcRenderer.invoke('orvix:agent-notifications-mark-all-read'),
  onNotificationOpen: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('orvix:notification-open', listener);
    return () => ipcRenderer.removeListener('orvix:notification-open', listener);
  },
  onTinyAgentEvent: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("orvix:tiny-agent-event", listener);
    return () => ipcRenderer.removeListener("orvix:tiny-agent-event", listener);
  },
  onAgentNotifications: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('orvix:agent-notifications', listener);
    return () => ipcRenderer.removeListener('orvix:agent-notifications', listener);
  },
  logLive: (type, message, details) => ipcRenderer.send("orvix:live-log", type, message, details),
  openAgentVoiceLog: () => ipcRenderer.invoke("orvix:open-agent-voice-log"),
  setOpenCodeKey: (tier, key) => ipcRenderer.invoke("orvix:opencode-set-key", tier, key),
  changeAgentProviderKey: (tier, input) => ipcRenderer.invoke('orvix:agent-provider-key-change', tier, input),
  promptalize: input => ipcRenderer.invoke('orvix:promptalize', input),
  onPromptalizeDelta: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('orvix:promptalize-delta', listener);
    return () => ipcRenderer.removeListener('orvix:promptalize-delta', listener);
  },
  runAgent: input => ipcRenderer.invoke("orvix:agent-run", input),
  compactAgent: input => ipcRenderer.invoke("orvix:agent-compact", input),
  cancelAgent: (taskId, source) => ipcRenderer.send("orvix:agent-cancel", taskId, source),
  cancelAgentCommand: (taskId, callId, url) => ipcRenderer.send("orvix:agent-command-cancel", taskId, callId, url),
  getActiveBackgroundProcesses: taskId => ipcRenderer.invoke("orvix:get-active-background-processes", taskId),
  checkServerUrl: (url, timeoutMs) => ipcRenderer.invoke("orvix:check-server-url", url, timeoutMs),
  steerAgent: (taskId, text) => ipcRenderer.invoke("orvix:agent-steer", taskId, text),
  approveAgentCommand: (approvalId, accepted) => ipcRenderer.invoke("orvix:agent-approve", approvalId, accepted),
  getAgentApprovalDiff: (approvalId, file) => ipcRenderer.invoke("orvix:agent-approval-diff", approvalId, file),
  getAgentChanges: taskId => ipcRenderer.invoke("orvix:agent-changes", taskId),
  getAgentWorkspaces: taskId => ipcRenderer.invoke("orvix:agent-workspaces", taskId),
  chooseAgentWorkspace: taskId => ipcRenderer.invoke("orvix:agent-choose-workspace", taskId),
  listAgentWorkspaceFiles: (taskId, root) => ipcRenderer.invoke("orvix:agent-workspace-files", taskId, root),
  readAgentWorkspaceFile: (taskId, file) => ipcRenderer.invoke("orvix:agent-workspace-file", taskId, file),
  getAgentDeliverables: (taskId, requestId) => ipcRenderer.invoke('orvix:agent-deliverables', taskId, requestId),
  previewAgentFile: (taskId, file) => ipcRenderer.invoke('orvix:agent-file-preview', taskId, file),
  actOnAgentFile: (taskId, file, action) => ipcRenderer.invoke('orvix:agent-file-action', taskId, file, action),
  startWorkspacePreview: (taskId, directory) => ipcRenderer.invoke('orvix:start-workspace-preview', taskId, directory),
  stopWorkspacePreview: (taskId, url) => ipcRenderer.invoke('orvix:stop-workspace-preview', taskId, url),
  onWorkspacePreviewReload: callback => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('orvix:web-preview-reload', handler);
    return () => ipcRenderer.removeListener('orvix:web-preview-reload', handler);
  },
  openExternalUrl: url => ipcRenderer.invoke('orvix:open-external-url', url),
  getAgentApproval: taskId => ipcRenderer.invoke('orvix:agent-pending-approval', taskId),
  getAgentScorecard: taskId => ipcRenderer.invoke('orvix:agent-scorecard', taskId),
  getAgentRunState: (taskId, requestId) => ipcRenderer.invoke('orvix:agent-run-state', taskId, requestId),
  getAgentCheckpoint: taskId => ipcRenderer.invoke("orvix:agent-checkpoint", taskId),
  getAgentSubagents: taskId => ipcRenderer.invoke('orvix:agent-subagents', taskId),
  getAgentSubagentProfiles: () => ipcRenderer.invoke('orvix:agent-subagent-profiles'),
  saveAgentSubagentProfile: input => ipcRenderer.invoke('orvix:agent-subagent-profile-save', input),
  deleteAgentSubagentProfile: id => ipcRenderer.invoke('orvix:agent-subagent-profile-delete', id),
  getAgentSubagentSession: (taskId, childId) => ipcRenderer.invoke('orvix:agent-subagent-session', taskId, childId),
  cancelAgentSubagent: (taskId, childId) => ipcRenderer.invoke('orvix:agent-subagent-cancel', taskId, childId),
  resumeAgentSubagent: (taskId, childId, prompt) => ipcRenderer.invoke('orvix:agent-subagent-resume', taskId, childId, prompt),
  mergeAgentSubagent: (taskId, childId) => ipcRenderer.invoke('orvix:agent-subagent-merge', taskId, childId),
  getAgentSwarmBoard: taskId => ipcRenderer.invoke('orvix:agent-swarm-board', taskId),
  postToAgentSwarmBoard: (taskId, message) => ipcRenderer.invoke('orvix:agent-swarm-post', taskId, message),
  actOnAgentSwarmWorker: (taskId, name, action, payload) => ipcRenderer.invoke('orvix:agent-swarm-worker-action', taskId, name, action, payload),
  getAgentSwarmConfig: () => ipcRenderer.invoke('orvix:agent-swarm-config-get'),
  saveAgentSwarmConfig: patch => ipcRenderer.invoke('orvix:agent-swarm-config-save', patch),
  getAgentQuestion: (taskId, requestId) => ipcRenderer.invoke('orvix:agent-question', taskId, requestId),
  getAgentReviewImage: (taskId, requestId, imageId) => ipcRenderer.invoke('orvix:agent-review-image', taskId, requestId, imageId),
  answerAgentQuestion: (questionId, answer) => ipcRenderer.invoke('orvix:agent-answer-question', questionId, answer),
  getAgentExecution: (taskId, requestId, refresh = false) => ipcRenderer.invoke('orvix:agent-execution', taskId, requestId, refresh),
  listAgentEvidence: (taskId, requestId, offset) => ipcRenderer.invoke('orvix:agent-evidence-list', taskId, requestId, offset),
  readAgentEvidence: (taskId, requestId, id, offset) => ipcRenderer.invoke('orvix:agent-evidence-read', taskId, requestId, id, offset),
  readAgentSkill: id => ipcRenderer.invoke('orvix:agent-skill-read', id),
  getAgentTaskMemory: taskId => ipcRenderer.invoke("orvix:agent-task-memory", taskId),
  getAgentSandboxStatus: () => ipcRenderer.invoke("orvix:agent-sandbox-status"),
  getAgentDiff: (taskId, file) => ipcRenderer.invoke("orvix:agent-diff", taskId, file),
  getAgentTurnReport: (taskId, requestId) => ipcRenderer.invoke("orvix:agent-turn-report", taskId, requestId),
  getAgentTurnDiff: (taskId, requestId, file) => ipcRenderer.invoke("orvix:agent-turn-diff", taskId, requestId, file),
  restoreAgentChange: (taskId, file) => ipcRenderer.invoke("orvix:agent-restore", taskId, file),
  listAgentCheckpoints: taskId => ipcRenderer.invoke("orvix:agent-checkpoints", taskId),
  previewAgentCheckpointRollback: (taskId, checkpointId) => ipcRenderer.invoke("orvix:agent-preview-checkpoint-rollback", taskId, checkpointId),
  createAgentCheckpoint: (taskId, label) => ipcRenderer.invoke("orvix:agent-create-checkpoint", taskId, label),
  rollbackAgentCheckpoint: (taskId, checkpointId) => ipcRenderer.invoke("orvix:agent-rollback-checkpoint", taskId, checkpointId),
  forgetAgentChanges: taskId => ipcRenderer.invoke("orvix:agent-forget", taskId),
  readAgentTasks: () => ipcRenderer.invoke("orvix:agent-tasks-read"),
  readAcknowledgmentClip: file => ipcRenderer.invoke("orvix:ack-clip", file),
  readTaskHeaders: () => ipcRenderer.invoke("orvix:agent-task-headers-read"),
  readTaskTurns: (taskId, offset, limit) => ipcRenderer.invoke("orvix:agent-task-turns-read", taskId, offset, limit),
  readToolOutput: (taskId, turnId, activityId) => ipcRenderer.invoke("orvix:agent-tool-output-read", taskId, turnId, activityId),
  writeAgentTasks: tasks => ipcRenderer.invoke("orvix:agent-tasks-write", tasks),
  updateAgentTask: (taskId, task) => ipcRenderer.invoke("orvix:agent-task-update", taskId, task),
  listSessions: excludeId => ipcRenderer.invoke("orvix:sessions-list", excludeId),
  querySession: (target, query) => ipcRenderer.invoke("orvix:session-query", target, query),
  syncHomeConversations: conversations => ipcRenderer.invoke("orvix:sessions-sync-home", conversations),
  onAgentEvent: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("orvix:agent-event", listener);
    return () => ipcRenderer.removeListener("orvix:agent-event", listener);
  },
  onDesktopActivity: callback => {
    const listener = () => callback();
    ipcRenderer.on("orvix:desktop-activity", listener);
    return () => ipcRenderer.removeListener("orvix:desktop-activity", listener);
  },
  onPcEvent: callback => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("orvix:pc-event", listener);
    return () => ipcRenderer.removeListener("orvix:pc-event", listener);
  },
  getWhatsAppServiceStatus: () => ipcRenderer.invoke('whatsapp:get-status'),
  startWhatsAppService: () => ipcRenderer.invoke('whatsapp:start'),
  stopWhatsAppService: () => ipcRenderer.invoke('whatsapp:stop'),
  restartWhatsAppService: () => ipcRenderer.invoke('whatsapp:restart'),
  onWhatsAppStatusChange: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('whatsapp:status-changed', listener);
    return () => ipcRenderer.removeListener('whatsapp:status-changed', listener);
  },
  whatsappAgentGetContacts: (args) => ipcRenderer.invoke('whatsapp:agent-get-contacts', args),
  whatsappAgentListChats: (args) => ipcRenderer.invoke('whatsapp:agent-list-chats', args),
  whatsappAgentReadMessages: (args) => ipcRenderer.invoke('whatsapp:agent-read-messages', args),
  whatsappAgentSendMessage: (args) => ipcRenderer.invoke('whatsapp:agent-send-message', args),
  whatsappAgentSearchHistory: (args) => ipcRenderer.invoke('whatsapp:agent-search-history', args),
  getVoiceServiceStatus: () => ipcRenderer.invoke('voice:get-status'),
  startVoiceService: () => ipcRenderer.invoke('voice:start'),
  stopVoiceService: () => ipcRenderer.invoke('voice:stop'),
  touchVoiceActivity: () => ipcRenderer.invoke('voice:activity'),
  onVoiceStatusChange: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('voice:status-changed', listener);
    return () => ipcRenderer.removeListener('voice:status-changed', listener);
  },
  getDaemonsStatus: () => ipcRenderer.invoke('orvix:daemons-status'),
};

contextBridge.exposeInMainWorld("orvixDesktop", desktop);

contextBridge.exposeInMainWorld("orvixMobilePreview", {
  allowFullAccess: true,
  publishSelection: detail => {
    try {
      ipcRenderer.send('orvix:mobile-preview-selection', detail);
    } catch {}
  },
  onSelection: callback => {
    const listener = (_event, detail) => callback(detail);
    ipcRenderer.on('orvix:mobile-preview-remote-selection', listener);
    return () => ipcRenderer.removeListener('orvix:mobile-preview-remote-selection', listener);
  },
  onSelectionRequest: callback => {
    const listener = () => callback();
    ipcRenderer.on('orvix:mobile-preview-selection-request', listener);
    return () => ipcRenderer.removeListener('orvix:mobile-preview-selection-request', listener);
  },
});

// The LAN preview is a second renderer that needs the same live desktop bridge.
// It only becomes active when the main process starts the preview relay.
(() => {
  const allowed = new Set([
    'getUserProfile', 'saveUserProfile',
    'getStartupSettings', 'getFastSettings', 'getPetState', 'getPcMonitorState', 'getDesktopBarState',
    'getBrowserStatus', 'getWhatsAppServiceStatus', 'getVoiceServiceStatus', 'listTinyAgents',
    'listTinyWorkflows', 'tinyRuntimeHealth',
    'getOpenCodeStatus', 'getAgentWorkers', 'getOpenCodeKeepAlive', 'setOpenCodeKeepAlive',
    'prepareAgentWorker', 'restartAgentWorker', 'createLiveToken',
    'getOpenCodeModels', 'getKiloModels',
    'getAgentNotifications', 'markAgentNotificationRead', 'markAllAgentNotificationsRead',
    'getRemoteAccessState', 'getMobileLiveInfo', 'getDaemonsStatus', 'getActiveBackgroundProcesses',
    'getAgentScorecard', 'getAgentRunState', 'getAgentCheckpoint', 'getAgentQuestion',
    'getAgentReviewImage', 'getAgentExecution', 'listAgentEvidence', 'readAgentEvidence', 'readAgentSkill',
    'getAgentTaskMemory', 'getAgentSubagents', 'getAgentSubagentProfiles', 'saveAgentSubagentProfile', 'deleteAgentSubagentProfile', 'getAgentSubagentSession', 'cancelAgentSubagent', 'resumeAgentSubagent', 'mergeAgentSubagent', 'getAgentSwarmBoard', 'postToAgentSwarmBoard', 'actOnAgentSwarmWorker', 'getAgentSwarmConfig', 'saveAgentSwarmConfig', 'getAgentSandboxStatus', 'getAgentDiff', 'getAgentTurnReport',
    'getAgentTurnDiff', 'getAgentDeliverables', 'previewAgentFile', 'getAgentChanges',
    'getAgentWorkspaces', 'listAgentWorkspaceFiles', 'readAgentWorkspaceFile',
    'readAgentTasks', 'readTaskHeaders', 'readTaskTurns', 'readToolOutput',
    'writeAgentTasks', 'updateAgentTask',
    'listSessions', 'querySession', 'syncHomeConversations',
    'runAgent', 'compactAgent', 'cancelAgent', 'cancelAgentCommand', 'steerAgent',
    'approveAgentCommand', 'getAgentApproval', 'getAgentApprovalDiff', 'answerAgentQuestion',
    'actOnAgentFile', 'restoreAgentChange', 'listAgentCheckpoints', 'previewAgentCheckpointRollback', 'createAgentCheckpoint', 'rollbackAgentCheckpoint', 'forgetAgentChanges', 'chooseAgentWorkspace',
    'startWorkspacePreview', 'stopWorkspacePreview', 'openExternalUrl', 'promptalize',
    'listCompanionMemories', 'recallCompanionMemories', 'checkServerUrl',
  ]);
  const eventChannels = [
    'onAgentEvent', 'onAgentNotifications', 'onOpenCodeCatalog', 'onSessionState',
    'onNotificationOpen', 'onPromptalizeDelta', 'onWorkspacePreviewReload',
    'onCompanionMemoryChanged', 'onSearchKeysChanged', 'onWindowRestore', 'onMaximizeChange',
  ];
  let relayStarted = false;
  let readyTimer = null;
  let readyAttempts = 0;

  const announceReady = () => {
    try { ipcRenderer.send('orvix:mobile-preview-ready'); } catch {}
    readyAttempts += 1;
    if (readyAttempts < 20) {
      readyTimer = setTimeout(announceReady, 750);
      readyTimer.unref?.();
    }
  };

  const startRelay = () => {
    if (relayStarted) return;
    relayStarted = true;
    if (readyTimer) clearTimeout(readyTimer);
    readyTimer = null;

    ipcRenderer.on('orvix:mobile-preview-request', async (_event, message) => {
      const id = typeof message?.id === 'string' ? message.id : '';
      const method = typeof message?.method === 'string' ? message.method : '';
      const args = Array.isArray(message?.args) ? message.args : [];
      if (!id || !method) return;
      const reply = (ok, value, error) => {
        try { ipcRenderer.send('orvix:mobile-preview-response', { id, ok, value: ok ? (value === undefined ? null : value) : undefined, error: error ? String(error).slice(0, 800) : undefined }); } catch {}
      };
      if (!allowed.has(method)) {
        reply(false, undefined, 'This desktop action is not available from the phone preview.');
        return;
      }
      const action = desktop[method];
      if (typeof action !== 'function') {
        reply(false, undefined, 'The desktop bridge method is unavailable.');
        return;
      }
      try {
        const value = await action.apply(desktop, args);
        reply(true, value);
      } catch (error) {
        reply(false, undefined, error instanceof Error ? error.message : String(error));
      }
    });

    for (const channel of eventChannels) {
      try {
        const subscribe = desktop[channel];
        if (typeof subscribe !== 'function') continue;
        subscribe((...args) => {
          try { ipcRenderer.send('orvix:mobile-preview-event', { channel, args }); } catch {}
        });
      } catch {}
    }
    try { ipcRenderer.send('orvix:mobile-preview-ready'); } catch {}
  };

  ipcRenderer.on('orvix:mobile-preview-enabled', startRelay);
  announceReady();
})();
