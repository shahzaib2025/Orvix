import models from "../../electron/opencode-models.json";
import thinkingVariants from "../../electron/opencode-thinking.json";

export type OpenCodeModelCost = {
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  multiplier: number | null;
};

export type OpenCodeModelSupports = {
  tools: boolean;
  reasoning: boolean;
  vision: boolean;
  audio: boolean;
  video: boolean;
  structuredOutput: boolean;
  temperature: boolean;
  systemUpdates: boolean;
};

export type OpenCodeModelGo = {
  monthlyUsage: { go: number | null; goPlus: number | null; goTeams: number | null };
  training: boolean;
  zeroDataRetention: boolean;
  featured: boolean;
  limitedRegions: boolean;
};

export type OpenCodeModel = {
  name: string;
  id: string;
  route: "chat" | "responses" | "messages";
  input?: ("text" | "image")[];
  variants?: string[];
  contextLength?: number | null;
  outputLimit?: number | null;
  supportsTemperature?: boolean;
  cost?: OpenCodeModelCost | null;
  supports?: OpenCodeModelSupports | null;
  go?: OpenCodeModelGo | null;
  description?: string;
  family?: string;
  openWeights?: boolean;
};

// The shared catalog is also used by Electron to validate model IDs and routes.
export const ALL_OPEN_CODE_MODELS = models as OpenCodeModel[];
export const ZEN_FREE_MODELS = ALL_OPEN_CODE_MODELS.filter(model => model.id.startsWith("opencode/"));
export const GO_MODELS = ALL_OPEN_CODE_MODELS.filter(model => model.id.startsWith("opencode-go/"));

/**
 * Stable display order shared by both lists: free models first, then the
 * DeepSeek family, then every other family grouped together and sorted by
 * family. The vendor list arrives in whatever order the endpoint feels like,
 * so without this the picker reshuffles after every refresh and after a restart
 * that loads the saved catalog.
 */
const isFree = (model: OpenCodeModel): boolean => {
  if (model.id.startsWith("opencode/")) return true;
  if (!model.cost) return /free/i.test(model.name) || /free$/i.test(model.id);
  return model.cost.input === 0 && model.cost.output === 0;
};

// Vendor families arrive as "glm", "glm-flash", "deepseek-pro"; the root token
// keeps a vendor's variants adjacent instead of splitting them by suffix.
const familyOf = (model: OpenCodeModel): string =>
  (model.family || model.name.split(/[\s/-]/)[0] || "").toLowerCase().split(/[-_\s]/)[0];

const modelRank = (model: OpenCodeModel): number => {
  if (isFree(model)) return 0;
  if (/deepseek/i.test(model.id) || /deepseek/i.test(model.name) || familyOf(model) === "deepseek") return 1;
  return 2;
};

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export const orderModels = (list: readonly OpenCodeModel[]): OpenCodeModel[] =>
  [...list].sort((a, b) => {
    const rank = modelRank(a) - modelRank(b);
    if (rank !== 0) return rank;
    // Inside the "other families" bucket, keep a family together before
    // falling back to the model name.
    if (modelRank(a) === 2) {
      const family = byName.compare(familyOf(a), familyOf(b));
      if (family !== 0) return family;
    }
    return byName.compare(a.name, b.name);
  });


export const OPEN_CODE_THINKING_VARIANTS = thinkingVariants as Record<string, string[]>;
export const thinkingVariantsFor = (modelId: string): string[] => {
  const model = ALL_OPEN_CODE_MODELS.find(m => m.id === modelId);
  if (model?.variants && model.variants.length > 0) return model.variants;
  return OPEN_CODE_THINKING_VARIANTS[modelId] ?? [];
};
export const thinkingLabel = (variant: string): string => ({ xhigh: "Extra high", max: "Max", thinking: "Thinking" } as Record<string, string>)[variant] ?? `${variant.charAt(0).toUpperCase()}${variant.slice(1)}`;
