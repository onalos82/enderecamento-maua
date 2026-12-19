/* amed.js — lê o QR das caixas da AMED e acha o item do ZZ (D-955, letras 1-A, 2-A e 3-A de 19/12/2026).
 * Uma só regra para a tela do coletor, a página de teste, a planilha (vai junto no clasp) e os testes.
 * O QR traz: produto na AMED | lote (com + no lugar do -) | número EST/CP | quantidade da caixa cheia | número da caixa | fabricação.
 * Exemplo: 1026100012|E41+1|4952|00840|00027056181|13/10/2026. A validade não vem no QR: sai do mapa do ZZ, pelo produto e lote. */
(function (raiz) {
  'use strict';
  var FORMA = /^(\d{10})([^0-9A-Z]+)([A-Z]\d{1,3})([^0-9A-Z]?)(\d{1,3})[^0-9A-Z]+(\d{1,7})[^0-9A-Z]+(\d{5})[^0-9A-Z]+(\d{6,11})[^0-9A-Z]+(\d\d)([^0-9])(\d\d)[^0-9](\d{4})$/;
  /** O QR inteiro, ou null. `avisos` diz o que o leitor trocou no caminho (separador ou sinal do lote), para o teste no coletor. */
  function qr(lido) {
    var s = String(lido || '').trim().toUpperCase().replace(/^\][A-Z]\d/, ''), m = FORMA.exec(s), avisos = [];
    if (!m) return null;
    var dia = Number(m[9]), mes = Number(m[11]), ano = Number(m[12]), qtd = Number(m[7]);
    if (dia < 1 || dia > 31 || mes < 1 || mes > 12 || ano < 2000 || !qtd) return null;
    if (m[2] !== '|') avisos.push('o separador chegou como "' + m[2] + '" e não como "|"');
    if (m[4] !== '+') avisos.push(m[4] ? 'o sinal do lote chegou como "' + m[4] + '" e não como "+"' : 'o sinal do lote não chegou');
    if (m[10] !== '/') avisos.push('a barra da data chegou como "' + m[10] + '"');
    return {
      produto: m[1],
      lote: m[3] + '-' + m[5],               // como o Listo escreve: E41-1
      loteDuvida: !m[4],                     // sem sinal, E1023 pode ser E10-23 ou E102-3
      est: m[6], quantidade: qtd, caixa: String(Number(m[8])),
      fabricacao: m[9] + '/' + m[11] + '/' + m[12], avisos: avisos
    };
  }
  /** Código de barras da caixa (ITF-14 / DUN-14), conferido pelo dígito de controle. */
  function dun(lido) {
    var s = String(lido || '').trim().replace(/^\][A-Z]\d/, '');
    if (!/^\d{14}$/.test(s)) return '';
    var soma = 0;
    for (var k = 0; k < 13; k++) soma += Number(s[k]) * (k % 2 ? 1 : 3);
    return (10 - soma % 10) % 10 === Number(s[13]) ? s : '';
  }
  /** Produtos da AMED conhecidos: nome para a tela e os 8 primeiros dígitos do código do Listo, quando já se sabe (fotos de 19/12/2026). */
  var CONHECIDOS = {
    '1026100012': ['COMPRESSA LIVIA C57', '00005438'], '1041100022': ['CAMPO OP VITORIA B67', '00009258'],
    '1026100027': ['COMPRESSA ISABEL 13F I03', '00009468'], '1026100026': ['COMPRESSA ISABEL 11F I02', '00009467'],
    '1029100001': ['MARINA V01', ''], '1070000004': ['ESPARADRAPO LUANA ES04', ''], '1081010019': ['JADE J03 10CM', ''],
    '1081010021': ['JADE J05 15CM', ''], '1032100017': ['HELENA B74', '']
  };
  /** Nome provisório, enquanto o lote não entra no ZZ. */
  function nome(produto) { var c = CONHECIDOS[produto]; return 'AMED ' + produto + (c ? ' · ' + c[0] : ' · produto a identificar'); }
  /** Os pares conhecidos, mais os aprendidos nas guardas (os conhecidos mandam). */
  function pares(aprendidos) {
    var o = Object.assign({}, aprendidos || {});
    Object.keys(CONHECIDOS).forEach(function (k) { if (CONHECIDOS[k][1]) o[k] = CONHECIDOS[k][1]; });
    return o;
  }
  function igual(s) { return String(s || '').toUpperCase().replace(/O/g, '0').replace(/[^0-9A-Z]/g, ''); }
  /**
   * Que item do mapa do ZZ é esta caixa: mesmo lote, mesma caixa cheia e validade no mesmo dia e mês da fabricação
   * (no mapa de 17/12/2026 é sempre assim: fabricação + 4 ou 5 anos). Com o par do produto conhecido, só os itens dele.
   * codigo só sai quando o produto é conhecido e há um único item certo; sem o par, quem confirma é o operador.
   */
  function resolver(q, itens, conhecidos) {
    var p = (conhecidos || {})[q.produto], dm = String(q.fabricacao).slice(0, 5), l = igual(q.lote);
    var parecidos = itens.filter(function (i) { return igual(i[2]) === l && Number(i[5]) === Number(q.quantidade) && (!p || String(i[0]).slice(0, 8) === p); });
    var certos = parecidos.filter(function (i) { return String(i[3]).slice(0, 5) === dm; });
    return {codigo: p && certos.length === 1 ? certos[0][0] : '', certos: certos, parecidos: parecidos};
  }
  var api = {qr: qr, dun: dun, nome: nome, pares: pares, resolver: resolver, CONHECIDOS: CONHECIDOS};
  if (typeof module !== 'undefined') module.exports = api; else raiz.Amed = api;
})(this);
