/**
 * Validador e Enriquecedor de CNPJ e Sócios da Empresa
 * Consulta 100% gratuita via BrasilAPI e MinhaReceita (sem necessidade de chaves pagas)
 */

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

function normalizarTextoComparacao(str) {
  if (!str) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Valida os 2 dígitos verificadores oficiais de um CNPJ (14 dígitos)
 */
function validarDigitosCnpj(cnpjBruto) {
  const cnpj = String(cnpjBruto || '').replace(/\D/g, '');
  if (cnpj.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(cnpj)) return false;

  const calcularDigito = (base, pesos) => {
    let soma = 0;
    for (let i = 0; i < pesos.length; i++) {
      soma += parseInt(base[i], 10) * pesos[i];
    }
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };

  const pesos1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const pesos2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

  const d1 = calcularDigito(cnpj.slice(0, 12), pesos1);
  const d2 = calcularDigito(cnpj.slice(0, 12) + d1, pesos2);

  return parseInt(cnpj[12], 10) === d1 && parseInt(cnpj[13], 10) === d2;
}

/**
 * Remove sufixos comerciais após separadores e emojis para melhorar a busca de CNPJ
 */
function limparNomeParaBusca(nomeBruto) {
  if (!nomeBruto) return '';
  let limpo = String(nomeBruto)
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
    .trim();

  // Corta slogans/especialidades após separadores comuns no Google Maps
  const separadores = /\s+(?:-|–|—|\||•|:)\s+/;
  const partes = limpo.split(separadores);
  if (partes.length > 1 && partes[0].trim().length >= 3) {
    limpo = partes[0].trim();
  }

  return limpo.replace(/\s+/g, ' ').trim();
}

function extrairCidadeEUf(cidadeBruta) {
  if (!cidadeBruta) return { cidadeLimpa: '', ufAlvo: '' };
  const match = String(cidadeBruta).trim().match(/^(.+?)(?:\s*[/,-]\s*([a-zA-Z]{2}))?$/);
  if (!match) return { cidadeLimpa: String(cidadeBruta).trim(), ufAlvo: '' };
  return {
    cidadeLimpa: (match[1] || '').trim(),
    ufAlvo: (match[2] || '').toUpperCase().trim(),
  };
}

/**
 * Consulta os dados completos do CNPJ na Receita Federal
 * @param {string} cnpjBruto 
 */
async function consultarCnpj(cnpjBruto) {
  if (!cnpjBruto) return null;
  const cnpjLimpo = String(cnpjBruto).replace(/\D/g, '');
  if (!validarDigitosCnpj(cnpjLimpo)) return null;

  // 1. Tenta BrasilAPI
  try {
    const res = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpjLimpo}`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const data = await res.json();
      return normalizarDadosCnpj(data);
    }
  } catch (err) {
    // Continua para fallback
  }

  // 2. Fallback: MinhaReceita
  try {
    const res = await fetch(`https://minhareceita.org/${cnpjLimpo}`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const data = await res.json();
      return normalizarDadosCnpj(data);
    }
  } catch (err) {
    // Falha silenciosa
  }

  return null;
}

function normalizarDadosCnpj(data) {
  const situacao = data.descricao_situacao_cadastral || data.situacao_cadastral || 'DESCONHECIDA';
  const isAtiva = String(situacao).toUpperCase() === 'ATIVA';

  // Extrai sócios e administradores
  const socios = (data.qsa || []).map(s => ({
    nome: s.nome_socio || s.nome || '',
    qualificacao: s.qualificacao_socio || s.qualificacao || '',
    faixaEtaria: s.faixa_etaria || '',
  })).filter(s => s.nome.trim().length > 0);

  // Formata CNPJ
  const cnpj = data.cnpj ? String(data.cnpj).replace(/\D/g, '') : '';
  const cnpjFormatado = cnpj.length === 14
    ? `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`
    : cnpj;

  return {
    cnpj,
    cnpjFormatado,
    razaoSocial: data.razao_social || '',
    nomeFantasia: data.nome_fantasia || '',
    situacaoCadastral: situacao,
    ativa: isAtiva,
    dataAbertura: data.data_inicio_atividade || '',
    capitalSocial: data.capital_social || 0,
    cnaePrincipal: {
      codigo: data.cnae_fiscal || '',
      descricao: data.cnae_fiscal_descricao || '',
    },
    endereco: {
      tipoLogradouro: data.descricao_tipo_de_logradouro || '',
      logradouro: data.logradouro || '',
      numero: data.numero || '',
      bairro: data.bairro || '',
      municipio: data.municipio || '',
      uf: data.uf || '',
      cep: data.cep || '',
    },
    contato: {
      telefone1: data.ddd_telefone_1 || '',
      telefone2: data.ddd_telefone_2 || '',
      email: data.email || '',
    },
    socios,
    nomesDecisores: socios.map(s => s.nome),
  };
}

/**
 * Extrai todos os CNPJs válidos encontrados em um texto/HTML, em ordem de aparição
 */
function extrairTodosCnpjsDeTexto(texto) {
  if (!texto || typeof texto !== 'string') return [];
  const encontrados = [];
  const vistos = new Set();

  const adicionarSeValido = (bruto) => {
    const limpo = String(bruto || '').replace(/\D/g, '');
    if (!vistos.has(limpo) && validarDigitosCnpj(limpo)) {
      vistos.add(limpo);
      encontrados.push(limpo);
    }
  };

  // 1. Padrão formatado XX.XXX.XXX/XXXX-XX
  const regexFormatado = /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g;
  let m;
  while ((m = regexFormatado.exec(texto)) !== null) {
    adicionarSeValido(m[0]);
  }

  // 2. Padrão de 14 dígitos contínuos precedidos por termo CNPJ (ou em URLs como /cnpj/12345678000199)
  const regexCru = /(?:CNPJ[^\d]{0,15}|\/cnpj\/|cnpj[_-])(\d{14})\b/gi;
  while ((m = regexCru.exec(texto)) !== null) {
    adicionarSeValido(m[1]);
  }

  return encontrados;
}

/**
 * Extrai o primeiro CNPJ válido de um texto ou HTML de página
 * @param {string} texto 
 */
function extrairCnpjDeTexto(texto) {
  const todos = extrairTodosCnpjsDeTexto(texto);
  return todos.length > 0 ? todos[0] : null;
}

function verificarCompatibilidadeGeografica(dadosCnpj, cidadeLimpa, ufAlvo, nomeLimpo) {
  if (!dadosCnpj) return { compativel: false, exatoCidade: false };
  const ufRetornada = (dadosCnpj.endereco?.uf || '').toUpperCase().trim();
  const munRetornado = normalizarTextoComparacao(dadosCnpj.endereco?.municipio || '');
  const cidAlvoNorm = normalizarTextoComparacao(cidadeLimpa);

  if (ufAlvo && ufRetornada && ufRetornada !== ufAlvo) {
    return { compativel: false, exatoCidade: false };
  }

  if (!cidAlvoNorm) {
    return { compativel: true, exatoCidade: true };
  }

  if (munRetornado && (munRetornado === cidAlvoNorm || munRetornado.includes(cidAlvoNorm) || cidAlvoNorm.includes(munRetornado))) {
    return { compativel: true, exatoCidade: true };
  }

  // Fallback regional: mesma UF, aceita se palavras-chave relevantes do nome coincidirem com razão social ou nome fantasia
  if (!ufAlvo || ufRetornada === ufAlvo) {
    const stopwords = new Set(['clinica', 'estetica', 'facial', 'corporal', 'avancada', 'ltda', 'eireli', 'studio', 'espaco', 'saude', 'bem', 'estar', 'dra', 'dr']);
    const palavrasChave = normalizarTextoComparacao(nomeLimpo)
      .split(' ')
      .filter(p => p.length >= 4 && !stopwords.has(p));
    const alvoTexto = normalizarTextoComparacao(`${dadosCnpj.nomeFantasia} ${dadosCnpj.razaoSocial}`);
    const bateNome = palavrasChave.some(p => alvoTexto.includes(p));
    if (bateNome) {
      return { compativel: true, exatoCidade: false };
    }
  }

  return { compativel: false, exatoCidade: false };
}

async function buscarHtmlProvedor(url) {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9',
      },
      signal: AbortSignal.timeout(5500),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

/**
 * Busca CNPJ público pelo nome da empresa e cidade via busca em cascata (Yahoo BR -> Bing -> DuckDuckGo)
 * @param {string} nomeEmpresa 
 * @param {string} cidade 
 */
async function buscarCnpjPorNome(nomeEmpresa, cidade = '') {
  if (!nomeEmpresa) return null;

  const nomeLimpo = limparNomeParaBusca(nomeEmpresa);
  if (!nomeLimpo) return null;

  const { cidadeLimpa, ufAlvo } = extrairCidadeEUf(cidade);

  const queries = [];
  if (cidadeLimpa) {
    queries.push(`"${nomeLimpo}" "${cidadeLimpa}" CNPJ`);
    queries.push(`${nomeLimpo} ${cidadeLimpa} CNPJ`);
  } else {
    queries.push(`"${nomeLimpo}" CNPJ`);
    queries.push(`${nomeLimpo} CNPJ`);
  }

  const provedores = [
    (q) => `https://br.search.yahoo.com/search?p=${encodeURIComponent(q)}&vc=br`,
    (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}&setlang=pt-br`,
    (q) => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`,
  ];

  const cnpjsJaConsultados = new Set();
  let fallbackMesmaUf = null;

  for (const buildUrl of provedores) {
    for (const q of queries) {
      const html = await buscarHtmlProvedor(buildUrl(q));
      if (!html) continue;

      const candidatos = extrairTodosCnpjsDeTexto(html).slice(0, 3);
      for (const cnpj of candidatos) {
        if (cnpjsJaConsultados.has(cnpj)) continue;
        cnpjsJaConsultados.add(cnpj);

        const dados = await consultarCnpj(cnpj);
        if (!dados) continue;

        const compat = verificarCompatibilidadeGeografica(dados, cidadeLimpa, ufAlvo, nomeLimpo);
        if (compat.compativel && compat.exatoCidade) {
          return dados;
        }
        if (compat.compativel && !fallbackMesmaUf) {
          fallbackMesmaUf = dados;
        }
      }
    }
    if (fallbackMesmaUf) {
      return fallbackMesmaUf;
    }
  }

  return fallbackMesmaUf;
}

module.exports = {
  consultarCnpj,
  extrairCnpjDeTexto,
  extrairTodosCnpjsDeTexto,
  buscarCnpjPorNome,
  limparNomeParaBusca,
  validarDigitosCnpj,
};