import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import {
  DEFAULT_DESIGN_PACK,
  DESIGN_PACKS,
  designPack,
  setDesignPack,
  useDesignPack,
} from '../designPacks';
import './design-packs-settings.css';

type DesignPacksSettingsProps = {
  reduceMotion?: boolean;
};

/**
 * Designs page: a specimen catalogue rather than a card grid. Each row is a
 * real typographic plate set in the pack's own voice, so the pack is shown
 * instead of described.
 */
export default function DesignPacksSettings({ reduceMotion = false }: DesignPacksSettingsProps) {
  const activeId = useDesignPack();
  const active = designPack(activeId);
  const catalogueRef = useRef<HTMLDivElement | null>(null);
  const [justChanged, setJustChanged] = useState<string | null>(null);

  // Clear the settle marker so changing packs again replays it.
  useEffect(() => {
    if (!justChanged) return;
    const timer = window.setTimeout(() => setJustChanged(null), 420);
    return () => window.clearTimeout(timer);
  }, [justChanged]);

  const choose = useCallback((id: (typeof DESIGN_PACKS)[number]['id']) => {
    setDesignPack(id);
    setJustChanged(id);
  }, []);

  const jumpToCatalogue = () => {
    catalogueRef.current?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  };

  return (
    <div className={`pack-page${reduceMotion ? ' is-reduced' : ''}`}>
      <section
        className="pack-inuse"
        aria-labelledby="pack-inuse-label"
        style={{ '--pack-accent': active.palette[2] } as React.CSSProperties}
      >
        <div className="pack-inuse-main">
          <span className="pack-eyebrow" id="pack-inuse-label">
            Design language in use
          </span>
          <strong className="pack-inuse-name" data-voice={active.voice}>
            {active.name}
          </strong>
          <p className="pack-inuse-note">{active.character}</p>
        </div>
        <button type="button" className="pack-inuse-jump" onClick={jumpToCatalogue}>
          Change
          <ArrowRight size={13} aria-hidden="true" />
        </button>
      </section>

      <div className="pack-catalogue" id="pack-catalogue" ref={catalogueRef}>
        <div className="pack-catalogue-head">
          <h3>Available languages</h3>
          <p>One choice, applied to new work until you change it. Stored on this device.</p>
        </div>

        <div className="pack-rows" role="radiogroup" aria-label="Design language">
          {DESIGN_PACKS.map((pack) => {
            const isActive = pack.id === activeId;
            return (
              <article
                key={pack.id}
                className={`pack-row${isActive ? ' is-active' : ''}${justChanged === pack.id && isActive ? ' is-settling' : ''}`}
                data-pack={pack.id}
              >
                <div className="pack-plate" data-voice={pack.voice} aria-hidden="true">
                  <span className="pack-plate-line">{pack.specimen}</span>
                  <span className="pack-plate-cta">{pack.cta}</span>
                  <span className="pack-plate-swatches">
                    {pack.palette.map((color) => (
                      <i key={color} style={{ background: color }} />
                    ))}
                  </span>
                </div>

                <div className="pack-body">
                  <div className="pack-body-title">
                    <h4>{pack.name}</h4>
                    {isActive && <span className="pack-badge">In use</span>}
                  </div>
                  <p className="pack-character">{pack.character}</p>
                  <dl className="pack-attrs">
                    <div>
                      <dt>Type</dt>
                      <dd>{pack.attributes.type}</dd>
                    </div>
                    <div>
                      <dt>Palette</dt>
                      <dd>{pack.attributes.palette}</dd>
                    </div>
                    <div>
                      <dt>Layout</dt>
                      <dd>{pack.attributes.layout}</dd>
                    </div>
                    <div>
                      <dt>Imagery</dt>
                      <dd>{pack.attributes.imagery}</dd>
                    </div>
                  </dl>
                </div>

                <div className="pack-control">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={isActive}
                    className={`pack-pick${isActive ? ' is-checked' : ''}`}
                    onClick={() => choose(pack.id)}
                  >
                    <span className="pack-pick-dot" aria-hidden="true" />
                    <span>{isActive ? 'In use' : 'Use this pack'}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </div>

      <footer className="pack-footer">
        <p>
          Packs set the design language. They are independent of the Website design profile (None, Default, Medium,
          App, MAX) chosen in the agent toolbar, which decides how much design work a turn does.
        </p>
        <button
          type="button"
          className="pack-reset"
          onClick={() => choose(DEFAULT_DESIGN_PACK)}
          disabled={activeId === DEFAULT_DESIGN_PACK}
        >
          Reset to Orvix Default
        </button>
      </footer>
    </div>
  );
}
