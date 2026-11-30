import React, { useMemo, useState } from 'react';
import type { ClientLead, Project } from '../../types/crm';
import { DEFAULT_STATUSES } from '../../types/crm';
import { normalizarNicho } from '../../utils/segmentoHelper';
import { quemIndicar } from '../../utils/nichoGrupo';
import { ChevronDown, RotateCcw, X, HeartHandshake, Send } from 'lucide-react';
import { Collapse } from '../ui/Collapse';

// Quem conversou e esfriou há 60 dias ou mais entra na lista de reativação
const DIAS_REATIVAR = 60;
// Pedido de indicação: entre 45 e 120 dias depois da entrega
const INDICACAO_MIN = 45;
const INDICACAO_MAX = 120;
// Encerrados que, mesmo sem a última mensagem guardada, já conversaram com a gente
const CONVERSARAM = new Set(['recusou_preco', 'sem_resp_previa', 'sem_resp_proposta', 'parou_responder']);

const diasEntre = (de: string, ate: string): number =>
  Math.round((Date.parse(`${ate.slice(0, 10)}T12:00:00Z`) - Date.parse(`${de.slice(0, 10)}T12:00:00Z`)) / 86400000);

// Data do último contato conhecido (o mais recente entre contato registrado e mensagem do contato)
const ultimaData = (l: ClientLead): string => {
  const datas = [l.ultimo_contato, l.ultima_mensagem_em, l.ultima_mensagem_voce_em]
    .filter(Boolean)
    .map(d => String(d).slice(0, 10));
  if (datas.length > 0) return datas.sort().pop()!;
  return String(l.updated_at || l.created_at || '').slice(0, 10);
};

// Primeiro nome para a mensagem: cadastro > sócio > nome do lead (pulando Dr./Dra.)
const primeiroNome = (l: ClientLead | undefined, fallback: string): string => {
  const base = l?.cadastro?.nome_completo || l?.socio_principal || l?.nome || fallback;
  const palavras = base.trim().split(/\s+/).filter(p => !/^(dr|dra|drª|dr\.|dra\.)$/i.test(p));
  return palavras[0] || base.trim();
};

interface HojeOportunidadesProps {
  leads: ClientLead[];
  projects: Project[];
  todayStr: string;
  onPatchLead: (leadId: string, changes: Partial<ClientLead>) => void;
  onAbrirLead?: (lead: ClientLead) => void;
  onAviso?: (msg: string) => void;
}

const SecaoHeader: React.FC<{ aberto: boolean; onToggle: () => void; titulo: string; total: number; icone: React.ReactNode }> = ({
  aberto, onToggle, titulo, total, icone,
}) => (
  <button
    type="button"
    onClick={onToggle}
    aria-expanded={aberto}
    className="w-full flex items-center justify-between gap-2 px-3 py-2 min-h-[40px] text-xs font-medium text-zinc-300 hover:bg-[#151519] rounded-lg transition-colors cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-emerald-500"
  >
    <span className="flex items-center gap-2">
      {icone}
      <span>{titulo}</span>
      <span className="text-[11px] tabular-nums text-zinc-500">· {total}</span>
    </span>
    <ChevronDown size={14} className={`text-zinc-500 transition-transform ${aberto ? 'rotate-180' : ''}`} />
  </button>
);

export const HojeOportunidades: React.FC<HojeOportunidadesProps> = ({
  leads, projects, todayStr, onPatchLead, onAbrirLead, onAviso,
}) => {
  const [abrirReativar, setAbrirReativar] = useState(false);
  const [abrirIndicacao, setAbrirIndicacao] = useState(false);

  const paraReativar = useMemo(() => {
    return leads
      .filter(l => {
        if ((l.fase || 'prospeccao') !== 'prospeccao') return false;
        if (['retomar', 'fechado', 'minerado', 'recusou_outro'].includes(l.status_id)) return false;
        if (l.reativacao_dispensada_em || l.reativado_em) return false;
        return !!l.ultima_mensagem || CONVERSARAM.has(l.status_id);
      })
      .map(l => ({ lead: l, dias: diasEntre(ultimaData(l), todayStr) }))
      .filter(x => x.dias >= DIAS_REATIVAR)
      .sort((a, b) => a.dias - b.dias);
  }, [leads, todayStr]);

  const paraIndicacao = useMemo(() => {
    const vistos = new Set<string>();
    const lista: { project: Project; lead?: ClientLead; dias: number }[] = [];
    for (const p of projects) {
      if (p.etapa !== 'No ar / Entregue' || !p.entrega) continue;
      const dias = diasEntre(p.entrega, todayStr);
      if (dias < INDICACAO_MIN || dias > INDICACAO_MAX) continue;
      const lead = leads.find(l => l.id === p.client_id);
      if (lead?.indicacao_pedida_em) continue;
      const chave = p.client_id || p.id;
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      lista.push({ project: p, lead, dias });
    }
    return lista.sort((a, b) => b.dias - a.dias);
  }, [projects, leads, todayStr]);

  const moverParaRetomar = (lead: ClientLead) => {
    onPatchLead(lead.id, { status_id: 'retomar', proximo_followup: todayStr, reativado_em: todayStr });
    onAviso?.(`${lead.nome} movido para Retomar depois (na fila de hoje)`);
  };

  const dispensar = (lead: ClientLead) => {
    onPatchLead(lead.id, { reativacao_dispensada_em: todayStr });
    onAviso?.(`${lead.nome} saiu da lista de reativação`);
  };

  const pedirIndicacao = (project: Project, lead?: ClientLead) => {
    const rawPhone = project.cliente_whatsapp || lead?.whatsapp || '';
    const cleanPhone = rawPhone.replace(/\D/g, '');
    if (!cleanPhone) {
      alert('Cliente sem WhatsApp cadastrado.');
      return;
    }
    const phoneWithCountry = cleanPhone.startsWith('55') ? cleanPhone : `55${cleanPhone}`;
    const nome = primeiroNome(lead, project.cliente_nome);
    const quem = quemIndicar(lead?.nicho || project.nicho);
    const msg = `Oi, ${nome}! Tudo bem? Aqui é o Yago. Espero que o site esteja te ajudando aí! Queria te pedir uma ajuda: você conhece ${quem} que ainda não tem site e vive só de indicação e Instagram? Se puder me passar o contato ou indicar meu trabalho, vou ficar muito grato!`;
    window.open(`https://wa.me/${phoneWithCountry}?text=${encodeURIComponent(msg)}`, '_blank');
    if (lead) {
      onPatchLead(lead.id, { indicacao_pedida_em: todayStr });
      onAviso?.(`Pedido de indicação aberto no WhatsApp de ${project.cliente_nome}`);
    }
  };

  if (paraReativar.length === 0 && paraIndicacao.length === 0) return null;

  return (
    <div className="mt-2 pt-2 border-t border-[#27272a] space-y-1">
      {paraReativar.length > 0 && (
        <div>
          <SecaoHeader
            aberto={abrirReativar}
            onToggle={() => setAbrirReativar(v => !v)}
            titulo="Para reativar"
            total={paraReativar.length}
            icone={<RotateCcw size={13} className="text-zinc-400" />}
          />
          <Collapse open={abrirReativar}>
            <p className="px-3 pb-1.5 text-[11px] text-zinc-500">
              Conversaram e esfriaram há {DIAS_REATIVAR}+ dias. Só sugestão: nada é enviado sozinho.
            </p>
            <ul className="space-y-1 pb-1">
              {paraReativar.map(({ lead, dias }) => {
                const status = DEFAULT_STATUSES.find(s => s.id === lead.status_id);
                return (
                  <li key={lead.id} className="px-3 py-2 rounded-lg bg-[#121215] border border-[#27272a]">
                    <div className="flex items-baseline justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onAbrirLead?.(lead)}
                        className="min-w-0 truncate text-left text-sm font-medium text-zinc-100 hover:text-emerald-300 cursor-pointer"
                        title={lead.nome}
                      >
                        {lead.nome}
                      </button>
                      <span className="shrink-0 text-[11px] tabular-nums text-zinc-500">há {dias} dias</span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-400 min-w-0">
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: status?.color || '#71717a' }} aria-hidden="true" />
                      <span className="shrink-0 text-zinc-300">{status?.label || lead.status_id}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{normalizarNicho(lead.nicho)}</span>
                    </div>
                    {lead.motivo_perda && (
                      <div className="mt-1 text-[11px] text-zinc-500 line-clamp-2" title={lead.motivo_perda}>
                        Motivo: {lead.motivo_perda}
                      </div>
                    )}
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => moverParaRetomar(lead)}
                        className="min-h-[30px] px-2.5 rounded-md text-[11px] font-medium text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 transition-colors cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        Mover para Retomar depois
                      </button>
                      <button
                        type="button"
                        onClick={() => dispensar(lead)}
                        className="min-h-[30px] px-2.5 rounded-md text-[11px] font-medium text-zinc-400 hover:text-zinc-200 hover:bg-[#1c1c21] transition-colors cursor-pointer inline-flex items-center gap-1 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <X size={12} />
                        Dispensar
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Collapse>
        </div>
      )}

      {paraIndicacao.length > 0 && (
        <div>
          <SecaoHeader
            aberto={abrirIndicacao}
            onToggle={() => setAbrirIndicacao(v => !v)}
            titulo="Pedir indicação"
            total={paraIndicacao.length}
            icone={<HeartHandshake size={13} className="text-zinc-400" />}
          />
          <Collapse open={abrirIndicacao}>
            <p className="px-3 pb-1.5 text-[11px] text-zinc-500">
              Sites no ar há {INDICACAO_MIN} a {INDICACAO_MAX} dias. Abre o WhatsApp com a mensagem pronta para você revisar.
            </p>
            <ul className="space-y-1 pb-1">
              {paraIndicacao.map(({ project, lead, dias }) => (
                <li key={project.id} className="px-3 py-2 rounded-lg bg-[#121215] border border-[#27272a] flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-zinc-100" title={project.cliente_nome}>{project.cliente_nome}</div>
                    <div className="mt-0.5 text-[11px] text-zinc-400 truncate">
                      {normalizarNicho(lead?.nicho || project.nicho)} · no ar há {dias} dias
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => pedirIndicacao(project, lead)}
                    className="shrink-0 min-h-[32px] px-2.5 rounded-md text-[11px] font-medium text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 transition-colors cursor-pointer inline-flex items-center gap-1.5 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    <Send size={12} />
                    Pedir indicação
                  </button>
                </li>
              ))}
            </ul>
          </Collapse>
        </div>
      )}
    </div>
  );
};
