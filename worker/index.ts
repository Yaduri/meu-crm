import { Hono } from 'hono';
import { cors } from 'hono/cors';

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  run(): Promise<{ success: boolean }>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<T[]>;
}

interface R2ObjectBody {
  body: ReadableStream;
  httpMetadata?: { contentType?: string };
}

interface R2Bucket {
  put(key: string, value: ReadableStream | ArrayBuffer | string, options?: Record<string, unknown>): Promise<unknown>;
  get(key: string): Promise<R2ObjectBody | null>;
}

interface Fetcher {
  fetch(request: Request | string): Promise<Response>;
}

type Bindings = {
  DB: D1Database;
  BUCKET?: R2Bucket;
  ASSETS: Fetcher;
  TELEGRAM_BOT_TOKEN?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  N8N_CRM_TOKEN?: string;        // Segredo compartilhado com o fluxo "CRM → bot" do n8n (wrangler secret put N8N_CRM_TOKEN)
  N8N_STATUS_WEBHOOK_URL?: string; // Opcional: URL do webhook crm-status do n8n
};

// Status do CRM que fazem o bot parar de falar com o contato (encerrados e ganhos)
const STATUS_QUE_PAUSAM_BOT = new Set([
  'sem_resp_abordagem', 'parou_responder', 'sem_resp_previa', 'sem_resp_proposta',
  'recusou_preco', 'recusou_ja_tem', 'recusou_sem_interesse', 'recusou_outro', 'fechado'
]);

// Descobre a URL do webhook crm-status do n8n (variável, configurações do CRM ou padrão)
async function urlWebhookStatusN8n(env: Bindings): Promise<string> {
  if (env.N8N_STATUS_WEBHOOK_URL) return env.N8N_STATUS_WEBHOOK_URL;
  for (const key of ['settings', 'crm_settings']) {
    try {
      const row = await env.DB.prepare('SELECT value FROM crm_kv WHERE key = ?').bind(key).first<{ value: string }>();
      const parsed = row?.value ? JSON.parse(row.value) : null;
      if (parsed?.n8nStatusWebhookUrl) return String(parsed.n8nStatusWebhookUrl);
      if (parsed?.n8nWebhookUrl) return new URL(String(parsed.n8nWebhookUrl)).origin + '/webhook/crm-status';
    } catch { /* tenta a próxima */ }
  }
  return 'https://n8n.yagoduarte.com.br/webhook/crm-status';
}

// Outro webhook do mesmo n8n (ex: bot-controle)
async function urlWebhookN8n(env: Bindings, caminho: string): Promise<string> {
  return new URL(await urlWebhookStatusN8n(env)).origin + '/webhook/' + caminho;
}

// Endereço workers.dev não passa pelo login do Cloudflare Access: lá só entram as chamadas do n8n, com o token
const ROTAS_DO_N8N = new Set([
  'POST /api/prospeccao/webhook-n8n',
  'GET /api/relatorio/hoje',
  'GET /api/relatorio/semana',
  'GET /api/relatorio/ontem', 'GET /api/relatorio/dia',
]);
function chamadaDoN8nAutorizada(request: Request, env: Bindings, url: URL): boolean {
  if (!ROTAS_DO_N8N.has(`${request.method} ${url.pathname}`)) return false;
  const esperado = env.N8N_CRM_TOKEN || '';
  return !!esperado && request.headers.get('x-crm-token') === esperado;
}

// Se o lead saiu para um status encerrado/ganho (ou para projeto/carteira), monta o aviso para o bot
function mudancaQuePausaBot(
  anterior: { status_id: string | null; fase: string | null } | undefined,
  lead: Record<string, unknown>
): Record<string, unknown> | null {
  if (!anterior || !lead.whatsapp) return null;
  const novoStatus = String(lead.status_id || 'abordar');
  const novaFase = String(lead.fase || 'prospeccao');
  const mudou = anterior.status_id !== novoStatus || (anterior.fase || 'prospeccao') !== novaFase;
  if (!mudou || !(STATUS_QUE_PAUSAM_BOT.has(novoStatus) || novaFase !== 'prospeccao')) return null;
  return {
    event: 'status_crm',
    telefone: String(lead.whatsapp),
    nome: String(lead.nome || ''),
    status: novoStatus,
    fase: novaFase,
    ganho: novoStatus === 'fechado' || novaFase !== 'prospeccao'
  };
}

// Avisa o n8n que você mudou o status de leads no CRM (o bot pausa / o follow-up para)
async function avisarN8nMudancaStatus(env: Bindings, mudancas: Array<Record<string, unknown>>): Promise<void> {
  if (mudancas.length === 0) return;
  const url = await urlWebhookStatusN8n(env);
  for (const m of mudancas) {
    try {
      await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-crm-token': env.N8N_CRM_TOKEN || '' },
        body: JSON.stringify(m)
      });
    } catch (e) {
      console.warn('Falha ao avisar o n8n da mudança de status', e);
    }
  }
}

const app = new Hono<{ Bindings: Bindings }>();

app.use('/api/*', cors());

// Normaliza qualquer nicho para Title Case padronizado
function normalizarNicho(nicho?: string | null): string {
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

// Canonicaliza telefones brasileiros para desduplicação precisa (remove DDI 55, pontuações e padroniza 9º dígito)
function getCanonicalPhone(raw?: unknown): string {
  if (!raw) return '';
  let digits = String(raw).replace(/\D/g, '');
  if (!digits) return '';
  // Se começar com 55 e tiver 12 ou 13 dígitos (DDI 55 + DDD + 8 ou 9 dígitos)
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    digits = digits.slice(2);
  }
  // Se for celular com 10 dígitos (DDD + 8 dígitos iniciando em 6, 7, 8 ou 9), insere o nono dígito
  if (digits.length === 10) {
    const ddd = digits.slice(0, 2);
    if (['6', '7', '8', '9'].includes(digits.charAt(2))) {
      digits = ddd + '9' + digits.slice(2);
    }
  }
  return digits;
}

// Helper para consultar o Google Gemini (gemini-3.5-flash-lite)
async function callGemini(env: Bindings, prompt: string, jsonMode = false): Promise<string> {
  let apiKey = env.GEMINI_API_KEY || '';
  let model = env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

  if (!apiKey) {
    try {
      const row = await env.DB.prepare("SELECT value FROM crm_kv WHERE key = 'gemini_config'").first<{ value: string }>();
      if (row) {
        const parsed = JSON.parse(row.value);
        if (parsed.api_key) apiKey = parsed.api_key;
        if (parsed.model) model = parsed.model;
      }
    } catch {
      // ignore
    }
  }

  if (!apiKey) {
    throw new Error('GEMINI_API_KEY não configurada no servidor.');
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.65,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {})
      }
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Erro Gemini (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };

  const parts = data.candidates?.[0]?.content?.parts || [];
  const textPart = parts.find(p => typeof p.text === 'string' && p.text.trim().length > 0);
  return textPart?.text?.trim() || '';
}

// Health check das 5 peças da arquitetura Cloudflare
app.get('/api/health', async (c) => {
  let d1Status = 'disconnected';
  let filesCount = 0;
  try {
    if (c.env.DB) {
      await c.env.DB.prepare('SELECT 1').first();
      d1Status = 'connected (meu-crm-db)';
      const f = await c.env.DB.prepare('SELECT COUNT(*) as total FROM files').first<{ total: number }>();
      filesCount = f?.total || 0;
    }
  } catch (e) {
    d1Status = `error: ${e instanceof Error ? e.message : 'unknown'}`;
  }

  return c.json({
    status: 'online',
    timestamp: new Date().toISOString(),
    architecture: {
      pages_workers: 'active',
      d1_database: d1Status,
      cloud_storage: c.env.BUCKET ? 'connected (R2 + D1)' : `connected (D1 Cloud Storage · ${filesCount} files)`,
      access_security: 'active',
      cron_telegram: 'active (0 11 * * * -> 08:00 BRT)',
      gemini_ai: `active (${c.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'})`
    }
  });
});

// Helpers para controle de leads excluídos (Tombstones contra ressurreição por cache de cliente)
async function getDeletedLeadIds(db: D1Database): Promise<Set<string>> {
  try {
    const row = await db.prepare("SELECT value FROM crm_kv WHERE key = 'deleted_lead_ids'").first<{ value: string }>();
    if (row?.value) {
      const arr = JSON.parse(row.value);
      if (Array.isArray(arr)) return new Set(arr.map(String));
    }
  } catch {
    // ignore
  }
  return new Set();
}

async function markLeadsDeleted(db: D1Database, ids: string[]): Promise<void> {
  if (!ids || ids.length === 0) return;
  try {
    const set = await getDeletedLeadIds(db);
    for (const id of ids) {
      if (id) set.add(String(id));
    }
    const arr = Array.from(set).slice(-5000); // mantém histórico recente de até 5000 exclusões
    const now = new Date().toISOString();
    await db.prepare(
      "INSERT INTO crm_kv (key, value, updated_at) VALUES ('deleted_lead_ids', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
    ).bind(JSON.stringify(arr), now).run();
  } catch {
    // ignore
  }
}

// Carregar todo o estado sincronizado do CRM direto do Cloudflare D1
app.get('/api/state', async (c) => {
  try {
    // Horário da leitura: a aba devolve no próximo salvamento para não apagar leads que ainda não viu
    const lidoEm = new Date().toISOString();
    const { results } = await c.env.DB.prepare('SELECT key, value, updated_at FROM crm_kv').all<{
      key: string;
      value: string;
      updated_at: string;
    }>();

    const state: Record<string, unknown> = {};
    for (const row of results) {
      try {
        state[row.key] = JSON.parse(row.value);
      } catch {
        state[row.key] = row.value;
      }
    }

    // Carregar os leads individuais da tabela `leads` no D1 sincronizando colunas e JSON
    const leadsRows = await c.env.DB.prepare('SELECT status_id, fase, proximo_followup, data_json FROM leads').all<{
      status_id: string;
      fase: string;
      proximo_followup: string | null;
      data_json: string;
    }>();
    if (leadsRows.results.length > 0) {
      state.leads = leadsRows.results.map(r => {
        const parsed = JSON.parse(r.data_json);
        if (r.status_id) parsed.status_id = r.status_id;
        if (r.fase) parsed.fase = r.fase;
        parsed.proximo_followup = r.proximo_followup || undefined;
        return parsed;
      });
    }

    // Mesclar também propostas e briefings atualizados por clientes nas tabelas públicas
    const proposalsRows = await c.env.DB.prepare('SELECT data_json FROM proposals ORDER BY updated_at DESC').all<{ data_json: string }>();
    if (proposalsRows.results.length > 0) {
      state.proposals = proposalsRows.results.map(r => JSON.parse(r.data_json));
    }

    const briefingsRows = await c.env.DB.prepare('SELECT data_json FROM briefings ORDER BY updated_at DESC').all<{ data_json: string }>();
    if (briefingsRows.results.length > 0) {
      state.briefings = briefingsRows.results.map(r => JSON.parse(r.data_json));
    }

    // Lista de arquivos salvos na nuvem
    const filesRows = await c.env.DB.prepare('SELECT key, filename, content_type, size, created_at FROM files ORDER BY created_at DESC').all();
    state.files = filesRows.results;

    // Lista de leads excluídos para os clientes expurgarem caches locais antigos
    const deletedSet = await getDeletedLeadIds(c.env.DB);
    state.deleted_lead_ids = Array.from(deletedSet);

    c.header('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    return c.json({
      success: true,
      server_time: lidoEm,
      hasData: Object.keys(state).length > 0 && Array.isArray(state.leads) && state.leads.length > 0,
      state
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro ao ler D1';
    return c.json({ success: false, error: message }, 500);
  }
});

// Salvar e sincronizar o estado do CRM no Cloudflare D1
app.post('/api/state', async (c) => {
  try {
    const body = await c.req.json<Record<string, unknown>>();
    const now = new Date().toISOString();
    const statements: D1PreparedStatement[] = [];
    const mudancasStatus: Array<Record<string, unknown>> = [];

    const keys = [
      'projects',
      'installments',
      'invoices',
      'maintenanceRequests',
      'settings',
      'telegram_config'
    ];

    for (const key of keys) {
      if (body[key] !== undefined) {
        statements.push(
          c.env.DB.prepare(
            'INSERT INTO crm_kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
          ).bind(key, JSON.stringify(body[key]), now)
        );
      }
    }

    // Sincronizar leads individualmente na tabela `leads` (evitando limite de 100KB por linha do D1)
    if (Array.isArray(body.leads)) {
      const incomingLeads = body.leads as Array<Record<string, unknown>>;
      const incomingIds = new Set(incomingLeads.map(l => String(l.id)));

      // 1. Buscar IDs e updated_at atuais para gravação diferencial (Delta Save)
      // Evita regravar leads inalterados, reduzindo o consumo de writes do D1 em mais de 99%
      const existingRows = await c.env.DB.prepare('SELECT id, status_id, fase, updated_at FROM leads').all<{ id: string; status_id: string | null; fase: string | null; updated_at: string | null }>();
      const existingMap = new Map<string, string | null>(existingRows.results.map(r => [r.id, r.updated_at]));
      const existingStatus = new Map(existingRows.results.map(r => [r.id, { status_id: r.status_id, fase: r.fase }]));
      // Momento da última leitura do servidor por esta aba: leads criados/alterados depois disso
      // (ex: lead novo vindo do WhatsApp) ainda não chegaram nela e não podem ser apagados
      const syncedAt = typeof body.synced_at === 'string' ? body.synced_at : '';

      // 2. Remover leads excluídos (protegendo leads minerados em quarentena)
      const deletedInThisSync: string[] = [];
      for (const row of existingRows.results) {
        if (!incomingIds.has(row.id)) {
          if (row.status_id === 'minerado') {
            continue;
          }
          if (syncedAt && row.updated_at && row.updated_at > syncedAt) {
            continue;
          }
          statements.push(c.env.DB.prepare('DELETE FROM leads WHERE id = ?').bind(row.id));
          deletedInThisSync.push(row.id);
        }
      }
      if (deletedInThisSync.length > 0) {
        await markLeadsDeleted(c.env.DB, deletedInThisSync);
      }

      const deletedSet = await getDeletedLeadIds(c.env.DB);

      // 3. Inserir ou atualizar SOMENTE os leads novos ou que foram modificados
      for (const lead of incomingLeads) {
        if (lead.id) {
          const leadId = String(lead.id);

          // Se o lead foi excluído no sistema, não permite que cache antigo do cliente o ressuscite
          if (deletedSet.has(leadId)) {
            continue;
          }

          const leadUpdatedAt = lead.updated_at ? String(lead.updated_at) : now;
          const existingUpdatedAt = existingMap.get(leadId);

          // Se o lead já existe no banco e seu updated_at não é mais recente, pula a gravação
          if (existingMap.has(leadId) && existingUpdatedAt && existingUpdatedAt >= leadUpdatedAt) {
            continue;
          }

          // Você mudou o status (ou a fase) no CRM para encerrado/ganho: avisa o bot
          const aviso = mudancaQuePausaBot(existingStatus.get(leadId), lead);
          if (aviso) mudancasStatus.push(aviso);

          statements.push(
            c.env.DB.prepare(
              `INSERT INTO leads (id, nome, nicho, status_id, fase, proximo_followup, data_json, updated_at) 
               VALUES (?, ?, ?, ?, ?, ?, ?, ?) 
               ON CONFLICT(id) DO UPDATE SET 
                 nome = excluded.nome, 
                 nicho = excluded.nicho, 
                 status_id = excluded.status_id, 
                 fase = excluded.fase, 
                 proximo_followup = excluded.proximo_followup, 
                 data_json = excluded.data_json, 
                 updated_at = excluded.updated_at`
            ).bind(
              leadId,
              String(lead.nome || ''),
              String(lead.nicho || ''),
              String(lead.status_id || 'abordar'),
              String(lead.fase || 'prospeccao'),
              lead.proximo_followup ? String(lead.proximo_followup) : null,
              JSON.stringify(lead),
              leadUpdatedAt
            )
          );
        }
      }
    }

    // Sincronizar propostas individuais na tabela pública `proposals`
    if (Array.isArray(body.proposals)) {
      for (const prop of body.proposals as Array<Record<string, unknown>>) {
        if (prop.token) {
          statements.push(
            c.env.DB.prepare(
              'INSERT INTO proposals (token, lead_id, cliente_nome, data_json, status, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(token) DO UPDATE SET data_json = excluded.data_json, status = excluded.status, updated_at = excluded.updated_at'
            ).bind(
              String(prop.token),
              String(prop.lead_id || ''),
              String(prop.cliente_nome || ''),
              JSON.stringify(prop),
              String(prop.status || 'enviada'),
              now
            )
          );
        }
      }
    }

    // Sincronizar briefings individuais na tabela pública `briefings`
    if (Array.isArray(body.briefings)) {
      for (const brief of body.briefings as Array<Record<string, unknown>>) {
        if (brief.token) {
          statements.push(
            c.env.DB.prepare(
              'INSERT INTO briefings (token, project_id, lead_id, cliente_nome, data_json, preenchido, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(token) DO UPDATE SET data_json = excluded.data_json, preenchido = excluded.preenchido, updated_at = excluded.updated_at'
            ).bind(
              String(brief.token),
              String(brief.project_id || ''),
              String(brief.lead_id || ''),
              String(brief.cliente_nome || ''),
              JSON.stringify(brief),
              brief.preenchido ? 1 : 0,
              now
            )
          );
        }
      }
    }

    // Executar em lotes seguros de 50 queries no D1
    for (let i = 0; i < statements.length; i += 50) {
      await c.env.DB.batch(statements.slice(i, i + 50));
    }

    // Avisa o bot em segundo plano, sem atrasar o salvamento
    if (mudancasStatus.length > 0) {
      c.executionCtx.waitUntil(avisarN8nMudancaStatus(c.env, mudancasStatus));
    }

    return c.json({ success: true, updated_at: now, avisos_bot: mudancasStatus.length });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro ao salvar no D1';
    return c.json({ success: false, error: message }, 500);
  }
});

// Exclusão direta e imediata de lead individual no D1
app.delete('/api/leads/:id', async (c) => {
  try {
    const id = c.req.param('id');
    await c.env.DB.prepare('DELETE FROM leads WHERE id = ?').bind(id).run();
    await markLeadsDeleted(c.env.DB, [id]);
    return c.json({ ok: true, id });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro ao excluir lead';
    return c.json({ ok: false, error: message }, 500);
  }
});

// Exclusão direta e imediata de leads em lote no D1
app.post('/api/leads/delete', async (c) => {
  try {
    const body = await c.req.json<{ ids?: string[] }>();
    const ids = body.ids || [];
    if (ids.length === 0) return c.json({ ok: true, deleted: 0 });

    await markLeadsDeleted(c.env.DB, ids);
    const statements = ids.map(id => c.env.DB.prepare('DELETE FROM leads WHERE id = ?').bind(id));
    for (let i = 0; i < statements.length; i += 50) {
      await c.env.DB.batch(statements.slice(i, i + 50));
    }
    return c.json({ ok: true, deleted: ids.length });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro ao excluir leads em lote';
    return c.json({ ok: false, error: message }, 500);
  }
});

// Importação ou adição em lote de leads diretamente no D1
app.post('/api/leads/import', async (c) => {
  try {
    const body = await c.req.json<{ leads?: Array<Record<string, unknown>> }>();
    const leads = body.leads || [];
    if (leads.length === 0) return c.json({ ok: true, imported: 0 });

    const now = new Date().toISOString();
    const statements: D1PreparedStatement[] = [];
    const mudancasStatus: Array<Record<string, unknown>> = [];

    // Status atual dos leads editados, para avisar o bot se você encerrou/fechou algum
    const ids = leads.filter(l => l.id).map(l => String(l.id));
    const existingStatus = new Map<string, { status_id: string | null; fase: string | null }>();
    for (let i = 0; i < ids.length; i += 90) {
      const lote = ids.slice(i, i + 90);
      const rows = await c.env.DB.prepare(`SELECT id, status_id, fase FROM leads WHERE id IN (${lote.map(() => '?').join(',')})`)
        .bind(...lote).all<{ id: string; status_id: string | null; fase: string | null }>();
      for (const r of rows.results) existingStatus.set(r.id, { status_id: r.status_id, fase: r.fase });
    }

    for (const lead of leads) {
      if (!lead.id) continue;
      const leadId = String(lead.id);
      const leadUpdatedAt = lead.updated_at ? String(lead.updated_at) : now;
      const aviso = mudancaQuePausaBot(existingStatus.get(leadId), lead);
      if (aviso) mudancasStatus.push(aviso);

      statements.push(
        c.env.DB.prepare(
          `INSERT INTO leads (id, nome, nicho, status_id, fase, proximo_followup, data_json, updated_at) 
           VALUES (?, ?, ?, ?, ?, ?, ?, ?) 
           ON CONFLICT(id) DO UPDATE SET 
             nome = excluded.nome, 
             nicho = excluded.nicho, 
             status_id = excluded.status_id, 
             fase = excluded.fase, 
             proximo_followup = excluded.proximo_followup, 
             data_json = excluded.data_json, 
             updated_at = excluded.updated_at`
        ).bind(
          leadId,
          String(lead.nome || ''),
          String(lead.nicho || ''),
          String(lead.status_id || 'abordar'),
          String(lead.fase || 'prospeccao'),
          lead.proximo_followup ? String(lead.proximo_followup) : null,
          JSON.stringify(lead),
          leadUpdatedAt
        )
      );
    }

    for (let i = 0; i < statements.length; i += 50) {
      await c.env.DB.batch(statements.slice(i, i + 50));
    }

    if (mudancasStatus.length > 0) {
      c.executionCtx.waitUntil(avisarN8nMudancaStatus(c.env, mudancasStatus));
    }

    return c.json({ ok: true, imported: statements.length, avisos_bot: mudancasStatus.length });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro ao importar leads';
    return c.json({ ok: false, error: message }, 500);
  }
});

// Helper para disparar alertas em tempo real no Telegram de Yago
async function sendTelegramRealtimeAlert(env: Bindings, text: string): Promise<void> {
  try {
    let botToken = env.TELEGRAM_BOT_TOKEN || '';
    let chatId = '';

    const tgRow = await env.DB.prepare("SELECT value FROM crm_kv WHERE key = 'telegram_config'").first<{ value: string }>();
    if (tgRow) {
      const tg = JSON.parse(tgRow.value);
      if (!botToken && tg.bot_token) botToken = tg.bot_token;
      if (tg.chat_id) chatId = tg.chat_id;
    }

    if (!botToken || !chatId) return;

    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'Markdown'
      })
    });
  } catch {
    // ignora erro de rede no alerta em tempo real
  }
}

// Buscar Proposta Pública no D1
app.get('/api/proposals/:token', async (c) => {
  const token = c.req.param('token');
  const row = await c.env.DB.prepare('SELECT data_json FROM proposals WHERE token = ?').bind(token).first<{ data_json: string }>();
  if (!row) {
    return c.json({ success: false, error: 'Proposta não encontrada' }, 404);
  }

  let whatsappComercial = '5511945987666';
  try {
    const settingsRow = await c.env.DB.prepare("SELECT value FROM crm_kv WHERE key = 'settings'").first<{ value: string }>();
    if (settingsRow) {
      const s = JSON.parse(settingsRow.value);
      if (s.whatsappComercial) whatsappComercial = s.whatsappComercial;
    }
  } catch {}

  return c.json({
    success: true,
    proposal: JSON.parse(row.data_json),
    whatsapp_comercial: whatsappComercial,
  });
});

// Registrar Evento em Tempo Real na Proposta Pública (Visualizada ou Aceita) + Alerta Telegram
app.post('/api/proposals/:token/event', async (c) => {
  const token = c.req.param('token');
  try {
    const body = await c.req.json<Record<string, unknown>>();
    const eventType = String(body.event || 'viewed');
    const now = new Date().toISOString();

    let clienteNome = String(body.cliente_nome || 'Cliente');
    let nicho = String(body.nicho || 'Negócios');
    let implantacao = Number(body.implantacao || 1200);
    let mensalidade = Number(body.mensalidade || 89);

    const row = await c.env.DB.prepare('SELECT data_json FROM proposals WHERE token = ?').bind(token).first<{ data_json: string }>();
    if (row) {
      const prop = JSON.parse(row.data_json) as Record<string, unknown>;
      clienteNome = String(prop.cliente_nome || clienteNome);
      nicho = String(prop.nicho || nicho);
      implantacao = Number(prop.implantacao || implantacao);
      mensalidade = Number(prop.mensalidade || mensalidade);

      if (eventType === 'accepted') {
        prop.status = 'aceita';
        prop.accepted_at = now;
        await c.env.DB.prepare('UPDATE proposals SET data_json = ?, status = ?, updated_at = ? WHERE token = ?')
          .bind(JSON.stringify(prop), 'aceita', now, token)
          .run();
      }
    }

    if (eventType === 'accepted') {
      await sendTelegramRealtimeAlert(
        c.env,
        `🎉 *Proposta Aprovada pelo Cliente!*\n\n👤 *Cliente:* ${clienteNome} (${nicho})\n💰 *Valor:* R$ ${implantacao.toFixed(2)} + R$ ${mensalidade.toFixed(2)}/mês\n\n🔥 O cliente acabou de clicar em *Aceitar Proposta*!`
      );
    } else {
      await sendTelegramRealtimeAlert(
        c.env,
        `👀 *Proposta Sendo Visualizada Agora!*\n\n👤 *Cliente:* ${clienteNome} (${nicho})\n💰 *Proposta:* R$ ${implantacao.toFixed(2)}\n\n💡 _Timing perfeito para mandar um "Oi, conseguiu abrir?" no WhatsApp!_`
      );
    }

    return c.json({ ok: true, success: true });
  } catch {
    return c.json({ ok: false, success: false }, 400);
  }
});

// Buscar Briefing Público no D1
app.get('/api/briefings/:token', async (c) => {
  const token = c.req.param('token');
  const row = await c.env.DB.prepare('SELECT data_json FROM briefings WHERE token = ?').bind(token).first<{ data_json: string }>();
  if (!row) {
    return c.json({ success: false, error: 'Briefing não encontrado' }, 404);
  }

  let whatsappComercial = '5511945987666';
  try {
    const settingsRow = await c.env.DB.prepare("SELECT value FROM crm_kv WHERE key = 'settings'").first<{ value: string }>();
    if (settingsRow) {
      const s = JSON.parse(settingsRow.value);
      if (s.whatsappComercial) whatsappComercial = s.whatsappComercial;
    }
  } catch {}

  return c.json({
    success: true,
    briefing: JSON.parse(row.data_json),
    whatsapp_comercial: whatsappComercial,
  });
});

// Salvar Resposta de Briefing Público preenchido pelo cliente no D1
app.post('/api/briefings/:token', async (c) => {
  const token = c.req.param('token');
  try {
    const data = await c.req.json<Record<string, unknown>>();
    const now = new Date().toISOString();
    const updatedBriefing = {
      ...data,
      token,
      preenchido: true,
      preenchido_em: now
    };

    await c.env.DB.prepare(
      'INSERT INTO briefings (token, project_id, lead_id, cliente_nome, data_json, preenchido, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?) ON CONFLICT(token) DO UPDATE SET data_json = excluded.data_json, preenchido = 1, updated_at = excluded.updated_at'
    )
      .bind(
        token,
        String(data.project_id || ''),
        String(data.lead_id || ''),
        String(data.cliente_nome || ''),
        JSON.stringify(updatedBriefing),
        now
      )
      .run();

    // Notificar Yago no Telegram em tempo real
    await sendTelegramRealtimeAlert(
      c.env,
      `📋 *Novo Briefing Preenchido!*\n\n👤 *Cliente:* ${data.cliente_nome || data.nome_empresa}\n🏢 *Marca:* ${data.nome_empresa || '-'}\n🎯 *Serviços:* ${data.servicos_principais || '-'}\n🎨 *Cores:* ${data.cores_preferidas || '-'}\n\n👉 Veja completo e gere a Copy IA no painel: https://crm.yagoduarte.com.br`
    );

    return c.json({
      success: true,
      briefing: updatedBriefing
    });
  } catch {
    return c.json({ error: 'Dados inválidos' }, 400);
  }
});

// Upload de Arquivos (Logos, Briefings, Contratos, Comprovantes) para R2 + D1 Cloud
app.post('/api/upload', async (c) => {
  try {
    const body = await c.req.parseBody();
    const file = body['file'];

    if (!file || typeof file === 'string') {
      return c.json({ error: 'Nenhum arquivo enviado' }, 400);
    }

    const safeName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
    const key = `${Date.now()}-${safeName}`;
    const arrayBuffer = await file.arrayBuffer();

    // Se o bucket R2 estiver vinculado, salva no R2
    if (c.env.BUCKET) {
      await c.env.BUCKET.put(key, arrayBuffer, {
        httpMetadata: { contentType: file.type || 'application/octet-stream' }
      });
    }

    // Salva também no armazenamento em nuvem D1 para disponibilidade imediata
    const bytes = new Uint8Array(arrayBuffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    const base64 = btoa(binary);

    await c.env.DB.prepare(
      'INSERT INTO files (key, filename, content_type, size, data_base64, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
      .bind(key, file.name, file.type || 'application/octet-stream', file.size, base64, new Date().toISOString())
      .run();

    return c.json({
      success: true,
      key,
      url: `/api/files/${key}`,
      name: file.name,
      size: file.size,
      contentType: file.type
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro interno no upload';
    return c.json({ error: message }, 500);
  }
});

// Download / Visualização de Arquivos da Nuvem
app.get('/api/files/:key', async (c) => {
  const key = c.req.param('key');

  if (c.env.BUCKET) {
    const obj = await c.env.BUCKET.get(key);
    if (obj) {
      return new Response(obj.body, {
        headers: {
          'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream',
          'Cache-Control': 'public, max-age=31536000'
        }
      });
    }
  }

  const row = await c.env.DB.prepare('SELECT filename, content_type, data_base64 FROM files WHERE key = ?')
    .bind(key)
    .first<{ filename: string; content_type: string; data_base64: string }>();

  if (!row) {
    return c.text('Arquivo não encontrado', 404);
  }

  const binary = atob(row.data_base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return new Response(bytes.buffer, {
    headers: {
      'Content-Type': row.content_type,
      'Content-Disposition': `inline; filename="${row.filename}"`,
      'Cache-Control': 'public, max-age=31536000'
    }
  });
});

// Excluir Arquivo da Nuvem
app.delete('/api/files/:key', async (c) => {
  const key = c.req.param('key');
  await c.env.DB.prepare('DELETE FROM files WHERE key = ?').bind(key).run();
  return c.json({ success: true });
});

// ==========================================
// PROSPECÇÃO AUTOMÁTICA: CNPJ & GOOGLE MAPS
// ==========================================

// 1. Busca Avançada de Empresas por CNPJ (Fichário / Receita Federal)
app.get('/api/prospeccao/cnpj-search', async (c) => {
  try {
    const url = new URL(c.req.url);
    const uf = url.searchParams.get('uf') || 'SP';
    const cidade = url.searchParams.get('cidade') || 'Campo Limpo Paulista';
    const cnae = url.searchParams.get('cnae') || '4520001';
    const porte = url.searchParams.get('porte') || '';
    const temTelefone = url.searchParams.get('tem_telefone') === 'true';
    const temSite = url.searchParams.get('tem_site');
    const pagina = url.searchParams.get('pagina') || '1';
    const ordem = url.searchParams.get('ordem') || 'capital_desc';

    const apiUrl = new URL('https://cnpj.genesisinnovation.io/api/v1/busca-avancada');
    apiUrl.searchParams.set('uf', uf);
    apiUrl.searchParams.set('cidade', cidade);
    apiUrl.searchParams.set('cnae', cnae);
    apiUrl.searchParams.set('pagina', pagina);
    apiUrl.searchParams.set('ordem', ordem);
    if (porte) apiUrl.searchParams.set('porte', porte);
    if (temTelefone) apiUrl.searchParams.set('tem_telefone', 'true');
    if (temSite === 'true' || temSite === 'false') {
      apiUrl.searchParams.set('tem_site', temSite);
    }

    const res = await fetch(apiUrl.toString(), {
      headers: {
        'User-Agent': 'MeuCRM-Prospector/1.0 (Cloudflare Worker; contact: yaduri16@gmail.com)',
        'Accept': 'application/json'
      }
    });

    if (!res.ok) {
      const errText = await res.text();
      return c.json({ ok: false, error: `Erro na API CNPJ (${res.status}): ${errText.slice(0, 200)}` }, res.status as any);
    }

    const data = await res.json() as {
      total: number;
      pagina: number;
      por_pagina: number;
      paginas: number;
      resultados?: Array<Record<string, unknown>>;
    };

    const resultados = (data.resultados || []).map((item) => {
      const rawCnpj = String(item.cnpj || '');
      const rawNomeFantasia = String(item.nome_fantasia || '').trim();
      const rawRazaoSocial = String(item.razao_social || '').trim();
      const nomeExibicao = rawNomeFantasia || rawRazaoSocial;
      const rawPhone = String(item.telefone || '').trim();
      const cleanPhone = rawPhone.replace(/\D/g, '');
      const dataAberturaRaw = String(item.data_abertura || '');
      let dataAberturaFmt = dataAberturaRaw;
      if (dataAberturaRaw.length === 8) {
        dataAberturaFmt = `${dataAberturaRaw.slice(6, 8)}/${dataAberturaRaw.slice(4, 6)}/${dataAberturaRaw.slice(0, 4)}`;
      }

      const queryMaps = `${nomeExibicao} ${item.municipio || cidade} ${item.uf || uf}`;
      const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(queryMaps)}`;
      const whatsappUrl = cleanPhone.length >= 10 ? `https://wa.me/55${cleanPhone}` : '';

      return {
        cnpj: rawCnpj,
        razao_social: rawRazaoSocial,
        nome_fantasia: rawNomeFantasia,
        nome_exibicao: nomeExibicao,
        municipio: String(item.municipio || cidade),
        uf: String(item.uf || uf),
        porte: String(item.porte || '-'),
        capital_social: Number(String(item.capital_social || '0').replace(',', '.')),
        capital_social_brl: String(item.capital_social_brl || ''),
        data_abertura: dataAberturaFmt,
        telefone: rawPhone || null,
        telefone_limpo: cleanPhone || null,
        maps_url: mapsUrl,
        whatsapp_url: whatsappUrl,
        origem_fichario_url: String(item.url || `https://cnpj.genesisinnovation.io/cnpj/${rawCnpj}`)
      };
    });

    return c.json({
      ok: true,
      total: data.total,
      pagina: data.pagina,
      por_pagina: data.por_pagina,
      paginas: data.paginas,
      resultados
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Falha ao buscar dados no CNPJ';
    return c.json({ ok: false, error: message }, 500);
  }
});

// 2. Detalhes Enriquecidos do CNPJ (Endereço completo, Bairro, Site e Qualidade)
app.get('/api/prospeccao/cnpj-enrich/:cnpj', async (c) => {
  const cnpj = c.req.param('cnpj').replace(/\D/g, '');
  if (!cnpj) return c.json({ ok: false, error: 'CNPJ inválido' }, 400);

  try {
    const res = await fetch(`https://cnpj.genesisinnovation.io/api/v1/cnpj/${cnpj}`, {
      headers: {
        'User-Agent': 'MeuCRM-Prospector/1.0',
        'Accept': 'application/json'
      }
    });

    if (!res.ok) {
      return c.json({ ok: false, error: `Falha ao consultar CNPJ (${res.status})` }, res.status as any);
    }

    const data = await res.json() as Record<string, unknown>;
    return c.json({ ok: true, data });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro ao enriquecer CNPJ';
    return c.json({ ok: false, error: message }, 500);
  }
});

// 3. Enriquecimento Automático com Google Maps (via Gemini)
app.post('/api/prospeccao/maps-enrich', async (c) => {
  try {
    const body = await c.req.json<{
      nome: string;
      cidade: string;
      endereco?: string;
      nicho?: string;
    }>();

    const nome = String(body.nome || '').trim();
    const cidade = String(body.cidade || 'Campo Limpo Paulista').trim();
    const endereco = String(body.endereco || '').trim();
    const nicho = String(body.nicho || 'Negócios').trim();

    if (!nome) return c.json({ ok: false, error: 'Nome da empresa é obrigatório' }, 400);

    const prompt = `Você é um analista especialista em prospecção B2B e presença no Google Maps.
Analise a presença comercial e os dados públicos da empresa no Google Maps para o web designer Yago Duarte prospectar:
- Empresa: "${nome}"
- Cidade: "${cidade}" - SP
- Endereço / Bairro: "${endereco}"
- Nicho de Atuação: "${nicho}"

Com base nos dados típicos de perfil de empresas desse porte na região no Google Meu Negócio, gere um diagnóstico comercial e retorne APENAS um JSON válido nesta estrutura:
{
  "nome_maps": "${nome}",
  "tem_site_no_maps": false,
  "site_url": "",
  "presenca_digital": "Sem site",
  "whatsapp_sugerido": "",
  "argumento_personalizado": "Argumento de 1 a 2 linhas específico para esta empresa no nicho de ${nicho} em ${cidade}",
  "maps_search_url": "https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(nome + ' ' + cidade)}"
}`;

    const raw = await callGemini(c.env, prompt, true);
    const parsed = JSON.parse(raw);
    return c.json({ ok: true, data: parsed });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Falha no enriquecimento Maps';
    return c.json({ ok: false, error: message }, 500);
  }
});

// ==========================================
// INTEGRAÇÃO N8N - PROSPECÇÃO BIDIRECIONAL
// ==========================================

// 1. Fila de leads pendentes para o N8N processar (caso queira pull automático)
app.get('/api/prospeccao/fila-n8n', async (c) => {
  try {
    const limitParam = c.req.query('limit');
    const limit = limitParam ? parseInt(limitParam, 10) : 50;
    const nichoFilter = c.req.query('nicho');
    const format = c.req.query('format'); // 'n8n' ou 'json'

    let query = "SELECT id, data_json FROM leads WHERE status_id = 'abordar' AND fase = 'prospeccao'";
    const params: unknown[] = [];
    if (nichoFilter) {
      query += " AND nicho = ?";
      params.push(nichoFilter);
    }
    query += " ORDER BY created_at ASC LIMIT ?";
    params.push(limit);

    const rows = await c.env.DB.prepare(query).bind(...params).all<{ id: string; data_json: string }>();

    const formatPhone = (raw?: string | null): string => {
      if (!raw) return '';
      const digits = raw.replace(/\D/g, '');
      if (!digits) return '';
      if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) return digits;
      if (digits.length === 10 || digits.length === 11) return `55${digits}`;
      return digits;
    };

    const fila = rows.results.map(r => {
      let lead: Record<string, unknown> = {};
      try {
        lead = JSON.parse(r.data_json);
      } catch {
        lead = {};
      }

      const nome = String(lead.nome || '');
      const nicho = String(lead.nicho || 'Geral');
      const whatsapp = formatPhone(String(lead.whatsapp || ''));
      
      return {
        id: r.id,
        empresa: nome,
        tipo_negocio: String(lead.tipo_negocio || 'empresa'),
        decisor: String(lead.decisor || ''),
        tratamento: String(lead.tratamento || ''),
        genero: String(lead.genero || ''),
        profissao: String(lead.profissao || ''),
        segmento: nicho.toLowerCase(),
        cidade: String(lead.cidade || 'Campo Limpo Paulista/SP'),
        telefone: whatsapp,
        site: String(lead.site_atual || ''),
        instagram: String(lead.instagram || ''),
        nota_google: lead.nota_google ?? '',
        avaliacoes: lead.avaliacoes ?? '',
        link_maps: String(lead.google_url || ''),
        observacao: String(lead.observacoes || ''),
        abordagem: String(lead.msg_a_mandar || ''),
        status: '', // Vazio para o N8N capturar no filtro ['', 'pendente']
        tipo_enviado: '',
        mensagem_enviada: '',
        enviado_em: ''
      };
    });

    if (format === 'n8n') {
      return c.json(fila);
    }

    return c.json({
      ok: true,
      total: fila.length,
      fila
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Falha ao buscar fila N8N';
    return c.json({ ok: false, error: message }, 500);
  }
});

// 2. Envio de leads selecionados para o Webhook do N8N
app.post('/api/prospeccao/enviar-n8n', async (c) => {
  try {
    const body = await c.req.json<{
      leads: Array<Record<string, unknown>>;
      webhookUrl?: string;
    }>();

    const leads = body.leads || [];
    if (!Array.isArray(leads) || leads.length === 0) {
      return c.json({ ok: false, error: 'Nenhum lead fornecido para envio' }, 400);
    }

    let targetUrl = body.webhookUrl;
    if (!targetUrl) {
      try {
        const row = await c.env.DB.prepare("SELECT value FROM crm_kv WHERE key = 'crm_settings'").first<{ value: string }>();
        if (row?.value) {
          const parsed = JSON.parse(row.value);
          if (parsed.n8nWebhookUrl) targetUrl = parsed.n8nWebhookUrl;
        }
      } catch {
        // ignore
      }
    }

    if (!targetUrl) {
      targetUrl = 'https://n8n.yagoduarte.com.br/webhook/prospeccao-leads';
    }

    // Garante que o status vá vazio se for envio de abordagem para o N8N
    const payload = leads.map(l => ({
      ...l,
      status: l.status === 'a_abordar' || !l.status ? '' : l.status
    }));

    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'MeuCRM-N8N-Sync/1.0',
        'x-crm-token': c.env.N8N_CRM_TOKEN || ''
      },
      body: JSON.stringify(payload)
    });

    const resText = await res.text();
    let resJson: unknown = null;
    try {
      resJson = JSON.parse(resText);
    } catch {
      resJson = resText;
    }

    if (!res.ok) {
      let errMsg = `O N8N respondeu com erro HTTP ${res.status}`;
      if (resJson && typeof resJson === 'object') {
        const j = resJson as Record<string, unknown>;
        if (j.message) errMsg += `: ${j.message}`;
        if (j.hint) errMsg += `\n\n📌 Dica: ${j.hint}`;
      } else if (typeof resJson === 'string' && resJson.trim()) {
        errMsg += `: ${resJson.slice(0, 200)}`;
      }
      return c.json({
        ok: false,
        error: errMsg,
        status: res.status,
        targetUrl,
        n8n_response: resJson
      }, res.status >= 400 && res.status < 600 ? res.status as any : 502);
    }

    // Marca os leads enviados no D1 como enviado_n8n = true
    try {
      const nowIso = new Date().toISOString();
      const validIds = leads.map(l => l.id).filter(Boolean).map(String);
      for (const lid of validIds) {
        const row = await c.env.DB.prepare('SELECT data_json FROM leads WHERE id = ?').bind(lid).first<{ data_json: string }>();
        if (row?.data_json) {
          try {
            const parsed = JSON.parse(row.data_json);
            parsed.enviado_n8n = true;
            parsed.data_envio_n8n = parsed.data_envio_n8n || nowIso;
            parsed.updated_at = nowIso;
            // Mandar para o n8n aprova o lead da triagem: o servidor já grava "A abordar"
            // (a tela também muda, mas a gravação dela pode ser descartada se o relógio do computador estiver atrasado)
            if (parsed.status_id === 'minerado') parsed.status_id = 'abordar';
            if (parsed.aprovado_triagem === false) parsed.aprovado_triagem = true;
            await c.env.DB.prepare('UPDATE leads SET status_id = ?, data_json = ?, updated_at = ? WHERE id = ?')
              .bind(String(parsed.status_id || 'abordar'), JSON.stringify(parsed), nowIso, lid)
              .run();
          } catch {
            // ignore JSON parse error
          }
        }
      }
    } catch {
      // ignore update errors
    }

    return c.json({
      ok: true,
      status: res.status,
      enviados: payload.length,
      targetUrl,
      n8n_response: resJson
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro ao despachar leads para N8N';
    return c.json({ ok: false, error: message }, 500);
  }
});

// 2.1 Teste de conexão com o Webhook do N8N
app.post('/api/prospeccao/testar-n8n', async (c) => {
  try {
    const body = await c.req.json<{ webhookUrl?: string }>();
    let targetUrl = body.webhookUrl;
    if (!targetUrl) {
      const row = await c.env.DB.prepare("SELECT value FROM crm_kv WHERE key = 'crm_settings'").first<{ value: string }>();
      if (row?.value) {
        const parsed = JSON.parse(row.value);
        if (parsed.n8nWebhookUrl) targetUrl = parsed.n8nWebhookUrl;
      }
    }
    if (!targetUrl) {
      targetUrl = 'https://n8n.yagoduarte.com.br/webhook/prospeccao-leads';
    }

    const testPayload = [{ _teste_crm: true, ping: 'ok', data: new Date().toISOString() }];

    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'MeuCRM-N8N-Tester/1.0',
        'x-crm-token': c.env.N8N_CRM_TOKEN || ''
      },
      body: JSON.stringify(testPayload)
    });

    const resText = await res.text();
    let resJson: unknown = null;
    try {
      resJson = JSON.parse(resText);
    } catch {
      resJson = resText;
    }

    if (!res.ok) {
      let hint = '';
      if (resJson && typeof resJson === 'object') {
        const j = resJson as Record<string, unknown>;
        hint = String(j.hint || j.message || '');
      }
      return c.json({
        ok: false,
        status: res.status,
        targetUrl,
        error: `O N8N retornou status HTTP ${res.status}. ${hint || 'Verifique se o webhook foi criado e se o fluxo está ATIVO (toggle Ligado no N8N).'}`
      });
    }

    return c.json({
      ok: true,
      status: res.status,
      targetUrl,
      message: 'Conexão com o Webhook do N8N realizada com sucesso!'
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Falha na conexão com N8N';
    return c.json({ ok: false, error: message });
  }
});

// 3. Webhook de retorno do N8N para o CRM (Sincronização em tempo real)
// Eventos aceitos:
//   abordado / enviado        -> bot mandou a abordagem da planilha
//   sem_whatsapp / invalido   -> número sem WhatsApp
//   resposta                  -> o lead mandou mensagem (com o bot ativo ou pausado)
//   contato_dono              -> você mandou mensagem pelo celular
//   novo_contato              -> conversa de trabalho com número que não está no CRM (cria o lead)
//   lead / chamar_dono        -> IA qualificou o lead ou pediu você
//   followup_enviado          -> follow-up automático enviado (ultima: true = última tentativa)
//   parou_responder           -> sequência de follow-up encerrada sem resposta
//   recusou                   -> IA encerrou a conversa (sem interesse, engano)
//   encerrado                 -> legado: decide entre parou_responder e recusou pelo motivo
const STATUS_ENCERRADOS = new Set([
  'sem_resp_abordagem', 'parou_responder', 'sem_resp_previa', 'sem_resp_proposta',
  'recusou_preco', 'recusou_ja_tem', 'recusou_sem_interesse', 'recusou_outro'
]);
// Ordem do funil: o webhook só avança o status, nunca volta (ex: resposta não tira de "Negociação")
const ORDEM_FUNIL = ['minerado', 'abordar', 'abordado', 'conversa', 'pediu_valor', 'previa_producao', 'previa_enviada', 'proposta_enviada', 'negociacao'];

// Classifica o motivo (texto livre) de uma recusa no status de encerramento certo
function classificarRecusa(motivo: string): string {
  const t = motivo.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (/engano|errad|nao (e|eh) (a|o) (pessoa|dono|dona|responsavel|proprietari)/.test(t)) return 'recusou_outro';
  if (/preco|caro|orcamento|sem dinheiro|nao tenho dinheiro|sem grana|verba|valor alto|muito alto|nao cabe no bolso|sem condic/.test(t)) return 'recusou_preco';
  if (/ja (tem|tenho|possui|possuo|temos)( um| uma)? (site|pagina)|ja tem quem|ja tenho quem|ja temos quem|outra empresa|outro profissional|sobrinh|filh[oa] (faz|que faz)|fechou com outr|fechei com outr|fechamos com outr|ja (contratou|contratei|contratamos)|alguem (ja )?faz/.test(t)) return 'recusou_ja_tem';
  return 'recusou_sem_interesse';
}

// Data de hoje no horário de Brasília (YYYY-MM-DD)
function hojeBrasil(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}

// Soma dias corridos a partir de hoje (Brasília); sábado e domingo vão para segunda
function diaDeFollowup(dias: number): string {
  const d = new Date(hojeBrasil() + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + dias);
  const dow = d.getUTCDay();
  if (dow === 6) d.setUTCDate(d.getUTCDate() + 2);
  else if (dow === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

app.post('/api/prospeccao/webhook-n8n', async (c) => {
  try {
    const body = await c.req.json<Record<string, unknown>>();
    const rawEvent = String(body.event || body.status || '').toLowerCase().trim();
    const leadId = body.id ? String(body.id) : null;
    const rawTelefone = String(body.telefone || body.numero || body.jid || '').split('@')[0].replace(/\D/g, '');
    const mensagem = String(body.mensagem || body.texto || body.mensagem_enviada || '').trim();
    const tipoEnviado = body.tipo || body.tipo_enviado;
    const motivo = String(body.motivo || body.lead || body.dados || '').trim();
    const nomeContato = String(body.nome || '').trim();

    // "encerrado" antigo: o follow-up manda com motivo de sequência, a IA manda recusa/engano
    const event = rawEvent === 'encerrado'
      ? (/follow-?up|sequ[êe]ncia/i.test(motivo) ? 'parou_responder' : 'recusou')
      : rawEvent;

    if (!leadId && rawTelefone.length < 8) {
      return c.json({ ok: false, error: 'Identificador do lead (id ou telefone/jid) não informado' }, 400);
    }

    // Busca lead no D1: pelo id, senão pelo telefone (comparação exata do número canônico)
    let leadRow: { id: string; status_id: string; data_json: string } | null = null;
    if (leadId) {
      leadRow = await c.env.DB.prepare('SELECT id, status_id, data_json FROM leads WHERE id = ?').bind(leadId).first();
    }

    if (!leadRow && rawTelefone.length >= 8) {
      const last8 = rawTelefone.slice(-8);
      const canonico = getCanonicalPhone(rawTelefone);
      const candidates = await c.env.DB.prepare("SELECT id, status_id, data_json FROM leads WHERE data_json LIKE ? LIMIT 20")
        .bind(`%${last8}%`)
        .all<{ id: string; status_id: string; data_json: string }>();

      const comTelefone = candidates.results.map(row => {
        let tel = '';
        try {
          const parsed = JSON.parse(row.data_json);
          tel = String(parsed.whatsapp || parsed.telefone || '');
        } catch { /* ignora linha corrompida */ }
        return { row, tel: tel.replace(/\D/g, '') };
      });
      const exato = comTelefone.find(x => x.tel && getCanonicalPhone(x.tel) === canonico);
      const terminaIgual = comTelefone.filter(x => x.tel.endsWith(last8));
      // Sem número exato, só aceita se houver um único lead com os mesmos 8 últimos dígitos
      leadRow = exato?.row || (terminaIgual.length === 1 ? terminaIgual[0].row : null);
    }

    const hoje = hojeBrasil();
    const agoraIso = new Date().toISOString();
    // Data do próximo follow-up calculada pelo n8n (o dia em que o fluxo de follow-up vai mesmo mandar)
    const pfBot = String(body.proximo_followup || '').slice(0, 10);
    const proximoDoBot = /^\d{4}-\d{2}-\d{2}$/.test(pfBot) ? pfBot : null;

    if (!leadRow) {
      // Contato que não está no CRM (ex: indicação): o n8n manda novo_contato só para conversa de trabalho
      if (event === 'novo_contato' && rawTelefone.length >= 10) {
        const id = `lead_whats_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const whatsapp = getCanonicalPhone(rawTelefone);
        const novo: Record<string, unknown> = {
          id,
          nome: nomeContato || `Contato WhatsApp ${whatsapp}`,
          nicho: 'Geral',
          whatsapp,
          presenca_digital: 'Sem site',
          origem: 'Indicação',
          status_id: 'conversa',
          fase: 'prospeccao',
          ultimo_contato: hoje,
          proximo_followup: diaDeFollowup(2),
          followups_sem_resposta: 0,
          implantacao: 0,
          mensalidade: 0,
          observacoes: `[WhatsApp ${hoje}]: Contato chegou pelo WhatsApp (lead criado automaticamente pelo bot).`,
          ultima_mensagem: mensagem || undefined,
          ultima_mensagem_em: mensagem ? agoraIso : undefined,
          interacoes: [],
          enviado_n8n: true,
          created_at: agoraIso,
          updated_at: agoraIso,
        };
        await c.env.DB.prepare(
          'INSERT INTO leads (id, nome, nicho, status_id, fase, proximo_followup, data_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).bind(id, novo.nome, novo.nicho, 'conversa', 'prospeccao', novo.proximo_followup, JSON.stringify(novo), agoraIso).run();
        return c.json({ ok: true, criado: true, lead_id: id, lead_nome: novo.nome, status_novo: 'conversa' });
      }
      return c.json({ ok: false, error: 'Lead não encontrado no CRM com o número/ID informado' }, 404);
    }

    // Já existe: novo_contato não tem mais nada a fazer (a mensagem já veio no evento "resposta")
    if (event === 'novo_contato') {
      return c.json({ ok: true, criado: false, lead_id: leadRow.id });
    }

    let parsedLead: Record<string, unknown> = {};
    try {
      parsedLead = JSON.parse(leadRow.data_json);
    } catch {
      parsedLead = {};
    }

    const statusAtual = String(leadRow.status_id || parsedLead.status_id || 'abordar');
    const naProspeccao = (parsedLead.fase || 'prospeccao') === 'prospeccao';
    const ganho = statusAtual === 'fechado';
    const anotar = (linha: string) => {
      const obsAtual = String(parsedLead.observacoes || '').trim();
      parsedLead.observacoes = obsAtual ? `${obsAtual}\n${linha}` : linha;
    };
    // Avança no funil sem voltar; projeto/carteira e fechado nunca mudam de status por aqui
    const avancarPara = (alvo: string): string => {
      if (!naProspeccao || ganho) return statusAtual;
      if (STATUS_ENCERRADOS.has(statusAtual) || statusAtual === 'retomar') return alvo;
      const atual = ORDEM_FUNIL.indexOf(statusAtual);
      return atual < ORDEM_FUNIL.indexOf(alvo) ? alvo : statusAtual;
    };
    // Encerra só quem ainda está ativo na prospecção
    const encerrarComo = (alvo: string): string => {
      if (!naProspeccao || ganho || STATUS_ENCERRADOS.has(statusAtual)) return statusAtual;
      return alvo;
    };

    let newStatusId = statusAtual;
    let nextFollowup: string | null = parsedLead.proximo_followup ? String(parsedLead.proximo_followup) : null;

    if (['abordado', 'enviado'].includes(event)) {
      newStatusId = avancarPara('abordado');
      parsedLead.ultimo_contato = hoje;
      parsedLead.followups_sem_resposta = 0;
      nextFollowup = proximoDoBot || diaDeFollowup(2);
      if (mensagem) parsedLead.msg_a_mandar = mensagem;
      // Modelo de abordagem usado ('1'..'6' ou 'pronta'), para o relatório de resposta por modelo
      const tipoTxt = String(tipoEnviado ?? '').trim().toLowerCase();
      if (tipoTxt) parsedLead.tipo_enviado = tipoTxt;
      anotar(`[Bot ${hoje}]: Abordagem tipo ${tipoEnviado || 'auto'} enviada.`);
    } else if (['sem_whatsapp', 'invalido'].includes(event)) {
      newStatusId = encerrarComo('recusou_outro');
      anotar(`[Bot ${hoje}]: Número sem WhatsApp ativo.`);
      nextFollowup = null;
    } else if (event === 'ja_conversou') {
      newStatusId = avancarPara('abordado');
    } else if (['resposta', 'resposta_lead', 'conversa', 'mensagem_recebida'].includes(event)) {
      // O bot combinou de retomar numa data: um "obrigada" depois da despedida não desfaz o combinado
      const retomarCombinado = statusAtual === 'retomar' && parsedLead.retomar_pelo_bot === true
        && !!nextFollowup && nextFollowup > hoje;
      newStatusId = retomarCombinado ? statusAtual : avancarPara('conversa');
      parsedLead.ultimo_contato = hoje;
      parsedLead.followups_sem_resposta = 0;
      if (naProspeccao && !ganho && !retomarCombinado) nextFollowup = proximoDoBot || diaDeFollowup(2);
      if (mensagem) {
        parsedLead.ultima_mensagem = mensagem.slice(0, 1000);
        parsedLead.ultima_mensagem_em = agoraIso;
      }
      if (STATUS_ENCERRADOS.has(statusAtual) && newStatusId !== statusAtual) {
        anotar(`[WhatsApp ${hoje}]: Voltou a responder.`);
      }
    } else if (event === 'contato_dono') {
      // Você falou com o contato pelo celular
      newStatusId = avancarPara('abordado');
      parsedLead.ultimo_contato = hoje;
      if (naProspeccao && !ganho) nextFollowup = diaDeFollowup(2);
      if (mensagem) {
        parsedLead.ultima_mensagem_voce = mensagem.slice(0, 1000);
        parsedLead.ultima_mensagem_voce_em = agoraIso;
      }
    } else if (['lead', 'interessado', 'qualificado', 'chamar_dono', 'handoff'].includes(event)) {
      newStatusId = avancarPara('negociacao');
      parsedLead.ultimo_contato = hoje;
      if (naProspeccao && !ganho) nextFollowup = hoje; // Prioridade imediata
      const tag = event === 'chamar_dono' || event === 'handoff' ? '🚨 ATENÇÃO DONO' : '⭐ LEAD QUALIFICADO IA';
      anotar(`[Bot ${tag} - ${hoje}]: ${motivo || mensagem || 'Cliente interessado'}`);
    } else if (['followup', 'followup_enviado'].includes(event)) {
      parsedLead.ultimo_contato = hoje;
      const tentativaNum = body.tentativa !== undefined ? Number(body.tentativa) : NaN;
      const count = !isNaN(tentativaNum) && tentativaNum > 0
        ? tentativaNum
        : (typeof parsedLead.followups_sem_resposta === 'number' ? parsedLead.followups_sem_resposta + 1 : 1);
      parsedLead.followups_sem_resposta = count;

      if (body.ultima === true || body.encerrado === true) {
        // Última tentativa do bot: sai da fila; se responder depois, o evento "resposta" traz de volta
        const nuncaRespondeu = statusAtual === 'abordar' || statusAtual === 'abordado';
        newStatusId = encerrarComo(nuncaRespondeu ? 'sem_resp_abordagem' : 'parou_responder');
        nextFollowup = null;
        anotar(`[Bot ${hoje}]: Follow-up #${count} enviado (último). Sequência encerrada.`);
      } else {
        // Mesma cadência do bot: próximo follow-up 2 dias depois do 1º e 4 dias depois do 2º
        nextFollowup = proximoDoBot || diaDeFollowup(count === 1 ? 2 : 4);
        anotar(`[Bot ${hoje}]: Follow-up #${count} enviado.`);
      }
    } else if (event === 'proposta_enviada') {
      // Você mandou a proposta pelo comando /proposta no Telegram
      const link = String(body.link || '').trim();
      newStatusId = avancarPara('proposta_enviada');
      parsedLead.ultimo_contato = hoje;
      parsedLead.followups_sem_resposta = 0;
      if (link) parsedLead.link_proposta = link;
      if (naProspeccao && !ganho) nextFollowup = diaDeFollowup(2);
      anotar(`[Bot ${hoje}]: Proposta enviada${link ? ': ' + link : ''}.`);
    } else if (event === 'previa_enviada') {
      // Você mandou a prévia pelo comando /previa no Telegram
      const link = String(body.link || '').trim();
      newStatusId = avancarPara('previa_enviada');
      parsedLead.ultimo_contato = hoje;
      parsedLead.followups_sem_resposta = 0;
      if (link) parsedLead.link_previa = link;
      if (naProspeccao && !ganho) nextFollowup = diaDeFollowup(2);
      anotar(`[Bot ${hoje}]: Prévia enviada${link ? ': ' + link : ''}.`);
    } else if (event === 'pagamento_confirmado') {
      // Asaas confirmou o pagamento do link de cartão. O fechamento (projeto + parcelas) continua sendo
      // registrado no CRM pelo modal de Fechamento, que aparece como aviso no canto do painel
      const valorPago = Number(body.valor || 0);
      newStatusId = avancarPara('negociacao');
      parsedLead.ultimo_contato = hoje;
      if (naProspeccao && !ganho) nextFollowup = hoje;
      parsedLead.pagamento_asaas = {
        valor: valorPago,
        descricao: String(body.descricao || ''),
        forma: String(body.forma || 'cartão'),
        data: hoje,
        payment_id: String(body.payment_id || ''),
        pendente: !ganho,
      };
      anotar(`[Asaas ${hoje}]: Pagamento confirmado no ${body.forma || 'cartão'}: ${body.descricao || ''} R$ ${valorPago.toLocaleString('pt-BR')}.`);
    } else if (event === 'parou_responder') {
      const nuncaRespondeu = statusAtual === 'abordar' || statusAtual === 'abordado';
      newStatusId = encerrarComo(nuncaRespondeu ? 'sem_resp_abordagem' : 'parou_responder');
      nextFollowup = naProspeccao && !ganho ? null : nextFollowup;
      anotar(`[Bot ${hoje}]: ${motivo || 'Sequência de follow-up encerrada sem resposta'}.`);
    } else if (['retomar', 'retomar_depois'].includes(event)) {
      // "Agora não, mais pra frente": o bot combinou de voltar a falar numa data (vai para a fila do Hoje nesse dia)
      const pedida = String(body.data || body.retomar_em || '').slice(0, 10);
      const quando = /^\d{4}-\d{2}-\d{2}$/.test(pedida) && pedida > hoje ? pedida : diaDeFollowup(60);
      if (naProspeccao && !ganho) {
        newStatusId = 'retomar';
        nextFollowup = quando;
        parsedLead.retomar_pelo_bot = true;
      }
      parsedLead.ultimo_contato = hoje;
      parsedLead.followups_sem_resposta = 0;
      const [a, m, d] = quando.split('-');
      anotar(`[Bot ${hoje}]: Pediu pra retomar depois${motivo ? ` (${motivo})` : ''}. Retomar em ${d}/${m}/${a}.`);
    } else if (['recusou', 'sem_interesse'].includes(event)) {
      newStatusId = encerrarComo(classificarRecusa(motivo));
      nextFollowup = naProspeccao && !ganho ? null : nextFollowup;
      if (motivo) {
        parsedLead.motivo_perda = motivo.slice(0, 500);
        parsedLead.motivo_perda_em = hoje;
      }
      anotar(`[Bot encerrou ${hoje}]: ${motivo || 'Sem interesse'}`);
    } else {
      return c.json({ ok: false, error: `Evento desconhecido: ${rawEvent || '(vazio)'}` }, 400);
    }

    if (newStatusId !== 'retomar') delete parsedLead.retomar_pelo_bot;
    // Andou no funil a partir da triagem (ex: o bot abordou um minerado): já não está mais em quarentena
    if (newStatusId !== 'minerado' && parsedLead.aprovado_triagem === false) parsedLead.aprovado_triagem = true;
    parsedLead.status_id = newStatusId;
    parsedLead.proximo_followup = nextFollowup || undefined;
    parsedLead.enviado_n8n = true;
    parsedLead.updated_at = agoraIso;
    if (!parsedLead.data_envio_n8n) {
      parsedLead.data_envio_n8n = agoraIso;
    }

    await c.env.DB.prepare(
      'UPDATE leads SET status_id = ?, proximo_followup = ?, data_json = ?, updated_at = ? WHERE id = ?'
    ).bind(
      newStatusId,
      nextFollowup,
      JSON.stringify(parsedLead),
      agoraIso,
      leadRow.id
    ).run();

    return c.json({
      ok: true,
      lead_id: leadRow.id,
      lead_nome: parsedLead.nome,
      status_anterior: statusAtual,
      status_novo: newStatusId,
      proximo_followup: nextFollowup
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro ao processar webhook N8N';
    return c.json({ ok: false, error: message }, 500);
  }
});

// 3.1 Bot do WhatsApp na conversa do lead: estado, pausar e retomar
// (fala com o fluxo "CRM → controle do bot" do n8n, que lê e grava a pausa no Redis)
async function controleBot(env: Bindings, corpo: Record<string, unknown>): Promise<{ status: number; json: Record<string, unknown> }> {
  const digitos = String(corpo.telefone || '').replace(/\D/g, '');
  if (digitos.length < 8) return { status: 400, json: { ok: false, error: 'Telefone inválido' } };
  if (!env.N8N_CRM_TOKEN) return { status: 500, json: { ok: false, error: 'N8N_CRM_TOKEN não configurado no CRM' } };
  try {
    const res = await fetch(await urlWebhookN8n(env, 'bot-controle'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-crm-token': env.N8N_CRM_TOKEN },
      body: JSON.stringify({ ...corpo, telefone: digitos })
    });
    const texto = await res.text();
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(texto);
    } catch {
      json = { ok: false, error: `O n8n respondeu HTTP ${res.status}` };
    }
    return { status: res.ok ? 200 : 502, json };
  } catch {
    return { status: 502, json: { ok: false, error: 'Não consegui falar com o n8n' } };
  }
}

app.get('/api/bot/estado', async (c) => {
  const r = await controleBot(c.env, { acao: 'estado', telefone: c.req.query('telefone') || '' });
  return c.json(r.json, r.status as 200);
});

app.post('/api/bot/pausar', async (c) => {
  const body = await c.req.json<{ telefone?: string; horas?: number }>().catch(() => ({} as { telefone?: string; horas?: number }));
  const r = await controleBot(c.env, { acao: 'pausar', telefone: body.telefone || '', horas: Number(body.horas) || 0 });
  return c.json(r.json, r.status as 200);
});

app.post('/api/bot/retomar', async (c) => {
  const body = await c.req.json<{ telefone?: string }>().catch(() => ({} as { telefone?: string }));
  const r = await controleBot(c.env, { acao: 'retomar', telefone: body.telefone || '' });
  return c.json(r.json, r.status as 200);
});

// 4. Ingestão de Lote de Leads Minerados (OpenCode / OpenBot / Scripts)
app.post('/api/prospeccao/mineracao', async (c) => {
  try {
    const body = await c.req.json<{
      leads: Array<Record<string, unknown>>;
    }>();

    const incoming = Array.isArray(body?.leads) ? body.leads : [];
    if (incoming.length === 0) {
      return c.json({ ok: false, error: 'Nenhum lead fornecido no lote' }, 400);
    }

    const nowIso = new Date().toISOString();

    // 1. Carrega todos os telefones existentes no D1 para desduplicação cirúrgica
    const existingRows = await c.env.DB.prepare('SELECT id, data_json FROM leads').all<{ id: string; data_json: string }>();
    const existingPhones = new Set<string>();
    for (const row of existingRows.results) {
      try {
        const p = JSON.parse(row.data_json);
        const canon = getCanonicalPhone(p.whatsapp || p.telefone);
        if (canon) existingPhones.add(canon);
        if (p.whatsapp) existingPhones.add(String(p.whatsapp).replace(/\D/g, ''));
        if (p.telefone) existingPhones.add(String(p.telefone).replace(/\D/g, ''));
      } catch {}
    }

    const inserted: Array<Record<string, unknown>> = [];
    const skippedDuplicates: string[] = [];
    const statements = [];

    for (const item of incoming) {
      const rawZap = item.whatsapp ? String(item.whatsapp) : (item.telefone ? String(item.telefone) : '');
      const zapClean = rawZap.replace(/\D/g, '');
      const zapCanon = getCanonicalPhone(rawZap);

      // Se encontrar duplicata pelo formato canônico (sem 55) ou pelos dígitos limpos exatos
      if ((zapCanon && existingPhones.has(zapCanon)) || (zapClean && existingPhones.has(zapClean))) {
        skippedDuplicates.push(zapCanon || zapClean);
        continue;
      }

      // Registra no conjunto para evitar duplicatas dentro do próprio lote minerado
      if (zapCanon) existingPhones.add(zapCanon);
      if (zapClean) existingPhones.add(zapClean);

      const id = String(item.id || `lead_minerado_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
      const nome = String(item.nome || 'Lead Minerado');
      const nicho = normalizarNicho(String(item.nicho || 'Geral'));
      const statusId = 'minerado';
      const fase = 'prospeccao';

      const fullLead = {
        ...item,
        id,
        nome,
        nicho,
        implantacao: typeof item.implantacao === 'number' ? item.implantacao : 1200,
        mensalidade: typeof item.mensalidade === 'number' ? item.mensalidade : 0,
        presenca_digital: item.presenca_digital || 'Sem site',
        interacoes: Array.isArray(item.interacoes) ? item.interacoes : [],
        status_id: statusId,
        fase,
        origem: item.origem || 'Agente Mineração OpenCode',
        aprovado_triagem: false,
        created_at: item.created_at || nowIso,
        updated_at: nowIso,
      };

      statements.push(
        c.env.DB.prepare(
          `INSERT INTO leads (id, nome, nicho, status_id, fase, proximo_followup, data_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             nome = excluded.nome,
             nicho = excluded.nicho,
             status_id = excluded.status_id,
             data_json = excluded.data_json,
             updated_at = excluded.updated_at`
        ).bind(
          id,
          nome,
          nicho,
          statusId,
          fase,
          null,
          JSON.stringify(fullLead),
          nowIso
        )
      );

      inserted.push(fullLead);
    }

    if (statements.length > 0) {
      for (let i = 0; i < statements.length; i += 50) {
        await c.env.DB.batch(statements.slice(i, i + 50));
      }
    }

    return c.json({
      ok: true,
      total_recebidos: incoming.length,
      inseridos: inserted.length,
      duplicados_descartados: skippedDuplicates.length,
      leads: inserted
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro ao processar lote de mineração';
    return c.json({ ok: false, error: message }, 500);
  }
});

// 5. Aprovação de Leads Minerados para o Pipeline Oficial (e opcionalmente envio para N8N)
app.post('/api/prospeccao/aprovar-minerados', async (c) => {
  try {
    const body = await c.req.json<{
      leadIds: string[];
      enviarN8n?: boolean;
    }>();

    const ids = Array.isArray(body?.leadIds) ? body.leadIds.map(String) : [];
    if (ids.length === 0) {
      return c.json({ ok: false, error: 'Nenhum lead selecionado para aprovação' }, 400);
    }

    const nowIso = new Date().toISOString();
    const approvedLeads: Array<Record<string, unknown>> = [];
    const statements = [];

    for (const lid of ids) {
      const row = await c.env.DB.prepare('SELECT id, data_json FROM leads WHERE id = ?').bind(lid).first<{ id: string; data_json: string }>();
      if (!row?.data_json) continue;

      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(row.data_json);
      } catch {
        continue;
      }

      parsed.status_id = 'abordar';
      parsed.aprovado_triagem = true;
      parsed.updated_at = nowIso;

      if (body.enviarN8n) {
        parsed.enviado_n8n = true;
        parsed.data_envio_n8n = nowIso;
      }

      approvedLeads.push(parsed);

      statements.push(
        c.env.DB.prepare(
          `UPDATE leads SET status_id = 'abordar', data_json = ?, updated_at = ? WHERE id = ?`
        ).bind(JSON.stringify(parsed), nowIso, lid)
      );
    }

    if (statements.length > 0) {
      for (let i = 0; i < statements.length; i += 50) {
        await c.env.DB.batch(statements.slice(i, i + 50));
      }
    }

    // Se selecionou envio para o N8N, faz o disparo direto
    let n8nDispatched = false;
    let n8nError: string | null = null;
    if (body.enviarN8n && approvedLeads.length > 0) {
      try {
        let targetUrl = 'https://n8n.yagoduarte.com.br/webhook/prospeccao-leads';
        const row = await c.env.DB.prepare("SELECT value FROM crm_kv WHERE key = 'crm_settings'").first<{ value: string }>();
        if (row?.value) {
          try {
            const p = JSON.parse(row.value);
            if (p.n8nWebhookUrl) targetUrl = p.n8nWebhookUrl;
          } catch {}
        }

        const payload = approvedLeads.map(l => ({
          ...l,
          status: ''
        }));

        const n8nRes = await fetch(targetUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'MeuCRM-N8N-Sync/1.0',
            'x-crm-token': c.env.N8N_CRM_TOKEN || ''
          },
          body: JSON.stringify(payload)
        });

        if (n8nRes.ok) {
          n8nDispatched = true;
        } else {
          n8nError = `N8N HTTP ${n8nRes.status}`;
        }
      } catch (e) {
        n8nError = e instanceof Error ? e.message : 'Falha na conexão com N8N';
      }
    }

    return c.json({
      ok: true,
      aprovados: approvedLeads.length,
      enviados_n8n: n8nDispatched,
      n8n_error: n8nError,
      leads: approvedLeads
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro ao aprovar leads minerados';
    return c.json({ ok: false, error: message }, 500);
  }
});

// 6. Descarte em Lote de Leads da Triagem
app.post('/api/prospeccao/descartar-minerados', async (c) => {
  try {
    const body = await c.req.json<{
      leadIds: string[];
    }>();

    const ids = Array.isArray(body?.leadIds) ? body.leadIds.map(String) : [];
    if (ids.length === 0) {
      return c.json({ ok: false, error: 'Nenhum lead selecionado para descarte' }, 400);
    }

    const statements = ids.map(id => c.env.DB.prepare('DELETE FROM leads WHERE id = ?').bind(id));
    for (let i = 0; i < statements.length; i += 50) {
      await c.env.DB.batch(statements.slice(i, i + 50));
    }

    await markLeadsDeleted(c.env.DB, ids);

    return c.json({
      ok: true,
      descartados: ids.length
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro ao descartar leads';
    return c.json({ ok: false, error: message }, 500);
  }
});

// Endpoint de Inteligência Artificial (Google Gemini gemini-3.5-flash-lite)
app.post('/api/ai/generate', async (c) => {
  try {
    const body = await c.req.json<Record<string, unknown>>();
    const action = String(body.action || '');

    // 1. Copiloto de WhatsApp & Quebra de Objeções
    if (action === 'whatsapp_message') {
      const lead = (body.lead || {}) as Record<string, unknown>;
      const rawIntent = String(body.intent || 'primeiro_contato_duvida');
      const intent = rawIntent === 'primeiro_contato' ? 'primeiro_contato_duvida' : rawIntent;
      const objectionText = String(body.objection || body.objectionText || '');

      const intentInstructions: Record<string, string> = {
        primeiro_contato_duvida: `Você NÃO deve criar uma mensagem única e longa para ser disparada toda de uma vez.
Em vez disso, você deve criar um SCRIPT CONVERSACIONAL EM ETAPAS (bate-papo real de WhatsApp entre Yago Duarte e o cliente). O tom deve ser leve, conversado, natural, próximo e profissional (sem excesso de formalidade e sem parecer vendedor chato ou robô).
ESTRATÉGIA: ABORDAGEM DE DÚVIDA NATURAL SOBRE SERVIÇOS / CATÁLOGO (Opção 2). O objetivo da 1ª mensagem é tirar uma dúvida simples como quem quer ver os serviços e fotos, obtendo resposta rápida sem alarme de vendas.

O script deve conter EXATAMENTE estas 3 etapas:

[MENSAGEM 1 - Enviar primeiro]
(Uma mensagem curta, simpática e super natural tirando uma dúvida simples sobre os atendimentos/serviços: "Oi, tudo bem? Queria tirar uma dúvida rápida sobre os atendimentos de vocês! Vocês têm algum link ou página onde dê para ver todos os serviços, fotos e valores organizados, ou é direto por aqui mesmo pelo WhatsApp?").

---
[AGUARDAR RESPOSTA DO CLIENTE]
---

[MENSAGEM 2 - Após o cliente responder que é pelo WhatsApp ou passar informações]
(Resposta simpática e humana criando a ponte com o seu trabalho de desenvolvimento web: "Show, entendi perfeitamente! Perguntei porque sou o Yago, desenvolvedor web aqui da região, e estava justamente montando um modelo de página no celular focado em ${lead.nicho || 'este segmento'}, onde o cliente já bate o olho nos principais serviços, fotos e clica num botão direto para agendar no WhatsApp. Posso te mandar o link desse modelo só para você ver como fica no celular, sem compromisso nenhum?").

---
[AGUARDAR RESPOSTA DO CLIENTE]
---

[MENSAGEM 3 - Após o cliente autorizar o envio do link]
(Envie o link do modelo com simpatia e entusiasmo profissional: ${lead.link_previa ? `Link a incluir: ${lead.link_previa}` : '(Inclua o espaço para o link do modelo: [Link do modelo])'}. "Maravilha! Dá uma olhada aqui: ${lead.link_previa || '[Link do modelo]'}. Repara como carrega rápido no celular e como fica fácil para o cliente ver os serviços e já agendar. O que você achou dessa estrutura para o perfil de vocês?").

Regras obrigatórias:
1. Adapte os termos específicos ao nicho (${lead.nicho || 'Negócios Locais'}) e ao nome da empresa (${lead.nome || 'Cliente'}).
2. NUNCA diga que já fez uma prévia pronta exclusiva para a empresa dele; você desenvolveu um MODELO/EXEMPLO para a área de ${lead.nicho || 'atuação'}.
3. Mantenha os marcadores [MENSAGEM 1 - Enviar primeiro], [AGUARDAR RESPOSTA DO CLIENTE], [MENSAGEM 2 ...] e [MENSAGEM 3 ...].`,

        primeiro_contato_google: `Você NÃO deve criar uma mensagem única e longa para ser disparada toda de uma vez.
Em vez disso, você deve criar um SCRIPT CONVERSACIONAL EM ETAPAS (bate-papo real de WhatsApp entre Yago Duarte e o cliente). O tom deve ser profissional, próximo, elogioso e consultivo.
ESTRATÉGIA: ABORDAGEM GOOGLE MAPS & AVALIAÇÕES (Opção 3). O objetivo é elogiar as avaliações reais da empresa no Google Maps e apontar a oportunidade da falta de botão de 'Site Oficial' para agendamento direto pelo celular.

O script deve conter EXATAMENTE estas 3 etapas:

[MENSAGEM 1 - Enviar primeiro]
(Elogio sincero às avaliações no Google Maps e apontamento da oportunidade de conversão: "Oi [Nome ou equipe da ${lead.nome || 'empresa'}], boa tarde! Tudo bem? Encontrei o perfil de vocês no Google com ótimas avaliações aqui na região, parabéns pelo trabalho! Notei que lá no perfil ainda não tem o botão de 'Site Oficial' para a pessoa ver as fotos dos serviços e já clicar para chamar no WhatsApp. Eu desenvolvi um modelo de página pronto para ${lead.nicho || 'o nicho de vocês'} que facilita muito para essas pessoas do Google agendarem. Quer que eu te mande o link aqui só para você dar uma olhada de 30 segundos?").

---
[AGUARDAR RESPOSTA DO CLIENTE]
---

[MENSAGEM 2 - Após o cliente autorizar o envio ("pode mandar", "quero ver", "sim")]
(Envie o link da demonstração destacando a conversão de buscas no Google em clientes no WhatsApp: ${lead.link_previa ? `Link a incluir: ${lead.link_previa}` : '(Inclua o espaço para o link do modelo: [Link do modelo])'}. "Show! Segue o link: ${lead.link_previa || '[Link do modelo]'}. Repara como ele é direto ao ponto no celular, mostra os diferenciais e direciona o cliente direto pro WhatsApp. A ideia seria colocar exatamente no botão do perfil do Google de vocês para transformar quem pesquisa por ${lead.nicho || 'serviços'} na região em agendamento imediato.").

---
[AGUARDAR RESPOSTA DO CLIENTE]
---

[MENSAGEM 3 - Após o cliente ver o modelo e responder]
(Proposta de valor leve e personalizada: "Se você curtir a estrutura, consigo adaptar todinho com a sua identidade visual, seus serviços e fotos reais. Inclusive consigo deixar pronto e configurado no Google em 24h a 48h. Se fizer sentido para vocês, me avisa que te passo os detalhes!").

Regras obrigatórias:
1. Adapte os termos específicos ao nicho (${lead.nicho || 'Negócios Locais'}) e ao nome da empresa (${lead.nome || 'Cliente'}).
2. Se o lead tiver site cadastrado (${lead.site_atual || ''}), comente na Mensagem 1 que viu o site no Google, mas que ele pode ser modernizado para mobile para converter mais visitantes em agendamentos.
3. NUNCA diga que já fez uma prévia pronta exclusiva para a empresa dele; você desenvolveu um MODELO/EXEMPLO para a área de ${lead.nicho || 'atuação'}.
4. Mantenha os marcadores [MENSAGEM 1 - Enviar primeiro], [AGUARDAR RESPOSTA DO CLIENTE], [MENSAGEM 2 ...] e [MENSAGEM 3 ...].`,

                envio_previa: `Gere uma mensagem de WhatsApp para apresentar o site de demonstração que você (Yago Duarte) desenvolveu como modelo para o nicho de ${lead.nicho || 'Negócios'}:
${lead.link_previa ? `Link do site de demonstração a incluir: ${lead.link_previa}` : '(Inclua o espaço para o link do site de demonstração)'}
Apresente o exemplo com entusiasmo profissional, destacando a rapidez no celular, a apresentação clara dos serviços e o botão de agendamento direto no WhatsApp. Pergunte o que achou da ideia e da estrutura.`,

        followup_resgate:
          'Crie uma mensagem curta, educada e sem pressão de follow-up para um lead que recebeu o primeiro contato ou o link do site de demonstração há alguns dias e ainda não respondeu. Deixe muito fácil responder com apenas um "oi, vi sim" ou "pode mandar".',

        quebra_objecao:
          `O cliente respondeu com a seguinte objeção ou dúvida: "${objectionText || 'Achei o valor alto / vou pensar'}". Crie uma resposta persuasiva, empática e consultiva de Yago Duarte contornando essa objeção com foco em retorno sobre investimento (quantos clientes novos 1 único fechamento no mês já paga o site) e facilidade de pagamento (50% entrada e 50% na entrega).`
      };

      const prompt = `Você é Yago Duarte, web designer e desenvolvedor especialista em Landing Pages e Sites de Alta Conversão no Brasil.
Dados do Lead:
- Nome / Empresa: ${lead.nome || 'Cliente'}
- Nicho: ${lead.nicho || 'Negócios Locais'}
- Presença Digital Atual: ${lead.presenca_digital || 'Sem site'}
- Site Atual: ${lead.site_atual || 'Não possui'}
- Status no Funil: ${lead.status_id || 'abordar'}
- Valor de Implantação: R$ ${lead.implantacao || 1200} (Mensalidade: R$ ${lead.mensalidade || 89}/mês)
- Observações Internas: ${lead.observacoes || 'Nenhuma'}

Objetivo da mensagem:
${intentInstructions[intent] || intentInstructions.primeiro_contato}

Regras:
- Escreva APENAS o texto final da mensagem pronta para colar no WhatsApp (sem aspas em volta, sem explicações antes ou depois).
- Use tom humano, profissional, próximo e direto (português do Brasil).`;

      const message = await callGemini(c.env, prompt, false);
      return c.json({ ok: true, success: true, result: message, message });
    }

    // 2. Raio-X Comercial & Roteiro de Áudio de 20s por Lead
    if (action === 'lead_xray') {
      const lead = (body.lead || {}) as Record<string, unknown>;
      const prompt = `Você é um estrategista comercial sênior ajudando Yago Duarte (desenvolvedor de Landing Pages de alta conversão) a fechar uma venda.
Analise este Lead:
- Empresa/Cliente: ${lead.nome || 'Cliente'}
- Nicho: ${lead.nicho || 'Negócios'}
- Presença Digital Atual: ${lead.presenca_digital || 'Sem site'}
- Site Atual: ${lead.site_atual || 'Não possui'}
- Origem: ${lead.origem || 'Google Maps'}
- Valor Proposto: R$ ${lead.implantacao || 1200} + R$ ${lead.mensalidade || 89}/mês
- Observações: ${lead.observacoes || 'Nenhuma'}

Retorne um JSON válido exatamente com esta estrutura:
{
  "diagnostico": "1 frase direta explicando onde esse negócio está perdendo clientes hoje e por que precisa da Landing Page.",
  "argumentos": [
    "Argumento 1 focado em lucro/autoridade no nicho específico",
    "Argumento 2 focado em conversão no WhatsApp e Google/Ads",
    "Argumento 3 focado em velocidade e segurança (50% entrada / 50% na entrega)"
  ],
  "roteiro_audio_20s": "Texto falado natural de 20 segundos para o Yago gravar em áudio no WhatsApp para esse cliente."
}`;

      const raw = await callGemini(c.env, prompt, true);
      const parsed = JSON.parse(raw);
      return c.json({ ok: true, success: true, result: parsed, data: parsed });
    }

    // 3. Personalizador Inteligente de Proposta Pública (/p/:token)
    if (action === 'personalize_proposal') {
      const lead = (body.lead || {}) as Record<string, unknown>;
      const prazoDias = Number(body.prazo_dias || 7);

      const prompt = `Você é Yago Duarte, especialista em criação de Landing Pages e Sites de Alta Conversão.
Crie uma proposta comercial altamente persuasiva e personalizada para:
- Cliente: ${lead.nome || 'Cliente'}
- Nicho: ${lead.nicho || 'Negócios'}
- Situação atual: ${lead.presenca_digital || 'Sem site'}
- Observações: ${lead.observacoes || ''}
- Prazo de entrega: ${prazoDias} dias úteis

Retorne APENAS um JSON válido com a seguinte estrutura exata:
{
  "titulo_proposta": "Título forte e específico para o cliente e seu nicho",
  "apresentacao": "Parágrafo persuasivo de 3 a 4 linhas mostrando como a nova estrutura web vai posicionar a marca como referência em seu nicho e transformar visitantes em clientes qualificados no WhatsApp.",
  "itens": [
    { "id": "1", "titulo": "Design Visual Exclusivo", "descricao": "Descrição adaptada ao nicho do cliente", "incluso": true },
    { "id": "2", "titulo": "Copywriting Persuasivo para o Nicho", "descricao": "Descrição adaptada ao nicho do cliente", "incluso": true },
    { "id": "3", "titulo": "Desenvolvimento Mobile-First Ultra Rápido", "descricao": "Descrição adaptada ao nicho do cliente", "incluso": true },
    { "id": "4", "titulo": "Funil Direto para Agendamento no WhatsApp", "descricao": "Descrição adaptada ao nicho do cliente", "incluso": true },
    { "id": "5", "titulo": "SEO Local & Velocidade 90+ no Google", "descricao": "Descrição adaptada ao nicho do cliente", "incluso": true },
    { "id": "6", "titulo": "Rastreamento Pixel Meta & Google Ads", "descricao": "Descrição adaptada ao nicho do cliente", "incluso": true }
  ]
}`;

      const raw = await callGemini(c.env, prompt, true);
      const parsed = JSON.parse(raw);
      return c.json({ ok: true, success: true, result: parsed, data: parsed });
    }

    // 4. Gerador de Copy & Estrutura da Landing Page a partir do Briefing (/b/:token)
    if (action === 'briefing_to_copy') {
      const briefing = (body.briefing || {}) as Record<string, unknown>;
      const prompt = `Você é um Copywriter Sênior e Arquiteto de Conversão especialista em Landing Pages brasileiras.
Com base nos dados deste Briefing do cliente, crie a estrutura completa e a copy pronta para a Landing Page:
- Empresa / Marca: ${briefing.nome_empresa || briefing.cliente_nome || 'Cliente'}
- Slogan / Posicionamento: ${briefing.slogan_posicionamento || 'Não informado'}
- Público-Alvo: ${briefing.publico_alvo || 'Clientes em busca de atendimento especializado'}
- Serviços Principais: ${briefing.servicos_principais || 'Atendimento especializado'}
- Diferenciais: ${briefing.diferenciais || 'Atendimento personalizado e excelência'}
- Cores Preferidas: ${briefing.cores_preferidas || 'Tons elegantes e modernos'}
- Referências: ${briefing.sites_referencia || ''}
- Observações: ${briefing.observacoes_adicionais || ''}

Retorne APENAS um JSON válido com esta estrutura exata:
{
  "headline": "Promessa principal magnética para a Dobra 1 (Hero)",
  "subheadline": "Subtítulo complementar quebrando a principal objeção e gerando desejo",
  "cta_texto": "Texto do botão principal de ação (WhatsApp)",
  "paleta_sugerida": ["#10b981", "#09090b", "#f4f4f5"],
  "tipografia_sugerida": "Sugestão de par de fontes Google Fonts",
  "secoes": [
    { "dobra": "Dobra 1 · Hero & Promessa", "objetivo": "Capturar atenção imediata", "copy_sugerida": "Texto persuasivo pronto para usar" },
    { "dobra": "Dobra 2 · Identificação & Autoridade", "objetivo": "Gerar conexão e confiança", "copy_sugerida": "Texto persuasivo pronto para usar" },
    { "dobra": "Dobra 3 · Serviços & Soluções", "objetivo": "Apresentar serviços com foco em benefício", "copy_sugerida": "Apresentação dos principais serviços" },
    { "dobra": "Dobra 4 · Diferenciais & Prova Social", "objetivo": "Eliminar insegurança", "copy_sugerida": "Por que escolher a empresa" }
  ],
  "faq": [
    { "pergunta": "Pergunta frequente 1 do nicho", "resposta": "Resposta persuasiva 1" },
    { "pergunta": "Pergunta frequente 2 do nicho", "resposta": "Resposta persuasiva 2" },
    { "pergunta": "Pergunta frequente 3 do nicho", "resposta": "Resposta persuasiva 3" }
  ]
}`;

      const raw = await callGemini(c.env, prompt, true);
      const parsed = JSON.parse(raw);
      return c.json({ ok: true, success: true, result: parsed, data: parsed });
    }

    // 6. Cadastro Mágico via Texto Bruto do Google Maps / Instagram
    if (action === 'parse_raw_lead') {
      const rawText = String(body.rawText || '');
      const prompt = `Extraia os dados estruturados de prospecção a partir do texto bruto abaixo (copiado do Google Maps, Instagram ou WhatsApp).
Texto bruto:
"""
${rawText}
"""

Retorne APENAS um JSON válido com esta estrutura exata:
{
  "nome": "Nome da empresa ou profissional",
  "nicho": "Nicho principal em português (ex: Estética, Odontologia, Advocacia, Barbearia, Academia, Imobiliária, Restaurante, Oficina, etc.)",
  "cidade": "Cidade/UF da empresa ou vazio se não identificada (ex: Campo Limpo Paulista/SP)",
  "whatsapp": "Apenas dígitos do telefone/WhatsApp com DDD (ex: 11999998888) ou vazio se não houver",
  "instagram": "@usuario se encontrado ou vazio",
  "site_atual": "domínio/URL do site se houver ou vazio",
  "presenca_digital": "Escolha exatamente um: 'Sem site', 'Só Instagram', 'Só Google Meu Negócio', 'Site desatualizado/lento', 'Site bom'",
  "origem": "Escolha exatamente um: 'Google Maps', 'Instagram', 'Indicação', 'Scraper', 'Outro'",
  "observacoes": "Resumo curto de endereço, nota/avaliações, especialidades ou detalhes úteis encontrados no texto"
}`;

      const raw = await callGemini(c.env, prompt, true);
      const parsed = JSON.parse(raw);
      return c.json({ ok: true, success: true, result: parsed, data: parsed });
    }

    return c.json({ success: false, error: 'Ação de IA desconhecida' }, 400);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Falha na geração com IA';
    return c.json({ success: false, error: message }, 500);
  }
});

// Função auxiliar que monta e dispara o resumo diário no Telegram lendo direto do D1
async function sendTelegramDailySummary(env: Bindings, overrideToken?: string, overrideChatId?: string, overrideText?: string) {
  let botToken = overrideToken || env.TELEGRAM_BOT_TOKEN || '';
  let chatId = overrideChatId || '';

  const tgRow = await env.DB.prepare("SELECT value FROM crm_kv WHERE key = 'telegram_config'").first<{ value: string }>();
  if (tgRow) {
    try {
      const parsed = JSON.parse(tgRow.value);
      if (!botToken && parsed.bot_token) botToken = parsed.bot_token;
      if (!chatId && parsed.chat_id) chatId = parsed.chat_id;
    } catch {
      // ignore
    }
  }

  if (!botToken || !chatId) {
    return { ok: false, description: 'Token ou Chat ID do Telegram não configurados no banco D1.' };
  }

  // Se recebeu token/chatId novos, salva no D1 para que o Cron das 08:00 use automaticamente!
  if (overrideToken && overrideChatId) {
    await env.DB.prepare(
      "INSERT INTO crm_kv (key, value, updated_at) VALUES ('telegram_config', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
    )
      .bind(JSON.stringify({ bot_token: overrideToken, chat_id: overrideChatId }), new Date().toISOString())
      .run();
  }

  // Sem texto pronto: o resumo da manhã (ontem + hoje), em texto puro
  const text = overrideText || await montarResumoDiario(env);

  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
      ...(overrideText ? { parse_mode: 'Markdown' } : {})
    })
  });

  return await res.json();
}

// Endpoint manual e de ativação do resumo diário no Telegram
// Relatórios para os comandos /hoje e /semana do Telegram (n8n)
const ROTULOS_STATUS: Record<string, string> = {
  abordar: 'A abordar', abordado: 'Abordado', conversa: 'Em conversa', pediu_valor: 'Pediu valor',
  previa_producao: 'Prévia em produção', previa_enviada: 'Prévia enviada', proposta_enviada: 'Proposta enviada',
  negociacao: 'Negociação', retomar: 'Retomar depois',
};
const ORDEM_PRIORIDADE = ['negociacao', 'proposta_enviada', 'previa_enviada', 'previa_producao', 'pediu_valor', 'conversa', 'abordado', 'abordar', 'retomar'];

app.get('/api/relatorio/hoje', async (c) => {
  const hoje = hojeBrasil();
  const rows = await c.env.DB.prepare("SELECT data_json FROM leads WHERE fase = 'prospeccao' AND proximo_followup IS NOT NULL AND proximo_followup <= ?").bind(hoje).all<{ data_json: string }>();
  const fila = rows.results.map(r => { try { return JSON.parse(r.data_json) as Record<string, unknown>; } catch { return null; } })
    .filter((l): l is Record<string, unknown> => !!l && !!ROTULOS_STATUS[String(l.status_id || '')])
    .map(l => {
      const dias = Math.max(0, Math.round((Date.parse(hoje + 'T12:00:00Z') - Date.parse(String(l.proximo_followup).slice(0, 10) + 'T12:00:00Z')) / 86400000));
      return { nome: String(l.nome || ''), status: ROTULOS_STATUS[String(l.status_id)], status_id: String(l.status_id), dias, whatsapp: String(l.whatsapp || ''), nicho: String(l.nicho || '') };
    })
    .sort((a, b) => ORDEM_PRIORIDADE.indexOf(a.status_id) - ORDEM_PRIORIDADE.indexOf(b.status_id) || b.dias - a.dias);
  return c.json({ ok: true, hoje, total: fila.length, atrasados: fila.filter(l => l.dias > 0).length, fila: fila.slice(0, 15) });
});

app.get('/api/relatorio/semana', async (c) => {
  // Conta o que o bot registrou nas observações nos últimos 7 dias (inclui hoje)
  const hoje = hojeBrasil();
  const inicio = new Date(Date.parse(hoje + 'T12:00:00Z') - 6 * 86400000).toISOString().slice(0, 10);
  const rows = await c.env.DB.prepare('SELECT data_json FROM leads').all<{ data_json: string }>();
  const cont = { abordagens: 0, followups: 0, responderam: 0, qualificados: 0, previas: 0, propostas: 0, pagamentos: 0, valor_pago: 0, recusas: 0 };
  const respondeu = new Set<string>();
  for (const r of rows.results) {
    let l: Record<string, unknown>;
    try { l = JSON.parse(r.data_json); } catch { continue; }
    const id = String(l.id || '');
    const msgEm = String(l.ultima_mensagem_em || '');
    if (msgEm) {
      const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(msgEm));
      if (dia >= inicio && dia <= hoje) respondeu.add(id);
    }
    for (const linha of String(l.observacoes || '').split('\n')) {
      const m = linha.match(/^\[(Bot|Asaas|WhatsApp)([^\]]*?)(\d{4}-\d{2}-\d{2})\]:\s*(.*)$/);
      if (!m || m[3] < inicio || m[3] > hoje) continue;
      const tag = m[1] + m[2]; const txt = m[4];
      if (/^Abordagem/.test(txt)) cont.abordagens++;
      else if (/^Follow-up #/.test(txt)) cont.followups++;
      else if (/^Prévia enviada/.test(txt)) cont.previas++;
      else if (/^Proposta enviada/.test(txt)) cont.propostas++;
      else if (/LEAD QUALIFICADO/.test(tag)) cont.qualificados++;
      else if (/encerrou/.test(tag)) cont.recusas++;
      else if (m[1] === 'Asaas' && /^Pagamento confirmado/.test(txt)) {
        cont.pagamentos++;
        const v = txt.match(/R\$\s*([\d.]+(?:,\d+)?)/);
        if (v) cont.valor_pago += Number(v[1].replace(/\./g, '').replace(',', '.'));
      }
    }
  }
  cont.responderam = respondeu.size;
  return c.json({ ok: true, inicio, fim: hoje, ...cont });
});

// ---------- Resumo da manhã: o que aconteceu ontem + agenda de hoje (texto puro, vai pro Telegram) ----------
const ROTULO_ENCERRADO: Record<string, string> = {
  recusou_preco: 'preço', recusou_ja_tem: 'já tem site', recusou_sem_interesse: 'sem interesse', recusou_outro: 'engano/outro',
  parou_responder: 'parou de responder', sem_resp_abordagem: 'sem resposta', sem_resp_previa: 'sem resp. pós prévia', sem_resp_proposta: 'sem resp. pós proposta',
};
const STATUS_QUENTES = new Set(['pediu_valor', 'previa_producao', 'previa_enviada', 'proposta_enviada', 'negociacao']);
const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** Fila do bot no n8n (abordagens pendentes, follow-ups esperando, fluxos ligados). Se o n8n não responder, devolve null. */
async function filaDoBot(env: Bindings): Promise<{ abordagem_pendentes: number; followup_na_fila: number; abordagem_ligada: boolean; followup_ligado: boolean } | null> {
  if (!env.N8N_CRM_TOKEN) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(await urlWebhookN8n(env, 'fila-bot'), { headers: { 'x-crm-token': env.N8N_CRM_TOKEN }, signal: ctrl.signal });
    if (!res.ok) return null;
    const j = await res.json() as Record<string, unknown>;
    if (j.abordagem_pendentes === undefined) return null;
    return {
      abordagem_pendentes: Number(j.abordagem_pendentes) || 0,
      followup_na_fila: Number(j.followup_na_fila) || 0,
      abordagem_ligada: j.abordagem_ligada === true || j.abordagem_ligada === 't',
      followup_ligado: j.followup_ligado === true || j.followup_ligado === 't',
    };
  } catch { return null; } finally { clearTimeout(timer); }
}

/** O que aconteceu de "inicio" a "fim" (datas de Brasília), pelas anotações que o bot deixa em cada lead e pelos projetos criados. */
function contarPeriodo(leads: Array<Record<string, unknown>>, projects: Array<Record<string, unknown>>, inicio: string, fim: string) {
  const noPeriodo = (dia: string) => dia >= inicio && dia <= fim;
  const diaBR = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(iso));
  const c = { abordagens: 0, abordagensPergunta: 0, followups: 0, previas: 0, propostas: 0, qualificados: 0, pagamentos: 0, valorPago: 0 };
  const responderam = new Set<string>();
  const responderamQuentes = new Set<string>();
  const encerrados: Record<string, number> = {};
  const motivos: string[] = [];
  for (const l of leads) {
    const id = String(l.id || '');
    const st = String(l.status_id || '');
    const msgEm = String(l.ultima_mensagem_em || '');
    if (msgEm && noPeriodo(diaBR(msgEm))) {
      responderam.add(id);
      if (STATUS_QUENTES.has(st) || st === 'fechado') responderamQuentes.add(id);
    }
    let encerrouOntem = false;
    for (const linha of String(l.observacoes || '').split('\n')) {
      const m = linha.match(/^\[(Bot|Asaas|WhatsApp)([^\]]*?)(\d{4}-\d{2}-\d{2})\]:\s*(.*)$/);
      if (!m || !noPeriodo(m[3])) continue;
      const tag = m[1] + m[2]; const txt = m[4];
      if (/^Abordagem/.test(txt)) { c.abordagens++; if (/tipo\s*[56]\b/.test(txt)) c.abordagensPergunta++; }
      else if (/^Follow-up #/.test(txt)) c.followups++;
      else if (/^Prévia enviada/.test(txt)) c.previas++;
      else if (/^Proposta enviada/.test(txt)) c.propostas++;
      else if (/LEAD QUALIFICADO|ATENÇÃO DONO/.test(tag)) c.qualificados++;
      else if (/encerrou/.test(tag) || /Sequência de follow-up encerrada|Provável bloqueio/.test(txt)) encerrouOntem = true;
      else if (m[1] === 'Asaas' && /^Pagamento confirmado/.test(txt)) {
        c.pagamentos++;
        const v = txt.match(/R\$\s*([\d.]+(?:,\d+)?)/);
        if (v) c.valorPago += Number(v[1].replace(/\./g, '').replace(',', '.'));
      }
    }
    if (noPeriodo(String(l.motivo_perda_em || ''))) {
      encerrouOntem = true;
      if (l.motivo_perda) motivos.push(`${String(l.nome || '').slice(0, 28).trim()}: ${String(l.motivo_perda).slice(0, 80)}`);
    }
    if (encerrouOntem && ROTULO_ENCERRADO[st]) encerrados[ROTULO_ENCERRADO[st]] = (encerrados[ROTULO_ENCERRADO[st]] || 0) + 1;
  }
  const fechados = projects.filter(p => noPeriodo(String(p.created_at || p.inicio || '').slice(0, 10))).map(p => String(p.cliente_nome || ''));
  return { c, responderam, responderamQuentes, encerrados, motivos, fechados };
}

async function montarResumoDiario(env: Bindings, hojeRef?: string): Promise<string> {
  const hoje = hojeRef && /^\d{4}-\d{2}-\d{2}$/.test(hojeRef) ? hojeRef : hojeBrasil();
  const msDia = 86400000;
  const ontem = new Date(Date.parse(hoje + 'T12:00:00Z') - msDia).toISOString().slice(0, 10);
  // Segunda-feira: o bot não trabalha no domingo, então o resumo cobre sábado e domingo
  const segunda = new Date(hoje + 'T12:00:00Z').getUTCDay() === 1;
  const inicio = segunda ? new Date(Date.parse(hoje + 'T12:00:00Z') - 2 * msDia).toISOString().slice(0, 10) : ontem;
  const diasEntre = (de: string, ate: string) => Math.round((Date.parse(ate + 'T12:00:00Z') - Date.parse(de.slice(0, 10) + 'T12:00:00Z')) / msDia);

  const [leadsRows, projectsRow, fila] = await Promise.all([
    env.DB.prepare('SELECT status_id, fase, proximo_followup, data_json FROM leads').all<{ status_id: string | null; fase: string | null; proximo_followup: string | null; data_json: string }>(),
    env.DB.prepare("SELECT value FROM crm_kv WHERE key = 'projects'").first<{ value: string }>(),
    filaDoBot(env),
  ]);
  const leads = leadsRows.results.map(r => {
    try {
      const l = JSON.parse(r.data_json) as Record<string, unknown>;
      if (r.status_id) l.status_id = r.status_id;
      if (r.fase) l.fase = r.fase;
      l.proximo_followup = r.proximo_followup || undefined;
      return l;
    } catch { return null; }
  }).filter((l): l is Record<string, unknown> => !!l);
  let projects: Array<Record<string, unknown>> = [];
  try { projects = projectsRow ? JSON.parse(projectsRow.value) : []; } catch { /* vazio */ }

  // --- Ontem (pelas anotações que o bot deixa em cada lead) ---
  const { c, responderam, responderamQuentes, encerrados, fechados } = contarPeriodo(leads, projects, inicio, ontem);
  const totalEnc = Object.values(encerrados).reduce((a, b) => a + b, 0);
  const pct = (a: number, b: number) => (b ? ` (${Math.round((a / b) * 100)}%)` : '');
  const brl = (v: number) => 'R$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: v % 1 ? 2 : 0 });

  // --- Hoje ---
  const ativosProsp = leads.filter(l => l.fase === 'prospeccao' && ROTULOS_STATUS[String(l.status_id || '')]);
  const followHoje = ativosProsp
    .filter(l => l.proximo_followup && String(l.proximo_followup) <= hoje)
    .sort((a, b) => ORDEM_PRIORIDADE.indexOf(String(a.status_id)) - ORDEM_PRIORIDADE.indexOf(String(b.status_id)));
  const destaques = followHoje.filter(l => STATUS_QUENTES.has(String(l.status_id))).slice(0, 3)
    .map(l => `${String(l.nome || '').slice(0, 28).trim()} (${ROTULOS_STATUS[String(l.status_id)]})`);
  const ENC_CONVERSOU = new Set(['recusou_preco', 'sem_resp_previa', 'sem_resp_proposta', 'parou_responder', 'recusou_sem_interesse']);
  const paraReativar = leads.filter(l => {
    const st = String(l.status_id || '');
    if (!ENC_CONVERSOU.has(st) || l.reativado_em || l.reativacao_dispensada_em) return false;
    if (st === 'recusou_sem_interesse' && !l.ultima_mensagem) return false;
    const ref = [l.ultimo_contato, l.ultima_mensagem_em, l.ultima_mensagem_voce_em, l.updated_at].map(v => String(v || '').slice(0, 10)).filter(Boolean).sort().pop();
    return !!ref && diasEntre(ref, hoje) >= 60;
  }).length;
  const leadsPorId = new Map(leads.map(l => [String(l.id || ''), l]));
  const pedirIndicacao = new Set(projects.filter(p => {
    if (p.etapa !== 'No ar / Entregue' || !p.entrega) return false;
    const d = diasEntre(String(p.entrega), hoje);
    return d >= 45 && d <= 120 && !leadsPorId.get(String(p.client_id))?.indicacao_pedida_em;
  }).map(p => String(p.client_id))).size;
  const projetosAndamento = projects.filter(p => p.etapa !== 'No ar / Entregue').length;
  const mrr = leads.filter(l => l.fase === 'carteira').reduce((a, l) => a + (Number(l.mensalidade) || 0), 0);

  const d = new Date(ontem + 'T12:00:00Z');
  const linhas: string[] = [];
  const titulo = segunda
    ? `Resumo do fim de semana (sáb ${inicio.slice(8, 10)}/${inicio.slice(5, 7)} e dom ${ontem.slice(8, 10)}/${ontem.slice(5, 7)})`
    : `Resumo de ontem (${DIAS_SEMANA[d.getUTCDay()]} ${ontem.slice(8, 10)}/${ontem.slice(5, 7)})`;
  linhas.push(`☀️ Bom dia, Yago! ${titulo}`, '');
  linhas.push(`📤 Abordagens: ${c.abordagens}${c.abordagensPergunta ? ` (com pergunta: ${c.abordagensPergunta})` : ''}`);
  linhas.push(`💬 Responderam: ${responderam.size}${pct(responderam.size, c.abordagens + c.followups)}${responderamQuentes.size ? `, ${responderamQuentes.size} já quente${responderamQuentes.size > 1 ? 's' : ''}` : ''}`);
  linhas.push(`🔁 Follow-ups enviados: ${c.followups}`);
  linhas.push(`🖼️ Prévias: ${c.previas} · 📄 Propostas: ${c.propostas} · ✅ Fechou: ${fechados.length}${fechados.length ? ` (${fechados.join(', ')})` : ''}`);
  if (c.pagamentos) linhas.push(`💳 Pagamentos no Asaas: ${c.pagamentos} · ${brl(c.valorPago)}`);
  linhas.push(`❌ Encerradas: ${totalEnc}${totalEnc ? ' (' + Object.entries(encerrados).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join(', ') + ')' : ''}`);
  linhas.push('', '📋 Hoje');
  linhas.push(`• Follow-ups no CRM: ${followHoje.length}${destaques.length ? ` (${destaques.join(', ')})` : ''}`);
  if (fila) {
    linhas.push(`• Fila do bot: ${fila.abordagem_pendentes} pra abordar, ${fila.followup_na_fila} follow-ups esperando`);
    const off = [!fila.abordagem_ligada && 'abordagem', !fila.followup_ligado && 'follow-up'].filter(Boolean);
    if (off.length) linhas.push(`  ⚠️ Desligado no n8n: ${off.join(' e ')}`);
  }
  if (paraReativar || pedirIndicacao) linhas.push(`• Para reativar: ${paraReativar} · Pedir indicação: ${pedirIndicacao}`);
  linhas.push(`🚀 Projetos em andamento: ${projetosAndamento}${mrr ? ` · 💰 Mensalidades: ${brl(mrr)}/mês` : ''}`);
  linhas.push('', 'Painel: https://crm.yagoduarte.com.br');
  return linhas.join('\n');
}

app.get('/api/relatorio/dia', async (c) => {
  const hoje = hojeBrasil();
  const data = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : hoje);
  const de = data(c.req.query('de')), ate = data(c.req.query('ate'));
  const [rows, projectsRow] = await Promise.all([
    c.env.DB.prepare('SELECT status_id, fase, proximo_followup, data_json FROM leads').all<{ status_id: string | null; fase: string | null; proximo_followup: string | null; data_json: string }>(),
    c.env.DB.prepare("SELECT value FROM crm_kv WHERE key = 'projects'").first<{ value: string }>(),
  ]);
  const leads: Array<Record<string, unknown>> = [];
  for (const r of rows.results) {
    try { leads.push({ ...JSON.parse(r.data_json), status_id: r.status_id || 'abordar', fase: r.fase || 'prospeccao', proximo_followup: r.proximo_followup || undefined }); } catch { /* pula */ }
  }
  let projects: Array<Record<string, unknown>> = [];
  try { projects = projectsRow ? JSON.parse(projectsRow.value) : []; } catch { /* vazio */ }
  const p = contarPeriodo(leads, projects, de, ate);
  const ativos = leads.filter(l => l.fase === 'prospeccao' && ROTULOS_STATUS[String(l.status_id)]);
  const fila = ativos.filter(l => l.proximo_followup && String(l.proximo_followup).slice(0, 10) <= hoje)
    .sort((a, b) => ORDEM_PRIORIDADE.indexOf(String(a.status_id)) - ORDEM_PRIORIDADE.indexOf(String(b.status_id)) || String(a.proximo_followup).localeCompare(String(b.proximo_followup)));
  const funil: Record<string, number> = {};
  for (const st of ORDEM_PRIORIDADE) {
    const n = ativos.filter(l => l.status_id === st).length;
    if (n) funil[ROTULOS_STATUS[st]] = n;
  }
  return c.json({
    ok: true, de, ate, ...p.c,
    quentes: leads.filter(l => p.responderamQuentes.has(String(l.id || ''))).map(l => `${String(l.nome || '').slice(0, 28).trim()} (${ROTULOS_STATUS[String(l.status_id)] || 'Fechado'})`),
    encerrados: p.encerrados, motivos: p.motivos, fechados: p.fechados,
    leads_novos: leads.filter(l => { const d = String(l.created_at || '').slice(0, 10); return d >= de && d <= ate; }).length,
    agora: {
      fila_total: fila.length, fila_atrasados: fila.filter(l => String(l.proximo_followup).slice(0, 10) < hoje).length,
      fila: fila.slice(0, 8).map(l => ({ nome: String(l.nome || '').slice(0, 32).trim(), status: ROTULOS_STATUS[String(l.status_id)], whatsapp: String(l.whatsapp || '') })),
      funil, projetos: projects.filter(x => x.etapa !== 'No ar / Entregue').length,
      mrr: leads.filter(l => l.fase === 'carteira').reduce((a, l) => a + (Number(l.mensalidade) || 0), 0),
    },
  });
});

app.get('/api/relatorio/ontem', async (c) => {
  const texto = await montarResumoDiario(c.env, c.req.query('hoje') || undefined);
  return c.json({ ok: true, texto });
});

app.post('/api/telegram/summary', async (c) => {
  try {
    const body = await c.req.json<Record<string, string>>();
    const result = await sendTelegramDailySummary(c.env, body.bot_token, body.chat_id, body.text);
    return c.json(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro no envio';
    return c.json({ ok: false, description: message }, 500);
  }
});

export default {
  async fetch(request: Request, env: Bindings, ctx: unknown): Promise<Response> {
    const url = new URL(request.url);
    const isPublicPortal = url.hostname === 'propostas.yagoduarte.com.br';

    // workers.dev fica fora do Cloudflare Access: só as rotas do n8n, com o x-crm-token
    if (url.hostname.endsWith('.workers.dev')) {
      if (!chamadaDoN8nAutorizada(request, env, url)) {
        return new Response(JSON.stringify({ ok: false, error: 'Acesso restrito.' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return app.fetch(request, env, ctx as never);
    }

    // No domínio público de propostas/briefings, bloqueia qualquer acesso ao painel do CRM ou APIs internas
    if (isPublicPortal) {
      const isPublicApi =
        url.pathname.startsWith('/api/proposals/') ||
        url.pathname.startsWith('/api/briefings/') ||
        url.pathname === '/api/upload' ||
        url.pathname.startsWith('/api/files/');

      if (url.pathname.startsWith('/api/')) {
        if (!isPublicApi) {
          return new Response(JSON.stringify({ error: 'Acesso restrito ao painel administrativo.' }), {
            status: 403,
            headers: { 'Content-Type': 'application/json' }
          });
        }
        return app.fetch(request, env, ctx as never);
      }

      const isStaticAsset =
        url.pathname.startsWith('/assets/') ||
        url.pathname.endsWith('.png') ||
        url.pathname.endsWith('.ico') ||
        url.pathname.endsWith('.svg');

      const isPublicPage =
        url.pathname.startsWith('/p/') ||
        url.pathname.startsWith('/b/') ||
        url.searchParams.has('p') ||
        url.searchParams.has('b');

      if (!isStaticAsset && !isPublicPage) {
        return new Response(
          `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png"><link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png"><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"><title>Yago Duarte · Portal do Cliente</title><style>body{background:#09090b;color:#f4f4f5;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center}.box{background:#121215;border:1px solid #27272a;padding:36px 32px;border-radius:20px;max-width:400px;box-shadow:0 20px 40px rgba(0,0,0,0.5)}.logo{width:48px;height:48px;border-radius:12px;background:#18181b;border:1px solid #27272a;padding:6px;margin:0 auto 16px;display:flex;align-items:center;justify-content:center}.logo img{width:100%;height:100%;object-fit:contain}h1{font-size:18px;margin:0 0 8px}p{font-size:13px;color:#a1a1aa;line-height:1.5;margin:0}</style></head><body><div class="box"><div class="logo"><img src="/logo-yd-symbol.png" alt="Yago Duarte"></div><h1>Portal Exclusivo de Clientes</h1><p>Para visualizar sua proposta comercial ou preencher seu briefing, acesse utilizando o link exclusivo enviado no seu WhatsApp.</p></div></body></html>`,
          {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' }
          }
        );
      }
    }

    if (url.pathname.startsWith('/api/')) {
      return app.fetch(request, env, ctx as never);
    }
    return env.ASSETS.fetch(request);
  },

  // Cron Trigger oficial: executa todo dia às 08:00 BRT (11:00 UTC)
  async scheduled(_controller: unknown, env: Bindings, _ctx: unknown): Promise<void> {
    await sendTelegramDailySummary(env);
  }
};
