const { buscarCnpjPorNome, consultarCnpj } = require('./validadorCnpj.cjs');

async function testCnpjTorino() {
  const cnpjFound = await buscarCnpjPorNome('Automecânica Torino', 'Jundiaí');
  console.log('CNPJ Encontrado:', cnpjFound);
  if (cnpjFound) {
    const dados = await consultarCnpj(cnpjFound);
    console.log('Dados CNPJ:', JSON.stringify(dados, null, 2));
  }
}

testCnpjTorino();
