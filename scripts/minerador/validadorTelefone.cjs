/**
 * Validador e Higienizador Telefônico Especializado no Padrão Brasileiro
 * Classifica estritamente CELULAR (válido para WhatsApp/N8N) vs FIXO (descarte)
 */

const DDDS_VALIDOS = new Set([
  '11', '12', '13', '14', '15', '16', '17', '18', '19', // SP
  '21', '22', '24', // RJ
  '27', '28', // ES
  '31', '32', '33', '34', '35', '37', '38', // MG
  '41', '42', '43', '44', '45', '46', // PR
  '47', '48', '49', // SC
  '51', '53', '54', '55', // RS
  '61', // DF
  '62', '64', // GO
  '63', // TO
  '65', '66', // MT
  '67', // MS
  '68', // AC
  '69', // RO
  '71', '73', '74', '75', '77', // BA
  '79', // SE
  '81', '87', // PE
  '82', // AL
  '83', // PB
  '84', // RN
  '85', '88', // CE
  '86', '89', // PI
  '91', '93', '94', // PA
  '92', '97', // AM
  '95', // RR
  '96', // AP
  '98', '99', // MA
]);

function validarTelefone(telefoneBruto) {
  if (!telefoneBruto) {
    return { valido: false, tipo: 'invalido', motivoDescarte: 'Telefone ausente' };
  }

  // Remove tudo que não for dígito
  let digits = String(telefoneBruto).replace(/\D/g, '');

  // Remove zero à esquerda (ex: 011999999999)
  if (digits.startsWith('0')) {
    digits = digits.slice(1);
  }

  // Remove código do país 55 se presente
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    digits = digits.slice(2);
  }

  // Agora digits deve ter 10 (fixo) ou 11 (celular)
  if (digits.length !== 10 && digits.length !== 11) {
    return {
      valido: false,
      tipo: 'invalido',
      digitos: digits,
      motivoDescarte: `Quantidade de dígitos inválida (${digits.length})`,
    };
  }

  const ddd = digits.slice(0, 2);
  const numeroLocal = digits.slice(2);

  if (!DDDS_VALIDOS.has(ddd)) {
    return {
      valido: false,
      tipo: 'invalido',
      ddd,
      motivoDescarte: `DDD ${ddd} não é um DDD válido no Brasil`,
    };
  }

  // Fixo: 10 dígitos (DDD + 8 dígitos) e primeiro dígito entre 2 e 5
  if (digits.length === 10) {
    const primeiroDigito = numeroLocal[0];
    if (['2', '3', '4', '5'].includes(primeiroDigito)) {
      return {
        valido: false,
        tipo: 'fixo',
        ddd,
        numeroFormatado: `(${ddd}) ${numeroLocal.slice(0, 4)}-${numeroLocal.slice(4)}`,
        motivoDescarte: 'Telefone fixo residencial/comercial (não possui WhatsApp direto)',
      };
    }
    return {
      valido: false,
      tipo: 'invalido',
      ddd,
      motivoDescarte: 'Número com 10 dígitos com formato desconhecido',
    };
  }

  // Celular: 11 dígitos (DDD + 9 dígitos) e deve começar com 9
  if (digits.length === 11) {
    if (numeroLocal[0] !== '9') {
      return {
        valido: false,
        tipo: 'invalido',
        ddd,
        motivoDescarte: 'Número de 11 dígitos não começa com 9',
      };
    }

    const whatsappE164 = `55${ddd}${numeroLocal}`;
    const numeroFormatado = `(${ddd}) ${numeroLocal.slice(0, 5)}-${numeroLocal.slice(5)}`;

    return {
      valido: true,
      tipo: 'celular',
      ddd,
      numeroLocal,
      numeroFormatado,
      whatsappE164,
      motivoDescarte: null,
    };
  }

  return { valido: false, tipo: 'invalido', motivoDescarte: 'Formato não reconhecido' };
}

module.exports = {
  validarTelefone,
  DDDS_VALIDOS,
};
