const fetch = globalThis.fetch;

async function testYahooFull(query) {
  const url = `https://search.yahoo.com/search?p=${encodeURIComponent(query)}&vc=br`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      'Accept-Language': 'pt-BR,pt;q=0.9',
    }
  });
  const html = await res.text();
  
  // Split by <li
  const lis = html.split(/<li[^>]*class="[^"]*algo[^"]*"[^>]*>/i);
  console.log('Algo lis found:', lis.length - 1);
  
  for (let i = 1; i < lis.length; i++) {
    const block = lis[i];
    const h3Match = block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
    const pMatch = block.match(/<div class="[^"]*compText[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    
    if (h3Match) {
      const aMatch = h3Match[1].match(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      const title = (aMatch ? aMatch[2] : h3Match[1]).replace(/<[^>]+>/g, '').replace(/&[a-z]+;/gi, ' ').trim();
      let link = aMatch ? aMatch[1] : '';
      const snippet = pMatch ? pMatch[1].replace(/<[^>]+>/g, '').replace(/&[a-z]+;/gi, ' ').trim() : '';
      
      // decode Yahoo redirect url if present
      if (link.includes('/RU=')) {
        const ruMatch = link.match(/\/RU=([^/]+)/);
        if (ruMatch) link = decodeURIComponent(ruMatch[1]);
      }
      
      console.log(`\n[${i}] Title: ${title}`);
      console.log(`    Link: ${link.slice(0, 80)}`);
      console.log(`    Snippet: ${snippet.slice(0, 140)}`);
      
      const fullText = `${title} ${snippet}`;
      const phones = fullText.match(/(?:\(?\d{2}\)?\s*)?(?:9\s*)?\d{4,5}[-\s\.]?\d{4}/g) || [];
      console.log(`    Phones found:`, phones);
    }
  }
}

testYahooFull('oficina mecanica jundiai whatsapp');
