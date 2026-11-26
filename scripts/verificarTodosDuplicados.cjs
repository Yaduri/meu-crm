const { execSync } = require('child_process');

function getCanonicalPhone(raw) {
  if (!raw) return '';
  let digits = String(raw).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    digits = digits.slice(2);
  }
  if (digits.length === 10) {
    const ddd = digits.slice(0, 2);
    if (['6', '7', '8', '9'].includes(digits.charAt(2))) {
      digits = ddd + '9' + digits.slice(2);
    }
  }
  return digits;
}

console.log('Consultando banco D1...');
const output = execSync('npx wrangler d1 execute meu-crm-db --remote --command="SELECT id, nome, status_id, data_json FROM leads"', {
  encoding: 'utf8',
  maxBuffer: 50 * 1024 * 1024
});

const jsonStart = output.indexOf('[\n  {\n');
const parsed = JSON.parse(output.slice(jsonStart));
const rows = parsed[0].results;
console.log('Total de leads encontrados:', rows.length);

const phoneMap = new Map();

for (const r of rows) {
  let data = {};
  try { data = JSON.parse(r.data_json); } catch {}
  const rawPhone = data.whatsapp || r.whatsapp || '';
  const phone = getCanonicalPhone(rawPhone);
  if (!phone) continue;
  if (!phoneMap.has(phone)) {
    phoneMap.set(phone, []);
  }
  phoneMap.get(phone).push({ id: r.id, nome: r.nome, status_id: r.status_id, rawPhone });
}

let count = 0;
let triagemDups = [];

for (const [phone, list] of phoneMap.entries()) {
  if (list.length > 1) {
    count++;
    console.log(`\nTelefone Canônico: ${phone} (${list.length} ocorrências):`);
    list.forEach(l => console.log(`  - [${l.status_id}] "${l.nome}" | ID: ${l.id} | Tel: ${l.rawPhone}`));
    
    // Se tem alguém em triagem (minerado), podemos limpar
    const miners = list.filter(l => l.status_id === 'minerado');
    const others = list.filter(l => l.status_id !== 'minerado');
    if (miners.length > 0 && others.length > 0) {
      miners.forEach(m => triagemDups.push(m.id));
    } else if (miners.length > 1 && others.length === 0) {
      // Duplicados dentro da própria triagem: mantém 1, remove os demais
      for (let i = 1; i < miners.length; i++) {
        triagemDups.push(miners[i].id);
      }
    }
  }
}

console.log(`\nTotal de telefones com duplicidade: ${count}`);
console.log(`Total de registros da Triagem elegíveis para exclusão: ${triagemDups.length}`);

if (triagemDups.length > 0) {
  console.log('Excluindo duplicados restantes da triagem...');
  const ids = triagemDups.map(id => `'${id}'`).join(',');
  execSync(`npx wrangler d1 execute meu-crm-db --remote --command="DELETE FROM leads WHERE id IN (${ids});"`, { stdio: 'inherit' });
  console.log('Exclusão concluída com sucesso!');
}
