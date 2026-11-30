import React from 'react';
import type { ClientLead } from '../../types/crm';
import { temperaturaDoLead, TEMPERATURA_INFO } from '../../utils/temperatura';

/** Selo discreto: pontinho colorido + Quente/Morno/Frio. Não aparece para pausados/encerrados/fechados. */
export const TemperaturaBadge: React.FC<{ lead: ClientLead; className?: string }> = ({ lead, className = '' }) => {
  const t = temperaturaDoLead(lead);
  if (!t) return null;
  const info = TEMPERATURA_INFO[t];
  return (
    <span
      className={`shrink-0 inline-flex items-center gap-1 text-[10px] font-medium leading-[14px] ${info.text} ${className}`}
      title={`Temperatura: ${info.label} (${info.title})`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${info.dot}`} aria-hidden="true" />
      {info.label}
    </span>
  );
};
