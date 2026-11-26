/**
 * Auditor de Presença Digital
 * Avalia a qualidade do website, velocidade de carregamento, responsividade,
 * extrai links de redes sociais (Instagram), atalhos flutuantes de WhatsApp e CNPJ.
 *
 * Classificação rigorosa:
 * - Redes sociais (Instagram, Facebook) NÃO são consideradas sites próprios.
 * - Links de WhatsApp (wa.me, api.whatsapp.com, tintim.link, contate.me) NÃO são sites.
 * - Agregadores de link (Linktree, Biolink, bio.site, Instabio, etc.) NÃO são sites próprios.
 * - Agendadores e diretórios de terceiros (Doctoralia, Trinks, TuaAgenda, etc.) NÃO são sites próprios.
 * - Construtores gratuitos/amadores (Google Sites, Canva, Wixsite, etc.) são classificados como oportunidade de atualização.
 */

const { extrairCnpjDeTexto } = require('./validadorCnpj.cjs');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

// Blacklist de usuários e caminhos internos do Instagram que não representam um perfil
const INSTAGRAM_IGNORAR = new Set([
  'p', 'reel', 'reels', 'stories', 'explore', 'about', 'developer',
  'accounts', 'legal', 'privacy', 'direct', 'rsrc.php', 'whatsapp',
  'facebook', 'meta', 'help', 'blog', 'creators', 'share', 'sharer', 'embed'
]);

const AGREGADORES_EXATOS_OU_SUBDOMINIO = [
  'linktr.ee',
  'bio.site',
  'meulink.bio.br',
  'smallbio.com.br',
  'heylink.me',
  'beacons.ai',
  'carrd.co',
  'taplink.cc',
  'msha.ke',
  'campsite.bio',
  'solo.to',
  'allmylinks.com',
  'zaap.bio',
  'milkshake.app',
  'clini.site',
  'shre.ink',
];

const AGREGADORES_TRECHO = ['biolink', 'instabio', 'linkbio'];

const AGENDADORES_DIRETORIOS = [
  'doctoralia.com.br',
  'trinks.com',
  'client.tuaagenda.com',
  'tuaagenda.com',
  'booksy.com',
  'avec.beauty',
  'salao99.com.br',
  'gendo.app',
  'agendaki.com.br',
  'mednexus.com.br',
  'guiatelefone.com',
  'solutudo.com.br',
  'apontador.com.br',
];

const CONSTRUTORES_GRATUITOS = [
  'sites.google.com',
  'canva.site',
  'wixsite.com',
  'wordpress.com',
  'blogspot.com',
  'chatgpt.site',
  'localo.site',
  'ueniweb.com',
  'negocio.site',
  'webnode.page',
  'weebly.com',
  'strikingly.com',
  'jimdosite.com',
];

function hostCorresponde(host, dominio) {
  return host === dominio || host.endsWith(`.${dominio}`);
}

function limparUsuarioInstagram(usuario) {
  if (!usuario) return null;
  const limpo = usuario.trim().toLowerCase().replace(/^@+/, '');
  if (limpo.length < 3 || limpo.length > 30) return null;
  if (INSTAGRAM_IGNORAR.has(limpo)) return null;
  // Não pode ser extensão ou lixo de asset
  if (limpo.endsWith('.php') || limpo.endsWith('.js') || limpo.endsWith('.css') || limpo.endsWith('.png')) return null;
  return limpo;
}

function extrairInstagramUrl(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return null;
  const regex = /(?:https?:\/\/)?(?:www\.)?instagram\.com\/([a-zA-Z0-9_\.]{3,30})(?:[/?#]|$)/i;
  const match = urlStr.match(regex);
  if (match && match[1]) {
    const user = limparUsuarioInstagram(match[1]);
    if (user) return `https://instagram.com/${user}`;
  }
  return null;
}

function extrairWhatsAppUrl(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return null;
  const zapRegex = /(?:wa\.me\/|(?:api|web)\.whatsapp\.com\/send\/?\?(?:[^"'\s>]*&)?phone=|whatsapp:\/\/send\/?\?(?:[^"'\s>]*&)?phone=)\+?(\d{10,13})/i;
  const match = urlStr.match(zapRegex);
  return match && match[1] ? match[1] : null;
}

/**
 * Identifica o tipo do link bruto fornecido (Google Maps, etc.)
 */
function identificarTipoUrl(urlStr) {
  if (!urlStr || typeof urlStr !== 'string' || urlStr.trim() === '') {
    return { tipo: 'vazio' };
  }

  let normalizada = urlStr.trim();
  if (!normalizada.startsWith('http://') && !normalizada.startsWith('https://')) {
    normalizada = `https://${normalizada}`;
  }

  try {
    const parsed = new URL(normalizada);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = (parsed.pathname || '').toLowerCase();

    // 1. Instagram
    if (host === 'instagram.com') {
      const perfil = extrairInstagramUrl(normalizada);
      return { tipo: 'instagram', host, instagram: perfil, urlOriginal: normalizada };
    }

    // 2. Facebook
    if (host === 'facebook.com' || host === 'fb.com' || host === 'm.facebook.com') {
      return { tipo: 'facebook', host, facebook: normalizada, urlOriginal: normalizada };
    }

    // 3. WhatsApp direto
    if (
      host === 'wa.me' ||
      host === 'api.whatsapp.com' ||
      host === 'chat.whatsapp.com' ||
      host.includes('tintim.link') ||
      host.includes('contate.me')
    ) {
      return { tipo: 'whatsapp_direto', host, whatsapp: extrairWhatsAppUrl(normalizada), urlOriginal: normalizada };
    }

    // 4. Agregadores de links (micro-páginas para redes sociais)
    if (
      AGREGADORES_EXATOS_OU_SUBDOMINIO.some(d => hostCorresponde(host, d)) ||
      AGREGADORES_TRECHO.some(t => host.includes(t))
    ) {
      return { tipo: 'link_agregador', host, urlOriginal: normalizada };
    }

    // 5. Agendadores e diretórios de terceiros
    if (
      AGENDADORES_DIRETORIOS.some(d => hostCorresponde(host, d)) ||
      (pathname.includes('/empresas/') && host.includes('centrocomercial'))
    ) {
      return { tipo: 'agendador_diretorio', host, urlOriginal: normalizada };
    }

    // 6. Construtores gratuitos / sites amadores
    if (CONSTRUTORES_GRATUITOS.some(d => hostCorresponde(host, d))) {
      return { tipo: 'site_amador_gratuito', host, urlOriginal: normalizada };
    }

    return { tipo: 'site_candidato', host, urlOriginal: normalizada };
  } catch (err) {
    return { tipo: 'invalido', urlOriginal: normalizada };
  }
}

function extrairInstagramDeHtml(html) {
  if (!html || typeof html !== 'string') return null;
  // Procura links <a href="...instagram.com/...">
  const linkRegex = /href=["'](https?:\/\/(?:www\.)?instagram\.com\/[^"'\s>]+)["']/gi;
  let match;
  while ((match = linkRegex.exec(html)) !== null) {
    const perfil = extrairInstagramUrl(match[1]);
    if (perfil) return perfil;
  }
  // Fallback para qualquer menção de instagram.com/usuario
  return extrairInstagramUrl(html);
}

function extrairWhatsAppDeHtml(html) {
  if (!html || typeof html !== 'string') return null;
  return extrairWhatsAppUrl(html);
}

function detectarSiteSuspenso(responseUrl, html) {
  const urlLower = (responseUrl || '').toLowerCase();
  if (urlLower.includes('suspendedpage.cgi')) return true;
  if (!html || typeof html !== 'string') return false;
  const htmlLower = html.toLowerCase();
  return (
    htmlLower.includes('<title>account suspended</title>') ||
    htmlLower.includes('cgi-sys/suspendedpage.cgi') ||
    htmlLower.includes('este domínio está estacionado') ||
    htmlLower.includes('este dominio esta estacionado') ||
    htmlLower.includes('domain default page')
  );
}

async function extrairCnpjSubpaginas(htmlInicial, baseUrl) {
  if (!htmlInicial || !baseUrl) return null;

  let baseParsed;
  try {
    baseParsed = new URL(baseUrl);
  } catch {
    return null;
  }

  const rotasPrioritarias = ['/sobre', '/quem-somos', '/contato', '/politica-de-privacidade', '/termos'];
  const linkRegex = /<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let candidatoUrl = null;
  let match;

  while ((match = linkRegex.exec(htmlInicial)) !== null) {
    const hrefBruto = match[1].trim();
    const textoLink = match[2].replace(/<[^>]+>/g, '').toLowerCase();
    if (!hrefBruto || hrefBruto.startsWith('mailto:') || hrefBruto.startsWith('tel:') || hrefBruto.startsWith('javascript:')) {
      continue;
    }

    try {
      const resolvido = new URL(hrefBruto, baseParsed);
      if (resolvido.hostname !== baseParsed.hostname) continue;
      const pathLower = resolvido.pathname.toLowerCase();
      if (
        rotasPrioritarias.some(r => pathLower.includes(r)) ||
        /\b(sobre|quem somos|contato|privacidade|termos)\b/i.test(textoLink)
      ) {
        candidatoUrl = resolvido.toString();
        break;
      }
    } catch {
      // ignora URL inválida
    }
  }

  if (!candidatoUrl) return null;

  try {
    const res = await fetch(candidatoUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return null;
    const subHtml = await res.text();
    return extrairCnpjDeTexto(subHtml);
  } catch {
    return null;
  }
}

async function buscarHtmlSimples(url, timeoutMs = 5000) {
  const startTime = Date.now();
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const tempoRespostaMs = Date.now() - startTime;
    const html = res.ok ? await res.text() : '';
    return { ok: res.ok, status: res.status, responseUrl: res.url || url, tempoRespostaMs, html };
  } catch (err) {
    return { ok: false, status: 0, responseUrl: url, tempoRespostaMs: Date.now() - startTime, html: '', error: err };
  }
}

function construirResultadoAgregador(analiseUrl, html) {
  const instagramExtraido = html ? extrairInstagramDeHtml(html) : null;
  const whatsappExtraido = html ? extrairWhatsAppDeHtml(html) : null;
  return {
    temSite: false,
    classificacao: instagramExtraido ? 'Só Instagram' : 'Sem site (Oportunidade Alta)',
    tipoPresenca: 'link_agregador',
    url: null, // Agregador NÃO é considerado site próprio do cliente
    siteProprio: null,
    tempoRespostaMs: null,
    temHttps: true,
    temViewportMobile: true,
    instagram: instagramExtraido,
    whatsappNoSite: whatsappExtraido,
    cnpjNoSite: null,
    diagnostico: `Utiliza agregador de links (${analiseUrl.urlOriginal}) sem domínio ou site próprio. Excelente oportunidade para landing page profissional.`,
  };
}

function construirResultadoAgendador(analiseUrl, html) {
  const instagramExtraido = html ? extrairInstagramDeHtml(html) : null;
  const whatsappExtraido = html ? extrairWhatsAppDeHtml(html) : null;
  return {
    temSite: false,
    classificacao: 'Sem site (Oportunidade Alta)',
    tipoPresenca: 'plataforma_terceiros',
    url: null,
    siteProprio: null,
    tempoRespostaMs: null,
    temHttps: true,
    temViewportMobile: true,
    instagram: instagramExtraido,
    whatsappNoSite: whatsappExtraido,
    cnpjNoSite: null,
    diagnostico: `Utiliza apenas página de agendamento ou diretório de terceiros (${analiseUrl.host}) — não possui site próprio.`,
  };
}

function construirResultadoSiteAmador(analiseUrl, fetchInfo) {
  const html = fetchInfo?.html || '';
  const finalUrl = fetchInfo?.responseUrl || analiseUrl.urlOriginal;
  return {
    temSite: false,
    classificacao: 'Site desatualizado/lento',
    tipoPresenca: 'site_amador_gratuito',
    url: analiseUrl.urlOriginal,
    siteProprio: analiseUrl.urlOriginal,
    tempoRespostaMs: fetchInfo?.tempoRespostaMs ?? null,
    temHttps: finalUrl.startsWith('https://'),
    temViewportMobile: html ? /<meta[^>]+name=["']viewport["'][^>]*>/i.test(html) : true,
    instagram: html ? extrairInstagramDeHtml(html) : null,
    whatsappNoSite: html ? extrairWhatsAppDeHtml(html) : null,
    cnpjNoSite: html ? extrairCnpjDeTexto(html) : null,
    diagnostico: `Usa construtor gratuito/amador sem domínio próprio (${analiseUrl.host}) — oportunidade alta para site profissional.`,
  };
}

async function analisarPresencaDigital(urlBruta) {
  const analiseUrl = identificarTipoUrl(urlBruta);

  // Caso 1: Sem link algum informado
  if (analiseUrl.tipo === 'vazio' || analiseUrl.tipo === 'invalido') {
    return {
      temSite: false,
      classificacao: 'Sem site (Oportunidade Alta)',
      tipoPresenca: 'sem_site',
      url: null,
      siteProprio: null,
      tempoRespostaMs: null,
      temHttps: false,
      temViewportMobile: false,
      instagram: null,
      whatsappNoSite: null,
      cnpjNoSite: null,
      diagnostico: 'Não possui website — excelente oportunidade para criação de site e presença digital.',
    };
  }

  // Caso 2: O link do estabelecimento no Maps é o perfil do Instagram
  if (analiseUrl.tipo === 'instagram') {
    return {
      temSite: false,
      classificacao: 'Só Instagram',
      tipoPresenca: 'so_instagram',
      url: null, // NÃO salva como website do lead
      siteProprio: null,
      tempoRespostaMs: null,
      temHttps: true,
      temViewportMobile: true,
      instagram: analiseUrl.instagram || analiseUrl.urlOriginal,
      whatsappNoSite: null,
      cnpjNoSite: null,
      diagnostico: 'Não possui site próprio; utiliza perfil do Instagram no Google Maps. Oportunidade alta para site institucional.',
    };
  }

  // Caso 3: O link é link direto de WhatsApp (wa.me, contate.me, tintim.link)
  if (analiseUrl.tipo === 'whatsapp_direto') {
    return {
      temSite: false,
      classificacao: 'Sem site (Oportunidade Alta)',
      tipoPresenca: 'so_whatsapp',
      url: null, // NÃO é site
      siteProprio: null,
      tempoRespostaMs: null,
      temHttps: true,
      temViewportMobile: true,
      instagram: null,
      whatsappNoSite: analiseUrl.whatsapp,
      cnpjNoSite: null,
      diagnostico: 'Cadastrou link de WhatsApp direto no lugar de um website. Não possui site institucional.',
    };
  }

  // Caso 4: O link é página do Facebook
  if (analiseUrl.tipo === 'facebook') {
    return {
      temSite: false,
      classificacao: 'Sem site (Oportunidade Alta)',
      tipoPresenca: 'so_facebook',
      url: null,
      siteProprio: null,
      tempoRespostaMs: null,
      temHttps: true,
      temViewportMobile: true,
      instagram: null,
      whatsappNoSite: null,
      cnpjNoSite: null,
      diagnostico: 'Utiliza página do Facebook no lugar de website. Oportunidade excelente para profissionalização com site.',
    };
  }

  // Caso 5: Agregadores de link (Linktree, bio.site, Biolink, Instabio, etc.)
  if (analiseUrl.tipo === 'link_agregador') {
    const fetchInfo = await buscarHtmlSimples(analiseUrl.urlOriginal, 5000);
    return construirResultadoAgregador(analiseUrl, fetchInfo.html);
  }

  // Caso 6: Agendadores e diretórios de terceiros (Doctoralia, Trinks, TuaAgenda, etc.)
  if (analiseUrl.tipo === 'agendador_diretorio') {
    const fetchInfo = await buscarHtmlSimples(analiseUrl.urlOriginal, 5000);
    return construirResultadoAgendador(analiseUrl, fetchInfo.html);
  }

  // Caso 7: Construtores gratuitos / sites amadores (Google Sites, Canva, Wixsite, etc.)
  if (analiseUrl.tipo === 'site_amador_gratuito') {
    const fetchInfo = await buscarHtmlSimples(analiseUrl.urlOriginal, 6000);
    return construirResultadoSiteAmador(analiseUrl, fetchInfo);
  }

  // Caso 8: Website próprio candidato (domínio próprio ou subdomínio institucional)
  const url = analiseUrl.urlOriginal;
  const fetchInfo = await buscarHtmlSimples(url, 6000);
  const { status, responseUrl, tempoRespostaMs, html, error } = fetchInfo;

  if (error) {
    return {
      temSite: false,
      classificacao: 'Site desatualizado/lento',
      tipoPresenca: 'site_fora_do_ar',
      url,
      siteProprio: url,
      tempoRespostaMs,
      temHttps: url.startsWith('https://'),
      temViewportMobile: false,
      instagram: null,
      whatsappNoSite: null,
      cnpjNoSite: null,
      diagnostico: `Site fora do ar ou com erro de conexão (${error.message}) — oportunidade para recuperar a presença digital.`,
    };
  }

  // Se redirecionou para rede social, WhatsApp, agregador, agendador ou construtor gratuito
  const checkRedirect = identificarTipoUrl(responseUrl);
  if (checkRedirect.tipo === 'instagram') {
    return {
      temSite: false,
      classificacao: 'Só Instagram',
      tipoPresenca: 'so_instagram',
      url: null,
      siteProprio: null,
      tempoRespostaMs,
      temHttps: true,
      temViewportMobile: true,
      instagram: checkRedirect.instagram || checkRedirect.urlOriginal,
      whatsappNoSite: null,
      cnpjNoSite: null,
      diagnostico: 'URL cadastrada redireciona para o Instagram. Não possui site ativo.',
    };
  }
  if (checkRedirect.tipo === 'whatsapp_direto') {
    return {
      temSite: false,
      classificacao: 'Sem site (Oportunidade Alta)',
      tipoPresenca: 'so_whatsapp',
      url: null,
      siteProprio: null,
      tempoRespostaMs,
      temHttps: true,
      temViewportMobile: true,
      instagram: null,
      whatsappNoSite: checkRedirect.whatsapp,
      cnpjNoSite: null,
      diagnostico: 'URL cadastrada redireciona para link direto de WhatsApp. Não possui site institucional.',
    };
  }
  if (checkRedirect.tipo === 'link_agregador') {
    return construirResultadoAgregador(checkRedirect, html);
  }
  if (checkRedirect.tipo === 'agendador_diretorio') {
    return construirResultadoAgendador(checkRedirect, html);
  }
  if (checkRedirect.tipo === 'site_amador_gratuito') {
    return construirResultadoSiteAmador(checkRedirect, fetchInfo);
  }

  // Detecção de site suspenso ou estacionado (ex: cgi-sys/suspendedpage.cgi)
  if (detectarSiteSuspenso(responseUrl, html)) {
    return {
      temSite: false,
      classificacao: 'Site desatualizado/lento',
      tipoPresenca: 'site_fora_do_ar',
      url,
      siteProprio: url,
      tempoRespostaMs,
      temHttps: responseUrl.startsWith('https://'),
      temViewportMobile: false,
      instagram: null,
      whatsappNoSite: null,
      cnpjNoSite: null,
      diagnostico: 'Site com hospedagem suspensa ou fora do ar — oportunidade urgente de recuperação.',
    };
  }

  if (status >= 400 || !html) {
    return {
      temSite: false,
      classificacao: 'Site desatualizado/lento',
      tipoPresenca: 'site_erro_http',
      url,
      siteProprio: url,
      tempoRespostaMs,
      temHttps: responseUrl.startsWith('https://'),
      temViewportMobile: false,
      instagram: null,
      whatsappNoSite: null,
      cnpjNoSite: null,
      diagnostico: `Site retornou status HTTP ${status} (indisponível).`,
    };
  }

  // 1. Detecção de HTTPS
  const temHttps = responseUrl.startsWith('https://');

  // 2. Detecção de Viewport (Mobile Friendly)
  const temViewportMobile = /<meta[^>]+name=["']viewport["'][^>]*>/i.test(html);

  // 3. Extração cuidadosa de Instagram da página
  const instagram = extrairInstagramDeHtml(html);

  // 4. Extração de WhatsApp no site
  const whatsappNoSite = extrairWhatsAppDeHtml(html);

  // 5. Extração de CNPJ presente no rodapé do site ou em subpáginas internas (/sobre, /contato, /privacidade)
  let cnpjNoSite = extrairCnpjDeTexto(html);
  if (!cnpjNoSite) {
    cnpjNoSite = await extrairCnpjSubpaginas(html, responseUrl);
  }

  // 6. Classificação da Presença Digital
  let classificacao = 'Site bom';
  const problemas = [];

  if (!temHttps) problemas.push('Sem certificado SSL seguro (HTTP puro)');
  if (!temViewportMobile) problemas.push('Não responsivo para celulares (sem viewport)');
  if (tempoRespostaMs > 3000) problemas.push(`Carregamento lento (${(tempoRespostaMs / 1000).toFixed(1)}s)`);

  if (problemas.length > 0) {
    classificacao = 'Site desatualizado/lento';
  }

  return {
    temSite: true,
    classificacao,
    tipoPresenca: 'site_proprio',
    url: responseUrl,
    siteProprio: responseUrl,
    tempoRespostaMs,
    temHttps,
    temViewportMobile,
    instagram,
    whatsappNoSite,
    cnpjNoSite,
    diagnostico: problemas.length > 0
      ? `Pontos de melhoria detectados: ${problemas.join(', ')}.`
      : 'Site moderno, com HTTPS e carregamento rápido.',
  };
}

module.exports = {
  analisarPresencaDigital,
  identificarTipoUrl,
  extrairInstagramUrl,
  extrairWhatsAppUrl,
  extrairInstagramDeHtml,
  extrairWhatsAppDeHtml,
  detectarSiteSuspenso,
};