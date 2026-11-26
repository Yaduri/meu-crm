const fetch = globalThis.fetch;

async function checkGuiaHtml() {
  const url = 'https://www.guiatelefone.com/empresas/jundiai-sp/servicos-para-condutores/oficinas-mecanicas';
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    }
  });
  const html = await res.text();
  // Find telephone patterns
  const phones = html.match(/(?:\(?11\)?\s*)?(?:9\s*)?\d{4,5}[-\s\.]?\d{4}/g) || [];
  console.log('Phones in HTML:', phones.slice(0, 10));
  
  // Find h2 or h3
  const h2s = [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map(m => m[1].replace(/<[^>]+>/g, '').trim());
  console.log('H2s:', h2s.slice(0, 10));
}

checkGuiaHtml();
