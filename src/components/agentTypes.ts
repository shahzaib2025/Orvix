import type { AgentDesignProfile } from '../agentDesignProfiles';
import type { AgentOutputProfile } from '../agentOutputProfiles';
import type { DesignPackId } from '../designPacks';
import type { AgentRunState, AgentTurnReport, AgentVerification } from '../desktop';
import type { AgentActivityItem } from './AgentActivityTimeline';
import type { Change } from './AgentChanges';
import type { Provider } from './agentProviderCatalogs';
import type { AgentVoiceSession } from './agentVoiceSession';

export type AccessMode = 'Plan' | 'Full access' | 'Controlled';
export type AgentSpecialty = '3d-website';

export type AgentTurn = {
  liveFileChanges?: Change[] | null;
  runState?: AgentRunState;
  id: string;
  prompt: string;
  attachments: string[];
  provider: Provider;
  modelId?: string;
  thinkingVariant?: string | null;
  accessMode?: AccessMode;
  specialty?: AgentSpecialty;
  sentContent?: string;
  designProfile?: AgentDesignProfile;
  designPack?: DesignPackId;
  designReviewMode?: 'balanced' | 'fast' | 'quality' | 'off';
  outputProfile?: AgentOutputProfile;
  outputStylePrompt?: string;
  keyCheck?: boolean;
  reply?: string;
  error?: string;
  status?: 'pending' | 'done' | 'error';
  activity?: AgentActivityItem[];
  verification?: AgentVerification;
  turnReport?: AgentTurnReport | null;
  preTurnCheckpointId?: string | null;
  runStartedAt?: number;
  completedAt?: number;
  createdAt: number;
};

export type AgentTask = {
  id: string;
  title: string;
  projectId: string | null;
  accessMode?: AccessMode;
  accessModeVersion?: 2;
  modelId?: string;
  thinkingVariant?: string | null;
  designProfile?: AgentDesignProfile;
  designPack?: DesignPackId;
  designReviewMode?: 'balanced' | 'fast' | 'quality' | 'off';
  outputProfile?: AgentOutputProfile;
  outputStylePrompt?: string;
  totalTurns?: number;
  turns: AgentTurn[];
  createdAt?: number;
  updatedAt: number;
  unreadCompletion?: boolean;
  voice?: AgentVoiceSession;
};

export function runPhaseMessage(phase?: string): string {
  const text = String(phase ?? '').trim();
  if (/^stalled$/i.test(text)) return 'No progress detected — stopping with a summary.';
  if (/^recovering$/i.test(text)) return 'Repeated work detected — changing approach.';
  if (/waiting for workspace/i.test(text)) return 'Waiting for another Orvix session to finish writing this project.';
  if (/waiting for approval/i.test(text)) return 'Waiting for your approval to continue.';
  if (/waiting for your answer/i.test(text)) return 'Waiting for your answer to continue.';
  return text;
}
