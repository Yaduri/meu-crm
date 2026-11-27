import React, { useLayoutEffect, useRef } from 'react';

interface SlidingTabsProps {
  /** Valor da aba ativa: deve bater com o data-tab de um dos botões filhos */
  value: string;
  className?: string;
  /** Classes do fundo que desliza (cor, raio, sombra) */
  indicatorClassName?: string;
  children: React.ReactNode;
}

/**
 * Grupo de abas com um fundo que desliza até a aba ativa.
 * Cada botão filho precisa de data-tab="valor". O botão ativo não deve ter fundo próprio.
 */
export const SlidingTabs: React.FC<SlidingTabsProps> = ({
  value,
  className = '',
  indicatorClassName = 'bg-[#27272a] rounded-lg shadow-sm',
  children,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const indicator = indicatorRef.current;
    if (!container || !indicator) return;

    const measure = () => {
      const active = container.querySelector<HTMLElement>(`[data-tab="${CSS.escape(value)}"]`);
      if (!active) {
        indicator.style.opacity = '0';
        return;
      }
      indicator.style.opacity = '1';
      indicator.style.width = `${active.offsetWidth}px`;
      indicator.style.height = `${active.offsetHeight}px`;
      indicator.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`;
    };

    if (!placed.current) {
      // Primeira posição sem deslizar a partir do canto
      indicator.style.transition = 'none';
      measure();
      void indicator.offsetWidth;
      indicator.style.transition = '';
      placed.current = true;
    } else {
      measure();
    }

    const observer = new ResizeObserver(measure);
    observer.observe(container);
    container.querySelectorAll('[data-tab]').forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [value]);

  return (
    <div ref={containerRef} className={`relative [&>[data-tab]]:relative ${className}`}>
      <span
        ref={indicatorRef}
        aria-hidden="true"
        className={`absolute left-0 top-0 pointer-events-none transition-[transform,width,height] duration-200 ease-out ${indicatorClassName}`}
      />
      {children}
    </div>
  );
};
