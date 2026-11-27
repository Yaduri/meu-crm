import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { backdropMotion, panelMotion } from '../ui/motionPresets';
import type { ClientLead, TipoProjeto } from '../../types/crm';
import { CHECKLIST_PADRAO_LP } from '../../types/crm';
import { CheckCircle, X } from 'lucide-react';
import confetti from 'canvas-confetti';

interface FechamentoVendaModalProps {
  isOpen: boolean;
  onClose: () => void;
  lead: ClientLead | null;
  onConfirmVenda: (projectData: {
    tipo: TipoProjeto;
    implantacao: number;
    mensalidade: number;
    inicio: string;
    prazo: string;
    tasks: { id: string; titulo: string; feito: boolean }[];
  }) => void;
}

export const FechamentoVendaModal: React.FC<FechamentoVendaModalProps> = ({
  isOpen,
  onClose,
  lead,
  onConfirmVenda,
}) => {
  const [tipo, setTipo] = useState<TipoProjeto>('Landing Page');
  const [implantacao, setImplantacao] = useState(lead?.implantacao?.toString() || '1200');
  const [mensalidade, setMensalidade] = useState(lead?.mensalidade?.toString() || '89');
  
  const todayStr = new Date().toISOString().slice(0, 10);
  const next15Days = new Date();
  next15Days.setDate(next15Days.getDate() + 15);
  const defaultPrazo = next15Days.toISOString().slice(0, 10);

  const [inicio, setInicio] = useState(todayStr);
  const [prazo, setPrazo] = useState(defaultPrazo);

  useEffect(() => {
    if (lead) {
      setImplantacao(lead.implantacao !== undefined ? lead.implantacao.toString() : '1200');
      setMensalidade(lead.mensalidade !== undefined ? lead.mensalidade.toString() : '89');
    }
  }, [lead, isOpen]);

  if (!isOpen || !lead) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      confetti({
        particleCount: 100,
        spread: 70,
        origin: { y: 0.6 }
      });
    }

    const defaultTasks = CHECKLIST_PADRAO_LP.map((t, idx) => ({
      id: `task-${Date.now()}-${idx}`,
      titulo: t,
      feito: false
    }));

    onConfirmVenda({
      tipo,
      implantacao: parseFloat(implantacao) || 0,
      mensalidade: parseFloat(mensalidade) || 0,
      inicio,
      prazo,
      tasks: defaultTasks
    });

    onClose();
  };

  return (
    <motion.div
      {...backdropMotion}
      role="dialog"
      aria-modal="true"
      aria-labelledby="fechamento-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4 overflow-y-auto"
    >
      <motion.div {...panelMotion} className="bg-[#121215] border border-emerald-500/40 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
        {/* Header Comemorativo */}
        <div className="px-5 sm:px-6 py-5 border-b border-[#27272a] bg-[#141418] flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div>
              <h2 id="fechamento-modal-title" className="text-base font-bold text-zinc-100 flex items-center gap-2">
                <span>Venda fechada</span>
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                {lead.nome} ({lead.nicho})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="min-h-[34px] min-w-[34px] flex items-center justify-center text-zinc-400 hover:text-zinc-200 p-1.5 rounded-lg hover:bg-[#27272a] transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-4 text-xs">
          <div>
            <label className="block text-zinc-300 font-medium mb-1.5">Tipo de projeto</label>
            <select
              value={tipo}
              onChange={(e) => setTipo(e.target.value as TipoProjeto)}
              className="w-full bg-[#18181b] border border-[#27272a] rounded-xl px-3 py-2 text-zinc-100 focus:outline-hidden focus:border-emerald-500 font-medium"
            >
              <option value="Landing Page">Landing page</option>
              <option value="Site Institucional">Site institucional</option>
              <option value="Sistema Web">Sistema web</option>
              <option value="Loja Virtual / Catálogo">Loja virtual / catálogo</option>
              <option value="Página de Vendas">Página de vendas / VSL</option>
              <option value="Outro">Outro</option>
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-zinc-300 font-medium mb-1">Implantação (R$)</label>
              <input
                type="number"
                step="50"
                required
                value={implantacao}
                onChange={(e) => setImplantacao(e.target.value)}
                className="w-full bg-[#18181b] border border-[#27272a] rounded-xl px-3 py-2 text-emerald-400 font-bold focus:outline-hidden focus:border-emerald-500 font-mono text-sm"
              />
            </div>

            <div>
              <label className="block text-zinc-300 font-medium mb-1">Mensalidade (R$)</label>
              <input
                type="number"
                step="10"
                value={mensalidade}
                onChange={(e) => setMensalidade(e.target.value)}
                className="w-full bg-[#18181b] border border-[#27272a] rounded-xl px-3 py-2 text-zinc-100 font-bold focus:outline-hidden focus:border-emerald-500 font-mono text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-zinc-300 font-medium mb-1">Início</label>
              <input
                type="date"
                required
                value={inicio}
                onChange={(e) => setInicio(e.target.value)}
                className="w-full bg-[#18181b] border border-[#27272a] rounded-xl px-3 py-2 text-zinc-200 focus:outline-hidden focus:border-emerald-500 font-mono"
              />
            </div>

            <div>
              <label className="block text-zinc-300 font-medium mb-1">Prazo de entrega</label>
              <input
                type="date"
                required
                value={prazo}
                onChange={(e) => setPrazo(e.target.value)}
                className="w-full bg-[#18181b] border border-[#27272a] rounded-xl px-3 py-2 text-zinc-200 focus:outline-hidden focus:border-emerald-500 font-mono"
              />
            </div>
          </div>

          <div className="p-3 bg-zinc-900/60 border border-zinc-800 rounded-xl text-zinc-400 text-[11px] leading-relaxed">
            O cliente sai da prospecção e entra em <strong>Projetos</strong> com o checklist pronto.
          </div>

          <div className="pt-3 border-t border-[#27272a] flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] px-4 py-2 rounded-xl bg-[#27272a] hover:bg-zinc-700 text-zinc-200 font-medium transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="min-h-[38px] px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold transition-colors cursor-pointer flex items-center gap-2"
            >
              <CheckCircle size={15} />
              <span>Confirmar e iniciar projeto</span>
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
};
