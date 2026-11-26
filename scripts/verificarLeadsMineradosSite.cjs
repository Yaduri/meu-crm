const { execSync } = require('child_process');

console.log('Consultando leads minerados no D1...');
const output = execSync('npx wrangler d1 execute meu-crm-db --remote --command="SELECT id, nome, data_json FROM leads WHERE status_id = \'minerado\'"', {
  encoding: 'utf8',
  maxBuffer: 50 * 1024 * 1024,
  cwd: 'C:/Trabalhos/Meu CRM'
});

const jsonStart = output.indexOf('[\n  {\n');
const rows = JSON.parse(output.slice(jsonStart))[0].results;

let countInsta = 0;
let countZap = 0;
let countFb = 0;
let countBio = 0;

for (const r of rows) {
  try {
    const d = JSON.parse(r.data_json);
    const site = (d.website || d.site_atual || '').toLowerCase();
    if (site.includes('instagram.com')) countInsta++;
    else if (site.includes('wa.me') || site.includes('whatsapp.com') || site.includes('tintim.link') || site.includes('contate.me')) countZap++;
    else if (site.includes('facebook.com')) countFb++;
    else if (site.includes('linktr.ee') || site.includes('biolink') || site.includes('instabio') || site.includes('shre.ink')) countBio++;
  } catch {}
}

console.log({
  totalMinerados: rows.length,
  comInstagramNoSite: countInsta,
  comWhatsappNoSite: countZap,
  comFacebookNoSite: countFb,
  comBiolinkNoSite: countBio,
});
