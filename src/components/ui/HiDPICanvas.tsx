import React, { useEffect, useRef } from 'react';

export interface HiDPICanvasProps {
  draw: (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
  deps: React.DependencyList;
  height?: number;
  className?: string;
  canvasRef?: React.RefObject<HTMLCanvasElement | null>;
  ariaLabel?: string;
  onPointerDown?: React.PointerEventHandler<HTMLCanvasElement>;
  onPointerMove?: React.PointerEventHandler<HTMLCanvasElement>;
  onPointerUp?: React.PointerEventHandler<HTMLCanvasElement>;
  onPointerLeave?: React.PointerEventHandler<HTMLCanvasElement>;
}

export const HiDPICanvas: React.FC<HiDPICanvasProps> = ({
  draw,
  deps,
  height = 320,
  className = '',
  canvasRef: externalRef,
  ariaLabel,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerLeave,
}) => {
  const internalRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sizeRef = useRef<{ width: number; height: number }>({ width: 600, height });

  const setRefs = (el: HTMLCanvasElement | null): void => {
    internalRef.current = el;
    if (externalRef) {
      externalRef.current = el;
    }
  };

  useEffect(() => {
    const container = containerRef.current;
    const canvas = internalRef.current;
    if (!container || !canvas) return;

    const renderFrame = (): void => {
      const rect = container.getBoundingClientRect();
      const cssW = Math.max(120, Math.floor(rect.width));
      const cssH = Math.max(120, height);
      const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));

      if (
        canvas.width !== Math.floor(cssW * dpr) ||
        canvas.height !== Math.floor(cssH * dpr)
      ) {
        canvas.width = Math.floor(cssW * dpr);
        canvas.height = Math.floor(cssH * dpr);
      }

      sizeRef.current = { width: cssW, height: cssH };
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);
      draw(ctx, cssW, cssH);
      ctx.restore();
    };

    renderFrame();

    const observer = new ResizeObserver(() => {
      renderFrame();
    });
    observer.observe(container);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [height, ...deps]);

  return (
    <div
      ref={containerRef}
      className={`hidpi-canvas-wrap ${className}`}
      style={{ height: `${height}px` }}
    >
      <canvas
        ref={setRefs}
        aria-label={ariaLabel}
        className="hidpi-canvas"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerLeave}
      />
    </div>
  );
};
