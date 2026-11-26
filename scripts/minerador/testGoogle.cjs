const fetch = globalThis.fetch;

async function testGoogle(query) {
  const url = `https://www.google.com/search?q=${encodeURIComponent(query)}&hl=pt-BR&gl=br`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      'Accept-Language': 'pt-BR,pt;q=0.9',
    }
  });
  const html = await res.text();
  console.log('Status:', res.status, 'HTML length:', html.length);
  
  // Look for phone numbers in the whole html
  const phones = html.match(/(?:\(?11\)?\s*)?(?:9\s*)?\d{4,5}[-\s\.]?\d{4}/g) || [];
  console.log('Phone matches found:', phones.length, phones.slice(0, 10));
  
  // Look for titles or text
  const titles = [...html.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>/g)].map(m => m[1].replace(/<[^>]+>/g, ''));
  console.log('H3 titles found:', titles.length, titles.slice(0, 8));
}

testGoogle('oficina mecanica jundiai whatsapp');
