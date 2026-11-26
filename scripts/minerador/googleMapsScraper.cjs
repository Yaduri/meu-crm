const puppeteer = require('puppeteer-core');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

function normalizarTexto(str) {
  if (!str) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function extrairNomeCidadeLimpa(cidadeAlvo) {
  if (!cidadeAlvo) return '';
  return String(cidadeAlvo).split(/[\/,-]/)[0].trim();
}

/**
 * Verifica se o endereço retornado pertence à cidade alvo.
 * Só descarta quando o endereço indica explicitamente outra cidade (ex: ", OutraCidade - SP").
 */
function enderecoPertenceACidade(endereco, cidadeAlvo) {
  if (!endereco || !cidadeAlvo) return true;
  const cidadeLimpa = extrairNomeCidadeLimpa(cidadeAlvo);
  const cidadeNorm = normalizarTexto(cidadeLimpa);
  if (!cidadeNorm) return true;

  const endNorm = normalizarTexto(endereco);
  if (endNorm.includes(cidadeNorm)) return true;

  // Verifica se há marcação explícita de cidade/UF no endereço (ex: ", americana - sp" ou " - sp, 134")
  const temCidadeUfExplicita = /,\s*[^,]+?\s*-\s*[a-z]{2}\b|\s-\s*[a-z]{2}(?:\s*,|\s+\d{5}|$)/i.test(endNorm);
  if (temCidadeUfExplicita) {
    return false;
  }

  return true;
}

function parseNotaEAvaliacoes(notaRaw, avaliacoesRaw, ariaLabel) {
  let nota = null;
  let avaliacoes = null;

  if (ariaLabel) {
    const mNota = ariaLabel.match(/(\d[.,]\d)/);
    if (mNota) nota = parseFloat(mNota[1].replace(',', '.'));
    const mAval = ariaLabel.match(/(?:estrelas?|stars?)\s*([\d.]+)/i) || ariaLabel.match(/([\d.]+)\s*(?:comentários?|avaliações?|reviews?)/i);
    if (mAval) avaliacoes = parseInt(mAval[1].replace(/\./g, ''), 10);
  }

  if (nota === null && notaRaw) {
    const n = parseFloat(String(notaRaw).replace(',', '.'));
    if (!Number.isNaN(n) && n >= 0 && n <= 5) nota = n;
  }

  if (avaliacoes === null && avaliacoesRaw) {
    const clean = String(avaliacoesRaw).replace(/[^\d]/g, '');
    if (clean) avaliacoes = parseInt(clean, 10);
  }

  return { nota, avaliacoes };
}

async function extrairGoogleMaps(nicho, cidade, limite = 5, opcoes = {}) {
  const { filtrarCidade = true } = opcoes;
  const query = `${nicho} em ${cidade}`;
  const url = `https://www.google.com/maps/search/${encodeURIComponent(query)}`;
  const maxItems = Math.max(Math.ceil(limite * 2.5), 25);

  console.log(`🌐 Abrindo Google Maps: "${query}" (meta de coleta bruta até ${maxItems})...`);

  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--lang=pt-BR',
      '--window-size=1280,800',
    ],
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36');

    await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });

    // Aguarda o container de resultados carregar
    try {
      await page.waitForSelector('div[role="feed"], a.hfpxzc', { timeout: 10000 });
    } catch {
      console.warn('⚠️ Seletor inicial demorou, continuando com o que carregou...');
    }

    // Scroll dinâmico no feed até atingir maxItems, fim da lista ou estagnação
    await page.evaluate(async (alvoItems) => {
      const feed = document.querySelector('div[role="feed"]') || document.body;
      const maxScrolls = 25;
      let contagemAnterior = 0;
      let semNovosItens = 0;

      for (let i = 0; i < maxScrolls; i++) {
        const cardsAtuais = document.querySelectorAll('a.hfpxzc').length;
        if (cardsAtuais >= alvoItems) break;

        const textoFeed = (feed.innerText || '').toLowerCase();
        if (
          textoFeed.includes('você chegou ao final da lista') ||
          textoFeed.includes("you've reached the end of the list")
        ) {
          break;
        }

        if (cardsAtuais === contagemAnterior) {
          semNovosItens++;
          if (semNovosItens >= 3) break;
        } else {
          semNovosItens = 0;
          contagemAnterior = cardsAtuais;
        }

        feed.scrollTop = feed.scrollHeight;
        await new Promise(r => setTimeout(r, 1000));
      }
    }, maxItems);

    // Extrai os cards de estabelecimentos
    const resultados = await page.evaluate((alvoItems) => {
      const links = Array.from(document.querySelectorAll('a.hfpxzc'));
      const items = [];
      const urlsVistas = new Set();

      for (const a of links) {
        if (items.length >= alvoItems) break;
        const name = a.getAttribute('aria-label') || '';
        const href = a.href || '';
        if (!name || (href && urlsVistas.has(href))) continue;
        if (href) urlsVistas.add(href);

        // Tenta achar o card pai
        const card = a.closest('div[jsaction]') || a.parentElement;
        const cardText = card ? card.innerText : '';

        // Tenta achar telefone no texto do card
        const phoneMatch = cardText.match(/(?:\(?\d{2}\)?\s*)?(?:9\s*)?\d{4,5}[-\s\.]?\d{4}/g);

        // Tenta extrair nota e avaliações do card
        const ratingImg = card ? card.querySelector('span[role="img"][aria-label*="estrela" i], span[role="img"][aria-label*="star" i]') : null;
        const notaSpan = card ? card.querySelector('span.MW4etd') : null;
        const avalSpan = card ? card.querySelector('span.UY7F9') : null;

        items.push({
          nome: name.trim(),
          texto: cardText,
          telefones: phoneMatch || [],
          mapsUrl: href,
          ratingAriaLabel: ratingImg ? ratingImg.getAttribute('aria-label') : null,
          notaRaw: notaSpan ? notaSpan.innerText : null,
          avaliacoesRaw: avalSpan ? avalSpan.innerText : null,
        });
      }

      return items;
    }, maxItems);

    console.log(`📍 Encontrados ${resultados.length} locais brutos no Maps.`);

    // Entra no detalhe de cada estabelecimento para garantir telefone, site, endereço, categoria, nota e avaliações
    const estabelecimentos = [];
    for (const item of resultados) {
      if (estabelecimentos.length >= limite) break;

      let telefone = item.telefones[0] || null;
      let website = null;
      let endereco = null;
      let categoriaMaps = null;
      let { nota, avaliacoes } = parseNotaEAvaliacoes(item.notaRaw, item.avaliacoesRaw, item.ratingAriaLabel);

      if (!telefone || !website || !endereco || !categoriaMaps) {
        try {
          await page.goto(item.mapsUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
          await new Promise(r => setTimeout(r, 1200));

          const detalhes = await page.evaluate(() => {
            const phoneEl = document.querySelector('button[data-tooltip*="telefone" i], button[aria-label*="Telefone" i], button[data-item-id*="phone"]');
            const siteEl = document.querySelector('a[data-tooltip*="Abrir site" i], a[aria-label*="Site" i], a[data-item-id="authority"]');
            const addressEl = document.querySelector('button[data-tooltip*="endereço" i], button[aria-label*="Endereço" i], button[data-item-id="address"]');
            const catEl = document.querySelector('button[jsaction*="category"]');
            const ratingEl = document.querySelector('span[role="img"][aria-label*="estrela" i], span[role="img"][aria-label*="star" i]');
            const notaEl = document.querySelector('div.F7nice span[aria-hidden="true"]');
            const avalEl = document.querySelector('div.F7nice span[aria-label*="avalia" i], div.F7nice span[aria-label*="coment" i], div.F7nice span[aria-label*="review" i]');

            return {
              telefone: phoneEl ? (phoneEl.getAttribute('aria-label') || phoneEl.innerText || '').replace(/.*Telefone:\s*/i, '').trim() : null,
              website: siteEl ? siteEl.href : null,
              endereco: addressEl ? (addressEl.getAttribute('aria-label') || addressEl.innerText || '').replace(/.*Endereço:\s*/i, '').trim() : null,
              categoriaMaps: catEl ? (catEl.innerText || '').trim() : null,
              ratingAriaLabel: ratingEl ? ratingEl.getAttribute('aria-label') : null,
              notaRaw: notaEl ? notaEl.innerText : null,
              avaliacoesRaw: avalEl ? (avalEl.getAttribute('aria-label') || avalEl.innerText) : null,
            };
          });

          if (detalhes.telefone) telefone = detalhes.telefone;
          if (detalhes.website) website = detalhes.website;
          if (detalhes.endereco) endereco = detalhes.endereco;
          if (detalhes.categoriaMaps) categoriaMaps = detalhes.categoriaMaps;

          if (nota === null || avaliacoes === null) {
            const parsedDet = parseNotaEAvaliacoes(detalhes.notaRaw, detalhes.avaliacoesRaw, detalhes.ratingAriaLabel);
            if (nota === null) nota = parsedDet.nota;
            if (avaliacoes === null) avaliacoes = parsedDet.avaliacoes;
          }
        } catch (e) {
          // ignora erro no detalhe
        }
      }

      if (filtrarCidade && !enderecoPertenceACidade(endereco, cidade)) {
        console.log(`   ⏭️ [IGNORADO: Outra cidade] ${item.nome} | Endereço: ${endereco}`);
        continue;
      }

      estabelecimentos.push({
        nome: item.nome,
        telefone,
        website,
        endereco,
        nota,
        avaliacoes,
        categoriaMaps,
        mapsUrl: item.mapsUrl,
      });

      const notaStr = nota !== null ? `${nota}★ (${avaliacoes || 0})` : 'N/A';
      console.log(`   🏢 [${estabelecimentos.length}/${limite}] ${item.nome} | Fone: ${telefone || 'N/A'} | Nota: ${notaStr} | Site: ${website || 'N/A'}`);
    }

    return estabelecimentos;
  } finally {
    await browser.close();
  }
}

module.exports = {
  extrairGoogleMaps,
  enderecoPertenceACidade,
};

if (require.main === module) {
  extrairGoogleMaps('Oficinas Mecânicas', 'Jundiaí', 3).then(r => {
    console.log('\nResultado Final:');
    console.log(JSON.stringify(r, null, 2));
  }).catch(console.error);
}