import React, { useMemo } from 'react';
import type { ClientLead } from '../../types/crm';
import { grupoNicho, cidadeCurta } from '../../utils/nichoGrupo';
import { temperaturaDoLead } from '../../utils/temperatura';

// ---------- Regras das métricas ----------

// Abordado = já saiu de "a abordar"/triagem, ou o bot registrou o modelo enviado
const foiAbordado = (l: ClientLead): boolean =>
  !!l.tipo_enviado || !['abordar', 'minerado', ''].includes(l.status_id || '');

// Respondeu = tem mensagem do contato, ou o status mostra que houve conversa.
// "recusou_outro" sem mensagem costuma ser número sem WhatsApp: não conta como resposta.
const respondeu = (l: ClientLead): boolean => {
  if (l.ultima_mensagem) return true;
  return !['abordar', 'minerado', 'abordado', 'sem_resp_abordagem', 'recusou_outro', ''].includes(l.status_id || '');
};

// Chegou a quente ou fechou. Encerrados depois de prévia/proposta ou que recusaram pelo preço
// também chegaram a quente (pediram valor / receberam prévia ou proposta) antes de esfriar.
const QUENTE_DEPOIS_PERDIDO = new Set(['sem_resp_previa', 'sem_resp_proposta', 'recusou_preco']);
const chegouQuente = (l: ClientLead): boolean =>
  l.status_id === 'fechado' || l.fase === 'projeto' || l.fase === 'carteira'
  || temperaturaDoLead(l) === 'quente' || QUENTE_DEPOIS_PERDIDO.has(l.status_id);

interface Linha {
  chave: string;
  rotulo: string;
  abordados: number;
  responderam: number;
  quentes: number;
}

const somar = (linha: Linha, l: ClientLead) => {
  linha.abordados += 1;
  if (respondeu(l)) linha.responderam += 1;
  if (chegouQuente(l)) linha.quentes += 1;
};

const pct = (parte: number, total: number) => (total > 0 ? Math.round((parte / total) * 100) : 0);

// ---------- Modelos de abordagem ----------

const MODELOS: { chave: string; rotulo: string }[] = [
  { chave: '1', rotulo: 'Modelo 1' },
  { chave: '2', rotulo: 'Modelo 2' },
  { chave: '3', rotulo: 'Modelo 3' },
  { chave: '4', rotulo: 'Modelo 4' },
  { chave: '5', rotulo: 'Modelo 5 (pergunta)' },
  { chave: '6', rotulo: 'Modelo 6 (pergunta)' },
  { chave: 'pronta', rotulo: 'Mensagem pronta' },
];

const modeloDoLead = (tipo?: string): string => {
  const t = String(tipo || '').trim().toLowerCase();
  if (!t) return '';
  if (t.includes('pronta')) return 'pronta';
  const n = t.match(/\d+/)?.[0];
  return n && MODELOS.some(m => m.chave === n) ? n : 'outro';
};

// ---------- Tabela de métricas (modelo e nicho) ----------

const TabelaMetricas: React.FC<{ titulo: string; descricao: string; colunaRotulo: string; linhas: Linha[]; vazio: string }> = ({
  titulo, descricao, colunaRotulo, linhas, vazio,
}) => (
  <div className="bg-[#121215] border border-[#27272a] rounded-2xl p-4 sm:p-6">
    <h3 className="text-sm font-bold text-zinc-100">{titulo}</h3>
    <p className="text-[11px] text-zinc-400 mt-1 mb-4">{descricao}</p>
    {linhas.length === 0 ? (
      <div className="text-xs text-zinc-500 py-6 text-center">{vazio}</div>
    ) : (
      <div className="overflow-x-auto -mx-1">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-[11px] text-zinc-400 border-b border-[#27272a]">
              <th className="text-left font-medium py-2 px-1">{colunaRotulo}</th>
              <th className="text-right font-medium py-2 px-2">Abordados</th>
              <th className="text-right font-medium py-2 px-2">Responderam</th>
              <th className="text-left font-medium py-2 px-2 min-w-[120px]">Taxa</th>
              <th className="text-right font-medium py-2 px-1" title="Chegaram a quente (pediu valor, prévia, proposta, negociação) ou fecharam">Quente/fechado</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map(l => {
              const taxa = pct(l.responderam, l.abordados);
              return (
                <tr key={l.chave} className="border-b border-[#1d1d21] last:border-0">
                  <td className="py-2 px-1 text-zinc-200 font-medium whitespace-nowrap">{l.rotulo}</td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums text-zinc-300">{l.abordados}</td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums text-zinc-300">{l.responderam}</td>
                  <td className="py-2 px-2">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 flex-1 bg-zinc-800 rounded-full overflow-hidden">
                        <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${taxa}%` }} />
                      </div>
                      <span className="w-9 text-right font-mono tabular-nums text-zinc-200">{taxa}%</span>
                    </div>
                  </td>
                  <td className="py-2 px-1 text-right font-mono tabular-nums text-zinc-300">
                    {l.quentes}
                    {l.abordados > 0 && <span className="text-zinc-500"> ({pct(l.quentes, l.abordados)}%)</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    )}
  </div>
);

// ---------- Matriz nicho × cidade ----------

const MAX_CIDADES = 7;
const MAX_NICHOS = 10;
const MIN_ABORDADOS = 5; // abaixo disso a taxa ainda não diz muito

interface Celula { total: number; abordados: number; responderam: number }

const corCelula = (c: Celula | undefined): string => {
  if (!c || c.total === 0) return 'bg-[#0e0e11] text-zinc-600';
  if (c.abordados < MIN_ABORDADOS) return 'bg-[#18181b] text-zinc-500';
  const taxa = pct(c.responderam, c.abordados);
  if (taxa >= 30) return 'bg-emerald-500/25 text-emerald-200';
  if (taxa >= 15) return 'bg-emerald-500/15 text-emerald-300';
  return 'bg-emerald-500/5 text-zinc-300';
};

const MatrizNichoCidade: React.FC<{ leads: ClientLead[] }> = ({ leads }) => {
  const dados = useMemo(() => {
    const base = leads;

    const contaCidade = new Map<string, number>();
    const contaNicho = new Map<string, number>();
    base.forEach(l => {
      const c = cidadeCurta(l);
      if (c) contaCidade.set(c, (contaCidade.get(c) || 0) + 1);
      const n = grupoNicho(l.nicho);
      contaNicho.set(n, (contaNicho.get(n) || 0) + 1);
    });
    const cidades = [...contaCidade.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_CIDADES).map(([c]) => c);
    const nichosTop = [...contaNicho.entries()].filter(([n]) => n !== 'Outros').sort((a, b) => b[1] - a[1]);
    const nichos = nichosTop.slice(0, MAX_NICHOS).map(([n]) => n);
    const temOutrosNichos = nichosTop.length > MAX_NICHOS || contaNicho.has('Outros');
    const linhas = temOutrosNichos ? [...nichos, 'Outros'] : nichos;
    const colunas = [...cidades, 'Outras'];

    const grade = new Map<string, Celula>();
    base.forEach(l => {
      const cid = cidadeCurta(l);
      const col = cidades.includes(cid) ? cid : 'Outras';
      const n = grupoNicho(l.nicho);
      const lin = nichos.includes(n) ? n : 'Outros';
      const k = `${lin}|${col}`;
      const cel = grade.get(k) || { total: 0, abordados: 0, responderam: 0 };
      cel.total += 1;
      if (foiAbordado(l)) {
        cel.abordados += 1;
        if (respondeu(l)) cel.responderam += 1;
      }
      grade.set(k, cel);
    });
    return { linhas, colunas, grade };
  }, [leads]);

  return (
    <div className="bg-[#121215] border border-[#27272a] rounded-2xl p-4 sm:p-6">
      <h3 className="text-sm font-bold text-zinc-100">Matriz nicho × cidade (método 5x5)</h3>
      <p className="text-[11px] text-zinc-400 mt-1 mb-4">
        Onde já foi testado e onde ainda falta explorar. Cada célula: leads na base, abordados e taxa de resposta.
      </p>

      {dados.linhas.length === 0 ? (
        <div className="text-xs text-zinc-500 py-6 text-center">Sem leads para montar a matriz.</div>
      ) : (
        <div className="overflow-x-auto -mx-1">
          <table className="text-[11px] border-separate border-spacing-1">
            <thead>
              <tr>
                <th className="sticky left-0 bg-[#121215] text-left font-medium text-zinc-400 px-1 py-1">Nicho \ Cidade</th>
                {dados.colunas.map(c => (
                  <th key={c} className="font-medium text-zinc-300 px-1 py-1 min-w-[88px] text-center whitespace-nowrap">{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {dados.linhas.map(n => (
                <tr key={n}>
                  <th className="sticky left-0 bg-[#121215] text-left font-medium text-zinc-200 px-1 py-1 whitespace-nowrap">{n}</th>
                  {dados.colunas.map(c => {
                    const cel = dados.grade.get(`${n}|${c}`);
                    const taxa = cel ? pct(cel.responderam, cel.abordados) : 0;
                    return (
                      <td
                        key={c}
                        className={`rounded-md px-2 py-1.5 text-center align-middle ${corCelula(cel)}`}
                        title={cel
                          ? `${n} em ${c}: ${cel.total} leads, ${cel.abordados} abordados, ${cel.responderam} responderam`
                          : `${n} em ${c}: nenhum lead ainda`}
                      >
                        {cel && cel.total > 0 ? (
                          <>
                            <div className="font-mono tabular-nums font-semibold">{cel.total}</div>
                            <div className="font-mono tabular-nums text-[10px] opacity-80">
                              {cel.abordados} ab. · {cel.abordados > 0 ? `${taxa}%` : '–'}
                            </div>
                          </>
                        ) : (
                          <span aria-label="vazio">–</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-zinc-400">
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-[#0e0e11] border border-[#27272a]" />Sem leads</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-[#18181b] border border-[#27272a]" />Ainda não explorado (&lt; {MIN_ABORDADOS} abordados)</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-emerald-500/5 border border-[#27272a]" />Resposta abaixo de 15%</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-emerald-500/15" />15% a 29%</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-emerald-500/25" />30% ou mais</span>
        <span className="text-zinc-500">Formato: total · abordados (ab.) · taxa de resposta</span>
      </div>
    </div>
  );
};

// ---------- Bloco completo ----------

export const RelatoriosProspeccao: React.FC<{ leads: ClientLead[] }> = ({ leads }) => {
  const porModelo = useMemo(() => {
    const mapa = new Map<string, Linha>();
    leads.forEach(l => {
      const m = modeloDoLead(l.tipo_enviado);
      if (!m) return;
      const rotulo = MODELOS.find(x => x.chave === m)?.rotulo || 'Outro modelo';
      const linha = mapa.get(m) || { chave: m, rotulo, abordados: 0, responderam: 0, quentes: 0 };
      somar(linha, l);
      mapa.set(m, linha);
    });
    const ordem = [...MODELOS.map(m => m.chave), 'outro'];
    return [...mapa.values()].sort((a, b) => ordem.indexOf(a.chave) - ordem.indexOf(b.chave));
  }, [leads]);

  const porNicho = useMemo(() => {
    const mapa = new Map<string, Linha>();
    leads.forEach(l => {
      if (!foiAbordado(l)) return;
      const n = grupoNicho(l.nicho);
      const linha = mapa.get(n) || { chave: n, rotulo: n, abordados: 0, responderam: 0, quentes: 0 };
      somar(linha, l);
      mapa.set(n, linha);
    });
    return [...mapa.values()].sort((a, b) => b.abordados - a.abordados);
  }, [leads]);

  return (
    <>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <TabelaMetricas
          titulo="Resposta por modelo de abordagem"
          descricao="Leads que o bot abordou, separados pelo modelo de mensagem usado. Modelos 5 e 6 terminam com uma pergunta."
          colunaRotulo="Modelo"
          linhas={porModelo}
          vazio="Ainda não há leads com o modelo registrado. O modelo passa a ser gravado a cada nova abordagem do bot."
        />
        <TabelaMetricas
          titulo="Resposta por nicho"
          descricao="Leads abordados agrupados por nicho (variações como clínica estética e harmonização facial contam como Estética)."
          colunaRotulo="Nicho"
          linhas={porNicho}
          vazio="Nenhum lead abordado ainda."
        />
      </div>
      <MatrizNichoCidade leads={leads} />
    </>
  );
};
