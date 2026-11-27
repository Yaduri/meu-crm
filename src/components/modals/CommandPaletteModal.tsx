import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { backdropMotion, panelMotion } from '../ui/motionPresets';
import type { ClientLead, Project } from '../../types/crm';
import { 
  Search, 
  User, 
  FolderKanban, 
  Plus, 
  Calendar, 
  DollarSign, 
  Wallet
} from 'lucide-react';

interface CommandPaletteModalProps {
  isOpen: boolean;
  onClose: () => void;
  leads: ClientLead[];
  projects: Project[];
  onSelectLead: (lead: ClientLead) => void;
  onSelectProject: (project: Project) => void;
  onNavigateView: (view: string) => void;
  onNewLead: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  isOpen,
  onClose,
  leads,
  projects,
  onSelectLead,
  onSelectProject,
  onNavigateView,
  onNewLead
}) => {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const cleanQuery = query.toLowerCase().trim();

  const filteredLeads = cleanQuery
    ? leads.filter(l => 
        l.nome.toLowerCase().includes(cleanQuery) || 
        l.nicho.toLowerCase().includes(cleanQuery) ||
        (l.whatsapp && l.whatsapp.includes(cleanQuery))
      ).slice(0, 5)
    : leads.slice(0, 4);

  const filteredProjects = cleanQuery
    ? projects.filter(p => 
        p.cliente_nome.toLowerCase().includes(cleanQuery) ||
        p.tipo.toLowerCase().includes(cleanQuery)
      ).slice(0, 3)
    : projects.slice(0, 2);

  const navigationActions = [
    { id: 'hoje', label: 'Hoje', icon: Calendar },
    { id: 'prospeccao', label: 'Prospecção', icon: User },
    { id: 'projetos', label: 'Projetos', icon: FolderKanban },
    { id: 'financeiro', label: 'Financeiro', icon: DollarSign },
    { id: 'carteira', label: 'Carteira', icon: Wallet },
  ].filter(a => !cleanQuery || a.label.toLowerCase().includes(cleanQuery));

  return (
    <motion.div
      {...backdropMotion}
      role="dialog"
      aria-modal="true"
      aria-label="Paleta de comandos e busca rápida"
      className="fixed inset-0 z-50 flex items-start justify-center pt-16 sm:pt-24 p-4 bg-black/80 backdrop-blur-xs"
      onClick={onClose}
    >
      <motion.div {...panelMotion} 
        className="bg-[#121215] border border-[#27272a] rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Bar */}
        <div className="p-4 border-b border-[#27272a] flex items-center gap-3 bg-[#16161b]">
          <Search size={18} className="text-zinc-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar por cliente, nicho, WhatsApp ou ação rápida..."
            className="w-full bg-transparent text-sm text-zinc-100 placeholder:text-zinc-400 focus:outline-hidden"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar busca"
            className="text-[10px] bg-zinc-800 hover:bg-zinc-700 text-zinc-300 px-2 py-0.5 rounded border border-zinc-700 font-mono cursor-pointer"
          >
            ESC
          </button>
        </div>

        {/* Results List */}
        <div className="max-h-96 overflow-y-auto p-2 space-y-4 text-xs">
          {/* Ação Rápida: Novo Lead */}
          <div className="px-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onNewLead();
              }}
              className="w-full min-h-[40px] p-2.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 font-semibold flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Plus size={15} />
              <span>Cadastrar novo lead (N)</span>
            </button>
          </div>

          {/* Seção Leads */}
          {filteredLeads.length > 0 && (
            <div>
              <div className="px-3 py-1 text-[11px] font-semibold text-zinc-400">
                Leads
              </div>
              <div className="space-y-1 mt-1">
                {filteredLeads.map((lead) => (
                  <button
                    key={lead.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectLead(lead);
                    }}
                    className="w-full text-left p-2.5 rounded-xl hover:bg-[#18181b] flex items-center justify-between cursor-pointer transition-colors group"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="w-7 h-7 rounded-lg bg-zinc-800 flex items-center justify-center text-zinc-300 font-bold text-[11px]">
                        {lead.nome.slice(0, 2).toUpperCase()}
                      </div>
                      <div>
                        <div className="font-semibold text-zinc-100 group-hover:text-emerald-400 transition-colors">
                          {lead.nome}
                        </div>
                        <div className="text-[11px] text-zinc-400">
                          {lead.nicho} · <span className="font-mono">{lead.whatsapp || 'Sem WhatsApp'}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-[10px] px-2 py-0.5 rounded bg-zinc-800 text-zinc-300">
                        {lead.status_id}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Seção Projetos */}
          {filteredProjects.length > 0 && (
            <div>
              <div className="px-3 py-1 text-[11px] font-semibold text-zinc-400">
                Projetos
              </div>
              <div className="space-y-1 mt-1">
                {filteredProjects.map((project) => (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectProject(project);
                    }}
                    className="w-full text-left p-2.5 rounded-xl hover:bg-[#18181b] flex items-center justify-between cursor-pointer transition-colors group"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="w-7 h-7 rounded-lg bg-sky-500/10 text-sky-400 border border-sky-500/20 flex items-center justify-center font-bold text-[11px]">
                        <FolderKanban size={13} />
                      </div>
                      <div>
                        <div className="font-semibold text-zinc-100 group-hover:text-sky-400 transition-colors">
                          {project.cliente_nome}
                        </div>
                        <div className="text-[11px] text-zinc-400">
                          {project.tipo} · {project.etapa}
                        </div>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Navegação Rápida */}
          {navigationActions.length > 0 && (
            <div>
              <div className="px-3 py-1 text-[11px] font-semibold text-zinc-400">
                Telas
              </div>
              <div className="space-y-1 mt-1">
                {navigationActions.map((action) => {
                  const Icon = action.icon;
                  return (
                    <button
                      key={action.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigateView(action.id);
                      }}
                      className="w-full text-left p-2.5 rounded-xl hover:bg-[#18181b] flex items-center gap-2.5 cursor-pointer transition-colors group text-zinc-300"
                    >
                      <Icon size={14} className="text-zinc-400 group-hover:text-emerald-400 transition-colors" />
                      <span>{action.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
};
