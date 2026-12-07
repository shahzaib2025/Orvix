import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { Check, KeyRound, Pin, PinOff, RotateCcw } from 'lucide-react';
import type { KiloCatalog, OpenCodeCatalog } from '../desktop';
import type { OpenCodeModel } from './openCodeModels';
import { thinkingLabel } from './openCodeModels';
import OpenCodeModelDetails from './OpenCodeModelDetails';
import KiloModelMenu from './KiloModelMenu';
import {
  CEREBRAS_API_MODELS,
  GOOGLE_API_MODELS,
  GROQ_API_MODELS,
  INCEPTION_API_MODELS,
  NARA_ROUTER_MODELS,
  REQUESTY_API_MODELS,
  REQUESTY_DAILY_LIMIT,
  ROUTEWAY_API_MODELS,
  apiProviderForModel,
  type ApiModel,
  type ApiProvider,
  type Provider,
} from './agentProviderCatalogs';

export type AgentProviderBarHandle = {
  openActiveModelPicker: () => void;
};

type SelectedApiModels = {
  google: string;
  groq: string;
  cerebras: string;
  nara: string;
  routeway: string;
  requesty: string;
  inception: string;
};

export interface AgentProviderBarProps {
  visible?: boolean;
  provider: Provider;
  onSelectProvider: (provider: Provider) => void;
  activeModelId: string;
  runningRequestId: string | null;
  openCodeCatalog: OpenCodeCatalog;
  openCodeLoading: boolean;
  zenFreeModels: OpenCodeModel[];
  goModels: OpenCodeModel[];
  allOpenCodeModels: OpenCodeModel[];
  selectedOpenCodeModelId: string;
  onRefreshOpenCode: (force?: boolean) => void;
  openCodeKeepAlive: boolean;
  openCodeKeepAliveReady: boolean;
  openCodeKeepAliveSaving: boolean;
  showKeepAliveControl: boolean;
  onToggleOpenCodeKeepAlive: () => void;
  thinkingVariantsFor: (modelId: string) => string[];
  resolveModelThinking: (modelId: string | undefined, fallbackPrefs: Record<string, string>) => string | null | undefined;
  thinkingPreferences: Record<string, string>;
  onChooseOpenCodeModel: (modelId: string, variant?: string | null) => void;
  kiloCatalog: KiloCatalog;
  kiloLoading: boolean;
  selectedKiloModelId: string;
  kiloThinkingPreferences: Record<string, string>;
  onRefreshKilo: (force?: boolean) => void;
  onChooseKiloModel: (modelId: string, variant: string | null) => void;
  selectedApiProvider: ApiProvider | null;
  onSelectApiProvider: (provider: ApiProvider) => void;
  selectedApiModels: SelectedApiModels;
  apiMenuModel: ApiModel | undefined;
  apiMenuThinkingVariant: string | null;
  onChooseApiModel: (providerName: ApiProvider, modelId: string) => void;
  onChooseApiThinking: (variant: string | null) => void;
  onOpenKeys: () => void;
  onOverlayOpenChange?: (open: boolean) => void;
}

const API_PROVIDER_NAMES: readonly ApiProvider[] = [
  'Google',
  'Nara',
  'Groq',
  'Cerebras',
  'Routeway',
  'Requesty',
  'Inception AI',
];

const SIMPLE_API_GROUPS: Record<
  'Google' | 'Cerebras' | 'Groq' | 'Nara',
  { ariaLabel: string; models: readonly { name: string; id: string }[] }
> = {
  Google: { ariaLabel: 'Google Gemini models', models: GOOGLE_API_MODELS },
  Cerebras: { ariaLabel: 'Cerebras models', models: CEREBRAS_API_MODELS },
  Groq: { ariaLabel: 'Groq models', models: GROQ_API_MODELS },
  Nara: { ariaLabel: 'Nara Router models', models: NARA_ROUTER_MODELS },
};

const TIERED_API_GROUPS: Record<
  'Routeway' | 'Requesty' | 'Inception AI',
  { ariaLabel: string; note: string; models: readonly ApiModel[]; showVision: boolean; isInception?: boolean }
> = {
  Routeway: {
    ariaLabel: 'Routeway free models',
    note: 'Free models · 5 requests/min · 200/day · shared availability',
    models: ROUTEWAY_API_MODELS,
    showVision: true,
  },
  Requesty: {
    ariaLabel: 'Requesty free models',
    note: `Free tier · up to ${REQUESTY_DAILY_LIMIT} requests/day · availability varies by upstream`,
    models: REQUESTY_API_MODELS,
    showVision: true,
  },
  'Inception AI': {
    ariaLabel: 'Inception AI models',
    note: 'Mercury 3 · New API keys include a 100 million token grant. Availability and remaining quota depend on your Inception account.',
    models: INCEPTION_API_MODELS,
    showVision: false,
    isInception: true,
  },
};

export const AgentProviderBar = forwardRef<AgentProviderBarHandle, AgentProviderBarProps>(
  function AgentProviderBar(props, ref) {
    const {
      provider,
      onSelectProvider,
      activeModelId,
      runningRequestId,
      openCodeCatalog,
      openCodeLoading,
      zenFreeModels,
      goModels,
      allOpenCodeModels,
      selectedOpenCodeModelId,
      onRefreshOpenCode,
      openCodeKeepAlive,
      openCodeKeepAliveReady,
      openCodeKeepAliveSaving,
      showKeepAliveControl,
      onToggleOpenCodeKeepAlive,
      thinkingVariantsFor,
      resolveModelThinking,
      thinkingPreferences,
      onChooseOpenCodeModel,
      kiloCatalog,
      kiloLoading,
      selectedKiloModelId,
      kiloThinkingPreferences,
      onRefreshKilo,
      onChooseKiloModel,
      selectedApiProvider,
      onSelectApiProvider,
      selectedApiModels,
      apiMenuModel,
      apiMenuThinkingVariant,
      onChooseApiModel,
      onChooseApiThinking,
      onOpenKeys,
      onOverlayOpenChange,
    } = props;

    const [modelMenuOpen, setModelMenuOpen] = useState(false);
    const [kiloMenuOpen, setKiloMenuOpen] = useState(false);
    const [apiMenuOpen, setApiMenuOpen] = useState(false);
    const [hoveredOpenCodeModelId, setHoveredOpenCodeModelId] = useState<string | null>(null);
    // Each row has two hover zones: the name opens the spec sheet, the level
    // chip opens the thinking picker. Only one popup is ever open.
    const [hoverZone, setHoverZone] = useState<'details' | 'thinking' | null>(null);
    const [pinnedFlyout, setPinnedFlyout] = useState(false);
    const [flyoutTop, setFlyoutTop] = useState(8);
    const [flyoutSide, setFlyoutSide] = useState<'right' | 'left' | 'inline'>('right');

    const modelButtonRef = useRef<HTMLButtonElement>(null);
    const openCodeMenuRef = useRef<HTMLDivElement>(null);
    const keepAliveButtonRef = useRef<HTMLButtonElement>(null);
    const kiloButtonRef = useRef<HTMLButtonElement>(null);

    const anyOpen = modelMenuOpen || kiloMenuOpen || apiMenuOpen;
    useEffect(() => {
      onOverlayOpenChange?.(anyOpen);
    }, [anyOpen, onOverlayOpenChange]);

    useLayoutEffect(() => {
      if (!modelMenuOpen) {
        setFlyoutSide('right');
        return;
      }
      let rafId = 0;
      const updatePosition = () => {
        const menuEl = openCodeMenuRef.current;
        if (!menuEl) return;
        menuEl.style.setProperty('--opencode-menu-shift-x', '0px');
        const rect = menuEl.getBoundingClientRect();
        const margin = 12;
        const vw = window.innerWidth;
        let nextShift = 0;
        if (rect.right > vw - margin) nextShift -= rect.right - (vw - margin);
        if (rect.left + nextShift < margin) nextShift += margin - (rect.left + nextShift);
        const roundedShift = Math.round(nextShift);
        menuEl.style.setProperty('--opencode-menu-shift-x', `${roundedShift}px`);
        const clampedLeft = rect.left + roundedShift;
        const clampedRight = rect.right + roundedShift;
        const neededWidth = hoverZone === 'thinking' ? 218 : 260;
        let nextSide: 'right' | 'left' | 'inline' = 'inline';
        if (vw > 900) {
          if (vw - clampedRight >= neededWidth + margin) nextSide = 'right';
          else if (clampedLeft >= neededWidth + margin) nextSide = 'left';
        }
        setFlyoutSide(prev => (prev === nextSide ? prev : nextSide));
      };
      const scheduleUpdate = () => {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(updatePosition);
      };
      updatePosition();
      const menuEl = openCodeMenuRef.current;
      const ro = typeof ResizeObserver !== 'undefined' && menuEl ? new ResizeObserver(scheduleUpdate) : null;
      if (ro && menuEl) {
        ro.observe(menuEl);
        if (menuEl.parentElement) ro.observe(menuEl.parentElement);
      }
      window.addEventListener('resize', scheduleUpdate);
      return () => {
        if (rafId) cancelAnimationFrame(rafId);
        ro?.disconnect();
        window.removeEventListener('resize', scheduleUpdate);
      };
    }, [modelMenuOpen, hoverZone]);

    useImperativeHandle(ref, () => ({
      openActiveModelPicker() {
        if (provider === 'Kilo') {
          kiloButtonRef.current?.focus();
          setKiloMenuOpen(true);
          setModelMenuOpen(false);
          setApiMenuOpen(false);
          onRefreshKilo();
        } else if (apiProviderForModel(activeModelId)) {
          setApiMenuOpen(true);
          setModelMenuOpen(false);
          setKiloMenuOpen(false);
        } else {
          modelButtonRef.current?.focus();
          const selectedLevels = selectedOpenCodeModelId ? thinkingVariantsFor(selectedOpenCodeModelId) : [];
          setHoveredOpenCodeModelId(selectedOpenCodeModelId || null);
          setHoverZone(selectedLevels.length > 0 ? 'thinking' : null);
          setPinnedFlyout(selectedLevels.length > 0);
          setModelMenuOpen(true);
          setKiloMenuOpen(false);
          setApiMenuOpen(false);
        }
      },
    }), [provider, activeModelId, selectedOpenCodeModelId, thinkingVariantsFor, onRefreshKilo]);

    const hoveredOpenCodeModel = allOpenCodeModels.find(model => model.id === hoveredOpenCodeModelId) ?? null;
    const hoveredThinkingVariant = resolveModelThinking(hoveredOpenCodeModelId ?? undefined, thinkingPreferences);
    const hoveredThinkingVariants = hoveredOpenCodeModel ? thinkingVariantsFor(hoveredOpenCodeModel.id) : [];

    // Anchor a popup to the card that opened it. The flyout's offset parent is
    // the menu body, not the menu, so the offset is measured against the body.
    const enterZone = (card: HTMLElement, modelId: string, zone: 'details' | 'thinking', forcePin = false) => {
      if (!forcePin && pinnedFlyout) return;
      if (!forcePin && flyoutSide === 'inline' && zone === 'details') return;
      const origin = card.closest('.agent-opencode-menu-body') ?? card.closest('.agent-opencode-menu');
      if (origin) {
        const offset = card.getBoundingClientRect().top - origin.getBoundingClientRect().top;
        setFlyoutTop(current => {
          const next = Math.max(0, Math.round(offset));
          return current === next ? current : next;
        });
      }
      setHoveredOpenCodeModelId(current => (current === modelId ? current : modelId));
      setHoverZone(current => (current === zone ? current : zone));
      if (forcePin) setPinnedFlyout(true);
    };
    // The popup is a DOM descendant of the menu, so pointer movement onto it
    // does not count as leaving. Clearing happens on the menu boundary instead,
    // which keeps a level clickable after the pointer leaves the card.
    const clearZone = () => {
      if (pinnedFlyout) return;
      setHoverZone(null);
    };
    const blurZone = (event: React.FocusEvent<HTMLElement>) => {
      const next = event.relatedTarget as Element | null;
      if (next?.closest('.agent-opencode-flyout') || next?.closest('.agent-opencode-card-row')) return;
      setPinnedFlyout(false);
      setHoverZone(null);
    };

    const selectedIdForSimpleApi = (name: 'Google' | 'Cerebras' | 'Groq' | 'Nara'): string => {
      if (name === 'Google') return selectedApiModels.google;
      if (name === 'Cerebras') return selectedApiModels.cerebras;
      if (name === 'Groq') return selectedApiModels.groq;
      return selectedApiModels.nara;
    };

    const selectedIdForTieredApi = (name: 'Routeway' | 'Requesty' | 'Inception AI'): string => {
      if (name === 'Routeway') return selectedApiModels.routeway;
      if (name === 'Requesty') return selectedApiModels.requesty;
      return selectedApiModels.inception;
    };

    return (
      <div className="agent-provider-switch" role="group" aria-label="Agent provider">
        <div
          className="agent-opencode-wrap agent-opencode-keepalive-wrap"
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) setModelMenuOpen(false);
          }}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              setModelMenuOpen(false);
              (event.target === keepAliveButtonRef.current ? keepAliveButtonRef.current : modelButtonRef.current)?.focus();
            }
          }}
        >
          <button
            ref={modelButtonRef}
            type="button"
            className={provider === 'OpenCode' ? 'selected' : ''}
            aria-pressed={provider === 'OpenCode'}
            aria-haspopup="menu"
            aria-expanded={modelMenuOpen}
            onClick={() => {
              const nextOpen = !modelMenuOpen;
              onSelectProvider('OpenCode');
              setKiloMenuOpen(false);
              setApiMenuOpen(false);
              if (nextOpen) {
                setPinnedFlyout(false);
                setHoverZone(null);
                setHoveredOpenCodeModelId(selectedOpenCodeModelId || null);
              }
              setModelMenuOpen(nextOpen);
            }}
          >
            OpenCode
          </button>
          {showKeepAliveControl && (
            <button
              ref={keepAliveButtonRef}
              type="button"
              className={`agent-keepalive-control${openCodeKeepAlive ? ' is-on' : ''}`}
              aria-label={`Keep OpenCode connected: ${openCodeKeepAlive ? 'On' : 'Default'}`}
              title={openCodeKeepAlive ? 'Keep OpenCode workers connected until Orvix closes' : 'Default: stop OpenCode workers after two idle minutes'}
              aria-pressed={openCodeKeepAlive}
              disabled={!openCodeKeepAliveReady || openCodeKeepAliveSaving}
              onClick={onToggleOpenCodeKeepAlive}
            >
              {openCodeKeepAlive ? <Pin size={12} /> : <PinOff size={12} />}
              <span>{openCodeKeepAlive ? 'On' : 'Default'}</span>
            </button>
          )}
          {modelMenuOpen && (
            <div
              ref={openCodeMenuRef}
              tabIndex={-1}
              className="agent-opencode-menu"
              role="menu"
              aria-label="OpenCode models"
              onMouseLeave={clearZone}
            >
              <div className="agent-opencode-menu-head">
                <div className="agent-opencode-menu-title">
                  <strong>Models</strong>
                  <small className="agent-opencode-menu-status" role="status" title={openCodeCatalog.error || undefined}>
                    {openCodeCatalog.error || `${zenFreeModels.length} free`}
                  </small>
                </div>
                <div>
                  <button type="button" onClick={() => onRefreshOpenCode(true)} disabled={openCodeLoading || Boolean(runningRequestId)}>
                    <RotateCcw size={13} /> {openCodeLoading ? 'Refreshing…' : 'Refresh'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenKeys();
                      setModelMenuOpen(false);
                    }}
                  >
                    <KeyRound size={13} /> Keys
                  </button>
                </div>
              </div>
              <div className={`agent-opencode-menu-body${flyoutSide === 'inline' && hoveredOpenCodeModel && hoverZone ? ' has-inline-flyout' : ''}`}>
                <div className="agent-opencode-menu-scroll">
                  {([{ title: 'Zen Free', models: zenFreeModels }, { title: 'Go', models: goModels }] as const).map(group => (
                    <div className="agent-opencode-group" role="group" aria-label={`${group.title} models`} key={group.title}>
                      <div className="agent-opencode-group-heading">
                        <span>{group.title}</span>
                        <em>{group.models.length}</em>
                      </div>
                      {group.models.length === 0 ? (
                        <p className="agent-opencode-group-empty">
                          {group.title === 'Go'
                            ? openCodeCatalog.goError
                              ? 'The Go model list could not be loaded. Refresh to try again.'
                              : 'Loading the Go model list…'
                            : 'No models available.'}
                        </p>
                      ) : null}
                      {group.models.map(model => {
                        const levels = thinkingVariantsFor(model.id);
                        const currentLevel = resolveModelThinking(model.id, thinkingPreferences);
                        const checked = selectedOpenCodeModelId === model.id;
                        const thinkingOpen = hoveredOpenCodeModelId === model.id && hoverZone === 'thinking';
                        return (
                          <div
                            key={model.id}
                            className={`agent-opencode-card-row${checked ? ' is-selected' : ''}`}
                            onMouseMove={event => {
                              // Left half shows the spec sheet, right half the levels.
                              const box = event.currentTarget.getBoundingClientRect();
                              const right = event.clientX - box.left >= box.width / 2;
                              const zone = right && levels.length > 0 ? 'thinking' : 'details';
                              enterZone(event.currentTarget, model.id, zone);
                            }}
                            onBlur={blurZone}
                          >
                            <button
                              type="button"
                              role="menuitemradio"
                              aria-checked={checked}
                              title={model.name}
                              className={`agent-opencode-card${checked ? ' is-selected' : ''}`}
                              onFocus={event => enterZone(event.currentTarget.parentElement ?? event.currentTarget, model.id, 'details')}
                              onClick={() => {
                                setPinnedFlyout(false);
                                setHoverZone(null);
                                onChooseOpenCodeModel(model.id);
                                setModelMenuOpen(false);
                              }}
                            >
                              <span className="agent-opencode-card-name">
                                <strong>{model.name}</strong>
                              </span>
                              {checked && (
                                <span className="agent-opencode-card-side">
                                  <Check size={13} />
                                </span>
                              )}
                            </button>
                            {levels.length > 0 && (
                              <button
                                type="button"
                                className="agent-opencode-card-level"
                                aria-label={`Thinking level for ${model.name}: ${currentLevel ? thinkingLabel(currentLevel) : 'Auto'}`}
                                aria-haspopup="dialog"
                                aria-expanded={thinkingOpen}
                                onClick={event => {
                                  event.stopPropagation();
                                  const row = event.currentTarget.parentElement ?? event.currentTarget;
                                  if (pinnedFlyout && thinkingOpen) {
                                    setPinnedFlyout(false);
                                    setHoverZone(null);
                                  } else {
                                    enterZone(row, model.id, 'thinking', true);
                                  }
                                }}
                                onFocus={event => enterZone(event.currentTarget.parentElement ?? event.currentTarget, model.id, 'thinking')}
                              >
                                {currentLevel ? thinkingLabel(currentLevel) : 'Auto'}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                  {openCodeCatalog.excluded.length > 0 && (
                    <details className="agent-opencode-catalog-note">
                      <summary>{openCodeCatalog.excluded.length} models unavailable for this agent</summary>
                      {openCodeCatalog.excluded.map(model => (
                        <p key={model.id}>
                          <strong>{model.name}</strong>
                          <br />
                          {model.reason}
                        </p>
                      ))}
                    </details>
                  )}
                </div>
                {hoveredOpenCodeModel && hoverZone === 'details' && (
                  <div
                    className={`agent-opencode-flyout${flyoutSide === 'left' ? ' is-flip-left' : flyoutSide === 'inline' ? ' is-inline' : ''}`}
                    style={flyoutSide === 'inline' ? undefined : { top: flyoutTop }}
                    role="dialog"
                    aria-label={`Details for ${hoveredOpenCodeModel.name}`}
                  >
                    <div className="agent-opencode-flyout-card">
                      <OpenCodeModelDetails model={hoveredOpenCodeModel} />
                    </div>
                  </div>
                )}
                {hoveredOpenCodeModel && hoverZone === 'thinking' && (
                  <div
                    className={`agent-opencode-flyout is-levels${flyoutSide === 'left' ? ' is-flip-left' : flyoutSide === 'inline' ? ' is-inline' : ''}`}
                    style={flyoutSide === 'inline' ? undefined : { top: flyoutTop }}
                    role="dialog"
                    aria-label={`Thinking levels for ${hoveredOpenCodeModel.name}`}
                  >
                    <div className="agent-opencode-flyout-card">
                      <div className="agent-opencode-flyout-head">
                        <div className="agent-opencode-flyout-head-row">
                          <span>Thinking</span>
                          {pinnedFlyout && (
                            <button
                              type="button"
                              className="agent-opencode-flyout-close"
                              aria-label="Close thinking levels"
                              onClick={() => {
                                setPinnedFlyout(false);
                                setHoverZone(null);
                                openCodeMenuRef.current?.focus();
                              }}
                            >
                              Done
                            </button>
                          )}
                        </div>
                        <strong>{hoveredOpenCodeModel.name}</strong>
                      </div>
                      <div className="agent-thinking-options" role="group" aria-label={`Thinking levels for ${hoveredOpenCodeModel.name}`}>
                        <button
                          type="button"
                          className={!hoveredThinkingVariant ? 'selected' : ''}
                          onClick={() => {
                            setPinnedFlyout(false);
                            setHoverZone(null);
                            onChooseOpenCodeModel(hoveredOpenCodeModel.id, null);
                            setModelMenuOpen(false);
                          }}
                        >
                          <span>Default</span>
                          {!hoveredThinkingVariant && <Check size={13} />}
                        </button>
                        {hoveredThinkingVariants.map(variant => (
                          <button
                            key={variant}
                            type="button"
                            className={hoveredThinkingVariant === variant ? 'selected' : ''}
                            onClick={() => {
                              setPinnedFlyout(false);
                              setHoverZone(null);
                              onChooseOpenCodeModel(hoveredOpenCodeModel.id, variant);
                              setModelMenuOpen(false);
                            }}
                          >
                            <span>{thinkingLabel(variant)}</span>
                            {hoveredThinkingVariant === variant && <Check size={13} />}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div
          className="agent-opencode-wrap"
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) setKiloMenuOpen(false);
          }}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              setKiloMenuOpen(false);
              kiloButtonRef.current?.focus();
            }
          }}
        >
          <button
            ref={kiloButtonRef}
            type="button"
            className={provider === 'Kilo' ? 'selected' : ''}
            aria-pressed={provider === 'Kilo'}
            aria-haspopup="menu"
            aria-expanded={kiloMenuOpen}
            onClick={() => {
              onSelectProvider('Kilo');
              setModelMenuOpen(false);
              setApiMenuOpen(false);
              setKiloMenuOpen(open => !open);
              onRefreshKilo();
            }}
          >
            Kilo
          </button>
          {kiloMenuOpen && (
            <KiloModelMenu
              catalog={kiloCatalog}
              loading={kiloLoading}
              selectedId={selectedKiloModelId}
              variants={kiloThinkingPreferences}
              onChoose={(modelId, variant) => {
                onChooseKiloModel(modelId, variant);
                setKiloMenuOpen(false);
              }}
              onRefresh={() => onRefreshKilo(true)}
              onKeys={() => {
                onOpenKeys();
                setKiloMenuOpen(false);
              }}
            />
          )}
        </div>

        <div
          className="agent-api-wrap"
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) setApiMenuOpen(false);
          }}
          onKeyDown={event => {
            if (event.key === 'Escape') setApiMenuOpen(false);
          }}
        >
          <button
            type="button"
            className={`agent-api-trigger${apiMenuOpen || apiProviderForModel(activeModelId) ? ' selected' : ''}`}
            aria-haspopup="menu"
            aria-expanded={apiMenuOpen}
            aria-label="Choose API provider"
            onClick={() => {
              setModelMenuOpen(false);
              setKiloMenuOpen(false);
              setApiMenuOpen(open => !open);
            }}
          >
            API
          </button>
          {apiMenuOpen && (
            <div className="agent-api-menu" role="group" aria-label="API providers">
              <div className="agent-api-provider-row">
                {API_PROVIDER_NAMES.map(name => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={selectedApiProvider === name}
                    aria-expanded={selectedApiProvider === name}
                    className={selectedApiProvider === name ? 'selected' : ''}
                    onClick={() => {
                      onSelectApiProvider(name);
                      setApiMenuOpen(true);
                    }}
                  >
                    {name}
                  </button>
                ))}
              </div>
              {selectedApiProvider && selectedApiProvider in SIMPLE_API_GROUPS && (() => {
                const key = selectedApiProvider as 'Google' | 'Cerebras' | 'Groq' | 'Nara';
                const group = SIMPLE_API_GROUPS[key];
                const currentModelId = selectedIdForSimpleApi(key);
                return (
                  <div className="agent-google-model-menu" role="group" aria-label={group.ariaLabel}>
                    {group.models.map(model => (
                      <button
                        key={model.id}
                        type="button"
                        aria-pressed={currentModelId === model.id}
                        className={currentModelId === model.id ? 'selected' : ''}
                        onClick={() => {
                          onChooseApiModel(key, model.id);
                          setApiMenuOpen(false);
                        }}
                      >
                        <strong>{model.name}</strong>
                        <code>{model.id}</code>
                      </button>
                    ))}
                  </div>
                );
              })()}
              {selectedApiProvider && selectedApiProvider in TIERED_API_GROUPS && (() => {
                const key = selectedApiProvider as 'Routeway' | 'Requesty' | 'Inception AI';
                const group = TIERED_API_GROUPS[key];
                const currentModelId = selectedIdForTieredApi(key);
                return (
                  <div className="agent-google-model-menu agent-routeway-model-menu" role="group" aria-label={group.ariaLabel}>
                    <p className="agent-routeway-note">{group.note}</p>
                    {group.models.map(model => (
                      <button
                        key={model.id}
                        type="button"
                        aria-pressed={currentModelId === model.id}
                        className={currentModelId === model.id ? 'selected' : ''}
                        onClick={() => {
                          onChooseApiModel(key, model.id);
                          setApiMenuOpen(false);
                        }}
                      >
                        <strong>{model.name}</strong>
                        <code>{model.apiModelId}</code>
                        {group.isInception ? (
                          <small>
                            {Math.round((model.contextLength ?? 0) / 1000)}K context · up to{' '}
                            {Math.round((model.outputLimit ?? 0) / 1000)}K output · Tools · Structured output
                          </small>
                        ) : (
                          <small>
                            {Math.round((model.contextLength ?? 0) / 1000)}K context
                            {group.showVision && model.input.includes('image') ? ' · Vision' : ''}
                            {model.subscriptionFlag ? ' · Eligibility varies' : ''}
                          </small>
                        )}
                      </button>
                    ))}
                  </div>
                );
              })()}
              {apiMenuModel?.variants?.length ? (
                <div className="agent-api-thinking-menu" role="group" aria-label={`${apiMenuModel.name} thinking level`}>
                  <span>Thinking</span>
                  <button
                    type="button"
                    aria-pressed={!apiMenuThinkingVariant}
                    className={!apiMenuThinkingVariant ? 'selected' : ''}
                    onClick={() => onChooseApiThinking(null)}
                  >
                    Default
                  </button>
                  {apiMenuModel.variants.map(variant => (
                    <button
                      key={variant}
                      type="button"
                      aria-pressed={apiMenuThinkingVariant === variant}
                      className={apiMenuThinkingVariant === variant ? 'selected' : ''}
                      onClick={() => onChooseApiThinking(variant)}
                    >
                      {thinkingLabel(variant)}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>
    );
  },
);

export default AgentProviderBar;
