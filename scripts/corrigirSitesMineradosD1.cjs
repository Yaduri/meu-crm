const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const {
  identificarTipoUrl,
  extrairInstagramUrl,
  extrairInstagramDeHtml,
  detectarSiteSuspenso,
} = require('./minerador/analisadorPresenca.cjs');

const dryRun = process.argv.includes('--dry-run');

async function tentarExtrairInstagramDePagina(url) {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return null;
    const html = await res.text();
    return extrairInstagramDeHtml(html);
  } catch {
    return null;
  }
}

async function main() {
  console.log('1. Lendo leads minerados do banco D1...');
  const output = execSync('npx wrangler d1 execute meu-crm-db --remote --command="SELECT id, nome, data_json FROM leads WHERE status_id = \'minerado\'"', {
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
    cwd: 'C:/Trabalhos/Meu CRM',
  });

  const jsonStart = output.indexOf('[\n  {\n');
  if (jsonStart === -1) {
    throw new Error('Formato inesperado na resposta do wrangler d1 execute');
  }
  const rows = JSON.parse(output.slice(jsonStart))[0].results;
  console.log(`Total de leads na Triagem (status_id = 'minerado'): ${rows.length}`);

  const updates = [];
  let corrigidos = 0;

  for (const r of rows) {
    let d = {};
    try { d = JSON.parse(r.data_json); } catch { continue; }

    const siteOriginal = d.website || d.site_atual || '';
    if (!siteOriginal) continue;

    const analise = identificarTipoUrl(siteOriginal);
    const isSuspenso = detectarSiteSuspenso(siteOriginal, '');
    let mudou = false;

    if (analise.tipo === 'instagram') {
      const instaPerfil = extrairInstagramUrl(siteOriginal) || d.instagram;
      d.website = null;
      d.site_atual = null;
      if (instaPerfil) d.instagram = instaPerfil;
      d.presenca_digital = 'Só Instagram';
      d.diagnostico_presenca = 'Não possui site próprio; utiliza perfil do Instagram no Google Maps. Oportunidade alta para site institucional.';
      mudou = true;
    } else if (analise.tipo === 'whatsapp_direto') {
      d.website = null;
      d.site_atual = null;
      d.presenca_digital = 'Sem site (Oportunidade Alta)';
      d.diagnostico_presenca = 'Cadastrou link de WhatsApp direto no lugar de um website. Não possui site institucional.';
      mudou = true;
    } else if (analise.tipo === 'facebook') {
      d.website = null;
      d.site_atual = null;
      d.presenca_digital = 'Sem site (Oportunidade Alta)';
      d.diagnostico_presenca = 'Utiliza página do Facebook no lugar de website. Oportunidade excelente para profissionalização com site.';
      mudou = true;
    } else if (analise.tipo === 'link_agregador') {
      let instaPerfil = d.instagram || null;
      if (!instaPerfil) {
        instaPerfil = await tentarExtrairInstagramDePagina(analise.urlOriginal);
      }
      d.website = null;
      d.site_atual = null;
      if (instaPerfil) d.instagram = instaPerfil;
      d.presenca_digital = instaPerfil ? 'Só Instagram' : 'Sem site (Oportunidade Alta)';
      d.diagnostico_presenca = `Utiliza agregador de links (${siteOriginal}) sem domínio ou site próprio. Excelente oportunidade para landing page profissional.`;
      mudou = true;
    } else if (analise.tipo === 'agendador_diretorio') {
      let instaPerfil = d.instagram || null;
      if (!instaPerfil) {
        instaPerfil = await tentarExtrairInstagramDePagina(analise.urlOriginal);
      }
      d.website = null;
      d.site_atual = null;
      if (instaPerfil) d.instagram = instaPerfil;
      d.presenca_digital = 'Sem site (Oportunidade Alta)';
      d.diagnostico_presenca = `Utiliza apenas página de agendamento ou diretório de terceiros (${analise.host}) — não possui site próprio.`;
      mudou = true;
    } else if (analise.tipo === 'site_amador_gratuito') {
      const novoDiag = `Usa construtor gratuito/amador sem domínio próprio (${analise.host}) — oportunidade alta para site profissional.`;
      if (d.presenca_digital !== 'Site desatualizado/lento' || d.diagnostico_presenca !== novoDiag) {
        d.presenca_digital = 'Site desatualizado/lento';
        d.diagnostico_presenca = novoDiag;
        mudou = true;
      }
    } else if (isSuspenso) {
      const novoDiag = 'Site com hospedagem suspensa ou fora do ar — oportunidade urgente de recuperação.';
      if (d.presenca_digital !== 'Site desatualizado/lento' || d.diagnostico_presenca !== novoDiag) {
        d.presenca_digital = 'Site desatualizado/lento';
        d.diagnostico_presenca = novoDiag;
        mudou = true;
      }
    }

    if (mudou) {
      corrigidos++;
      d.updated_at = new Date().toISOString();
      updates.push({
        id: r.id,
        nome: r.nome,
        tipoDetectado: isSuspenso ? 'suspenso' : analise.tipo,
        siteAntigo: siteOriginal,
        siteNovo: d.website,
        presencaNova: d.presenca_digital,
        instagram: d.instagram || null,
        dataJson: JSON.stringify(d),
      });
    }
  }

  console.log(`\nIdentificados ${corrigidos} leads para atualização na Triagem.`);
  for (const u of updates) {
    console.log(` - [${u.tipoDetectado}] ${u.nome}: "${u.siteAntigo}" -> site=${u.siteNovo || 'null'} | presenca="${u.presencaNova}" | ig=${u.instagram || 'null'}`);
  }

  if (dryRun || updates.length === 0) {
    console.log(dryRun ? '\n[DRY-RUN] Nenhuma alteração gravada no banco.' : '\nNenhum lead precisa de correção.');
    return;
  }

  // Gera script SQL em lotes para atualizar o banco D1
  const sqlFile = path.join(__dirname, 'temp_fix_minerados.sql');
  const nowIso = new Date().toISOString();
  const sqlStatements = updates.map(u => {
    const escapedJson = u.dataJson.replace(/'/g, "''");
    return `UPDATE leads SET data_json = '${escapedJson}', updated_at = '${nowIso}' WHERE id = '${u.id}';`;
  });

  // Executa em fatias de 20 para evitar limites do wrangler
  const BATCH_SIZE = 20;
  for (let i = 0; i < sqlStatements.length; i += BATCH_SIZE) {
    const slice = sqlStatements.slice(i, i + BATCH_SIZE);
    fs.writeFileSync(sqlFile, slice.join('\n'), 'utf8');
    console.log(`Aplicando lote ${Math.floor(i / BATCH_SIZE) + 1}/${Math.ceil(sqlStatements.length / BATCH_SIZE)} (${slice.length} leads)...`);
    execSync(`npx wrangler d1 execute meu-crm-db --remote --file="${sqlFile}"`, {
      cwd: 'C:/Trabalhos/Meu CRM',
      stdio: 'inherit',
    });
  }

  if (fs.existsSync(sqlFile)) {
    fs.unlinkSync(sqlFile);
  }

  console.log(`\n✅ Sucesso! ${corrigidos} leads da Triagem corrigidos no D1.`);
}

main().catch(err => {
  console.error('Erro:', err);
  process.exit(1);
});