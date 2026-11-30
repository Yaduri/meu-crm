import type { ClientLead } from '../types/crm';
import { normalizarNicho, extrairCidadeLead } from './segmentoHelper';

/** Remove acentos e deixa minúsculo */
export function semAcento(texto?: string | null): string {
  return String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

// Variações óbvias de nicho agrupadas num nome só (para relatórios)
const GRUPOS: { nome: string; teste: RegExp }[] = [
  { nome: 'Estética', teste: /estetic|harmonizacao|biomedic|depilac|sobrancelh|micropigment/ },
  { nome: 'Advocacia', teste: /advog|advocacia|juridic/ },
  { nome: 'Psicologia', teste: /psicolog|terapia|terapeuta|psicanal/ },
  { nome: 'Odontologia', teste: /dentist|odonto/ },
  { nome: 'Nutrição', teste: /nutri/ },
  { nome: 'Fisioterapia', teste: /fisio|pilates/ },
  { nome: 'Massoterapia', teste: /massoterap|massagem/ },
  { nome: 'Arquitetura', teste: /arquitet|design de interiores|interiores/ },
  { nome: 'Medicina', teste: /medic|clinica geral|dermatolog|pediatr|ginecolog|cardiolog|ortoped/ },
  { nome: 'Mecânica', teste: /mecanic|oficina|funilaria|auto ?center/ },
  { nome: 'Contabilidade', teste: /contab|contador/ },
  { nome: 'Veterinária', teste: /veterin|pet ?shop/ },
];

/** Nicho normalizado para agrupar nos relatórios (ex.: "clinica estetica" e "harmonizacao facial" viram "Estética") */
export function grupoNicho(nicho?: string | null): string {
  const t = semAcento(nicho);
  if (!t || t === 'geral' || t === 'outro') return 'Outros';
  // Fisioterapia antes de "terapia" (psicologia): testa fisio primeiro
  if (/fisio/.test(t)) return 'Fisioterapia';
  if (/massoterap/.test(t)) return 'Massoterapia';
  const g = GRUPOS.find(gr => gr.teste.test(t));
  return g ? g.nome : normalizarNicho(nicho);
}

/** Cidade curta do lead: "Jundiaí/SP" ou "Jundiaí - SP" vira "Jundiaí" */
export function cidadeCurta(lead: Pick<ClientLead, 'cidade' | 'observacoes' | 'nome'>): string {
  const bruta = extrairCidadeLead(lead);
  if (!bruta) return '';
  const semUf = bruta.replace(/\s*[-/,]\s*[A-Za-z]{2}\s*$/, '').trim();
  return normalizarNicho(semUf);
}

// Como chamar um colega do mesmo ramo no pedido de indicação
const COLEGAS: Record<string, string> = {
  'Estética': 'profissional de estética',
  'Advocacia': 'colega advogado(a)',
  'Psicologia': 'colega psicólogo(a)',
  'Odontologia': 'colega dentista',
  'Nutrição': 'colega nutricionista',
  'Fisioterapia': 'colega fisioterapeuta',
  'Massoterapia': 'colega massoterapeuta',
  'Arquitetura': 'colega arquiteto(a)',
  'Medicina': 'colega médico(a)',
  'Mecânica': 'colega mecânico',
  'Contabilidade': 'colega contador(a)',
  'Veterinária': 'colega veterinário(a)',
};

/** Trecho "algum(a) colega dentista ou outro profissional" / "algum profissional ou empresa" */
export function quemIndicar(nicho?: string | null): string {
  const grupo = grupoNicho(nicho);
  if (COLEGAS[grupo]) return `algum(a) ${COLEGAS[grupo]} ou outro profissional`;
  if (grupo !== 'Outros') return `algum(a) profissional de ${grupo.toLowerCase()} ou de outra área`;
  return 'algum profissional ou empresa';
}
