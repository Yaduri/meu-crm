import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { toastMotion } from '../ui/motionPresets';
import type { Installment, MonthlyInvoice } from '../../types/crm';
import { 
  DollarSign, 
  CheckCircle2, 
  Send,
  RotateCcw
} from 'lucide-react';
import { SlidingTabs } from '../ui/SlidingTabs';

interface FinanceiroViewProps {
  installments: Installment[];
  invoices: MonthlyInvoice[];
  onToggleInstallment: (id: string) => void;
  onToggleInvoice: (id: string) => void;
  onSendCobrançaWhatsApp: (invoice: MonthlyInvoice) => void;
  onSendCobrancaInstallment?: (installment: Installment) => void;
}

export const FinanceiroView: React.FC<FinanceiroViewProps> = ({
  installments,
  invoices,
  onToggleInstallment,
  onToggleInvoice,
  onSendCobrançaWhatsApp,
  onSendCobrancaInstallment,
}) => {
  const [activeTab, setActiveTab] = useState<'mensalidades' | 'implantacao'>('mensalidades');
  const [undoToast, setUndoToast] = useState<{ label: string; type: 'invoice' | 'installment'; id: string } | null>(null);

  const handleToggleInvoiceWithUndo = (inv: MonthlyInvoice) => {
    onToggleInvoice(inv.id);
    setUndoToast({
      label: inv.pago ? `Mensalidade de ${inv.cliente_nome} reaberta` : `Mensalidade de ${inv.cliente_nome} baixada como paga`,
      type: 'invoice',
      id: inv.id,
    });
    setTimeout(() => setUndoToast(prev => (prev?.id === inv.id ? null : prev)), 5000);
  };

  const handleToggleInstallmentWithUndo = (inst: Installment) => {
    onToggleInstallment(inst.id);
    setUndoToast({
      label: inst.pago ? `Parcela de ${inst.cliente_nome} reaberta` : `Parcela de ${inst.cliente_nome} baixada como recebida`,
      type: 'installment',
      id: inst.id,
    });
    setTimeout(() => setUndoToast(prev => (prev?.id === inst.id ? null : prev)), 5000);
  };

  const todayStr = new Date().toISOString().slice(0, 10);

  // Cálculos de Mensalidades (MRR)
  const totalMRR = invoices.reduce((acc, inv) => acc + inv.valor, 0);
  const mrrRecebido = invoices.filter(inv => inv.pago).reduce((acc, inv) => acc + inv.valor, 0);
  const mrrPendente = invoices.filter(inv => !inv.pago).reduce((acc, inv) => acc + inv.valor, 0);

  // Cálculos de Implantação
  const totalImplantacao = installments.reduce((acc, inst) => acc + inst.valor, 0);
  const implantacaoRecebida = installments.filter(inst => inst.pago).reduce((acc, inst) => acc + inst.valor, 0);
  const implantacaoPendente = installments.filter(inst => !inst.pago).reduce((acc, inst) => acc + inst.valor, 0);

  return (
    <div className="flex-1 flex flex-col h-full overflow-y-auto bg-[#09090b]">
      {/* Top Header */}
      <header className="px-4 sm:px-8 py-4 sm:py-5 border-b border-[#27272a] bg-[#0d0d10] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-zinc-100 flex items-center gap-2">
            <DollarSign size={20} className="text-emerald-400" />
            <span>Financeiro</span>
          </h1>
        </div>

        {/* Alternador de Abas */}
        <SlidingTabs value={activeTab} className="bg-[#18181b] border border-[#27272a] p-1 rounded-xl flex items-center gap-1 self-start sm:self-auto" indicatorClassName="bg-[#27272a] rounded-lg shadow-sm">
          <button
            type="button"
            data-tab="mensalidades"
            onClick={() => setActiveTab('mensalidades')}
            className={`min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'mensalidades'
                ? 'text-zinc-100'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Mensalidades (Hospedagem)
          </button>
          <button
            type="button"
            data-tab="implantacao"
            onClick={() => setActiveTab('implantacao')}
            className={`min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'implantacao'
                ? 'text-zinc-100'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Implantações
          </button>
        </SlidingTabs>
      </header>

      {/* KPI Cards Row */}
      <div className="p-4 sm:p-8 pb-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4 shrink-0">
        {activeTab === 'mensalidades' ? (
          <>
            <div className="bg-[#121215] border border-[#27272a] rounded-2xl p-4">
              <div className="text-[11px] text-zinc-400 font-medium flex items-center justify-between">
                <span>MRR ativo</span>
              </div>
              <div className="text-lg font-semibold font-mono text-zinc-100 mt-1">
                R$ {totalMRR.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </div>
            </div>

            <div className="bg-[#121215] border border-emerald-500/30 rounded-2xl p-4">
              <div className="text-[11px] text-emerald-400 font-semibold flex items-center justify-between">
                <span>Recebido este mês</span>
              </div>
              <div className="text-lg font-semibold font-mono text-emerald-400 mt-1">
                R$ {mrrRecebido.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </div>
            </div>

            <div className="bg-[#121215] border border-amber-500/30 rounded-2xl p-4">
              <div className="text-[11px] text-amber-400 font-medium flex items-center justify-between">
                <span>A receber</span>
              </div>
              <div className="text-3xl font-bold font-mono text-amber-300 mt-1">
                R$ {mrrPendente.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </div>
            </div>

            <div className="bg-[#121215] border border-[#27272a] rounded-2xl p-4">
              <div className="text-[11px] text-zinc-400 font-medium">Assinaturas ativas</div>
              <div className="text-lg font-semibold font-mono text-zinc-100 mt-1">
                {invoices.length} clientes
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="bg-[#121215] border border-[#27272a] rounded-2xl p-4">
              <div className="text-[11px] text-zinc-400 font-medium">Total de implantações</div>
              <div className="text-lg font-semibold font-mono text-zinc-100 mt-1">
                R$ {totalImplantacao.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </div>
            </div>

            <div className="bg-[#121215] border border-emerald-500/30 rounded-2xl p-4">
              <div className="text-[11px] text-emerald-400 font-semibold">Recebido</div>
              <div className="text-lg font-semibold font-mono text-emerald-400 mt-1">
                R$ {implantacaoRecebida.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </div>
            </div>

            <div className="bg-[#121215] border border-amber-500/30 rounded-2xl p-4">
              <div className="text-[11px] text-amber-400 font-medium">A receber</div>
              <div className="text-3xl font-bold font-mono text-amber-300 mt-1">
                R$ {implantacaoPendente.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </div>
            </div>

            <div className="bg-[#121215] border border-[#27272a] rounded-2xl p-4">
              <div className="text-[11px] text-zinc-400 font-medium">Parcelas</div>
              <div className="text-lg font-semibold font-mono text-zinc-100 mt-1">
                {installments.length} parcelas
              </div>
            </div>
          </>
        )}
      </div>

      {/* Tabela de Lançamentos */}
      <div className="flex-1 px-4 sm:px-8 py-4">
        <div className="bg-[#121215] border border-[#27272a] rounded-2xl overflow-x-auto shadow-xl">
          {activeTab === 'mensalidades' ? (
            invoices.length === 0 ? (
              <div className="p-10 sm:p-12 text-center text-zinc-400 text-xs space-y-2">
                <p className="font-semibold text-zinc-200 text-sm">Nenhuma mensalidade</p>
                <p className="max-w-md mx-auto text-zinc-400">
                  As mensalidades aparecem quando um projeto vai para a etapa No ar / Entregue.
                </p>
              </div>
            ) : (
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-[#16161b] text-zinc-300 font-semibold text-[11px] border-b border-[#27272a]">
                  <tr>
                    <th className="py-3 px-4">Cliente</th>
                    <th className="py-3 px-4">Competência</th>
                    <th className="py-3 px-4">Vencimento</th>
                    <th className="py-3 px-4 text-right">Valor</th>
                    <th className="py-3 px-4 text-center">Status</th>
                    <th className="py-3 px-4 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1e1e24] text-zinc-300">
                  {invoices.map((inv) => {
                    const isLate = !inv.pago && inv.vencimento < todayStr;
                    return (
                      <tr key={inv.id} className="hover:bg-[#18181d] transition-colors">
                        <td className="py-3 px-4 font-semibold text-zinc-100">
                          {inv.cliente_nome}
                        </td>
                        <td className="py-3 px-4 font-mono text-zinc-400">
                          {inv.competencia}
                        </td>
                        <td className="py-3 px-4 font-mono">
                          <span className={isLate ? 'text-rose-400 font-bold' : 'text-zinc-300'}>
                            {inv.vencimento.split('-').reverse().join('/')}
                          </span>
                          {isLate && (
                            <span className="ml-2 text-[10px] bg-rose-500/15 text-rose-400 px-1.5 py-0.5 rounded font-semibold font-sans">
                              Atrasado
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-zinc-100">
                          R$ {inv.valor.toFixed(2)}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <button
                            type="button"
                            onClick={() => handleToggleInvoiceWithUndo(inv)}
                            title={inv.pago ? 'Reabrir mensalidade' : 'Marcar como paga'}
                            className={`min-h-[32px] px-3 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                              inv.pago
                                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                : 'bg-zinc-800 text-zinc-300 hover:text-zinc-100 border border-zinc-700'
                            }`}
                          >
                            {inv.pago ? 'Pago' : 'Pendente'}
                          </button>
                        </td>
                        <td className="py-3 px-4 text-right">
                          {!inv.pago && (
                            <button
                              type="button"
                              onClick={() => onSendCobrançaWhatsApp(inv)}
                              className="min-h-[34px] text-emerald-400 hover:text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                            >
                              <Send size={12} />
                              <span>Cobrar Pix</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          ) : (
            installments.length === 0 ? (
              <div className="p-10 sm:p-12 text-center text-zinc-400 text-xs space-y-2">
                <p className="font-semibold text-zinc-200 text-sm">Nenhuma parcela</p>
                <p className="max-w-md mx-auto text-zinc-400">
                  As parcelas de entrada e entrega aparecem quando você fecha uma venda.
                </p>
              </div>
            ) : (
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-[#16161b] text-zinc-300 font-semibold text-[11px] border-b border-[#27272a]">
                  <tr>
                    <th className="py-3 px-4">Cliente</th>
                    <th className="py-3 px-4">Parcela</th>
                    <th className="py-3 px-4">Vencimento</th>
                    <th className="py-3 px-4 text-right">Valor</th>
                    <th className="py-3 px-4 text-center">Situação</th>
                    <th className="py-3 px-4 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1e1e24] text-zinc-300">
                  {installments.map((inst) => (
                    <tr key={inst.id} className="hover:bg-[#18181d] transition-colors">
                      <td className="py-3 px-4 font-semibold text-zinc-100">
                        {inst.cliente_nome}
                      </td>
                      <td className="py-3 px-4 text-zinc-300 font-medium">
                        {inst.descricao}
                      </td>
                      <td className="py-3 px-4 font-mono text-zinc-300">
                        {inst.vencimento.split('-').reverse().join('/')}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-emerald-400">
                        R$ {inst.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <button
                          type="button"
                          onClick={() => handleToggleInstallmentWithUndo(inst)}
                          title={inst.pago ? 'Reabrir parcela' : 'Marcar como recebida'}
                          className={`min-h-[32px] px-3 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                            inst.pago
                              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                              : 'bg-zinc-800 text-zinc-300 hover:text-zinc-100 border border-zinc-700'
                          }`}
                        >
                          {inst.pago ? 'Recebido' : 'Pendente'}
                        </button>
                      </td>
                      <td className="py-3 px-4 text-right">
                        {!inst.pago && onSendCobrancaInstallment && (
                          <button
                            type="button"
                            onClick={() => onSendCobrancaInstallment(inst)}
                            className="min-h-[34px] text-emerald-400 hover:text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <Send size={12} />
                            <span>Cobrar Pix</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          )}
        </div>
      </div>

      {/* Toast com botão Desfazer (Feature #5) */}
      <AnimatePresence>
      {undoToast && (
        <motion.div
          key={undoToast.id}
          {...toastMotion}
          className="fixed bottom-5 right-5 z-50 bg-[#18181b] border border-emerald-500/40 text-zinc-100 px-4 py-3 rounded-xl shadow-2xl flex items-center gap-3 text-xs"
        >
          <CheckCircle2 size={15} className="text-emerald-400 shrink-0" />
          <span>{undoToast.label}</span>
          <button
            type="button"
            onClick={() => {
              if (undoToast.type === 'invoice') onToggleInvoice(undoToast.id);
              else onToggleInstallment(undoToast.id);
              setUndoToast(null);
            }}
            className="min-h-[30px] px-2.5 py-1 rounded-lg bg-[#27272a] hover:bg-zinc-700 text-emerald-300 font-semibold flex items-center gap-1 transition-colors cursor-pointer"
          >
            <RotateCcw size={12} />
            <span>Desfazer</span>
          </button>
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
};
