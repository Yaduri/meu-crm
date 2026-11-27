import React, { useEffect, useRef, useState } from 'react';

interface AnimatedNumberProps {
  value: number;
  format?: (n: number) => string;
  duration?: number;
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Mostra o número já no valor ao abrir a tela.
 * Quando o valor muda (ex.: registrou um contato), vai do valor antigo ao novo.
 */
export const AnimatedNumber: React.FC<AnimatedNumberProps> = ({
  value,
  format = (n) => String(Math.round(n)),
  duration = 400,
}) => {
  const [display, setDisplay] = useState(value);
  const shownRef = useRef(value);

  useEffect(() => {
    const from = shownRef.current;
    if (from === value) return;

    let frame = 0;
    const start = performance.now();
    const skip = prefersReducedMotion();

    const tick = (now: number) => {
      const progress = skip ? 1 : Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = progress === 1 ? value : from + (value - from) * eased;
      shownRef.current = current;
      setDisplay(current);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    // Garante o valor final mesmo se a aba estiver em segundo plano (rAF pausado)
    const settle = window.setTimeout(() => {
      cancelAnimationFrame(frame);
      shownRef.current = value;
      setDisplay(value);
    }, duration + 50);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(settle);
    };
  }, [value, duration]);

  return <>{format(display)}</>;
};
