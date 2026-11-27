import React from 'react';

interface CollapseProps {
  open: boolean;
  children: React.ReactNode;
  className?: string;
}

/**
 * Abre e fecha o conteúdo com uma transição de altura curta.
 * Fechado, o conteúdo fica fora do foco e do leitor de tela (inert).
 * Margens e espaçamentos vão dentro do conteúdo, para sumirem junto ao fechar.
 */
export const Collapse: React.FC<CollapseProps> = ({ open, children, className = '' }) => (
  <div
    className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
      open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
    } ${className}`}
    inert={!open}
  >
    <div className="min-h-0 overflow-hidden">{children}</div>
  </div>
);
