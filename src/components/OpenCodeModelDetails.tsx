import { AudioLines, Braces, Brain, Image as ImageIcon, RefreshCw, Video, Wrench } from 'lucide-react';
import type { OpenCodeModel } from './openCodeModels';

type Props = {
  model: OpenCodeModel | null;
};

const formatTokens = (value: number | null | undefined): string => {
  if (!value || value <= 0) return '—';
  if (value >= 1_000_000) {
    const millions = value / 1_000_000;
    return `${millions >= 10 ? Math.round(millions) : Number(millions.toFixed(1))}M`;
  }
  if (value >= 1000) return `${Math.round(value / 1000)}K`;
  return String(value);
};

const formatPrice = (value: number | null | undefined): string => {
  if (value === null || value === undefined) return '—';
  if (value === 0) return 'Free';
  return value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`;
};

// OpenCode exposes these as its own capability vocabulary (`model.tooltip.inputs`,
// `model.input.image|audio|video`, `model.tooltip.reasoning`). Its UI renders them
// as short labels; Orvix shows the same set as glyphs, with the words kept in the
// accessible name so nothing depends on the icon.
const SUPPORT_GLYPHS: Array<[keyof NonNullable<OpenCodeModel['supports']>, typeof Wrench, string]> = [
  ['tools', Wrench, 'Tool calls'],
  ['reasoning', Brain, 'Reasoning'],
  ['vision', ImageIcon, 'Image input'],
  ['audio', AudioLines, 'Audio input'],
  ['video', Video, 'Video input'],
  ['structuredOutput', Braces, 'JSON schema'],
  ['systemUpdates', RefreshCw, 'System updates'],
];

/**
 * Spec sheet for the hovered model's name. Everything here comes from the
 * vendor catalog verbatim; nothing is estimated, and a missing field is shown
 * as a dash rather than guessed. Thinking levels live in their own popup.
 */
export default function OpenCodeModelDetails({ model }: Props) {
  if (!model) return null;

  const cost = model.cost ?? null;
  const supports = model.supports ?? null;
  const go = model.go ?? null;
  const monthly = go?.monthlyUsage ?? null;
  const free = !cost || (cost.input === 0 && cost.output === 0);

  return (
    <div className="agent-model-spec" aria-label={`Details for ${model.name}`}>
      <header className="agent-model-spec-head">
        <strong>{model.name}</strong>
        <small>{model.family || model.id.replace(/^opencode(-go)?\//, '')}</small>
      </header>

      <section className="agent-model-spec-section">
        <h4>Limits</h4>
        <dl className="agent-model-spec-grid">
          <div><dt>Context</dt><dd>{formatTokens(model.contextLength)}</dd></div>
          <div><dt>Output</dt><dd>{formatTokens(model.outputLimit)}</dd></div>
        </dl>
      </section>

      <section className="agent-model-spec-section">
        <h4>Pricing</h4>
        {free ? (
          <p className="agent-model-spec-note">{model.id.startsWith('opencode/') ? 'Free on Zen' : 'No published price'}</p>
        ) : (
          <dl className="agent-model-spec-grid">
            <div><dt>Input</dt><dd>{formatPrice(cost?.input)}</dd></div>
            <div><dt>Output</dt><dd>{formatPrice(cost?.output)}</dd></div>
            {cost?.cacheRead ? <div><dt>Cached</dt><dd>{formatPrice(cost.cacheRead)}</dd></div> : null}
            <div><dt>Per</dt><dd>1M tok</dd></div>
            {cost?.multiplier ? <div><dt>Peak</dt><dd>{cost.multiplier}x</dd></div> : null}
          </dl>
        )}
      </section>

      {supports ? (
        <section className="agent-model-spec-section">
          <h4>Supports</h4>
          <div className="agent-model-spec-tags is-glyphs">
            {SUPPORT_GLYPHS.map(([key, Icon, label]) => (
              <span
                key={key}
                className={`agent-model-spec-glyph${supports[key] ? '' : ' is-off'}`}
                role="img"
                aria-label={`${label}: ${supports[key] ? 'supported' : 'not supported'}`}
                title={`${label}: ${supports[key] ? 'supported' : 'not supported'}`}
              >
                <Icon size={13} aria-hidden="true" />
              </span>
            ))}
          </div>
        </section>
      ) : null}

      {monthly?.go ? (
        <section className="agent-model-spec-section">
          <h4>Go allowance</h4>
          <dl className="agent-model-spec-grid">
            <div><dt>Go</dt><dd>{monthly.go}</dd></div>
          </dl>
          <p className="agent-model-spec-note">
            Monthly index at this model alone. 5h window caps at 20%, week at 50%.
          </p>
        </section>
      ) : null}

      {go?.zeroDataRetention || go?.training || go?.limitedRegions ? (
        <section className="agent-model-spec-section">
          <h4>Handling</h4>
          <div className="agent-model-spec-tags">
            {go.zeroDataRetention ? <span className="agent-model-spec-tag">Zero retention</span> : null}
            {go.training ? <span className="agent-model-spec-tag is-off">Used for training</span> : null}
            {go.limitedRegions ? <span className="agent-model-spec-tag is-off">Limited regions</span> : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
