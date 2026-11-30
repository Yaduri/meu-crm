import type { ClientLead } from '../types/crm';

export type Temperatura = 'quente' | 'morno' | 'frio';

const QUENTES = new Set(['pediu_valor', 'previa_producao', 'previa_enviada', 'proposta_enviada', 'negociacao']);
const FRIOS = new Set(['abordar', 'abordado']);

/**
 * Temperatura do lead calculada pelo status (não é gravada):
 * quente = pediu valor em diante; morno = em conversa ou já respondeu; frio = ainda não respondeu.
 * Pausados, encerrados e fechados não têm temperatura.
 */
export function temperaturaDoLead(lead: Pick<ClientLead, 'status_id' | 'ultima_mensagem'>): Temperatura | null {
  const s = lead.status_id || 'abordar';
  if (QUENTES.has(s)) return 'quente';
  if (s === 'conversa') return 'morno';
  if (FRIOS.has(s)) return lead.ultima_mensagem ? 'morno' : 'frio';
  return null;
}

export const TEMPERATURA_INFO: Record<Temperatura, { label: string; dot: string; text: string; title: string }> = {
  quente: { label: 'Quente', dot: 'bg-rose-400', text: 'text-rose-300', title: 'Pediu valor, prévia, proposta ou negociação' },
  morno: { label: 'Morno', dot: 'bg-amber-400', text: 'text-amber-300', title: 'Em conversa ou já respondeu' },
  frio: { label: 'Frio', dot: 'bg-sky-400', text: 'text-sky-300', title: 'Ainda não respondeu' },
};
