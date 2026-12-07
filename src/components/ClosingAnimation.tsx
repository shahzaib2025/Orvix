import React, { useEffect, useRef } from "react";
import "./closing-animation.css";

interface ClosingAnimationProps {
  onComplete: () => void;
  reduceMotion?: boolean;
}

const CLOSING_DURATION_MS = 2000;

export const ClosingAnimation: React.FC<ClosingAnimationProps> = ({ onComplete, reduceMotion = false }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ambientRef = useRef<HTMLDivElement>(null);
  const wordmarkRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const size = 160;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.scale(dpr, dpr);

    let animationFrameId: number;
    let completed = false;
    const startTime = performance.now();

    const draw = (currentTime: number) => {
      const elapsed = currentTime - startTime;
      const progress = Math.min(1, Math.max(0, elapsed / CLOSING_DURATION_MS));

      ctx.clearRect(0, 0, size, size);

      if (reduceMotion) {
        // Reduced motion: graceful fade-out without rotation or folding
        const fade = Math.max(0, 1 - progress);
        ctx.save();
        ctx.translate(size / 2, size / 2);
        for (let i = 0; i < 6; i++) {
          const angle = (i * Math.PI * 2) / 6;
          const cx = Math.cos(angle) * 26;
          const cy = Math.sin(angle) * 26;
          ctx.beginPath();
          ctx.arc(cx, cy, 21, 0, Math.PI * 2);
          const grad = ctx.createLinearGradient(cx - 21, cy - 21, cx + 21, cy + 21);
          grad.addColorStop(0, `rgba(255, 255, 255, ${0.85 * fade})`);
          grad.addColorStop(0.5, `rgba(224, 231, 255, ${0.45 * fade})`);
          grad.addColorStop(1, `rgba(148, 163, 184, ${0.1 * fade})`);
          ctx.strokeStyle = grad;
          ctx.lineWidth = 1.75 * fade;
          ctx.stroke();
        }
        ctx.restore();
      } else {
        // High-fidelity closing animation
        // 1. Rotation: continues opening rotation direction with cubic ease-out deceleration
        const easeOut = 1 - Math.pow(1 - progress, 2.2);
        const rotation = easeOut * (Math.PI * 1.35);

        // 2. Symmetrical rosette folding & singularity collapse
        // Phase 1 (0 -> 0.32): natural breathing momentum
        // Phase 2 (0.32 -> 0.86): orbital radius collapses inwards symmetrically
        // Phase 3 (0.86 -> 1.0): center singularity dissolves into dark space
        let radius = 26;
        let loopR = 21;
        let globalAlpha = 1;
        let lineWidth = 1.75;

        if (progress < 0.32) {
          const t = elapsed * 0.0016;
          const damp = 1 - progress / 0.32;
          const breath = Math.sin(t * 1.8) * damp;
          radius = 26 + breath * 4;
          loopR = 21 + Math.cos(t * 2.2) * 2.5 * damp;
        } else if (progress < 0.86) {
          const foldP = (progress - 0.32) / 0.54;
          // Smooth cubic hermite curve
          const easeFold = foldP * foldP * (3 - 2 * foldP);
          radius = 26 * (1 - easeFold);
          loopR = 21 * (1 - easeFold * 0.65);
          lineWidth = 1.75 * (1 - easeFold * 0.25);
        } else {
          const dissolveP = (progress - 0.86) / 0.14;
          radius = 0;
          loopR = Math.max(0.1, 7.35 * (1 - dissolveP));
          globalAlpha = Math.max(0, 1 - dissolveP);
          lineWidth = 1.3 * globalAlpha;
        }

        ctx.save();
        ctx.translate(size / 2, size / 2);
        ctx.rotate(rotation);

        for (let i = 0; i < 6; i++) {
          const angle = (i * Math.PI * 2) / 6;
          const cx = Math.cos(angle) * radius;
          const cy = Math.sin(angle) * radius;
          ctx.beginPath();
          ctx.arc(cx, cy, Math.max(0.1, loopR), 0, Math.PI * 2);
          const grad = ctx.createLinearGradient(cx - loopR, cy - loopR, cx + loopR, cy + loopR);
          grad.addColorStop(0, `rgba(255, 255, 255, ${0.85 * globalAlpha})`);
          grad.addColorStop(0.5, `rgba(224, 231, 255, ${0.45 * globalAlpha})`);
          grad.addColorStop(1, `rgba(148, 163, 184, ${0.1 * globalAlpha})`);
          ctx.strokeStyle = grad;
          ctx.lineWidth = lineWidth;
          ctx.stroke();
        }

        // 3. Central radiant spark as petals gather into singularity
        if (progress > 0.48 && globalAlpha > 0) {
          const sparkP = (progress - 0.48) / 0.52;
          const sparkAlpha = Math.sin(sparkP * Math.PI) * 0.75 * globalAlpha;
          const sparkRadius = Math.max(1, 16 - 12 * sparkP);
          const coreGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, sparkRadius);
          coreGrad.addColorStop(0, `rgba(255, 255, 255, ${sparkAlpha})`);
          coreGrad.addColorStop(0.4, `rgba(224, 231, 255, ${sparkAlpha * 0.6})`);
          coreGrad.addColorStop(1, "rgba(224, 231, 255, 0)");
          ctx.fillStyle = coreGrad;
          ctx.beginPath();
          ctx.arc(0, 0, sparkRadius, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore();

        // 4. Ambient pulse atmosphere convergence
        if (ambientRef.current) {
          if (progress < 0.35) {
            const scale = 1.05 + Math.sin(progress * 10) * 0.04;
            ambientRef.current.style.transform = `scale(${scale})`;
            ambientRef.current.style.opacity = "0.8";
          } else {
            const gatherP = (progress - 0.35) / 0.65;
            const scale = Math.max(0.1, 1.05 * (1 - gatherP * 0.8));
            const opacity = Math.max(0, 0.8 * (1 - gatherP));
            ambientRef.current.style.transform = `scale(${scale})`;
            ambientRef.current.style.opacity = `${opacity}`;
          }
        }

        // 5. Wordmark subtle expansion and fade-out
        if (wordmarkRef.current) {
          if (progress > 0.58) {
            const wordmarkFadeP = (progress - 0.58) / 0.42;
            const letterSpacing = 0.32 + wordmarkFadeP * 0.12;
            const opacity = Math.max(0, 0.75 * (1 - wordmarkFadeP));
            wordmarkRef.current.style.letterSpacing = `${letterSpacing}em`;
            wordmarkRef.current.style.opacity = `${opacity}`;
          }
        }
      }

      if (progress < 1) {
        animationFrameId = requestAnimationFrame(draw);
      } else if (!completed) {
        completed = true;
        onComplete();
      }
    };

    animationFrameId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(animationFrameId);
    };
  }, [onComplete, reduceMotion]);

  return (
    <div
      id="closing-splash"
      className={`closing-splash${reduceMotion ? " closing-reduced" : ""}`}
      role="status"
      aria-label="Orvix is closing"
      aria-live="polite"
    >
      <div className="closing-stage">
        <div className="closing-ambient" ref={ambientRef} />
        <canvas id="closing-bloom" ref={canvasRef} width="320" height="320" aria-hidden="true" />
        <div className="closing-wordmark" ref={wordmarkRef}>ORVIX</div>
        <div className="closing-subtext">Closing workspace…</div>
      </div>
    </div>
  );
};
