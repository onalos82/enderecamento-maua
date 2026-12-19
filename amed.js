/* amed.js — lê o QR das caixas da AMED (D-955, letras 1-A, 2-A e 3-A de 19/12/2026). Usada pela página de teste e pelos testes.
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
  var api = {qr: qr, dun: dun};
  if (typeof module !== 'undefined') module.exports = api; else raiz.Amed = api;
})(this);
