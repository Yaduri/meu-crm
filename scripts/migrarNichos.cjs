const { execSync } = require('child_process');

function normalizarNicho(nicho) {
  if (!nicho) return 'Geral';
  const trimmed = nicho.trim();
  if (!trimmed) return 'Geral';

  const preposicoes = new Set(['de', 'da', 'do', 'das', 'dos', 'em', 'e', 'para', 'com', 'a', 'o']);
  return trimmed
    .split(/\s+/)
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (index > 0 && preposicoes.has(lower)) {
        return lower;
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

// Queries específicas para o D1
const mapSubstituicoes = [
  { de: 'estética', para: 'Estética' },
  { de: 'advocacia', para: 'Advocacia' },
  { de: 'cirurgia', para: 'Cirurgia' },
  { de: 'clínica médica', para: 'Clínica Médica' },
  { de: 'massagem', para: 'Massagem' },
  { de: 'massoterapia', para: 'Massoterapia' },
  { de: 'odontologia', para: 'Odontologia' },
  { de: 'psicologia', para: 'Psicologia' },
  { de: 'loja de carros seminovos', para: 'Loja de Carros Seminovos' },
  { de: 'centro de saúde e beleza', para: 'Centro de Saúde e Beleza' },
  { de: 'saúde e segurança ocupacional', para: 'Saúde e Segurança Ocupacional' },
  { de: 'serviço de saúde mental', para: 'Serviço de Saúde Mental' },
  { de: 'imoveis', para: 'Imóveis' },
  { de: 'Imoveis', para: 'Imóveis' },
];

for (const item of mapSubstituicoes) {
  console.log(`Normalizando "${item.de}" -> "${item.para}"...`);
  const sql = `UPDATE leads SET nicho = '${item.para}', data_json = json_set(data_json, '$.nicho', '${item.para}') WHERE nicho = '${item.de}';`;
  try {
    execSync(`npx wrangler d1 execute meu-crm-db --remote --command="${sql}"`, { stdio: 'inherit' });
  } catch (err) {
    console.error(`Erro ao atualizar ${item.de}:`, err.message);
  }
}

console.log('Migração de nichos concluída!');
