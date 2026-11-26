# Plano de Implementação: Agente Autônomo de Mineração e Triagem de Leads (OpenCode + OpenBot)

> **Para executores:** Este plano cobre desde a infraestrutura do OpenCode e OpenBot até os scripts de validação de dados (CNPJ/Celular), o endpoint no Cloudflare Worker e a tela de Triagem no CRM.

**Objetivo:** Criar um agente de prospecção autônomo e persistente capaz de varrer leads no Google Maps/diretórios, enriquecer com dados de CNPJ (BrasilAPI) e site/Instagram, validar telefones celulares e entregar tudo em uma tela de "Triagem / Quarentena" no CRM para aprovação prévia antes do envio ao N8N.

**Arquitetura:** 
1. **OpenBot + OpenCode:** Plataforma do agente com navegador headless e ferramentas de script.
2. **Pipeline de Enriquecimento:** Google Maps Scraper -> Validador Celular/WhatsApp -> Validador CNPJ (BrasilAPI) -> Auditor de Presença Digital.
3. **Backend CRM (Cloudflare Worker + D1):** Endpoint de ingestão de leads minerados (`status_id = 'minerado'`) e endpoint de aprovação em lote.
4. **Frontend CRM (React/Tailwind):** Nova visão "Fila de Triagem / Mineração" com seleção múltipla, filtros de qualidade e botão "Aprovar para Pipeline".

---

## Fase 1: Ambiente & Configuração do OpenCode + OpenBot

- [ ] **Tarefa 1.1: Diagnóstico e Configuração do OpenCode**
  - [ ] Verificar CLI local `opencode-ai` (já instalado na máquina na v1.18.16).
  - [ ] Configurar chaves de API dos provedores de IA (Gemini, OpenAI ou Anthropic) nas variáveis de ambiente do OpenCode.
  - [ ] Testar comandos básicos de execução de código e navegação.

- [ ] **Tarefa 1.2: Instalação e Setup do OpenBot**
  - [ ] Baixar e instalar o cliente desktop do OpenBot (`openbot.run`).
  - [ ] Conectar o OpenBot com a instância local do OpenCode.
  - [ ] Configurar workspace isolado com acesso ao Playwright / navegador embutido para inspeção web.
  - [ ] Definir persistência de sessão e filas de tarefas do agente.

---

## Fase 2: Scripts e Ferramentas do Agente de Mineração

- [ ] **Tarefa 2.1: Módulo de Busca (Google Maps & Diretórios)**
  - [ ] Script em Node.js/TypeScript que aceita parâmetros: `nicho`, `cidade/região`, `limite`.
  - [ ] Coleta dados iniciais: Nome comercial, Endereço, Bairro, Telefone bruto, Site, Avaliação (estrelas) e Total de avaliações.

- [ ] **Tarefa 2.2: Módulo de Higienização e Validação Telefônica**
  - [ ] Limpeza de máscara e validação de DDD brasileiro (11 a 99).
  - [ ] Identificação estrita de celular móvel (formato `9XXXX-XXXX` com 11 dígitos) descartando números fixos (`3XXX`, `2XXX`, etc.).
  - [ ] Integração com verificação de conta WhatsApp (via Evolution API `whatsappNumbers`) para confirmar se o número possui conta ativa e foto.

- [ ] **Tarefa 2.3: Módulo de Consulta de CNPJ & Sócios (Gratuito)**
  - [ ] Busca do CNPJ da empresa por Razão Social/Nome Fantasia e Cidade via BrasilAPI / MinhaReceita.
  - [ ] Extração de:
    - Razão Social completa.
    - Situação Cadastral (filtrar apenas empresas ATIVAS).
    - Quadro de Sócios e Administradores (QSA) -> descobrir o nome do proprietário/decisor para abordagem personalizada.
    - Capital Social e CNAE principal.

- [ ] **Tarefa 2.4: Módulo de Análise de Presença Digital**
  - [ ] Navegador headless acessa o site da empresa (se houver):
    - Verifica velocidade de carregamento e certificado SSL (HTTPS).
    - Detecta se é mobile-friendly / responsivo.
    - Varre o rodapé/header em busca de link do Instagram e botão flutuante de WhatsApp.
  - [ ] Classifica a presença digital automaticamente:
    - `Sem site (Oportunidade Alta)`
    - `Site desatualizado/lento`
    - `Site institucional moderno`

---

## Fase 3: Backend do CRM (Cloudflare Worker & D1)

- [ ] **Tarefa 3.1: Ajuste do Modelo de Dados para Mineração**
  - [ ] Permitir status `minerado` no banco D1 para leads em quarentena.
  - [ ] Armazenar metadados enriquecidos no `data_json`:
    - `socios`: array com nomes dos sócios.
    - `cnpj`: número do CNPJ.
    - `razao_social`: razão social oficial.
    - `nota_google`: avaliação do Maps.
    - `instagram`: perfil coletado.
    - `aprovado_triagem`: boolean (padrão: `false`).

- [ ] **Tarefa 3.2: Endpoint de Ingestão de Lotes de Mineração**
  - [ ] Criar rota `POST /api/prospeccao/mineracao`:
    - Aceita lote de leads enviados pelo OpenBot/OpenCode.
    - Valida e desduplica por telefone e CNPJ contra a base já existente.
    - Insere em lote no D1 com tag `origem = 'Agente Mineração'` e `status_id = 'minerado'`.

- [ ] **Tarefa 3.3: Endpoint de Aprovação e Envio ao Pipeline**
  - [ ] Criar rota `POST /api/prospeccao/aprovar-minerados`:
    - Recebe array de IDs selecionados.
    - Altera `status_id = 'abordar'` (entra na fila oficial de prospecção).
    - Se a opção `enviar_n8n` for selecionada, marca `enviado_n8n = true` e dispara webhook para o N8N iniciar a abordagem automática.

---

## Fase 4: Interface do Usuário no CRM ("Fila de Triagem")

- [ ] **Tarefa 4.1: Tela / Aba de Triagem ("Leads Minerados")**
  - [ ] Criar visão dedicada acessível pela tela de Prospecção (aba ou botão com contador de novos minerados).
  - [ ] Tabela com dados ricos e colunas específicas:
    - Checkbox de seleção em lote.
    - Nome Comercial + Razão Social + Sócios.
    - Nota no Google Maps & Bairro.
    - Presença Digital (badge com status do site e link do Instagram).
    - Telefone validado (com ícone indicando WhatsApp confirmado).
  
- [ ] **Tarefa 4.2: Barra de Ações Rápidas em Lote**
  - [ ] Contador de leads selecionados.
  - [ ] Botão **"Aprovar Selecionados para Abordagem Manual"**.
  - [ ] Botão **"Aprovar e Enviar para Automação N8N"**.
  - [ ] Botão **"Descartar Selecionados"** (exclusão segura).

---

## Fase 5: Persona do Agente no OpenBot & Teste Homologado

- [ ] **Tarefa 5.1: Criação do Agente no OpenBot**
  - [ ] Criar persona: "Hunter de Prospecção B2B".
  - [ ] Configurar gatilho por comando simples (ex: `/minerar nicho="Clínicas Odontológicas" cidade="Jundiaí" quantidade=30`).
  - [ ] Agente executa a varredura, roda os validadores, resume os resultados encontrados e notifica no chat do OpenBot.

- [ ] **Tarefa 5.2: Teste Ponta a Ponta**
  - [ ] Rodar mineração de teste de 5 leads de um nicho real.
  - [ ] Confirmar chegada na tela de Triagem do CRM.
  - [ ] Aprovar 1 lead para o N8N e verificar se o fluxo do WhatsApp recebe os dados completos (incluindo o nome do sócio).
