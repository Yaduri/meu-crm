import React, { useEffect, useMemo, useState } from 'react';
import type { ClientLead, ClienteCadastro } from '../../types/crm';
import { Contact, Search, Save, Copy, Check, Loader2, MessageCircle, Building2, User } from 'lucide-react';

interface ClientesViewProps {
  clients: ClientLead[];
  onSaveCadastro: (leadId: string, cadastro: ClienteCadastro) => void;
  onOpenWhatsApp: (client: ClientLead) => void;
}

const soDigitos = (s?: string) => String(s || '').replace(/\D/g, '');
const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const fmtCpf = (v: string) => soDigitos(v).slice(0, 11)
  .replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
const fmtCnpj = (v: string) => soDigitos(v).slice(0, 14)
  .replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
  .replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');
const fmtCep = (v: string) => soDigitos(v).slice(0, 8).replace(/^(\d{5})(\d)/, '$1-$2');
const fmtFone = (v: string) => {
  let d = soDigitos(v);
  if (d.startsWith('55') && d.length > 11) d = d.slice(2);
  d = d.slice(0, 11);
  if (d.length <= 10) return d.replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d{4})(\d)/, '$1-$2');
  return d.replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d{5})(\d)/, '$1-$2');
};

/** Dados iniciais: o que o lead já tem (nome, WhatsApp, CNPJ do minerador) entra como sugestão */
const cadastroInicial = (c: ClientLead): ClienteCadastro => {
  const cad = c.cadastro || {};
  return {
    tipo_pessoa: cad.tipo_pessoa || (c.cnpj ? 'PJ' : 'PF'),
    ...cad,
    nome_completo: cad.nome_completo ?? (c.socio_principal || ''),
    razao_social: cad.razao_social ?? (c.razao_social || ''),
    nome_fantasia: cad.nome_fantasia ?? (c.cnpj ? c.nome : ''),
    cnpj: cad.cnpj ?? (c.cnpj ? fmtCnpj(c.cnpj) : ''),
    whatsapp: cad.whatsapp ?? (c.whatsapp ? fmtFone(c.whatsapp) : ''),
  };
};

/** Texto pronto pra colar em contrato, nota ou mensagem */
const textoCadastro = (c: ClientLead, d: ClienteCadastro) => {
  const linhas: string[] = [];
  const add = (rotulo: string, v?: string) => { if (v && String(v).trim()) linhas.push(`${rotulo}: ${String(v).trim()}`); };
  if (d.tipo_pessoa === 'PJ') {
    add('Razão social', d.razao_social); add('Nome fantasia', d.nome_fantasia); add('CNPJ', d.cnpj);
    add('Inscrição estadual', d.inscricao_estadual); add('Inscrição municipal', d.inscricao_municipal);
    add('Responsável', d.nome_completo); add('CPF do responsável', d.cpf);
  } else {
    add('Nome', d.nome_completo || c.nome); add('CPF', d.cpf); add('RG', d.rg);
    if (d.data_nascimento) add('Nascimento', d.data_nascimento.split('-').reverse().join('/'));
  }
  const end = [d.logradouro && `${d.logradouro}${d.numero ? ', ' + d.numero : ''}`, d.complemento, d.bairro,
    d.cidade && `${d.cidade}${d.uf ? '/' + d.uf : ''}`, d.cep && `CEP ${d.cep}`].filter(Boolean).join(' – ');
  add('Endereço', end);
  add('WhatsApp', d.whatsapp); add('Telefone', d.telefone); add('E-mail', d.email); add('E-mail financeiro', d.email_financeiro);
  return linhas.join('\n');
};

const UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];

const Campo: React.FC<{ label: string; className?: string; children: React.ReactNode }> = ({ label, className = '', children }) => (
  <label className={`flex flex-col gap-1 min-w-0 ${className}`}>
    <span className="text-[11px] text-zinc-400 font-medium">{label}</span>
    {children}
  </label>
);
const inputCls = 'w-full min-h-[38px] bg-[#0d0d10] border border-[#27272a] rounded-lg px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/20';

export const ClientesView: React.FC<ClientesViewProps> = ({ clients, onSaveCadastro, onOpenWhatsApp }) => {
  const [busca, setBusca] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(clients[0]?.id || null);
  const selected = clients.find(c => c.id === selectedId) || clients[0];
  const [form, setForm] = useState<ClienteCadastro>(() => (selected ? cadastroInicial(selected) : {}));
  const [sujo, setSujo] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [buscandoCnpj, setBuscandoCnpj] = useState(false);
  const [aviso, setAviso] = useState('');

  // Troca de cliente: carrega o cadastro dele
  useEffect(() => {
    if (selected) setForm(cadastroInicial(selected));
    setSujo(false); setAviso('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  const lista = useMemo(() => {
    const q = semAcento(busca.trim());
    const ord = [...clients].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    if (!q) return ord;
    return ord.filter(c => {
      const d = c.cadastro || {};
      return [c.nome, c.nicho, c.cidade, d.razao_social, d.nome_fantasia, d.nome_completo, d.cnpj, d.cpf, c.whatsapp, d.email]
        .some(v => v && semAcento(String(v)).includes(q));
    });
  }, [clients, busca]);

  const set = (campo: keyof ClienteCadastro, valor: string) => { setForm(f => ({ ...f, [campo]: valor })); setSujo(true); };

  const completo = (c: ClientLead) => {
    const d = c.cadastro;
    if (!d) return false;
    const doc = d.tipo_pessoa === 'PJ' ? soDigitos(d.cnpj).length === 14 : soDigitos(d.cpf).length === 11;
    return doc && !!d.logradouro && !!d.cidade && !!(d.email || d.whatsapp);
  };

  const buscarCep = async () => {
    const cep = soDigitos(form.cep);
    if (cep.length !== 8) { setAviso('Digite o CEP com 8 números.'); return; }
    setBuscandoCep(true); setAviso('');
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const j = await r.json();
      if (j.erro) { setAviso('CEP não encontrado.'); return; }
      setForm(f => ({ ...f, logradouro: j.logradouro || f.logradouro, bairro: j.bairro || f.bairro, cidade: j.localidade || f.cidade, uf: j.uf || f.uf, complemento: f.complemento || j.complemento || '' }));
      setSujo(true);
    } catch { setAviso('Não consegui consultar o CEP agora.'); }
    finally { setBuscandoCep(false); }
  };

  const buscarCnpj = async () => {
    const cnpj = soDigitos(form.cnpj);
    if (cnpj.length !== 14) { setAviso('Digite o CNPJ com 14 números.'); return; }
    setBuscandoCnpj(true); setAviso('');
    try {
      const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`);
      if (!r.ok) { setAviso('CNPJ não encontrado na Receita.'); return; }
      const j = await r.json();
      const fone = soDigitos(j.ddd_telefone_1);
      setForm(f => ({
        ...f,
        razao_social: j.razao_social || f.razao_social,
        nome_fantasia: j.nome_fantasia || f.nome_fantasia,
        cep: j.cep ? fmtCep(String(j.cep)) : f.cep,
        logradouro: j.logradouro ? `${j.descricao_tipo_de_logradouro ? j.descricao_tipo_de_logradouro + ' ' : ''}${j.logradouro}` : f.logradouro,
        numero: j.numero || f.numero,
        complemento: j.complemento || f.complemento,
        bairro: j.bairro || f.bairro,
        cidade: j.municipio || f.cidade,
        uf: j.uf || f.uf,
        telefone: f.telefone || (fone ? fmtFone(fone) : ''),
        email: f.email || (j.email ? String(j.email).toLowerCase() : ''),
      }));
      setSujo(true);
      setAviso(j.descricao_situacao_cadastral && j.descricao_situacao_cadastral !== 'ATIVA' ? `Atenção: CNPJ com situação ${j.descricao_situacao_cadastral}.` : '');
    } catch { setAviso('Não consegui consultar o CNPJ agora.'); }
    finally { setBuscandoCnpj(false); }
  };

  const salvar = () => {
    if (!selected) return;
    onSaveCadastro(selected.id, { ...form, atualizado_em: new Date().toISOString() });
    setSujo(false); setAviso('Cadastro salvo.');
    setTimeout(() => setAviso(a => (a === 'Cadastro salvo.' ? '' : a)), 2500);
  };

  const copiar = async () => {
    if (!selected) return;
    try { await navigator.clipboard.writeText(textoCadastro(selected, form)); setCopiado(true); setTimeout(() => setCopiado(false), 1800); }
    catch { setAviso('Não consegui copiar.'); }
  };

  const pj = form.tipo_pessoa === 'PJ';
  const completos = clients.filter(completo).length;

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-[#09090b]">
      <header className="px-4 sm:px-8 py-4 sm:py-5 border-b border-[#27272a] bg-[#0d0d10] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
        <h1 className="text-lg sm:text-xl font-bold text-zinc-100 flex flex-wrap items-center gap-2">
          <Contact size={20} className="text-emerald-400" />
          <span>Clientes</span>
          <span className="text-xs font-normal text-zinc-300 bg-zinc-800/80 px-2 py-0.5 rounded-md border border-zinc-700/50 font-mono">
            {clients.length}
          </span>
        </h1>
        {clients.length > 0 && (
          <div className="text-xs text-zinc-400">
            Cadastro completo: <span className="font-mono text-zinc-200">{completos}/{clients.length}</span>
          </div>
        )}
      </header>

      {clients.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-zinc-400">
          <div className="w-14 h-14 rounded-2xl bg-zinc-800/50 border border-zinc-700/50 flex items-center justify-center mb-3">
            <Contact size={24} />
          </div>
          <h3 className="text-sm font-semibold text-zinc-200">Nenhum cliente ainda</h3>
          <p className="text-xs max-w-md mt-1 leading-relaxed">Quem fecha projeto (venda registrada) aparece aqui para você guardar os dados de cadastro.</p>
        </div>
      ) : (
        <div className="flex-1 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
          {/* Lista */}
          <aside className="lg:w-80 shrink-0 border-b lg:border-b-0 lg:border-r border-[#27272a] flex flex-col lg:overflow-hidden">
            <div className="p-3 border-b border-[#27272a]">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
                <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar nome, CNPJ, CPF..." className={inputCls + ' pl-8'} />
              </div>
            </div>
            <ul className="flex-1 lg:overflow-auto max-h-64 lg:max-h-none overflow-auto">
              {lista.map(c => {
                const ativo = c.id === selected?.id;
                const ok = completo(c);
                return (
                  <li key={c.id}>
                    <button type="button" onClick={() => {
                      if (sujo && !window.confirm('Você tem alterações não salvas. Trocar de cliente mesmo assim?')) return;
                      setSelectedId(c.id);
                    }}
                      className={`w-full text-left px-4 py-3 border-b border-zinc-800/60 transition-colors cursor-pointer ${ativo ? 'bg-[#16161b] border-l-2 border-l-emerald-500' : 'hover:bg-[#121215]'}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-zinc-100 truncate">{c.nome}</span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${ok ? 'bg-emerald-500/10 text-emerald-300' : 'bg-amber-500/10 text-amber-300'}`}>
                          {ok ? 'Completo' : 'Incompleto'}
                        </span>
                      </div>
                      <div className="text-[11px] text-zinc-400 mt-0.5 truncate">
                        {[c.nicho, c.cidade, c.fase === 'carteira' ? 'Carteira' : 'Projeto'].filter(Boolean).join(' · ')}
                      </div>
                    </button>
                  </li>
                );
              })}
              {lista.length === 0 && <li className="p-4 text-xs text-zinc-500">Ninguém encontrado.</li>}
            </ul>
          </aside>

          {/* Formulário */}
          {selected && (
            <section className="flex-1 lg:overflow-auto p-4 sm:p-6">
              <div className="max-w-3xl mx-auto space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-zinc-100">{selected.nome}</h2>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {[selected.nicho, selected.cidade].filter(Boolean).join(' · ')}
                      {form.atualizado_em && ` · atualizado em ${new Date(form.atualizado_em).toLocaleDateString('pt-BR')}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {selected.whatsapp && (
                      <button type="button" onClick={() => onOpenWhatsApp(selected)} className="min-h-[36px] px-3 rounded-lg text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 flex items-center gap-1.5 cursor-pointer">
                        <MessageCircle size={13} /> WhatsApp
                      </button>
                    )}
                    <button type="button" onClick={copiar} className="min-h-[36px] px-3 rounded-lg text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 flex items-center gap-1.5 cursor-pointer" title="Copia todos os dados num texto pronto pra contrato ou nota">
                      {copiado ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />} {copiado ? 'Copiado' : 'Copiar dados'}
                    </button>
                    <button type="button" onClick={salvar} disabled={!sujo} className="min-h-[36px] px-3 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white flex items-center gap-1.5 cursor-pointer">
                      <Save size={13} /> Salvar
                    </button>
                  </div>
                </div>

                {aviso && <div className="text-xs px-3 py-2 rounded-lg bg-zinc-800/70 border border-zinc-700/50 text-zinc-200">{aviso}</div>}

                {/* Tipo */}
                <div className="inline-flex p-1 rounded-lg bg-[#121215] border border-[#27272a]">
                  {([['PF', 'Pessoa física', User], ['PJ', 'Empresa (CNPJ)', Building2]] as const).map(([v, rot, Icon]) => (
                    <button key={v} type="button" onClick={() => set('tipo_pessoa', v)}
                      className={`px-3 py-1.5 rounded-md text-xs flex items-center gap-1.5 cursor-pointer ${form.tipo_pessoa === v ? 'bg-emerald-600 text-white' : 'text-zinc-300 hover:text-white'}`}>
                      <Icon size={13} /> {rot}
                    </button>
                  ))}
                </div>

                {pj && (
                  <fieldset className="space-y-3">
                    <legend className="text-xs font-semibold text-zinc-300 mb-2">Empresa</legend>
                    <div className="grid grid-cols-1 sm:grid-cols-6 gap-3">
                      <Campo label="CNPJ" className="sm:col-span-3">
                        <div className="flex gap-2">
                          <input value={form.cnpj || ''} onChange={e => set('cnpj', fmtCnpj(e.target.value))} placeholder="00.000.000/0000-00" className={inputCls} inputMode="numeric" />
                          <button type="button" onClick={buscarCnpj} disabled={buscandoCnpj} className="shrink-0 min-h-[38px] px-3 rounded-lg text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer flex items-center gap-1" title="Preenche razão social e endereço pela Receita">
                            {buscandoCnpj ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />} Buscar
                          </button>
                        </div>
                      </Campo>
                      <Campo label="Razão social" className="sm:col-span-3"><input value={form.razao_social || ''} onChange={e => set('razao_social', e.target.value)} className={inputCls} /></Campo>
                      <Campo label="Nome fantasia" className="sm:col-span-2"><input value={form.nome_fantasia || ''} onChange={e => set('nome_fantasia', e.target.value)} className={inputCls} /></Campo>
                      <Campo label="Inscrição estadual" className="sm:col-span-2"><input value={form.inscricao_estadual || ''} onChange={e => set('inscricao_estadual', e.target.value)} placeholder="Isento, se não tiver" className={inputCls} /></Campo>
                      <Campo label="Inscrição municipal" className="sm:col-span-2"><input value={form.inscricao_municipal || ''} onChange={e => set('inscricao_municipal', e.target.value)} className={inputCls} /></Campo>
                    </div>
                  </fieldset>
                )}

                <fieldset className="space-y-3">
                  <legend className="text-xs font-semibold text-zinc-300 mb-2">{pj ? 'Responsável' : 'Pessoa'}</legend>
                  <div className="grid grid-cols-1 sm:grid-cols-6 gap-3">
                    <Campo label="Nome completo" className="sm:col-span-4"><input value={form.nome_completo || ''} onChange={e => set('nome_completo', e.target.value)} className={inputCls} /></Campo>
                    <Campo label="CPF" className="sm:col-span-2"><input value={form.cpf || ''} onChange={e => set('cpf', fmtCpf(e.target.value))} placeholder="000.000.000-00" className={inputCls} inputMode="numeric" /></Campo>
                    {!pj && <>
                      <Campo label="RG" className="sm:col-span-3"><input value={form.rg || ''} onChange={e => set('rg', e.target.value)} className={inputCls} /></Campo>
                      <Campo label="Data de nascimento" className="sm:col-span-3"><input type="date" value={form.data_nascimento || ''} onChange={e => set('data_nascimento', e.target.value)} className={inputCls} /></Campo>
                    </>}
                  </div>
                </fieldset>

                <fieldset className="space-y-3">
                  <legend className="text-xs font-semibold text-zinc-300 mb-2">Contato</legend>
                  <div className="grid grid-cols-1 sm:grid-cols-6 gap-3">
                    <Campo label="WhatsApp" className="sm:col-span-3"><input value={form.whatsapp || ''} onChange={e => set('whatsapp', fmtFone(e.target.value))} placeholder="(11) 99999-9999" className={inputCls} inputMode="tel" /></Campo>
                    <Campo label="Telefone" className="sm:col-span-3"><input value={form.telefone || ''} onChange={e => set('telefone', fmtFone(e.target.value))} className={inputCls} inputMode="tel" /></Campo>
                    <Campo label="E-mail" className="sm:col-span-3"><input type="email" value={form.email || ''} onChange={e => set('email', e.target.value.trim())} className={inputCls} /></Campo>
                    <Campo label="E-mail financeiro (nota/boleto)" className="sm:col-span-3"><input type="email" value={form.email_financeiro || ''} onChange={e => set('email_financeiro', e.target.value.trim())} placeholder="Se for outro" className={inputCls} /></Campo>
                  </div>
                </fieldset>

                <fieldset className="space-y-3">
                  <legend className="text-xs font-semibold text-zinc-300 mb-2">Endereço</legend>
                  <div className="grid grid-cols-1 sm:grid-cols-6 gap-3">
                    <Campo label="CEP" className="sm:col-span-2">
                      <div className="flex gap-2">
                        <input value={form.cep || ''} onChange={e => set('cep', fmtCep(e.target.value))} onBlur={() => { if (soDigitos(form.cep).length === 8 && !form.logradouro) buscarCep(); }} placeholder="00000-000" className={inputCls} inputMode="numeric" />
                        <button type="button" onClick={buscarCep} disabled={buscandoCep} className="shrink-0 min-h-[38px] px-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer" title="Preenche o endereço pelo CEP">
                          {buscandoCep ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
                        </button>
                      </div>
                    </Campo>
                    <Campo label="Rua / Avenida" className="sm:col-span-3"><input value={form.logradouro || ''} onChange={e => set('logradouro', e.target.value)} className={inputCls} /></Campo>
                    <Campo label="Número" className="sm:col-span-1"><input value={form.numero || ''} onChange={e => set('numero', e.target.value)} className={inputCls} /></Campo>
                    <Campo label="Complemento" className="sm:col-span-2"><input value={form.complemento || ''} onChange={e => set('complemento', e.target.value)} className={inputCls} /></Campo>
                    <Campo label="Bairro" className="sm:col-span-2"><input value={form.bairro || ''} onChange={e => set('bairro', e.target.value)} className={inputCls} /></Campo>
                    <Campo label="Cidade" className="sm:col-span-1"><input value={form.cidade || ''} onChange={e => set('cidade', e.target.value)} className={inputCls} /></Campo>
                    <Campo label="UF" className="sm:col-span-1">
                      <select value={form.uf || ''} onChange={e => set('uf', e.target.value)} className={inputCls}>
                        <option value="">—</option>
                        {UFS.map(u => <option key={u} value={u}>{u}</option>)}
                      </select>
                    </Campo>
                  </div>
                </fieldset>

                <Campo label="Observações">
                  <textarea value={form.observacoes || ''} onChange={e => set('observacoes', e.target.value)} rows={3} placeholder="Ex.: prefere boleto, falar com a secretária..." className={inputCls + ' resize-y'} />
                </Campo>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
