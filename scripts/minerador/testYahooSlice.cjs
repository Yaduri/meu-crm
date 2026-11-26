const fetch = globalThis.fetch;

async function printMatches() {
  const url = 'https://search.yahoo.com/search?p=oficina+mecanica+jundiai+whatsapp&vc=br';
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      'Accept-Language': 'pt-BR,pt;q=0.9',
    }
  });
  const html = await res.text();
  const regex = /<h3[^>]*>([\s\S]*?)<\/h3>([\s\S]*?)(?=<h3|<\/div><\/li>|$)/g;
  let match;
  let i = 0;
  while ((match = regex.exec(html)) !== null && i < 6) {
    i++;
    console.log(`\n=== MATCH ${i} ===`);
    console.log('H3 raw:', match[1].slice(0, 150));
    console.log('Body raw:', match[2].slice(0, 250));
  }
}

printMatches();
