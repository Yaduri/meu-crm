import React, { useState, useEffect, useRef, useMemo } from 'react';
import type { ClientLead } from '../../types/crm';
import { DEFAULT_STATUSES, isLeadActiveForFollowup } from '../../types/crm';
import { formatDateBR, calcularDataFollowup } from '../../utils/dateFormat';
import { RevisarEnvioN8nModal, type LeadParaRevisaoN8n } from '../modals/RevisarEnvioN8nModal';
import { inferirDadosSegmento, inferirDecisor, formatarTelefoneParaN8n, extrairCidadeLead, normalizarNicho } from '../../utils/segmentoHelper';
import {
  Send,
  Search,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ChevronDown,
  Trash2,
  Calendar,
  CalendarCheck,
  DollarSign,
  X,
  Zap,
  Sun,
  Check,
  MapPin,
  Bot,
  User,
  Sparkles,
  Globe,
  CheckCheck,
} from 'lucide-react';

const InstagramIcon: React.FC<{ size?: number; className?: string }> = ({ size = 12, className = '' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
    <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
    <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
  </svg>
);


// Data curta (dd/mm) quando é do ano corrente; com ano quando não é
const dataCurta = (iso?: string | null): string => {
  const completa = formatDateBR(iso);
  if (!iso || completa.length < 10) return completa;
  return iso.slice(0, 4) === String(new Date().getFullYear()) ? completa.slice(0, 5) : completa;
};
interface ProspeccaoTableProps {
  leads: ClientLead[];
  isTriagemView?: boolean;
  onSelectLead: (lead: ClientLead) => void;
  onOpenWhatsApp: (lead: ClientLead) => void;
  onMoveLeadStatus: (leadId: string, targetStatusId: string) => void;
  onBulkUpdateLeads?: (leadIds: string[], updates: Partial<ClientLead>) => void;
  onBatchUpdateLeads?: (updates: Array<{ id: string; changes: Partial<ClientLead> }>) => void;
  onBulkDeleteLeads?: (leadIds: string[]) => void;
}

type SortField = 
  | 'nome' 
  | 'nicho' 
  | 'status_id' 
  | 'presenca_digital' 
  | 'whatsapp' 
  | 'implantacao' 
  | 'mensalidade' 
  | 'ultimo_contato'
  | 'proximo_followup';

type SortOrder = 'asc' | 'desc';

const PAGE_STEP = 50;

const formatBRL = (value: number): string =>
  value.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** Valor mais frequente de um campo numérico (usado para esmaecer o preço padrão). */
const mostCommonValue = (values: number[]): number | null => {
  const counts = new Map<number, number>();
  let best: number | null = null;
  let bestCount = 0;
  for (const v of values) {
    const c = (counts.get(v) || 0) + 1;
    counts.set(v, c);
    if (c > bestCount) {
      best = v;
      bestCount = c;
    }
  }
  return best;
};

export const ProspeccaoTable: React.FC<ProspeccaoTableProps> = ({
  leads,
  isTriagemView = false,
  onSelectLead,
  onOpenWhatsApp,
  onMoveLeadStatus,
  onBulkUpdateLeads,
  onBatchUpdateLeads,
  onBulkDeleteLeads,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedStatus, setSelectedStatus] = useState<string>('todos');
  const [selectedNicho, setSelectedNicho] = useState<string>('todos');
  const [selectedPresenca, setSelectedPresenca] = useState<string>('todos');
  const [selectedCanal, setSelectedCanal] = useState<'todos' | 'n8n' | 'manual'>('todos');
  const [sortField, setSortField] = useState<SortField>('nome');
  const [sortOrder, setSortOrder] = useState<SortOrder>('asc');
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_STEP);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [openFollowupLeadId, setOpenFollowupLeadId] = useState<string | null>(null);
  const [customFollowupDate, setCustomFollowupDate] = useState<string>('');
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const todayStr = new Date().toISOString().slice(0, 10);

  const { commonImplantacao, commonMensalidade } = useMemo(() => ({
    commonImplantacao: mostCommonValue(leads.map(l => l.implantacao ?? 0)),
    commonMensalidade: mostCommonValue(leads.map(l => l.mensalidade ?? 0)),
  }), [leads]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
        setOpenFollowupLeadId(null);
      }
    };
    if (openFollowupLeadId) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [openFollowupLeadId]);

  const handleOpenFollowupPopover = (lead: ClientLead) => {
    if (openFollowupLeadId === lead.id) {
      setOpenFollowupLeadId(null);
      return;
    }
    setCustomFollowupDate(lead.proximo_followup || todayStr);
    setOpenFollowupLeadId(lead.id);
  };

  const handleQuickFollowupSelect = (leadId: string, daysOffset: number | null) => {
    if (!onBulkUpdateLeads) return;
    if (daysOffset === null) {
      onBulkUpdateLeads([leadId], { proximo_followup: undefined });
    } else {
      const dateStr = calcularDataFollowup(daysOffset);
      onBulkUpdateLeads([leadId], { proximo_followup: dateStr });
    }
    setOpenFollowupLeadId(null);
  };

  const handleCustomFollowupSave = (leadId: string) => {
    if (!onBulkUpdateLeads) return;
    onBulkUpdateLeads([leadId], { proximo_followup: customFollowupDate || undefined });
    setOpenFollowupLeadId(null);
  };

  const handleMarkLastContactToday = (leadId: string) => {
    if (!onBulkUpdateLeads) return;
    onBulkUpdateLeads([leadId], { ultimo_contato: todayStr });
  };

  const getDaysDiffFromToday = (dateStr: string): number => {
    const target = new Date(`${dateStr}T00:00:00`);
    const today = new Date(`${todayStr}T00:00:00`);
    return Math.round((today.getTime() - target.getTime()) / (1000 * 60 * 60 * 24));
  };

  const toggleSelectOne = (leadId: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(leadId)) next.delete(leadId);
      else next.add(leadId);
      return next;
    });
  };

  // Lista dinâmica de nichos presentes na base (sempre com maiúscula padronizada)
  const uniqueNichos = Array.from(new Set(leads.map(l => normalizarNicho(l.nicho)).filter(Boolean))).sort();

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortOrder(prev => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder('asc');
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown size={11} className="text-zinc-400 group-hover:text-zinc-200 transition-colors" />;
    }
    return sortOrder === 'asc' ? (
      <ArrowUp size={11} className="text-emerald-400" />
    ) : (
      <ArrowDown size={11} className="text-emerald-400" />
    );
  };

  const filteredLeads = leads
    .filter(l => {
      const matchSearch =
        l.nome.toLowerCase().includes(searchTerm.toLowerCase()) ||
        l.nicho.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (l.whatsapp && l.whatsapp.includes(searchTerm));
      const matchStatus = selectedStatus === 'todos' || l.status_id === selectedStatus;
      const matchNicho = selectedNicho === 'todos' || normalizarNicho(l.nicho) === selectedNicho;
      const matchPresenca = selectedPresenca === 'todos' || (l.presenca_digital || 'Sem site') === selectedPresenca;
      const matchCanal = selectedCanal === 'todos'
        ? true
        : selectedCanal === 'n8n'
          ? Boolean(l.enviado_n8n)
          : !l.enviado_n8n;
      return matchSearch && matchStatus && matchNicho && matchPresenca && matchCanal;
    })
    .sort((a, b) => {
      const multiplier = sortOrder === 'asc' ? 1 : -1;

      if (sortField === 'implantacao' || sortField === 'mensalidade') {
        const valA = a[sortField] || 0;
        const valB = b[sortField] || 0;
        return (valA - valB) * multiplier;
      }

      if (sortField === 'proximo_followup') {
        const dateA = a.proximo_followup || '9999-99-99';
        const dateB = b.proximo_followup || '9999-99-99';
        return dateA.localeCompare(dateB) * multiplier;
      }

      if (sortField === 'ultimo_contato') {
        const dateA = a.ultimo_contato || '0000-00-00';
        const dateB = b.ultimo_contato || '0000-00-00';
        return dateA.localeCompare(dateB) * multiplier;
      }

      const strA = String(a[sortField] || '').toLowerCase();
      const strB = String(b[sortField] || '').toLowerCase();
      return strA.localeCompare(strB, 'pt-BR') * multiplier;
    });

  const paginatedLeads = filteredLeads.slice(0, visibleCount);
  const hasMore = visibleCount < filteredLeads.length;
  const allVisibleSelected = paginatedLeads.length > 0 && paginatedLeads.every(l => selectedIds.has(l.id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(paginatedLeads.map(l => l.id)));
    }
  };

  const handleBulkFollowupDays = (daysOffset: number) => {
    if (!onBulkUpdateLeads || selectedIds.size === 0) return;
    const dateStr = calcularDataFollowup(daysOffset);
    onBulkUpdateLeads(Array.from(selectedIds), { proximo_followup: dateStr });
    setSelectedIds(new Set());
  };

  const handleBulkStatusChange = (statusId: string) => {
    if (!onBulkUpdateLeads || !statusId || selectedIds.size === 0) return;
    onBulkUpdateLeads(Array.from(selectedIds), { status_id: statusId });
    setSelectedIds(new Set());
  };

  const handleBulkPriceChange = () => {
    if (!onBulkUpdateLeads || selectedIds.size === 0) return;
    const raw = window.prompt('Novo valor de Implantação (R$) para os leads selecionados:', '1200');
    if (!raw) return;
    const val = parseFloat(raw);
    if (!isNaN(val) && val >= 0) {
      onBulkUpdateLeads(Array.from(selectedIds), { implantacao: val });
      setSelectedIds(new Set());
    }
  };

  const handleAprovarMinerados = (enviarN8n = false) => {
    if (!onBulkUpdateLeads || selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    if (enviarN8n) {
      handleBulkSendN8n();
    } else {
      onBulkUpdateLeads(ids, {
        status_id: 'abordar',
        aprovado_triagem: true,
      });
      setSelectedIds(new Set());
    }
  };

  const [sendingN8n, setSendingN8n] = useState(false);
  const [isRevisaoModalOpen, setIsRevisaoModalOpen] = useState(false);
  const [leadsParaRevisao, setLeadsParaRevisao] = useState<LeadParaRevisaoN8n[]>([]);

  const handleBulkSendN8n = () => {
    if (selectedIds.size === 0) return;
    const selectedLeads = leads.filter(l => selectedIds.has(l.id));

    const payload: LeadParaRevisaoN8n[] = selectedLeads.map(l => {
      const anyL = (l as unknown) as Record<string, unknown>;
      const dadosSeg = inferirDadosSegmento(l.nicho);
      const decisorInferido = inferirDecisor(l.nome);
      const decisorFinal = (anyL.decisor as string) || decisorInferido.decisor || '';
      const tratamentoFinal = (anyL.tratamento as string) || decisorInferido.tratamento || dadosSeg.tratamento || '';
      const generoFinal = (anyL.genero as string) || decisorInferido.genero || (tratamentoFinal === 'Dra.' || tratamentoFinal === 'Sra.' ? 'F' : tratamentoFinal === 'Dr.' || tratamentoFinal === 'Sr.' ? 'M' : '');
      const profissaoFinal = (anyL.profissao as string) || dadosSeg.profissao;
      const tipoNegocioFinal = (anyL.tipo_negocio as string) || dadosSeg.tipoNegocio;
      const segmentoFinal = (anyL.segmento as string) || dadosSeg.segmento;

      return {
        id: l.id,
        empresa: l.nome,
        tipo_negocio: tipoNegocioFinal,
        decisor: decisorFinal,
        tratamento: tratamentoFinal,
        genero: generoFinal,
        profissao: profissaoFinal,
        segmento: segmentoFinal,
        cidade: extrairCidadeLead(l),
        telefone: formatarTelefoneParaN8n(l.whatsapp),
        site: l.site_atual || '',
        instagram: l.instagram || '',
        nota_google: (anyL.nota_google as string | number) || '',
        avaliacoes: (anyL.avaliacoes as string | number) || '',
        link_maps: l.google_url || '',
        observacao: l.observacoes || '',
        abordagem: l.msg_a_mandar || '',
        status: '', // Vazio conforme regra do N8N
        tipo_enviado: '',
        mensagem_enviada: '',
        enviado_em: ''
      };
    });

    setLeadsParaRevisao(payload);
    setIsRevisaoModalOpen(true);
  };

  const handleConfirmarEnvioRevisado = async (leadsRevisados: LeadParaRevisaoN8n[]) => {
    setSendingN8n(true);
    try {
      const res = await fetch('/api/prospeccao/enviar-n8n', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leads: leadsRevisados })
      });

      const json = await res.json();
      if (res.ok && json.ok) {
        // Atualiza os leads locais do CRM com os dados que foram revisados (cidade, decisor, telefone, etc.)
        if (onBatchUpdateLeads) {
          const updates = leadsRevisados
            .filter(lr => Boolean(lr.id))
            .map(lr => {
              const matched = leads.find(l => l.id === lr.id);
              // Só volta para "abordar" quem ainda está na triagem (não reabre quem já está em conversa)
              const isFromTriagem = matched ? matched.status_id === 'minerado' : isTriagemView;
              return {
                id: lr.id!,
                changes: {
                  cidade: lr.cidade,
                  whatsapp: lr.telefone,
                  nicho: lr.segmento,
                  observacoes: lr.observacao,
                  enviado_n8n: true,
                  data_envio_n8n: new Date().toISOString(),
                  ...(isFromTriagem ? { status_id: 'abordar', aprovado_triagem: true } : {})
                }
              };
            });
          if (updates.length > 0) {
            onBatchUpdateLeads(updates);
          }
        }

        alert(`🚀 ${leadsRevisados.length} leads enviados para o fluxo do N8N com sucesso!`);
        setSelectedIds(new Set());
      } else {
        throw new Error(json.error || 'Erro ao enviar para o N8N. Verifique o túnel.');
      }
    } catch (err: any) {
      alert(err?.message || 'Falha ao comunicar com o N8N.');
      throw err;
    } finally {
      setSendingN8n(false);
    }
  };

  const handleBulkDelete = () => {
    if (!onBulkDeleteLeads || selectedIds.size === 0) return;
    if (window.confirm(`Deseja realmente excluir os ${selectedIds.size} leads selecionados?`)) {
      onBulkDeleteLeads(Array.from(selectedIds));
      setSelectedIds(new Set());
    }
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-[#09090b]">
      {/* Bulk Action Bar (Feature #4) */}
      {selectedIds.size > 0 && (
        <div className="px-4 sm:px-6 py-2.5 bg-emerald-950/30 border-b border-emerald-500/30 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-bold text-emerald-400 font-mono bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 rounded-lg">
              {selectedIds.size} {selectedIds.size === 1 ? 'selecionado' : 'selecionados'}
            </span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="text-zinc-400 hover:text-zinc-200 flex items-center gap-1 text-[11px] cursor-pointer"
            >
              <X size={12} />
              <span>Limpar seleção</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {isTriagemView ? (
              <>
                <button
                  type="button"
                  onClick={() => handleAprovarMinerados(false)}
                  className="min-h-[32px] px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1.5 font-semibold text-xs cursor-pointer shadow-sm shadow-emerald-600/30"
                  title="Aprovar leads selecionados e mover para a fila de abordagem manual"
                >
                  <CheckCheck size={13} />
                  <span>Aprovar para Pipeline ({selectedIds.size})</span>
                </button>

                <button
                  type="button"
                  disabled={sendingN8n}
                  onClick={() => handleAprovarMinerados(true)}
                  className="min-h-[32px] px-3 py-1 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-zinc-100 flex items-center gap-1.5 font-semibold text-xs cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Aprovar leads e disparar automação do N8N"
                >
                  <Bot size={13} className="text-zinc-400" />
                  <span>Aprovar e Enviar N8N ({selectedIds.size})</span>
                </button>
              </>
            ) : (
              <>
                <select
                  aria-label="Mudar status em lote"
                  defaultValue=""
                  onChange={(e) => {
                    handleBulkStatusChange(e.target.value);
                    e.target.value = '';
                  }}
                  className="min-h-[32px] bg-[#18181b] border border-[#27272a] rounded-lg px-2.5 py-1 text-xs text-zinc-200 focus:outline-hidden focus:border-emerald-500 cursor-pointer"
                >
                  <option value="" disabled>Mudar Status em Lote...</option>
                  {DEFAULT_STATUSES.map(s => (
                    <option key={s.id} value={s.id}>{s.label}</option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => handleBulkFollowupDays(0)}
                  className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#18181b] hover:bg-[#27272a] border border-[#27272a] text-zinc-200 flex items-center gap-1 cursor-pointer"
                >
                  <Calendar size={12} className="text-sky-400" />
                  <span>Follow-up: Hoje</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleBulkFollowupDays(1)}
                  className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#18181b] hover:bg-[#27272a] border border-[#27272a] text-zinc-200 flex items-center gap-1 cursor-pointer"
                >
                  <Calendar size={12} className="text-emerald-400" />
                  <span>Amanhã (+1d)</span>
                </button>

                <button
                  type="button"
                  onClick={handleBulkPriceChange}
                  className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#18181b] hover:bg-[#27272a] border border-[#27272a] text-zinc-200 flex items-center gap-1 cursor-pointer"
                >
                  <DollarSign size={12} className="text-emerald-400" />
                  <span>Definir Valor</span>
                </button>

                <button
                  type="button"
                  disabled={sendingN8n}
                  onClick={handleBulkSendN8n}
                  className="min-h-[32px] px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-zinc-100 flex items-center gap-1.5 font-semibold text-xs cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Disparar leads selecionados para o fluxo de abordagem do N8N"
                >
                  <Send size={12} className="text-zinc-400" />
                  <span>{sendingN8n ? 'Enviando...' : `Enviar N8N (${selectedIds.size})`}</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={handleBulkDelete}
              className="min-h-[32px] px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 flex items-center gap-1 font-medium cursor-pointer"
            >
              <Trash2 size={12} />
              <span>Excluir ({selectedIds.size})</span>
            </button>
          </div>
        </div>
      )}

      {/* Triagem Quarentena Banner */}
      {isTriagemView && (
        <div className="px-4 sm:px-6 py-2.5 bg-teal-950/40 border-b border-teal-500/30 flex flex-wrap items-center justify-between gap-3 text-xs text-teal-200 shrink-0">
          <div className="flex items-center gap-2">
            <span className="p-1 rounded-md bg-teal-500/20 text-teal-300">
              <Sparkles size={14} />
            </span>
            <span>
              <strong>Fila de Triagem de Mineração:</strong> Estes leads foram capturados pelo Agente e estão em quarentena. Revise os dados e sócios, selecione e aprove para o pipeline oficial ou envie para o N8N.
            </span>
          </div>
          <div className="text-[11px] text-teal-300 font-mono bg-teal-500/10 px-2 py-0.5 rounded border border-teal-500/30">
            {filteredLeads.length} {filteredLeads.length === 1 ? 'lead aguardando' : 'leads aguardando'}
          </div>
        </div>
      )}

      {/* Table Filters */}
      <div className="px-4 sm:px-6 py-3 border-b border-[#27272a] bg-[#121215] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 flex-1 max-w-2xl">
          <div className="relative w-full sm:flex-1">
            <Search size={14} className="absolute left-3 top-2.5 text-zinc-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setVisibleCount(PAGE_STEP);
              }}
              placeholder="Filtrar na tabela..."
              className="w-full bg-[#18181b] border border-[#27272a] rounded-lg pl-9 pr-3 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-400 focus:outline-hidden focus:border-emerald-500"
            />
          </div>

          <select
            aria-label="Filtrar por status"
            value={selectedStatus}
            onChange={(e) => {
              setSelectedStatus(e.target.value);
              setVisibleCount(PAGE_STEP);
            }}
            className="min-h-[34px] bg-[#18181b] border border-[#27272a] rounded-lg px-2.5 py-1.5 text-xs text-zinc-300 focus:outline-hidden focus:border-emerald-500 cursor-pointer"
          >
            <option value="todos">Todos os status</option>
            {DEFAULT_STATUSES.map(s => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </select>

          <select
            aria-label="Filtrar por nicho"
            value={selectedNicho}
            onChange={(e) => {
              setSelectedNicho(e.target.value);
              setVisibleCount(PAGE_STEP);
            }}
            className="min-h-[34px] bg-[#18181b] border border-[#27272a] rounded-lg px-2.5 py-1.5 text-xs text-zinc-300 focus:outline-hidden focus:border-emerald-500 cursor-pointer"
          >
            <option value="todos">Todos os nichos</option>
            {uniqueNichos.map(nicho => (
              <option key={nicho} value={nicho}>{nicho}</option>
            ))}
          </select>

          <select
            aria-label="Filtrar por presença digital"
            value={selectedPresenca}
            onChange={(e) => {
              setSelectedPresenca(e.target.value);
              setVisibleCount(PAGE_STEP);
            }}
            className="min-h-[34px] bg-[#18181b] border border-[#27272a] rounded-lg px-2.5 py-1.5 text-xs text-zinc-300 focus:outline-hidden focus:border-emerald-500 cursor-pointer"
          >
            <option value="todos">Todas as presenças</option>
            <option value="Sem site">Sem site</option>
            <option value="Site desatualizado/lento">Site desatualizado/lento</option>
            <option value="Só Instagram">Só Instagram</option>
            <option value="Só Google Meu Negócio">Só Google Meu Negócio</option>
            <option value="Site bom">Site bom</option>
          </select>

          <select
            aria-label="Filtrar por canal"
            value={selectedCanal}
            onChange={(e) => {
              setSelectedCanal(e.target.value as any);
              setVisibleCount(PAGE_STEP);
            }}
            className="min-h-[34px] bg-[#18181b] border border-[#27272a] rounded-lg px-2.5 py-1.5 text-xs text-zinc-300 focus:outline-hidden focus:border-emerald-500 cursor-pointer"
          >
            <option value="todos">Todos os canais</option>
            <option value="n8n">🤖 Automação N8N</option>
            <option value="manual">👤 Contato Manual</option>
          </select>
        </div>

        <div className="text-xs text-zinc-400 font-medium font-mono">
          Exibindo <span className="text-zinc-200 font-semibold">{paginatedLeads.length}</span> de <span className="text-zinc-200 font-semibold">{filteredLeads.length}</span> leads
        </div>
      </div>

      {/* Table Content */}
      <div className="flex-1 overflow-auto">
        <table className="w-full text-left text-xs border-collapse select-none">
          <thead className="bg-[#121215] text-zinc-300 font-semibold text-[11px] sticky top-0 border-b border-[#27272a] z-10">
            <tr>
              <th className="py-3 pl-4 pr-2 w-8">
                <input
                  type="checkbox"
                  aria-label="Selecionar todos os leads visíveis"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAllVisible}
                  className="w-3.5 h-3.5 rounded bg-zinc-800 border-zinc-700 text-emerald-500 focus:ring-0 cursor-pointer"
                />
              </th>
              <th
                onClick={() => handleSort('nome')}
                className="py-3 px-3 min-w-[232px] cursor-pointer hover:bg-[#18181d] hover:text-zinc-100 transition-colors group"
              >
                <div className="flex items-center gap-1.5">
                  <span className={sortField === 'nome' ? 'text-emerald-400' : ''}>Cliente / Nome</span>
                  {renderSortIcon('nome')}
                </div>
              </th>

              <th
                onClick={() => handleSort('nicho')}
                className="py-3 px-3 cursor-pointer hover:bg-[#18181d] hover:text-zinc-100 transition-colors group"
              >
                <div className="flex items-center gap-1.5">
                  <span className={sortField === 'nicho' ? 'text-emerald-400' : ''}>Nicho</span>
                  {renderSortIcon('nicho')}
                </div>
              </th>

              <th
                onClick={() => handleSort('status_id')}
                className="py-3 px-3 cursor-pointer hover:bg-[#18181d] hover:text-zinc-100 transition-colors group"
              >
                <div className="flex items-center gap-1.5">
                  <span className={sortField === 'status_id' ? 'text-emerald-400' : ''}>Status</span>
                  {renderSortIcon('status_id')}
                </div>
              </th>

              <th
                onClick={() => handleSort('presenca_digital')}
                className="py-3 px-3 cursor-pointer hover:bg-[#18181d] hover:text-zinc-100 transition-colors group"
              >
                <div className="flex items-center gap-1.5">
                  <span className={sortField === 'presenca_digital' ? 'text-emerald-400' : ''}>Presença</span>
                  {renderSortIcon('presenca_digital')}
                </div>
              </th>

              <th
                onClick={() => handleSort('whatsapp')}
                className="hidden 2xl:table-cell py-3 px-3 cursor-pointer hover:bg-[#18181d] hover:text-zinc-100 transition-colors group"
              >
                <div className="flex items-center gap-1.5">
                  <span className={sortField === 'whatsapp' ? 'text-emerald-400' : ''}>WhatsApp</span>
                  {renderSortIcon('whatsapp')}
                </div>
              </th>

              <th
                onClick={() => handleSort('implantacao')}
                className="py-3 px-3 text-right whitespace-nowrap cursor-pointer hover:bg-[#18181d] hover:text-zinc-100 transition-colors group"
                title="Implantação + mensalidade (ordena pela implantação)"
              >
                <div className="flex items-center justify-end gap-1.5">
                  <span className={sortField === 'implantacao' ? 'text-emerald-400' : ''}>Valor</span>
                  {renderSortIcon('implantacao')}
                </div>
              </th>

              <th
                onClick={() => handleSort('ultimo_contato')}
                className="py-3 px-3 cursor-pointer hover:bg-[#18181d] hover:text-zinc-100 transition-colors group"
              >
                <div className="flex items-center gap-1.5">
                  <span className={sortField === 'ultimo_contato' ? 'text-emerald-400' : ''}>Último</span>
                  {renderSortIcon('ultimo_contato')}
                </div>
              </th>

              <th
                onClick={() => handleSort('proximo_followup')}
                className="py-3 px-3 cursor-pointer hover:bg-[#18181d] hover:text-zinc-100 transition-colors group"
              >
                <div className="flex items-center gap-1.5">
                  <span className={sortField === 'proximo_followup' ? 'text-emerald-400' : ''}>Próximo</span>
                  {renderSortIcon('proximo_followup')}
                </div>
              </th>

              <th className="py-3 px-3 text-center">Ação</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-[#1e1e24] text-zinc-300">
            {paginatedLeads.map((lead) => {
              const status = DEFAULT_STATUSES.find(s => s.id === lead.status_id) || DEFAULT_STATUSES[0];
              const isChecked = selectedIds.has(lead.id);
              const isActiveLead = isLeadActiveForFollowup(lead);
              const followupStr = lead.proximo_followup;
              const isOverdue = Boolean(isActiveLead && followupStr && followupStr < todayStr);
              const isToday = Boolean(followupStr && followupStr === todayStr);
              const daysDiff = followupStr ? getDaysDiffFromToday(followupStr) : 0;
              const isPopoverOpen = openFollowupLeadId === lead.id;
              const implantacao = lead.implantacao ?? 0;
              const mensalidade = lead.mensalidade ?? 0;
              const isDefaultPrice = implantacao === commonImplantacao && mensalidade === commonMensalidade;
              const razao = lead.razao_social?.trim();
              const showRazao = Boolean(razao && razao.toLowerCase() !== lead.nome.trim().toLowerCase());

              return (
                <tr
                  key={lead.id}
                  tabIndex={0}
                  onClick={() => onSelectLead(lead)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectLead(lead);
                    }
                  }}
                  className={`hover:bg-[#15151a] focus-visible:bg-[#15151a] cursor-pointer transition-colors ${
                    isChecked ? 'bg-emerald-950/15' : ''
                  }`}
                >
                  <td className="py-2 pl-4 pr-2" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      aria-label={`Selecionar ${lead.nome}`}
                      checked={isChecked}
                      onChange={() => toggleSelectOne(lead.id)}
                      className="w-3.5 h-3.5 rounded bg-zinc-800 border-zinc-700 text-emerald-500 focus:ring-0 cursor-pointer"
                    />
                  </td>
                  <td className="py-1.5 px-3 min-w-[232px] align-middle">
                    <div
                      className="font-semibold text-zinc-100 leading-4 line-clamp-2 break-words"
                      title={lead.nome}
                    >
                      {lead.nome}
                    </div>
                    {showRazao && (
                      <div className="text-[11px] font-normal text-zinc-500 truncate max-w-[340px] leading-snug" title={lead.razao_social}>
                        {lead.razao_social}
                      </div>
                    )}
                    <div className="flex items-center gap-1.5 mt-0.5 h-4 flex-nowrap overflow-hidden">
                      {lead.status_id === 'minerado' && (
                        <span
                          className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0 leading-[14px] rounded text-[10px] font-bold bg-teal-500/15 text-teal-300 border border-teal-500/30"
                          title="Lead em quarentena minerado por IA"
                        >
                          <Sparkles size={10} className="text-teal-400" />
                          Triagem
                        </span>
                      )}
                      {lead.enviado_n8n ? (
                        <span
                          className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0 leading-[14px] rounded text-[10px] font-bold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30"
                          title={`Enviado para automação N8N${lead.data_envio_n8n ? ` em ${lead.data_envio_n8n.slice(0, 10)}` : ''}`}
                        >
                          <Bot size={10} className="text-indigo-400" />
                          N8N
                        </span>
                      ) : (
                        lead.status_id !== 'abordar' && lead.status_id !== 'minerado' && (
                          <span
                            className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0 leading-[14px] rounded text-[10px] font-medium bg-zinc-800 text-zinc-400 border border-zinc-700/50"
                            title="Contato realizado manualmente"
                          >
                            <User size={10} />
                            Manual
                          </span>
                        )
                      )}
                      {lead.whatsapp && (
                        <span className="2xl:hidden shrink-0 text-[10px] font-mono text-zinc-400">{lead.whatsapp}</span>
                      )}
                      {lead.cidade && (
                        <div className="min-w-0 text-[10px] font-normal text-zinc-400 flex items-center gap-1">
                          <MapPin size={10} className="text-zinc-500 shrink-0" />
                          <span className="truncate">{lead.cidade}</span>
                        </div>
                      )}
                      {(lead.socio_principal || (lead.socios && lead.socios.length > 0)) && (
                        <div className="min-w-0 text-[10px] font-medium text-amber-300/90 bg-amber-500/10 border border-amber-500/20 px-1.5 py-0 leading-[14px] rounded flex items-center gap-1" title="Sócio/Decisor identificado na Receita Federal">
                          <User size={9} className="text-amber-400 shrink-0" />
                          <span className="truncate">{lead.socio_principal || lead.socios?.[0]}</span>
                        </div>
                      )}
                      {lead.cnpj && (
                        <span className="shrink-0 text-[9px] font-mono text-zinc-400 bg-zinc-800/60 px-1 py-0 leading-[14px] rounded border border-zinc-700/40">
                          {lead.cnpj}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-2 px-3">
                    <span
                      className="inline-block max-w-[112px] truncate align-middle px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 font-medium text-[11px] whitespace-nowrap"
                      title={normalizarNicho(lead.nicho)}
                    >
                      {normalizarNicho(lead.nicho)}
                    </span>
                  </td>
                  <td className="py-2 px-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    <div className="relative inline-flex items-center">
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute left-2 w-2 h-2 rounded-full"
                        style={{ backgroundColor: status.color }}
                      />
                      <select
                        aria-label={`Status de ${lead.nome}`}
                        title="Alterar status"
                        value={lead.status_id}
                        onChange={(e) => onMoveLeadStatus(lead.id, e.target.value)}
                        className="peer appearance-none field-sizing-content min-h-[28px] max-w-[204px] truncate bg-transparent border border-transparent rounded-md pl-6 pr-6 py-1 text-xs font-medium text-zinc-200 cursor-pointer transition-colors hover:bg-zinc-900 hover:border-zinc-700 focus:outline-hidden focus:border-emerald-500 focus:bg-zinc-900"
                      >
                        {DEFAULT_STATUSES.map(s => (
                          <option key={s.id} value={s.id} className="bg-[#18181b] text-zinc-200">{s.label}</option>
                        ))}
                      </select>
                      <ChevronDown
                        size={12}
                        aria-hidden="true"
                        className="pointer-events-none absolute right-1.5 text-zinc-500 opacity-0 transition-opacity peer-hover:opacity-100 peer-focus:opacity-100"
                      />
                    </div>
                  </td>
                  <td className="py-2 px-3 text-zinc-400">
                    <div className="flex items-center gap-1 whitespace-nowrap">
                      <span className="text-zinc-300">{lead.presenca_digital || 'Sem site'}</span>
                      {lead.instagram && (
                        <a
                          href={lead.instagram}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-pink-400 hover:text-pink-300 p-1 hover:bg-pink-500/15 rounded transition-colors inline-flex items-center gap-0.5"
                          title={`Instagram: ${lead.instagram}`}
                        >
                          <InstagramIcon size={13} />
                        </a>
                      )}
                      {(lead.site_atual || lead.website) && (
                        <a
                          href={lead.site_atual || lead.website}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-sky-400 hover:text-sky-300 p-1 hover:bg-sky-500/15 rounded transition-colors inline-flex items-center gap-0.5"
                          title={`Acessar website: ${lead.site_atual || lead.website}`}
                        >
                          <Globe size={13} />
                        </a>
                      )}
                    </div>
                    {lead.diagnostico_presenca && (
                      <div className="text-[10px] text-zinc-400 truncate max-w-[150px] mt-0.5" title={lead.diagnostico_presenca}>
                        {lead.diagnostico_presenca}
                      </div>
                    )}
                  </td>
                  <td className="hidden 2xl:table-cell py-2 px-3 font-mono text-zinc-300">
                    {lead.whatsapp || '-'}
                  </td>
                  <td className="py-2 px-3 text-right whitespace-nowrap tabular-nums">
                    <span
                      className={isDefaultPrice ? 'text-zinc-400' : 'text-zinc-100 font-medium'}
                      title={`Implantação R$ ${formatBRL(implantacao)} · Mensalidade ${mensalidade > 0 ? `R$ ${formatBRL(mensalidade)}` : '—'}`}
                    >
                      R$ {formatBRL(implantacao)}
                      {mensalidade > 0 && ` + ${formatBRL(mensalidade)}/mês`}
                    </span>
                  </td>
                  <td className="py-2 px-3 font-mono text-zinc-300" onClick={(e) => e.stopPropagation()}>
                    <div className="inline-flex items-center gap-2">
                      <span className="tabular-nums" title={formatDateBR(lead.ultimo_contato)}>
                        {dataCurta(lead.ultimo_contato)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleMarkLastContactToday(lead.id)}
                        title="Marcar último contato como Hoje"
                        aria-label={`Marcar último contato de ${lead.nome} como hoje`}
                        className="p-1 rounded-md text-zinc-400 hover:text-emerald-400 hover:bg-zinc-800/80 transition-colors cursor-pointer"
                      >
                        <CalendarCheck size={13} />
                      </button>
                    </div>
                  </td>
                  <td className="py-2 px-3 font-mono relative" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => handleOpenFollowupPopover(lead)}
                      title="Clique para agendar ou alterar o próximo contato"
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all cursor-pointer ${
                        !followupStr
                          ? 'bg-[#18181b] hover:bg-[#222227] border border-dashed border-zinc-700 text-zinc-400 hover:text-zinc-200'
                          : isOverdue
                          ? `bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 ${daysDiff > 14 ? 'text-rose-400' : daysDiff > 3 ? 'text-amber-400' : 'text-zinc-300'}`
                          : isToday
                          ? 'bg-sky-500/10 hover:bg-sky-500/15 border border-sky-500/30 text-sky-300'
                          : isActiveLead
                          ? 'bg-sky-950/50 hover:bg-sky-900/50 border border-sky-500/30 text-sky-300'
                          : 'bg-zinc-900 hover:bg-zinc-800 border border-zinc-700/70 text-zinc-400'
                      }`}
                    >
                      {!followupStr ? (
                        <>
                          <Calendar size={11} />
                          <span>+ Agendar</span>
                        </>
                      ) : (
                        <>
                          <Calendar size={11} className="shrink-0 opacity-70" />
                          <span className="tabular-nums">{dataCurta(followupStr)}</span>
                          {isOverdue && daysDiff > 0 && (
                            <span className="text-[10px] font-medium opacity-80 tabular-nums">há {daysDiff}d</span>
                          )}
                          {isToday && (
                            <span className="text-[10px] font-medium">hoje</span>
                          )}
                        </>
                      )}
                    </button>

                    {isPopoverOpen && (
                      <div
                        ref={popoverRef}
                        className="absolute right-4 top-11 z-40 w-64 bg-[#111218] border border-[#272835] rounded-2xl p-3.5 shadow-2xl text-left font-sans"
                      >
                        <div className="flex items-center justify-between mb-2.5">
                          <span className="text-[11px] font-bold text-zinc-400 tracking-wide">
                            Próximo Contato
                          </span>
                          <button
                            type="button"
                            onClick={() => handleQuickFollowupSelect(lead.id, null)}
                            className="text-[11px] text-zinc-400 hover:text-rose-400 flex items-center gap-1 transition-colors cursor-pointer"
                          >
                            <X size={12} />
                            <span>Limpar</span>
                          </button>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => handleQuickFollowupSelect(lead.id, 0)}
                            className="py-2.5 px-2.5 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <Zap size={12} className="text-amber-400 shrink-0" />
                            <span>Hoje</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleQuickFollowupSelect(lead.id, 1)}
                            className="py-2.5 px-2.5 rounded-xl bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 text-sky-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <Sun size={12} className="text-sky-400 shrink-0" />
                            <span className="leading-tight text-center">Amanhã (+1d)</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleQuickFollowupSelect(lead.id, 3)}
                            className="py-2.5 px-2.5 rounded-xl bg-[#1b1c26] hover:bg-[#252634] border border-[#2d2e3d] text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <Calendar size={12} className="text-zinc-400 shrink-0" />
                            <span>Em 3 dias</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleQuickFollowupSelect(lead.id, 7)}
                            className="py-2.5 px-2.5 rounded-xl bg-[#1b1c26] hover:bg-[#252634] border border-[#2d2e3d] text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <Calendar size={12} className="text-zinc-400 shrink-0" />
                            <span className="leading-tight text-center">Em 1 semana</span>
                          </button>
                        </div>

                        <div className="mt-3 pt-2.5 border-t border-[#22232e]">
                          <label className="block text-[11px] text-zinc-400 mb-1.5">
                            Ou escolha no calendário:
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="date"
                              value={customFollowupDate}
                              onChange={(e) => setCustomFollowupDate(e.target.value)}
                              className="flex-1 min-w-0 bg-[#0b0c10] border border-[#272835] rounded-xl px-2.5 py-1.5 text-xs text-zinc-100 font-mono focus:outline-hidden focus:border-emerald-500"
                            />
                            <button
                              type="button"
                              onClick={() => handleCustomFollowupSave(lead.id)}
                              title="Confirmar data"
                              aria-label="Confirmar data"
                              className="w-8 h-8 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                            >
                              <Check size={14} strokeWidth={2.5} />
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </td>
                  <td className="py-2 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => onOpenWhatsApp(lead)}
                      className="min-h-[34px] text-emerald-400 hover:text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-1.5 rounded-lg transition-colors inline-flex items-center gap-1.5 font-medium cursor-pointer"
                      title="Abrir no WhatsApp"
                    >
                      <Send size={12} />
                      <span>Zap</span>
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {hasMore && (
          <div className="p-4 border-t border-[#27272a] bg-[#121215] flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setVisibleCount(prev => prev + PAGE_STEP)}
              className="min-h-[38px] px-4 py-2 rounded-xl bg-[#18181b] hover:bg-[#27272a] border border-[#27272a] text-xs font-semibold text-zinc-200 flex items-center gap-2 transition-colors cursor-pointer"
            >
              <ChevronDown size={14} />
              <span>Carregar mais {Math.min(PAGE_STEP, filteredLeads.length - visibleCount)} leads</span>
            </button>
            <button
              type="button"
              onClick={() => setVisibleCount(filteredLeads.length)}
              className="min-h-[38px] px-4 py-2 rounded-xl bg-transparent hover:bg-[#18181b] text-xs font-medium text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
            >
              Mostrar todos ({filteredLeads.length})
            </button>
          </div>
        )}
      </div>

      {/* Modal de Revisão antes do Envio para o N8N */}
      <RevisarEnvioN8nModal
        isOpen={isRevisaoModalOpen}
        onClose={() => setIsRevisaoModalOpen(false)}
        leadsIniciais={leadsParaRevisao}
        onConfirmSend={handleConfirmarEnvioRevisado}
      />
    </div>
  );
};
