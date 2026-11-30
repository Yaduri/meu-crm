import React, { useState, useEffect, useRef } from 'react';
import type { ClientLead, Project, MonthlyInvoice, Installment } from '../../types/crm';
import { DEFAULT_STATUSES, isLeadActiveForFollowup } from '../../types/crm';
import { parseConversationScript } from '../../utils/conversationScript';
import { formatDateBR } from '../../utils/dateFormat';
import { BotNaConversa } from '../BotNaConversa';
import { HojeOportunidades } from './HojeOportunidades';
import {
  Send, 
  Clock, 
  CheckCircle2, 
  History,
  FileText,
  Edit3,
  ArrowLeft,
  Sparkles,
  Mic,
  Copy,
  Check,
  Loader2,
  MessageSquare
} from 'lucide-react';
import { SlidingTabs } from '../ui/SlidingTabs';
import { Collapse } from '../ui/Collapse';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { AnimatePresence, motion } from 'motion/react';
import { toastMotion } from '../ui/motionPresets';

interface LeadXRayData {
  diagnostico: string;
  argumentos: string[];
  roteiro_audio_20s: string;
}

// Etapas do funil em ordem: quanto mais adiantado, mais urgente responder
const FUNNEL_ORDER = ['abordar', 'abordado', 'conversa', 'pediu_valor', 'previa_producao', 'previa_enviada', 'proposta_enviada', 'negociacao'];
const funnelWeight = (statusId: string) => FUNNEL_ORDER.indexOf(statusId);

// Dias inteiros entre a data do follow-up e hoje (0 = hoje)
const daysLate = (followup: string | undefined, today: string): number => {
  if (!followup) return 0;
  const diff = Date.parse(`${today}T12:00:00Z`) - Date.parse(`${followup.slice(0, 10)}T12:00:00Z`);
  return Math.max(0, Math.round(diff / 86400000));
};

// Atraso com gradação: o vermelho fica só para quem está esquecido há semanas
const lateTone = (days: number) => {
  if (days === 0) return { label: 'Hoje', className: 'text-sky-300' };
  if (days <= 3) return { label: `há ${days} ${days === 1 ? 'dia' : 'dias'}`, className: 'text-zinc-400' };
  if (days <= 14) return { label: `há ${days} dias`, className: 'text-amber-400' };
  return { label: `há ${days} dias`, className: 'text-rose-400' };
};

interface HojeViewProps {
  leads: ClientLead[];
  projects?: Project[];
  invoices?: MonthlyInvoice[];
  installments?: Installment[];
  selectedLeadId: string | null;
  onSelectLead: (leadId: string) => void;
  onOpenWhatsApp: (lead: ClientLead) => void;
  onReagendar: (leadId: string, days: number) => void;
  onRegistrarContato: (leadId: string) => void;
  onMudarStatus: (leadId: string, statusId: string) => void;
  onOpenProposta?: (lead: ClientLead) => void;
  onEditLead?: (lead: ClientLead) => void;
  onUpdateLeadMessage?: (leadId: string, newMessage: string) => void;
  onPatchLead?: (leadId: string, changes: Partial<ClientLead>) => void;
}

export const HojeView: React.FC<HojeViewProps> = ({
  leads,
  projects = [],
  invoices = [],
  installments = [],
  selectedLeadId,
  onSelectLead,
  onOpenWhatsApp,
  onReagendar,
  onRegistrarContato,
  onMudarStatus,
  onOpenProposta,
  onEditLead,
  onUpdateLeadMessage,
  onPatchLead,
}) => {
  const [mobilePane, setMobilePane] = useState<'queue' | 'detail'>('queue');
  const [aiLoadingIntent, setAiLoadingIntent] = useState<string | null>(null);
  const [showObjectionBox, setShowObjectionBox] = useState(false);
  const [objectionText, setObjectionText] = useState('');
  const [xrayByLead, setXrayByLead] = useState<Record<string, LeadXRayData>>({});
  const [xrayLoading, setXrayLoading] = useState(false);
  const [copiedAudioScript, setCopiedAudioScript] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const [copiedStepIdx, setCopiedStepIdx] = useState<number | null>(null);
  const [scriptViewMode, setScriptViewMode] = useState<'steps' | 'raw'>('steps');
  const todayStr = new Date().toISOString().slice(0, 10);
  
  // Classificar followups (apenas leads ativos em prospecção; ignora recusados/encerrados/fechados)
  const overdueLeads = leads.filter(l => isLeadActiveForFollowup(l) && l.proximo_followup && l.proximo_followup < todayStr);
  const todayLeads = leads.filter(l => isLeadActiveForFollowup(l) && l.proximo_followup === todayStr);
  // Prioridade: quem está mais adiantado no funil vale mais (negociação antes de "a abordar"),
  // e dentro da mesma etapa, quem está esperando há mais tempo vem primeiro
  const pendingQueue = [...overdueLeads, ...todayLeads].sort((a, b) => {
    const etapa = funnelWeight(b.status_id) - funnelWeight(a.status_id);
    if (etapa !== 0) return etapa;
    return String(a.proximo_followup || '').localeCompare(String(b.proximo_followup || ''));
  });

  const selectedLead = leads.find((l) => l.id === selectedLeadId) || pendingQueue[0] || leads[0];

  const showToast = (msg: string) => {
    clearTimeout(toastTimer.current);
    setActionToast(msg);
    toastTimer.current = window.setTimeout(() => setActionToast(null), 3200);
  };

  const advanceToNextInQueue = (actionLabel: string) => {
    if (!autoAdvance || !selectedLead || pendingQueue.length <= 1) {
      showToast(actionLabel);
      return;
    }
    const currentIdx = pendingQueue.findIndex(l => l.id === selectedLead.id);
    const nextLead = currentIdx >= 0 && currentIdx + 1 < pendingQueue.length
      ? pendingQueue[currentIdx + 1]
      : pendingQueue.find(l => l.id !== selectedLead.id);
    if (nextLead) {
      onSelectLead(nextLead.id);
      showToast(`${actionLabel} · Avançou para ${nextLead.nome}`);
    } else {
      showToast(actionLabel);
    }
  };

  const handleDispatchWhatsApp = () => {
    if (!selectedLead) return;
    onOpenWhatsApp(selectedLead);
    onRegistrarContato(selectedLead.id);
    advanceToNextInQueue('WhatsApp aberto e contato registrado');
  };

  const handleCopyStepText = (index: number, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedStepIdx(index);
    setTimeout(() => setCopiedStepIdx(null), 2000);
  };

  const handleDispatchStepWhatsApp = (text: string) => {
    if (!selectedLead?.whatsapp) return;
    const cleanPhone = selectedLead.whatsapp.replace(/\D/g, '');
    const phoneWithCountry = cleanPhone.startsWith('55') ? cleanPhone : `55${cleanPhone}`;
    const url = `https://wa.me/${phoneWithCountry}?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank');
  };

  const handleQuickReagendar = (days: number) => {
    if (!selectedLead) return;
    onReagendar(selectedLead.id, days);
    advanceToNextInQueue(`Reagendado para +${days} dias`);
  };

  const handleQuickRegistrar = () => {
    if (!selectedLead) return;
    onRegistrarContato(selectedLead.id);
    advanceToNextInQueue('Contato registrado hoje');
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        if (pendingQueue.length === 0) return;
        const idx = pendingQueue.findIndex(l => l.id === selectedLead?.id);
        const next = pendingQueue[(idx + 1) % pendingQueue.length];
        if (next) onSelectLead(next.id);
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (pendingQueue.length === 0) return;
        const idx = pendingQueue.findIndex(l => l.id === selectedLead?.id);
        const prev = pendingQueue[(idx - 1 + pendingQueue.length) % pendingQueue.length];
        if (prev) onSelectLead(prev.id);
      } else if (e.key.toLowerCase() === 'w' && selectedLead) {
        e.preventDefault();
        handleDispatchWhatsApp();
      } else if (e.key.toLowerCase() === 'r' && selectedLead) {
        e.preventDefault();
        handleQuickReagendar(2);
      } else if (e.key.toLowerCase() === 'e' && selectedLead && onEditLead) {
        e.preventDefault();
        onEditLead(selectedLead);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  // Métricas dinâmicas reais
  const projetosAtivos = projects.filter(p => p.etapa !== 'No ar / Entregue').length;
  const pendenteInvoices = invoices.filter(inv => !inv.pago).reduce((acc, inv) => acc + inv.valor, 0);
  const pendenteInstallments = installments.filter(inst => !inst.pago).reduce((acc, inst) => acc + inst.valor, 0);
  const totalAReceber = pendenteInvoices + pendenteInstallments;

  const handleSelectLeadCard = (leadId: string) => {
    onSelectLead(leadId);
    setMobilePane('detail');
    setAiError(null);
  };

  const defaultLeadMessage = selectedLead
    ? `Olá ${selectedLead.nome}, tudo bem? Me chamo Yago Duarte e desenvolvo sites modernos e de alta conversão para o nicho de ${selectedLead.nicho}. Preparei uma prévia exclusiva para você!`
    : '';

  const currentMessage = selectedLead ? (selectedLead.msg_a_mandar || defaultLeadMessage) : '';

  const handleGenerateWhatsAppAI = async (intent: string) => {
    if (!selectedLead) return;
    setAiLoadingIntent(intent);
    setAiError(null);
    try {
      const res = await fetch('/api/ai/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'whatsapp_message',
          intent,
          objection: objectionText,
          lead: selectedLead,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Falha ao gerar mensagem com IA');
      }
      if (json.result && onUpdateLeadMessage) {
        onUpdateLeadMessage(selectedLead.id, String(json.result).trim());
      }
      if (intent === 'quebra_objecao') {
        setShowObjectionBox(false);
        setObjectionText('');
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Erro ao conectar com Gemini IA');
    } finally {
      setAiLoadingIntent(null);
    }
  };

  const handleGenerateXRay = async () => {
    if (!selectedLead) return;
    setXrayLoading(true);
    setAiError(null);
    try {
      const res = await fetch('/api/ai/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'lead_xray',
          lead: selectedLead,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Falha ao gerar Raio-X Comercial');
      }
      if (json.result) {
        setXrayByLead(prev => ({ ...prev, [selectedLead.id]: json.result as LeadXRayData }));
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Erro ao gerar Raio-X Comercial');
    } finally {
      setXrayLoading(false);
    }
  };

  const currentXRay = selectedLead ? xrayByLead[selectedLead.id] : undefined;

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-[#09090b]">
      {/* Top Header */}
      <header className="px-4 sm:px-8 py-3 sm:py-5 border-b border-[#27272a] bg-[#0d0d10] flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0">
        {/* No celular a barra do app já mostra "Hoje": aqui fica só o resumo em números */}
        <div className="hidden lg:block">
          <h1 className="text-lg sm:text-xl font-bold text-zinc-100 flex flex-wrap items-center gap-2">
            <span>Hoje</span>
            <span className="text-xs font-normal text-zinc-300 bg-zinc-800/80 px-2 py-0.5 rounded-md border border-zinc-700/50">
              {new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}
            </span>
          </h1>
        </div>

        {/* Quick KPI stats */}
        <div className="grid grid-cols-3 gap-2 sm:gap-3 lg:flex lg:items-center">
          <div className="bg-[#18181b] border border-[#27272a] rounded-lg lg:rounded-xl px-2.5 sm:px-4 py-1.5 sm:py-2 min-w-0">
            <div className="text-[11px] text-zinc-400 font-medium truncate">Follow-ups</div>
            <div className="text-lg sm:text-2xl font-semibold text-zinc-100 tabular-nums flex items-baseline gap-1.5">
              <span><AnimatedNumber value={pendingQueue.length} /></span>
              {overdueLeads.length > 0 && (
                <span className="text-[11px] font-medium text-amber-400 truncate">
                  {overdueLeads.length} atrasados
                </span>
              )}
            </div>
          </div>

          <div className="bg-[#18181b] border border-[#27272a] rounded-lg lg:rounded-xl px-2.5 sm:px-4 py-1.5 sm:py-2 min-w-0">
            <div className="text-[11px] text-zinc-400 font-medium truncate">Projetos ativos</div>
            <div className="text-sm sm:text-base font-medium text-zinc-300 tabular-nums">
              <AnimatedNumber value={projetosAtivos} />
            </div>
          </div>

          <div className="bg-[#18181b] border border-[#27272a] rounded-lg lg:rounded-xl px-2.5 sm:px-4 py-1.5 sm:py-2 min-w-0">
            <div className="text-[11px] text-zinc-400 font-medium truncate">A receber no mês</div>
            <div className="text-sm sm:text-base font-medium text-zinc-300 tabular-nums truncate">
              <AnimatedNumber
                value={totalAReceber}
                format={(n) => `R$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: totalAReceber % 1 ? 2 : 0, maximumFractionDigits: totalAReceber % 1 ? 2 : 0 })}`}
              />
            </div>
          </div>
        </div>
      </header>

      {/* Mobile Switcher (<lg) */}
      <div role="tablist" className="lg:hidden flex border-b border-[#27272a] bg-[#0d0d10] px-2 shrink-0">
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'queue'}
          onClick={() => setMobilePane('queue')}
          className={`shrink-0 min-h-[44px] px-3 text-xs font-semibold transition-colors cursor-pointer border-b-2 ${
            mobilePane === 'queue'
              ? 'border-emerald-500 text-zinc-100'
              : 'border-transparent text-zinc-400'
          }`}
        >
          Fila · {pendingQueue.length}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'detail'}
          onClick={() => setMobilePane('detail')}
          className={`min-w-0 flex-1 min-h-[44px] px-3 text-xs font-semibold text-left transition-colors cursor-pointer border-b-2 truncate ${
            mobilePane === 'detail'
              ? 'border-emerald-500 text-zinc-100'
              : 'border-transparent text-zinc-400'
          }`}
        >
          {selectedLead ? selectedLead.nome : 'Detalhes do lead'}
        </button>
      </div>

      {/* Main Workspace (2 columns on lg, toggled on mobile) */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* Left Column: Priority Queue */}
        <div
          className={`w-full lg:w-[420px] border-r border-[#27272a] flex-col bg-[#0e0e11] overflow-hidden ${
            mobilePane === 'queue' ? 'flex flex-1 lg:flex-initial' : 'hidden lg:flex'
          }`}
        >
          <div className="px-3 py-2 border-b border-[#27272a] flex items-center justify-between gap-2 text-xs text-zinc-300 font-medium bg-[#121215]">
            <span className="hidden lg:inline">Fila do dia · {pendingQueue.length}</span>
            <span className="lg:hidden text-zinc-400">Por etapa do funil e tempo de espera</span>
            <button
              type="button"
              role="switch"
              aria-checked={autoAdvance}
              onClick={() => setAutoAdvance(prev => !prev)}
              className="min-h-[32px] px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-2 transition-colors cursor-pointer text-zinc-300 hover:bg-[#18181b] focus-visible:ring-2 focus-visible:ring-emerald-500"
              title="Depois de abrir o WhatsApp, registrar ou reagendar, ir direto para o próximo lead da fila"
            >
              <span>Avançar sozinho</span>
              <span className={`relative inline-flex h-4 w-7 rounded-full transition-colors ${autoAdvance ? 'bg-emerald-600' : 'bg-zinc-700'}`}>
                <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-transform ${autoAdvance ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
              </span>
            </button>
          </div>

          <motion.div layoutScroll className="flex-1 overflow-y-auto p-1.5">
            {pendingQueue.length === 0 && (
              <div className="px-4 py-10 text-center text-xs text-zinc-400">
                <CheckCircle2 size={18} className="mx-auto mb-2 text-emerald-400" />
                Nenhum follow-up para hoje. Fila em dia.
              </div>
            )}
            {/* Fila desliza quando um lead sai ou muda de posição; quem sai encolhe */}
            <AnimatePresence initial={false}>
            {pendingQueue.map((lead) => {
              const isSelected = selectedLead?.id === lead.id;
              const late = lateTone(daysLate(lead.proximo_followup, todayStr));
              const status = DEFAULT_STATUSES.find(s => s.id === lead.status_id);

              return (
                <motion.div
                  key={lead.id}
                  layout="position"
                  exit={{ opacity: 0, height: 0, paddingTop: 0, paddingBottom: 0 }}
                  transition={{ duration: 0.25, ease: 'easeOut' }}
                  role="button"
                  tabIndex={0}
                  aria-current={isSelected ? 'true' : undefined}
                  onClick={() => handleSelectLeadCard(lead.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectLeadCard(lead.id);
                    }
                  }}
                  className={`group flex items-center gap-3 px-3 py-2.5 rounded-lg cursor-pointer transition-colors border overflow-hidden focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    isSelected
                      ? 'bg-[#1a1a1f] border-emerald-500/40'
                      : 'border-transparent hover:bg-[#151519]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="truncate text-sm font-medium text-zinc-100" title={lead.nome}>
                        {lead.nome}
                      </span>
                      <span className={`shrink-0 text-[11px] font-medium tabular-nums ${late.className}`}>
                        {late.label}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-[11px] text-zinc-400 min-w-0">
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: status?.color || '#71717a' }}
                        aria-hidden="true"
                      />
                      <span className="shrink-0 text-zinc-300">{status?.label || lead.status_id}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{lead.nicho}</span>
                      {lead.ultimo_contato && (
                        <span className="hidden sm:inline shrink-0 tabular-nums">· últ. {formatDateBR(lead.ultimo_contato).slice(0, 5)}</span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenWhatsApp(lead);
                    }}
                    aria-label={`Abrir WhatsApp de ${lead.nome}`}
                    title="Abrir no WhatsApp"
                    className="shrink-0 h-11 w-11 lg:h-9 lg:w-9 flex items-center justify-center rounded-lg text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 hover:text-emerald-300 transition-colors cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    <Send size={15} />
                  </button>
                </motion.div>
              );
            })}
            </AnimatePresence>
            {onPatchLead && (
              <HojeOportunidades
                leads={leads}
                projects={projects}
                todayStr={todayStr}
                onPatchLead={onPatchLead}
                onAbrirLead={onEditLead}
                onAviso={showToast}
              />
            )}
          </motion.div>
        </div>

        {/* Right Column: Lead Detail & Quick Action Terminal */}
        {selectedLead ? (
          <div
            className={`flex-1 flex-col overflow-y-auto bg-[#09090b] p-4 sm:p-6 ${
              mobilePane === 'detail' ? 'flex' : 'hidden lg:flex'
            }`}
          >
            <div className="max-w-3xl w-full mx-auto space-y-5">
              {/* Mobile back link */}
              <button
                type="button"
                onClick={() => setMobilePane('queue')}
                className="lg:hidden inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200 min-h-[36px] px-2.5 py-1 rounded-lg bg-[#121215] border border-[#27272a] cursor-pointer"
              >
                <ArrowLeft size={14} />
                <span>Voltar para a fila ({pendingQueue.length})</span>
              </button>

              {/* Header Box */}
              <div className="bg-[#121215] border border-[#27272a] rounded-2xl p-4 sm:p-5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-lg sm:text-xl font-bold text-zinc-100">{selectedLead.nome}</h2>
                      {onEditLead && (
                        <button
                          type="button"
                          onClick={() => onEditLead(selectedLead)}
                          aria-label="Editar dados do lead"
                          className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300 hover:text-zinc-100 transition-colors cursor-pointer"
                          title="Editar dados do lead"
                        >
                          <Edit3 size={14} />
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 mt-2">
                      <span className="text-xs px-2.5 py-1 rounded-md bg-zinc-800 text-zinc-200 font-medium">
                        {selectedLead.nicho}
                      </span>
                      <span className="text-xs px-2.5 py-1 rounded-md bg-zinc-800/60 text-zinc-300">
                        {selectedLead.presenca_digital}
                      </span>
                      <span className="text-xs px-2.5 py-1 rounded-md bg-zinc-800/60 text-zinc-300">
                        Origem: {selectedLead.origem}
                      </span>
                      <select
                        aria-label="Alterar status do lead"
                        value={selectedLead.status_id}
                        onChange={(e) => onMudarStatus(selectedLead.id, e.target.value)}
                        className="min-h-[32px] bg-[#18181b] border border-zinc-700 rounded-md px-2.5 py-1 text-xs text-zinc-200 focus:outline-hidden focus:border-emerald-500 cursor-pointer"
                      >
                        {DEFAULT_STATUSES.map(s => (
                          <option key={s.id} value={s.id}>{s.label}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="shrink-0 sm:text-right pt-2 sm:pt-0 border-t sm:border-t-0 border-[#222227]">
                    <div className="text-[11px] text-zinc-400">Proposta</div>
                    <div className="text-sm font-semibold text-zinc-100 tabular-nums whitespace-nowrap">
                      R$ {selectedLead.implantacao.toLocaleString('pt-BR', { minimumFractionDigits: selectedLead.implantacao % 1 ? 2 : 0 })}
                      {selectedLead.mensalidade > 0 && (
                        <span className="text-zinc-400 font-normal"> + {selectedLead.mensalidade.toLocaleString('pt-BR', { minimumFractionDigits: selectedLead.mensalidade % 1 ? 2 : 0 })}/mês</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Quick Info Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4 pt-4 border-t border-[#222227] text-xs">
                  <div>
                    <span className="text-zinc-400 block text-[11px]">WhatsApp</span>
                    <span className="text-zinc-200 font-medium font-mono">{selectedLead.whatsapp || '-'}</span>
                  </div>
                  <div>
                    <span className="text-zinc-400 block text-[11px]">Instagram</span>
                    <span className="text-zinc-200 font-medium">{selectedLead.instagram || '-'}</span>
                  </div>
                  <div>
                    <span className="text-zinc-400 block text-[11px]">Site atual</span>
                    <span className="text-zinc-200 font-medium truncate block">{selectedLead.site_atual || 'Não possui'}</span>
                  </div>
                </div>

                {/* Bot do WhatsApp nessa conversa */}
                {selectedLead.whatsapp && (
                  <BotNaConversa key={selectedLead.id} telefone={selectedLead.whatsapp} className="mt-4 pt-4 border-t border-[#222227]" />
                )}
              </div>

                {/* Action Box: Mensagem Pronta + Copiloto IA + Disparo */}
                <div className="bg-[#121215] border border-emerald-500/30 rounded-2xl p-4 sm:p-5 shadow-lg shadow-black/40">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <Send size={15} className="text-emerald-400" />
                    <span className="text-xs font-semibold text-zinc-200">
                      Mensagem pronta
                    </span>
                  </div>
                </div>

                {/* AI Quick Generators Toolbar */}
                <div className="flex flex-wrap items-center gap-1.5 mb-3">
                  <button
                    type="button"
                    disabled={!!aiLoadingIntent}
                    onClick={() => handleGenerateWhatsAppAI('primeiro_contato_duvida')}
                    title="Abordagem de dúvida natural: catálogo de serviços, fotos, WhatsApp"
                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#18181b] hover:bg-[#222227] border border-[#27272a] hover:border-zinc-600 text-zinc-200 text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {aiLoadingIntent === 'primeiro_contato_duvida' ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                    <span>1º contato (dúvida)</span>
                  </button>

                  <button
                    type="button"
                    disabled={!!aiLoadingIntent}
                    onClick={() => handleGenerateWhatsAppAI('primeiro_contato_google')}
                    title="Abordagem pelo Google Maps: elogia as avaliações e sugere o botão de site oficial"
                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#18181b] hover:bg-[#222227] border border-[#27272a] hover:border-zinc-600 text-zinc-200 text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {aiLoadingIntent === 'primeiro_contato_google' ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                    <span>1º contato (Google Maps)</span>
                  </button>

                  <button
                    type="button"
                    disabled={!!aiLoadingIntent}
                    onClick={() => handleGenerateWhatsAppAI('envio_previa')}
                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#18181b] hover:bg-[#222227] border border-[#27272a] hover:border-zinc-600 text-zinc-200 text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {aiLoadingIntent === 'envio_previa' ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                    <span>Site demo</span>
                  </button>

                  <button
                    type="button"
                    disabled={!!aiLoadingIntent}
                    onClick={() => handleGenerateWhatsAppAI('followup_resgate')}
                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#18181b] hover:bg-[#222227] border border-[#27272a] hover:border-zinc-600 text-zinc-200 text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {aiLoadingIntent === 'followup_resgate' ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                    <span>Follow-up</span>
                  </button>

                  <button
                    type="button"
                    disabled={!!aiLoadingIntent}
                    aria-expanded={showObjectionBox}
                    onClick={() => setShowObjectionBox(prev => !prev)}
                    className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                      showObjectionBox
                        ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                        : 'bg-[#18181b] hover:bg-[#222227] border-[#27272a] text-zinc-300'
                    }`}
                  >
                    <Sparkles size={12} />
                    <span>Quebrar objeção</span>
                  </button>
                </div>

                <Collapse open={showObjectionBox}>
                  <div className="mb-3 p-3 bg-[#18181b] border border-[#27272a] rounded-xl flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      value={objectionText}
                      onChange={(e) => setObjectionText(e.target.value)}
                      placeholder="Ex: Achei caro / Já tenho Instagram / Vou pensar..."
                      className="flex-1 bg-[#09090b] border border-[#27272a] rounded-lg px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-400 focus:outline-hidden focus:border-emerald-500"
                    />
                    <button
                      type="button"
                      disabled={aiLoadingIntent === 'quebra_objecao'}
                      onClick={() => handleGenerateWhatsAppAI('quebra_objecao')}
                      className="min-h-[34px] px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {aiLoadingIntent === 'quebra_objecao' ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                      <span>Gerar resposta</span>
                    </button>
                  </div>
                </Collapse>

                {aiError && (
                  <div className="mb-3 p-2.5 bg-rose-500/10 border border-rose-500/30 rounded-lg text-xs text-rose-300">
                    {aiError}
                  </div>
                )}

                {(() => {
                  const scriptSteps = parseConversationScript(currentMessage);
                  if (scriptSteps && scriptSteps.length > 0) {
                    return (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between pb-1">
                          <span className="text-xs font-semibold text-emerald-400 flex items-center gap-1.5">
                            <MessageSquare size={14} />
                            <span>Roteiro ({scriptSteps.filter(s => s.type === 'message').length} mensagens)</span>
                          </span>
                          <SlidingTabs value={scriptViewMode} className="flex items-center gap-1 bg-[#18181b] p-0.5 rounded-lg border border-[#27272a] text-[11px]" indicatorClassName="bg-[#27272f] rounded-md shadow-xs">
                            <button
                              type="button"
                              data-tab="steps"
                              onClick={() => setScriptViewMode('steps')}
                              className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                                scriptViewMode === 'steps' ? 'text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                              }`}
                            >
                              Etapas
                            </button>
                            <button
                              type="button"
                              data-tab="raw"
                              onClick={() => setScriptViewMode('raw')}
                              className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                                scriptViewMode === 'raw' ? 'text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                              }`}
                            >
                              Editar
                            </button>
                          </SlidingTabs>
                        </div>

                        {scriptViewMode === 'steps' ? (
                          <div className="space-y-2.5">
                            {scriptSteps.map((step, idx) => {
                              if (step.type === 'wait') {
                                return (
                                  <div key={idx} className="py-1 flex items-center justify-center">
                                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-300 text-[11px] font-medium">
                                      <Clock size={12} className="text-amber-400 shrink-0" />
                                      <span>{step.content}</span>
                                    </div>
                                  </div>
                                );
                              }

                              const isCopied = copiedStepIdx === idx;
                              return (
                                <div
                                  key={idx}
                                  className="p-3.5 bg-[#18181c] border border-[#27272f] rounded-xl space-y-2 shadow-xs"
                                >
                                  <div className="flex items-center justify-between gap-2 border-b border-[#23232a] pb-2">
                                    <div className="flex items-center gap-2">
                                      <span className="w-5 h-5 rounded-full bg-emerald-500/15 text-emerald-400 font-bold text-[10px] flex items-center justify-center font-mono">
                                        {step.stepNumber || 1}
                                      </span>
                                      <span className="text-xs font-semibold text-zinc-200">
                                        {step.title}
                                      </span>
                                    </div>

                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => handleCopyStepText(idx, step.content)}
                                        className="min-h-[28px] px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-zinc-100 text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer"
                                        title="Copiar apenas esta mensagem"
                                      >
                                        {isCopied ? <Check size={12} className="text-emerald-400 crm-icon-pop" /> : <Copy size={12} />}
                                        <span>{isCopied ? 'Copiada' : 'Copiar'}</span>
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() => handleDispatchStepWhatsApp(step.content)}
                                        className="min-h-[28px] px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer"
                                        title="Abrir WhatsApp com apenas esta mensagem"
                                      >
                                        <Send size={11} />
                                        <span>Mandar no Zap</span>
                                      </button>
                                    </div>
                                  </div>

                                  <p className="text-xs text-zinc-200 whitespace-pre-line leading-relaxed">
                                    {step.content}
                                  </p>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <textarea
                            rows={8}
                            aria-label="Mensagem pronta para envio no WhatsApp"
                            value={currentMessage}
                            onChange={(e) => onUpdateLeadMessage?.(selectedLead.id, e.target.value)}
                            className="w-full bg-[#09090b] border border-[#27272a] rounded-xl p-3.5 text-xs text-zinc-200 leading-relaxed font-sans focus:outline-hidden focus:border-emerald-500 resize-y"
                          />
                        )}
                      </div>
                    );
                  }

                  return (
                    <textarea
                      rows={4}
                      aria-label="Mensagem pronta para envio no WhatsApp"
                      value={currentMessage}
                      onChange={(e) => onUpdateLeadMessage?.(selectedLead.id, e.target.value)}
                      className="w-full bg-[#09090b] border border-[#27272a] rounded-xl p-3.5 text-xs text-zinc-200 leading-relaxed font-sans focus:outline-hidden focus:border-emerald-500 resize-y"
                    />
                  );
                })()}

                {/* Big Action Buttons */}
                <div className="flex flex-wrap items-center gap-2.5 mt-4">
                  <button
                    type="button"
                    onClick={handleDispatchWhatsApp}
                    className="w-full sm:flex-1 min-h-[42px] bg-emerald-600 hover:bg-emerald-500 text-white font-semibold py-2.5 px-4 rounded-xl text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Send size={15} />
                    <span>Abrir no WhatsApp e registrar contato</span>
                  </button>

                  {onOpenProposta && (
                    <button
                      type="button"
                      onClick={() => onOpenProposta(selectedLead)}
                      className="min-h-[42px] bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 font-medium py-2.5 px-3.5 rounded-xl text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                      title="Gerar proposta pública"
                    >
                      <FileText size={14} />
                      <span>Proposta</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleQuickReagendar(2)}
                    className="min-h-[42px] bg-[#18181b] hover:bg-[#27272a] border border-[#27272a] text-zinc-300 font-medium py-2.5 px-3.5 rounded-xl text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Clock size={14} />
                    <span>Reagendar (+2d)</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleQuickRegistrar}
                    className="min-h-[42px] bg-[#18181b] hover:bg-[#27272a] border border-[#27272a] text-zinc-300 font-medium py-2.5 px-3.5 rounded-xl text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <CheckCircle2 size={14} />
                    <span>Registrar contato</span>
                  </button>
                </div>

                {/* Keyboard Shortcuts Hint */}
                <div className="hidden lg:flex items-center justify-between pt-3 mt-3 border-t border-[#222227] text-[11px] text-zinc-400">
                  <span>Atalhos</span>
                  <div className="flex items-center gap-3 font-mono">
                    <span><kbd className="px-1.5 py-0.5 bg-[#18181b] border border-[#27272a] rounded text-zinc-300">J</kbd>/<kbd className="px-1.5 py-0.5 bg-[#18181b] border border-[#27272a] rounded text-zinc-300">K</kbd> navegar</span>
                    <span><kbd className="px-1.5 py-0.5 bg-[#18181b] border border-[#27272a] rounded text-zinc-300">W</kbd> WhatsApp</span>
                    <span><kbd className="px-1.5 py-0.5 bg-[#18181b] border border-[#27272a] rounded text-zinc-300">R</kbd> +2 dias</span>
                    <span><kbd className="px-1.5 py-0.5 bg-[#18181b] border border-[#27272a] rounded text-zinc-300">E</kbd> editar</span>
                  </div>
                </div>
              </div>

              {/* Raio-X Comercial & Roteiro de Áudio de 20s (Feature #4) */}
              <div className="bg-[#121215] border border-[#27272a] rounded-2xl p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                    <Mic size={14} className="text-emerald-400" />
                    <span>Raio-X e roteiro de áudio (20s)</span>
                  </div>

                  <button
                    type="button"
                    disabled={xrayLoading}
                    onClick={handleGenerateXRay}
                    className="min-h-[34px] px-3 py-1.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {xrayLoading ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                    <span>{currentXRay ? 'Atualizar Raio-X' : 'Gerar Raio-X'}</span>
                  </button>
                </div>

                {currentXRay ? (
                  <div className="mt-4 space-y-3 text-xs">
                    <div className="p-3 bg-[#18181b] border border-[#27272a] rounded-xl">
                      <div className="font-semibold text-zinc-200 mb-1">Diagnóstico</div>
                      <p className="text-zinc-300 leading-relaxed">{currentXRay.diagnostico}</p>
                    </div>

                    {Array.isArray(currentXRay.argumentos) && currentXRay.argumentos.length > 0 && (
                      <div className="p-3 bg-[#18181b] border border-[#27272a] rounded-xl">
                        <div className="font-semibold text-zinc-200 mb-2">Argumentos para {selectedLead.nicho}</div>
                        <ul className="space-y-1.5 text-zinc-300">
                          {currentXRay.argumentos.map((arg, idx) => (
                            <li key={idx}>{arg}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {currentXRay.roteiro_audio_20s && (
                      <div className="p-3.5 bg-[#09090b] border border-emerald-500/30 rounded-xl space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-emerald-400 flex items-center gap-1.5">
                            <Mic size={13} />
                            <span>Roteiro do áudio</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(currentXRay.roteiro_audio_20s);
                              setCopiedAudioScript(true);
                              setTimeout(() => setCopiedAudioScript(false), 2000);
                            }}
                            className="min-h-[30px] px-2.5 py-1 rounded-lg bg-[#18181b] hover:bg-[#27272a] text-zinc-300 text-[11px] flex items-center gap-1 transition-colors cursor-pointer"
                          >
                            {copiedAudioScript ? <Check size={12} className="text-emerald-400 crm-icon-pop" /> : <Copy size={12} />}
                            <span>{copiedAudioScript ? 'Copiado' : 'Copiar roteiro'}</span>
                          </button>
                        </div>
                        <p className="text-zinc-200 italic leading-relaxed">
                          "{currentXRay.roteiro_audio_20s}"
                        </p>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>

              {/* History & Notes Timeline */}
              <div className="bg-[#121215] border border-[#27272a] rounded-2xl p-4 sm:p-5">
                <div className="flex items-center gap-2 mb-4 text-xs font-semibold text-zinc-200">
                  <History size={14} className="text-zinc-400" />
                  <span>Histórico e observações</span>
                </div>

                <div className="space-y-3">
                  {(selectedLead.ultima_mensagem || selectedLead.ultima_mensagem_voce) && (
                    <div className="p-3 bg-[#18181b] border border-[#27272a] rounded-xl text-xs text-zinc-300 space-y-2">
                      {selectedLead.ultima_mensagem && (
                        <div>
                          <span className="text-[11px] font-semibold text-zinc-400 block mb-1">
                            Última mensagem do contato{selectedLead.ultima_mensagem_em ? ` (${new Date(selectedLead.ultima_mensagem_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })})` : ''}:
                          </span>
                          <span className="whitespace-pre-wrap">{selectedLead.ultima_mensagem}</span>
                        </div>
                      )}
                      {selectedLead.ultima_mensagem_voce && (
                        <div>
                          <span className="text-[11px] font-semibold text-zinc-400 block mb-1">
                            Sua última mensagem{selectedLead.ultima_mensagem_voce_em ? ` (${new Date(selectedLead.ultima_mensagem_voce_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })})` : ''}:
                          </span>
                          <span className="whitespace-pre-wrap">{selectedLead.ultima_mensagem_voce}</span>
                        </div>
                      )}
                    </div>
                  )}
                  {selectedLead.observacoes && (
                    <div className="p-3 bg-[#18181b] border border-[#27272a] rounded-xl text-xs text-zinc-300">
                      <span className="text-[11px] font-semibold text-zinc-400 block mb-1">Observações</span>
                      {selectedLead.observacoes}
                    </div>
                  )}
                  <div className="flex items-start gap-3 text-xs">
                    <div className="w-2 h-2 rounded-full bg-emerald-400 mt-1.5 shrink-0"></div>
                    <div>
                      <div className="text-zinc-200 font-medium">
                        Status: {DEFAULT_STATUSES.find(s => s.id === selectedLead.status_id)?.label || selectedLead.status_id}
                      </div>
                      <div className="text-[11px] text-zinc-400 font-mono">
                        Próximo follow-up: {formatDateBR(selectedLead.proximo_followup)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 text-xs">
                    <div className="w-2 h-2 rounded-full bg-zinc-600 mt-1.5 shrink-0"></div>
                    <div>
                      <div className="text-zinc-200 font-medium">
                        Último contato: {formatDateBR(selectedLead.ultimo_contato)}
                      </div>
                      <div className="text-[11px] text-zinc-400 font-mono">
                        Cadastrado em {formatDateBR(selectedLead.created_at)}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center text-zinc-400 text-xs">
            Nenhum lead pendente selecionado.
          </div>
        )}
      </div>

      {/* Floating Action Toast */}
      <AnimatePresence>
        {actionToast && (
          <motion.div
            key={actionToast}
            {...toastMotion}
            className="fixed bottom-5 right-5 z-50 bg-[#18181b] border border-emerald-500/40 text-zinc-100 px-4 py-2.5 rounded-xl shadow-2xl flex items-center gap-2 text-xs font-medium"
          >
            <CheckCircle2 size={14} className="text-emerald-400 shrink-0" />
            <span>{actionToast}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
