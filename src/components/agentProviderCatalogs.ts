import routewayCatalog from '../../shared/routeway-models.json';
import requestyCatalog from '../../shared/requesty-models.json';
import inceptionCatalog from '../../shared/inception-models.json';

export type ApiProvider = "Google" | "Nara" | "Groq" | "Cerebras" | "Routeway" | "Requesty" | "Inception AI";
export type Provider = "Kilo" | "OpenCode" | ApiProvider;

export type ApiModel = {
  name: string;
  id: string;
  apiModelId: string;
  credentialTier: 'google' | 'groq' | 'cerebras' | 'nara' | 'routeway' | 'requesty' | 'inception';
  route: 'chat';
  input: ('text' | 'image')[];
  variants?: string[];
  contextLength?: number;
  outputLimit?: number;
  subscriptionFlag?: boolean;
};

export const ROUTEWAY_DEFAULT_MODEL = routewayCatalog.defaultModel;
export const REQUESTY_DEFAULT_MODEL = requestyCatalog.defaultModel;
export const REQUESTY_DAILY_LIMIT = requestyCatalog.dailyRequestLimit;
export const INCEPTION_DEFAULT_MODEL = inceptionCatalog.defaultModel;

export const GOOGLE_API_MODELS = [
  { name: "Gemini 3.8 Flash", id: "google/gemini-3.8-flash", contextLength: 1_048_576 },
  { name: "Gemini 3.6 Flash", id: "google/gemini-3.6-flash", contextLength: 1_048_576 },
  { name: "Gemini 3.5 Flash-Lite", id: "google/gemini-3.5-flash-lite", contextLength: 1_048_576 },
  { name: "Gemini 3.1 Flash-Lite", id: "google/gemini-3.1-flash-lite", contextLength: 1_048_576 },
  { name: "Gemini 2.5 Flash", id: "google/gemini-2.5-flash", contextLength: 1_048_576 },
  { name: "Gemini 2.5 Flash-Lite", id: "google/gemini-2.5-flash-lite", contextLength: 1_048_576 },
  { name: "Gemini 2.5 Pro", id: "google/gemini-2.5-pro", contextLength: 1_048_576 },
] as const;

export const CEREBRAS_API_MODELS = [
  { name: "GPT OSS 120B", id: "cerebras/gpt-oss-120b" },
  { name: "Qwen 3.8 27B", id: "cerebras/qwen-3.8-27b" },
] as const;

export const GROQ_API_MODELS = [
  { name: "GPT OSS 120B", id: "groq/openai/gpt-oss-120b", contextLength: 131_072 },
  { name: "GPT OSS 20B", id: "groq/openai/gpt-oss-20b", contextLength: 131_072 },
  { name: "Qwen 3.8 27B", id: "groq/qwen/qwen3.8-27b", contextLength: 131_072 },
] as const;

export const NARA_ROUTER_MODELS = [
  { name: "Agnes 2.5 Flash", id: "nara/agnes-2.5-flash" },
  { name: "JEV", id: "nara/jev" },
  { name: "Laguna S 2.1", id: "nara/laguna-s-2.1" },
  { name: "Nemotron 3.5 Lightning Free", id: "nara/nemotron-3.5-lightning-free" },
] as const;

export const ROUTEWAY_API_MODELS: ApiModel[] = routewayCatalog.models.map(model => ({
  ...model,
  id: `routeway/${model.id}`,
  apiModelId: model.id,
  credentialTier: 'routeway',
  route: 'chat',
  input: model.vision ? ['text', 'image'] : ['text'],
}));

export const REQUESTY_API_MODELS: ApiModel[] = requestyCatalog.models.map(model => ({
  ...model,
  id: `requesty/${model.id}`,
  apiModelId: model.id,
  credentialTier: 'requesty',
  route: 'chat',
  input: model.vision ? ['text', 'image'] : ['text'],
}));

export const INCEPTION_API_MODELS: ApiModel[] = inceptionCatalog.models.map(model => ({
  ...model,
  id: `inception/${model.id}`,
  apiModelId: model.apiModelId,
  credentialTier: 'inception',
  route: 'chat',
  input: ['text'],
}));

export const API_MODELS: ApiModel[] = [
  ...INCEPTION_API_MODELS,
  ...REQUESTY_API_MODELS,
  ...ROUTEWAY_API_MODELS,
  ...GOOGLE_API_MODELS.map(model => ({
    ...model,
    apiModelId: model.id.slice('google/'.length),
    credentialTier: 'google' as const,
    route: 'chat' as const,
    input: ['text' as const],
    variants: model.id === 'google/gemini-3.8-flash'
      ? ['low', 'medium', 'high']
      : model.id.includes('2.5')
        ? model.id.endsWith('-pro') ? ['minimal', 'low', 'medium', 'high'] : ['none', 'minimal', 'low', 'medium', 'high']
        : ['minimal', 'low', 'medium', 'high'],
  })),
  ...CEREBRAS_API_MODELS.map(model => ({
    ...model,
    apiModelId: model.id.slice('cerebras/'.length),
    credentialTier: 'cerebras' as const,
    route: 'chat' as const,
    input: ['text' as const],
  })),
  ...GROQ_API_MODELS.map(model => ({
    ...model,
    apiModelId: model.id.slice('groq/'.length),
    credentialTier: 'groq' as const,
    route: 'chat' as const,
    input: ['text' as const],
    variants: model.id.includes('gpt-oss-') ? ['low', 'medium', 'high'] : ['none', 'low', 'medium', 'high'],
  })),
  ...NARA_ROUTER_MODELS.map(model => ({
    ...model,
    apiModelId: model.id.slice('nara/'.length),
    credentialTier: 'nara' as const,
    route: 'chat' as const,
    input: ['text' as const],
  })),
];

export function apiProviderForModel(id?: string): ApiProvider | null {
  if (id?.startsWith('google/')) return 'Google';
  if (id?.startsWith('nara/')) return 'Nara';
  if (id?.startsWith('groq/')) return 'Groq';
  if (id?.startsWith('cerebras/')) return 'Cerebras';
  if (id?.startsWith('routeway/')) return 'Routeway';
  if (id?.startsWith('requesty/')) return 'Requesty';
  if (id?.startsWith('inception/')) return 'Inception AI';
  return null;
}

export function apiModelFor(id: string | undefined): ApiModel | undefined {
  return API_MODELS.find(model => model.id === id);
}
