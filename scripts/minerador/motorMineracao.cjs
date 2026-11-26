/**
 * Motor Principal de Mineração e Enriquecimento de Leads
 * Orquestra Busca no Google Maps -> Deduplicação Prévia -> Higienização Telefônica / Fallback via Site ->
 * Auditoria Web -> Consulta CNPJ & Sócios -> Envio para Triagem do CRM
 */

const fs = require('fs');
const path = require('path');
const { validarTelefone } = require('./validadorTelefone.cjs');
const { analisarPresencaDigital } = require('./analisadorPresenca.cjs');
const { buscarCnpjPorNome, consultarCnpj } = require('./validadorCnpj.cjs');
const { extrairGoogleMaps } = require('./googleMapsScraper.cjs');

function normalizarNicho(str) {
  if (!str) return 'Geral';
  const trimmed = str.trim();
  if (!trimmed) return 'Geral';
  const preposicoes = new Set(['de', 'da', 'do', 'das', 'dos', 'em', 'e', 'para', 'com', 'a', 'o']);
  return trimmed
    .split(/\s+/)
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (index > 0 && preposicoes.has(lower)) {
        return lower;
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

function normalizarChaveTexto(str) {
  if (!str) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function extrairTelefoneCanonico(raw) {
  if (!raw) return '';
  let digits = String(raw).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) digits = digits.slice(1);
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    digits = digits.slice(2);
  }
  if (digits.length === 10 && ['6', '7', '8', '9'].includes(digits.charAt(2))) {
    digits = digits.slice(0, 2) + '9' + digits.slice(2);
  }
  return digits;
}

function gerarChaveNomeCidade(nome, cidade) {
  return `${normalizarChaveTexto(nome)}|${normalizarChaveTexto(cidade)}`;
}

/**
 * Carrega cache local de leads já minerados (cache_minerados.json + leads_minerados_*.json)
 */
function carregarCacheMinerados(outputDir) {
  const jaMineradosPhones = new Set();
  const jaMineradosNomes = new Set();
  const registrosCache = [];

  if (!fs.existsSync(outputDir)) {
    return { jaMineradosPhones, jaMineradosNomes, registrosCache };
  }

  const registrarItem = (item) => {
    if (!item || typeof item !== 'object') return;
    const phone = extrairTelefoneCanonico(item.whatsapp || item.telefone);
    if (phone) jaMineradosPhones.add(phone);

    const cidade = item.cidade || '';
    if (item.nome) jaMineradosNomes.add(gerarChaveNomeCidade(item.nome, cidade));
    if (item.nome_maps) jaMineradosNomes.add(gerarChaveNomeCidade(item.nome_maps, cidade));
  };

  const cachePath = path.join(outputDir, 'cache_minerados.json');
  if (fs.existsSync(cachePath)) {
    try {
      const dados = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      if (Array.isArray(dados)) {
        for (const item of dados) {
          registrarItem(item);
          registrosCache.push(item);
        }
      }
    } catch {}
  }

  const arquivos = fs.readdirSync(outputDir)
    .filter(f => f.startsWith('leads_minerados_') && f.endsWith('.json'));

  for (const arq of arquivos) {
    try {
      const dados = JSON.parse(fs.readFileSync(path.join(outputDir, arq), 'utf8'));
      if (Array.isArray(dados)) {
        for (const item of dados) {
          registrarItem(item);
        }
      }
    } catch {}
  }

  return { jaMineradosPhones, jaMineradosNomes, registrosCache };
}

function salvarCacheMinerados(outputDir, novosLeads) {
  if (!novosLeads || novosLeads.length === 0) return;
  const cachePath = path.join(outputDir, 'cache_minerados.json');
  let existentes = [];
  if (fs.existsSync(cachePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      if (Array.isArray(parsed)) existentes = parsed;
    } catch {}
  }

  const vistos = new Set(
    existentes.map(e => `${extrairTelefoneCanonico(e.whatsapp || e.telefone)}|${gerarChaveNomeCidade(e.nome_maps || e.nome, e.cidade)}`)
  );

  for (const l of novosLeads) {
    const entry = {
      nome: l.nome,
      nome_maps: l.nome_maps || l.nome,
      cidade: l.cidade,
      whatsapp: l.whatsapp,
    };
    const chave = `${extrairTelefoneCanonico(entry.whatsapp)}|${gerarChaveNomeCidade(entry.nome_maps, entry.cidade)}`;
    if (!vistos.has(chave)) {
      vistos.add(chave);
      existentes.push(entry);
    }
  }

  fs.writeFileSync(cachePath, JSON.stringify(existentes, null, 2), 'utf8');
}

/**
 * Busca estabelecimentos locais prioritariamente via Google Maps (Headless Chrome)
 */
async function buscarEstabelecimentos(nicho, cidade, limite = 10) {
  try {
    console.log(`🗺️ Buscando estabelecimentos no Google Maps via Chrome...`);
    // Busca com margem para compensar eventuais telefones fixos e leads já minerados
    const locais = await extrairGoogleMaps(nicho, cidade, Math.max(limite * 2, 10));
    if (locais && locais.length > 0) {
      return locais.map(l => ({
        nome: l.nome,
        nicho,
        cidade,
        telefoneBruto: l.telefone,
        websiteBruto: l.website,
        endereco: l.endereco,
        nota: l.nota ?? null,
        avaliacoes: l.avaliacoes ?? null,
        categoriaMaps: l.categoriaMaps || null,
        fonte: 'Google Maps',
      }));
    }
  } catch (err) {
    console.warn(`⚠️ Google Maps direto falhou (${err.message}).`);
  }

  return [];
}

/**
 * Executa o fluxo completo de enriquecimento para um nicho e cidade
 */
async function minerarLeads(params = {}) {
  const {
    nicho = 'Oficinas Mecânicas',
    cidade = 'Jundiaí',
    limite = 3,
    apenasCelular = true,
    consultarCnpjDecisores = true,
    enviarCrm = true,
    forcar = false,
    crmUrl = 'https://meu-crm.yaduri16.workers.dev'
  } = params;

  const outputDir = path.join(__dirname, 'output');
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  const { jaMineradosPhones, jaMineradosNomes } = forcar
    ? { jaMineradosPhones: new Set(), jaMineradosNomes: new Set() }
    : carregarCacheMinerados(outputDir);

  console.log(`\n=======================================================`);
  console.log(`🔍 Iniciando Mineração: [${nicho}] em [${cidade}]`);
  console.log(`🎯 Meta de Leads Celular: ${limite}`);
  if (!forcar) {
    console.log(`🧠 Cache de deduplicação prévia: ${jaMineradosPhones.size} telefones | ${jaMineradosNomes.size} empresas`);
  } else {
    console.log(`⚡ Modo --forcar ativado (ignorando cache local prévio)`);
  }
  console.log(`=======================================================\n`);

  const brutos = await buscarEstabelecimentos(nicho, cidade, limite);
  console.log(`📦 Encontrados ${brutos.length} candidatos brutos para validação e enriquecimento.\n`);

  const leadsValidados = [];
  const descarteStats = { fixo: 0, invalido: 0, duplicado: 0, recuperadosViaSite: 0 };

  for (const bruto of brutos) {
    if (leadsValidados.length >= limite) break;

    const chaveNomeCidade = gerarChaveNomeCidade(bruto.nome, cidade);
    if (!forcar && jaMineradosNomes.has(chaveNomeCidade)) {
      descarteStats.duplicado++;
      console.log(`⏭️ [PULADO: Já minerado anteriormente] ${bruto.nome}`);
      continue;
    }

    // 1. Validação Telefônica inicial (Google Maps)
    let tel = validarTelefone(bruto.telefoneBruto);
    let presenca = null;
    let cnpjData = null;

    if (tel.valido && (!apenasCelular || tel.tipo === 'celular')) {
      const telCanon = extrairTelefoneCanonico(tel.whatsappE164);
      if (!forcar && telCanon && jaMineradosPhones.has(telCanon)) {
        descarteStats.duplicado++;
        console.log(`⏭️ [PULADO: Telefone já minerado ${tel.numeroFormatado}] ${bruto.nome}`);
        continue;
      }

      process.stdout.write(`⏳ Analisando: ${bruto.nome.slice(0, 30).padEnd(30)}... `);
      presenca = await analisarPresencaDigital(bruto.websiteBruto);
    } else {
      // Fallback: se o Maps tem telefone fixo ou vazio, tenta recuperar WhatsApp no site/Linktree/bio antes de descartar
      let recuperado = false;

      if (bruto.websiteBruto) {
        process.stdout.write(`🔎 Buscando WhatsApp no link de ${bruto.nome.slice(0, 26).padEnd(26)}... `);
        presenca = await analisarPresencaDigital(bruto.websiteBruto);

        if (presenca.whatsappNoSite) {
          const telSite = validarTelefone(presenca.whatsappNoSite);
          if (telSite.valido && (!apenasCelular || telSite.tipo === 'celular')) {
            const telCanon = extrairTelefoneCanonico(telSite.whatsappE164);
            if (!forcar && telCanon && jaMineradosPhones.has(telCanon)) {
              descarteStats.duplicado++;
              console.log(`⏭️ [PULADO: Telefone do site já minerado ${telSite.numeroFormatado}]`);
              continue;
            }
            tel = telSite;
            recuperado = true;
            descarteStats.recuperadosViaSite++;
            console.log(`♻️ [RECUPERADO VIA SITE/BIO] Fixo/ausente no Maps, mas WhatsApp ${tel.numeroFormatado} encontrado no link!`);
          }
        }

        // Fallback secundário no CNPJ encontrado no próprio site
        if (!recuperado && consultarCnpjDecisores && presenca.cnpjNoSite) {
          cnpjData = await consultarCnpj(presenca.cnpjNoSite);
          const candidatosCnpj = [cnpjData?.contato?.telefone1, cnpjData?.contato?.telefone2].filter(Boolean);
          for (const foneCnpj of candidatosCnpj) {
            const telCnpj = validarTelefone(foneCnpj);
            if (telCnpj.valido && (!apenasCelular || telCnpj.tipo === 'celular')) {
              const telCanon = extrairTelefoneCanonico(telCnpj.whatsappE164);
              if (!forcar && telCanon && jaMineradosPhones.has(telCanon)) {
                descarteStats.duplicado++;
                console.log(`⏭️ [PULADO: Telefone do CNPJ já minerado ${telCnpj.numeroFormatado}]`);
                recuperado = 'duplicado';
                break;
              }
              tel = telCnpj;
              recuperado = true;
              descarteStats.recuperadosViaSite++;
              console.log(`♻️ [RECUPERADO VIA CNPJ] WhatsApp ${tel.numeroFormatado} encontrado na Receita!`);
              break;
            }
          }
        }

        if (recuperado === 'duplicado') continue;
      }

      if (!recuperado) {
        if (tel.tipo === 'fixo') {
          descarteStats.fixo++;
          console.log(`❌ [DESCARTADO: Fixo ${tel.numeroFormatado || bruto.telefoneBruto}] ${bruto.nome}`);
        } else {
          descarteStats.invalido++;
          if (bruto.websiteBruto) {
            console.log(`❌ [DESCARTADO: Sem celular válido no Maps nem no site] ${bruto.nome}`);
          }
        }
        continue;
      }
    }

    // 3. Enriquecimento de CNPJ e Sócios Decisores (se ainda não consultado no fallback)
    if (consultarCnpjDecisores && !cnpjData) {
      if (presenca.cnpjNoSite) {
        cnpjData = await consultarCnpj(presenca.cnpjNoSite);
      } else {
        cnpjData = await buscarCnpjPorNome(bruto.nome, cidade);
      }
    }

    const leadEnriquecido = {
      id: `minerado_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      nome: cnpjData?.nomeFantasia || bruto.nome,
      nome_maps: bruto.nome,
      nicho: normalizarNicho(nicho),
      cidade,
      endereco: bruto.endereco || null,
      nota_maps: bruto.nota ?? null,
      avaliacoes_maps: bruto.avaliacoes ?? null,
      categoria_maps: bruto.categoriaMaps || null,
      whatsapp: tel.whatsappE164,
      whatsapp_formatado: tel.numeroFormatado,
      tipo_telefone: tel.tipo,
      status_id: 'minerado', // Status de quarentena / triagem no CRM
      presenca_digital: presenca.classificacao,
      website: presenca.siteProprio || null,
      site_atual: presenca.siteProprio || null,
      instagram: presenca.instagram || null,
      cnpj: cnpjData?.cnpjFormatado || null,
      razao_social: cnpjData?.razaoSocial || null,
      socios: cnpjData?.nomesDecisores || [],
      socio_principal: cnpjData?.nomesDecisores?.[0] || null,
      cnae: cnpjData?.cnaePrincipal?.descricao || null,
      situacao_cnpj: cnpjData?.situacaoCadastral || null,
      origem: 'Agente Mineração OpenCode',
      diagnostico_presenca: presenca.diagnostico,
      implantacao: 1200,
      mensalidade: 0,
      interacoes: [],
      criado_em: new Date().toISOString(),
      aprovado_triagem: false,
    };

    const telCanon = extrairTelefoneCanonico(leadEnriquecido.whatsapp);
    if (telCanon) jaMineradosPhones.add(telCanon);
    jaMineradosNomes.add(chaveNomeCidade);

    leadsValidados.push(leadEnriquecido);
    console.log(`✅ [APROVADO] WhatsApp: ${tel.numeroFormatado} | Presença: ${presenca.classificacao} | Sócios: ${leadEnriquecido.socios.length > 0 ? leadEnriquecido.socios[0] : 'Não identificado'}`);
  }

  console.log(`\n-------------------------------------------------------`);
  console.log(`📊 Resumo da Mineração:`);
  console.log(`   ✅ Leads Qualificados (Celular Válido): ${leadsValidados.length}`);
  console.log(`   ♻️ Recuperados via Site/Link/CNPJ: ${descarteStats.recuperadosViaSite}`);
  console.log(`   ⏭️ Pulados (Deduplicação Prévia): ${descarteStats.duplicado}`);
  console.log(`   🚫 Telefones Fixos Descartados: ${descarteStats.fixo}`);
  console.log(`-------------------------------------------------------\n`);

  const filename = `leads_minerados_${Date.now()}.json`;
  const outputPath = path.join(outputDir, filename);
  fs.writeFileSync(outputPath, JSON.stringify(leadsValidados, null, 2), 'utf8');
  salvarCacheMinerados(outputDir, leadsValidados);
  console.log(`💾 Lote de leads salvo com sucesso em: ${outputPath}`);

  let crmSyncResult = null;
  if (leadsValidados.length > 0 && params.enviarCrm !== false) {
    const endpointCrm = crmUrl || 'https://meu-crm.yaduri16.workers.dev';
    console.log(`🚀 Enviando ${leadsValidados.length} leads qualificados para a Triagem do CRM (${endpointCrm})...`);
    try {
      const res = await fetch(`${endpointCrm.replace(/\/+$/, '')}/api/prospeccao/mineracao`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leads: leadsValidados }),
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) {
        crmSyncResult = await res.json();
        console.log(`✨ Inseridos na Triagem: ${crmSyncResult.inseridos || 0} novo(s) lead(s) | Duplicados ignorados: ${crmSyncResult.ignorados_duplicados || 0}`);
      } else {
        console.warn(`⚠️ Resposta do CRM: HTTP ${res.status}`);
      }
    } catch (err) {
      console.warn(`⚠️ Falha ao conectar ao CRM: ${err.message}`);
    }
  }

  return {
    arquivo: outputPath,
    total: leadsValidados.length,
    leads: leadsValidados,
    crm: crmSyncResult,
    stats: descarteStats,
  };
}

// Suporte para execução via linha de comando
if (require.main === module) {
  const args = process.argv.slice(2);
  const params = {
    nicho: 'Oficinas Mecânicas',
    cidade: 'Jundiaí',
    limite: 3,
    enviarCrm: true,
    forcar: false,
  };

  args.forEach(arg => {
    if (arg.startsWith('--nicho=')) params.nicho = arg.split('=')[1].replace(/["']/g, '');
    if (arg.startsWith('--cidade=')) params.cidade = arg.split('=')[1].replace(/["']/g, '');
    if (arg.startsWith('--limite=')) params.limite = parseInt(arg.split('=')[1], 10);
    if (arg.startsWith('--crm-url=')) params.crmUrl = arg.split('=')[1].replace(/["']/g, '');
    if (arg === '--sem-crm') params.enviarCrm = false;
    if (arg === '--forcar') params.forcar = true;
  });

  minerarLeads(params).catch(err => {
    console.error('Erro na execução da mineração:', err);
    process.exit(1);
  });
}

module.exports = {
  minerarLeads,
  buscarEstabelecimentos,
  carregarCacheMinerados,
};