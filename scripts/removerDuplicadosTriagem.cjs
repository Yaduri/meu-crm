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

console.log('Buscando leads no D1...');
const output = execSync('npx wrangler d1 execute meu-crm-db --remote --command="SELECT id, nome, status_id, data_json FROM leads"', { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });

const jsonStart = output.indexOf('[\n  {\n');
if (jsonStart === -1) {
  console.error('Formato inesperado na resposta do wrangler');
  process.exit(1);
}

const parsed = JSON.parse(output.slice(jsonStart));
const rows = parsed[0].results;
console.log(`Total de leads no banco D1: ${rows.length}`);

const activePhones = new Map();
const triagemLeads = [];

for (const r of rows) {
  let data = {};
  try { data = JSON.parse(r.data_json); } catch {}
  const rawPhone = data.whatsapp || r.whatsapp || '';
  const phone = getCanonicalPhone(rawPhone);
  
  if (r.status_id === 'minerado' || data.status_id === 'minerado') {
    triagemLeads.push({ id: r.id, nome: r.nome, phone, rawPhone });
  } else {
    if (phone) {
      activePhones.set(phone, { id: r.id, nome: r.nome, status_id: r.status_id, rawPhone });
    }
  }
}

console.log(`Leads em Triagem (status_id='minerado'): ${triagemLeads.length}`);
console.log(`Telefones únicos nos leads do Pipeline ativo: ${activePhones.size}`);

const duplicadosParaRemover = [];

for (const t of triagemLeads) {
  if (t.phone && activePhones.has(t.phone)) {
    duplicadosParaRemover.push({
      triagem: t,
      existente: activePhones.get(t.phone)
    });
  }
}

console.log(`\n=======================================================`);
console.log(`🔍 Duplicados encontrados na Triagem: ${duplicadosParaRemover.length}`);
console.log(`=======================================================`);

duplicadosParaRemover.forEach((d, idx) => {
  console.log(`[${idx + 1}] Fone Canônico: ${d.triagem.phone}`);
  console.log(`   🚨 Na Triagem: "${d.triagem.nome}" (ID: ${d.triagem.id}, Tel: ${d.triagem.rawPhone})`);
  console.log(`   ✅ Já no CRM:  "${d.existente.nome}" (ID: ${d.existente.id}, Status: ${d.existente.status_id}, Tel: ${d.existente.rawPhone})`);
});

if (duplicadosParaRemover.length > 0) {
  const idsParaDeletar = duplicadosParaRemover.map(d => `'${d.triagem.id}'`).join(',');
  console.log(`\nRemovendo os ${duplicadosParaRemover.length} leads duplicados da Triagem...`);
  const deleteSql = `DELETE FROM leads WHERE id IN (${idsParaDeletar});`;
  execSync(`npx wrangler d1 execute meu-crm-db --remote --command="${deleteSql}"`, { stdio: 'inherit' });
  console.log(`✅ Leads duplicados apagados da triagem com sucesso!`);
} else {
  console.log('Nenhum lead duplicado encontrado na triagem.');
}
