const fetch = globalThis.fetch;

async function searchBing(query) {
  const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=pt-br&count=20`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      'Accept-Language': 'pt-BR,pt;q=0.9',
    }
  });
  const html = await res.text();
  
  const bAlgos = html.split('<li class="b_algo"');
  console.log(`\n=== Query: "${query}" | Results: ${bAlgos.length - 1} ===`);
  
  for (let i = 1; i < bAlgos.length; i++) {
    const block = bAlgos[i];
    const h2Match = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/h2>/);
    const pMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/);
    
    if (h2Match) {
      let href = h2Match[1];
      const title = h2Match[2].replace(/<[^>]+>/g, '').trim();
      const snippet = pMatch ? pMatch[1].replace(/<[^>]+>/g, '').trim() : '';
      
      const text = `${title} ${snippet}`;
      const phones = text.match(/(?:\(?\d{2}\)?\s*)?(?:9\s*)?\d{4,5}[-\s\.]?\d{4}/g) || [];
      console.log(`[${i}] ${title}`);
      console.log(`    Link: ${href.slice(0, 60)}`);
      if (phones.length) console.log(`    Phones: ${phones.join(', ')}`);
      if (snippet) console.log(`    Snippet: ${snippet.slice(0, 100)}...`);
    }
  }
}

async function run() {
  await searchBing('site:instagram.com "oficina" "jundiaí" "whatsapp"');
  await searchBing('"oficina mecânica em jundiaí" "contato"');
}
run();
