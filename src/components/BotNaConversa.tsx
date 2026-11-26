import React, { useCallback, useEffect, useState } from 'react';
import { Bot, Loader2, Pause, Play, RefreshCw, VolumeX } from 'lucide-react';

// Estado do bot do WhatsApp na conversa com o lead (vem do n8n pelo /api/bot/*)
interface EstadoBot {
  ok: boolean;
  conversa?: boolean;
  status?: string;
  retomar_em?: string | null;
  pausado?: boolean;
  ate?: string | null;
  motivo?: string;
  whatsapp_pausado?: boolean;
  cliente_em?: string | null;
  bot_em?: string | null;
  error?: string;
  erro?: string;
}

const MOTIVOS: Record<string, string> = {
  dono: 'você falou pelo celular',
  chamou_dono: 'a IA chamou você',
  pessoal: 'conversa pessoal',
  pagamento: 'pagamento confirmado',
  cliente: 'virou cliente',
  silenciado: 'silenciado pelo Telegram',
  crm: 'pausado pelo CRM',
};

const fuso = 'America/Sao_Paulo';
const diaBR = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: fuso });

function quandoTermina(iso: string): string {
  const fim = new Date(iso);
  if (isNaN(fim.getTime())) return '';
  const hora = fim.toLocaleTimeString('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit' });
  const hoje = new Date();
  const amanha = new Date(hoje.getTime() + 86400000);
  if (diaBR(fim) === diaBR(hoje)) return `hoje às ${hora}`;
  if (diaBR(fim) === diaBR(amanha)) return `amanhã às ${hora}`;
  const dia = fim.toLocaleDateString('pt-BR', { timeZone: fuso, day: '2-digit', month: '2-digit', year: fim.getFullYear() !== hoje.getFullYear() ? 'numeric' : undefined });
  return `${dia} às ${hora}`;
}

function dataCurta(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split('-');
  return a && m && d ? `${d}/${m}/${a}` : iso;
}

interface Props {
  telefone?: string;
  className?: string;
}

export const BotNaConversa: React.FC<Props> = ({ telefone, className = '' }) => {
  const digitos = String(telefone || '').replace(/\D/g, '');
  const [estado, setEstado] = useState<EstadoBot | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [acao, setAcao] = useState<string | null>(null);
  const [falha, setFalha] = useState('');

  const consultar = useCallback(async () => {
    if (digitos.length < 8) return;
    setCarregando(true);
    setFalha('');
    try {
      const res = await fetch(`/api/bot/estado?telefone=${encodeURIComponent(digitos)}`);
      const json = (await res.json()) as EstadoBot;
      if (!json.ok) throw new Error(json.error || json.erro || 'Falha ao consultar o bot');
      setEstado(json);
    } catch (e) {
      setEstado(null);
      setFalha(e instanceof Error ? e.message : 'Falha ao consultar o bot');
    } finally {
      setCarregando(false);
    }
  }, [digitos]);

  useEffect(() => {
    setEstado(null);
    consultar();
  }, [consultar]);

  const executar = async (rota: 'pausar' | 'retomar', horas?: number) => {
    setAcao(rota + (horas ?? ''));
    setFalha('');
    try {
      const res = await fetch(`/api/bot/${rota}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ telefone: digitos, horas })
      });
      const json = (await res.json()) as EstadoBot;
      if (!json.ok) throw new Error(json.error || json.erro || 'Não deu certo');
      setEstado(json);
    } catch (e) {
      setFalha(e instanceof Error ? e.message : 'Não deu certo');
    } finally {
      setAcao(null);
    }
  };

  if (digitos.length < 8) return null;

  let titulo = 'Consultando o bot…';
  let detalhe = '';
  let tom = 'text-zinc-300';
  if (estado && estado.conversa === false) {
    titulo = 'O bot ainda não conversou com esse número';
    tom = 'text-zinc-400';
  } else if (estado?.pausado) {
    titulo = estado.ate ? `Bot pausado até ${quandoTermina(estado.ate)}` : 'Bot pausado até você retomar';
    detalhe = MOTIVOS[estado.motivo || ''] || '';
    tom = 'text-amber-400';
  } else if (estado) {
    titulo = 'Bot atendendo';
    tom = 'text-emerald-400';
    if (estado.status === 'retomar' && estado.retomar_em) detalhe = `combinou retomar em ${dataCurta(estado.retomar_em)}, sem follow-up até lá`;
    else if (estado.status === 'encerrado') detalhe = 'conversa encerrada, sem follow-up (responde se a pessoa escrever)';
    else if (estado.status === 'com_dono') detalhe = 'conversa marcada como sua';
  } else if (falha) {
    titulo = 'Não consegui ver o bot agora';
    tom = 'text-rose-400';
  }

  const botao = 'min-h-[32px] px-2.5 py-1 rounded-lg bg-[#18181b] hover:bg-[#222227] border border-[#27272a] hover:border-zinc-600 text-zinc-200 text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
  const ocupado = carregando || !!acao;

  return (
    <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${className}`}>
      <div className="flex items-start gap-2 min-w-0">
        <Bot size={15} className={`${tom} shrink-0 mt-0.5`} aria-hidden="true" />
        <div className="min-w-0">
          <div className={`text-xs font-semibold ${tom}`} aria-live="polite">
            {carregando && !estado ? 'Consultando o bot…' : titulo}
          </div>
          {(detalhe || falha || estado?.whatsapp_pausado) && (
            <div className="text-[11px] text-zinc-400 mt-0.5 space-y-0.5">
              {detalhe && <div>{detalhe}</div>}
              {estado?.whatsapp_pausado && <div className="text-amber-400">Os envios do WhatsApp estão pausados no geral (/liberar no Telegram)</div>}
              {falha && estado && <div className="text-rose-400">{falha}</div>}
              {falha && !estado && <div>{falha}</div>}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        {estado?.conversa && estado.pausado && (
          <button type="button" className={botao} disabled={ocupado} onClick={() => executar('retomar')} title="O bot volta a responder essa conversa">
            {acao === 'retomar' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} className="text-emerald-400" />}
            <span>Retomar bot</span>
          </button>
        )}
        {estado?.conversa && !estado.pausado && (
          <>
            <button type="button" className={botao} disabled={ocupado} onClick={() => executar('pausar', 2)} title="O bot fica calado nessa conversa por 2 horas">
              {acao === 'pausar2' ? <Loader2 size={13} className="animate-spin" /> : <Pause size={13} className="text-amber-400" />}
              <span>Pausar 2h</span>
            </button>
            <button type="button" className={botao} disabled={ocupado} onClick={() => executar('pausar', 0)} title="O bot fica calado nessa conversa até você retomar">
              {acao === 'pausar0' ? <Loader2 size={13} className="animate-spin" /> : <VolumeX size={13} className="text-zinc-400" />}
              <span>Silenciar</span>
            </button>
          </>
        )}
        <button type="button" className={botao} disabled={ocupado} onClick={consultar} aria-label="Atualizar estado do bot" title="Atualizar">
          <RefreshCw size={13} className={carregando ? 'animate-spin' : ''} />
        </button>
      </div>
    </div>
  );
};
