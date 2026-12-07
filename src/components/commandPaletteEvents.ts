export type PaletteAgentTaskItem = {
  id: string;
  title: string;
  status?: string;
};

export type PaletteAgentSnapshot = {
  activeTaskId: string | null;
  activeModelId?: string;
  activeModelName?: string;
  activeThinkingVariant?: string | null;
  thinkingVariants?: string[];
  isRunning?: boolean;
  tasks?: PaletteAgentTaskItem[];
};

export type PaletteActionDetail =
  | { type: 'new-task' }
  | { type: 'open-task'; taskId: string }
  | { type: 'slash'; command: string }
  | { type: 'rewind' }
  | { type: 'find-in-thread' }
  | { type: 'checkpoints' }
  | { type: 'changes' }
  | { type: 'choose-workspace' }
  | { type: 'browser' }
  | { type: 'keys' }
  | { type: 'toggle-history' }
  | { type: 'model-picker' }
  | { type: 'set-thinking'; variant: string | null };

let pendingPaletteAction: PaletteActionDetail | null = null;

export function consumePendingPaletteAction(): PaletteActionDetail | null {
  const next = pendingPaletteAction;
  pendingPaletteAction = null;
  return next;
}

export function dispatchAgentPaletteAction(detail: PaletteActionDetail, needsDashboardMount: boolean) {
  if (needsDashboardMount) {
    pendingPaletteAction = detail;
  }
  window.dispatchEvent(new CustomEvent('orvix:palette-action', { detail }));
}
