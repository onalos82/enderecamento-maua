/* regra.js — o que é cada código lido e a forma do registro (D-955). Usada pela página e pelos testes. */
(function (raiz) {
  'use strict';
  /** Código do endereço no Data Matrix: 1 + rua e nível em ASCII. 166650265010 = BA02A01. */
  function endereco(cod) {
    var m = /^1(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)0$/.exec(cod);
    if (!m) return null;
    var r = [Number(m[1]), Number(m[2]), Number(m[4])];
    if (r.some(function (n) { return n < 65 || n > 90; })) return null;
    return String.fromCharCode(r[0], r[1]) + m[3] + String.fromCharCode(r[2]) + m[5];
  }
  /** Diz o que foi lido: {tipo: 'produto'|'endereco'|'nada', valor}. Aceita o endereço escrito (BA02A01 ou 1.BA.02.A.01). */
  function classificar(lido) {
    var s = String(lido || '').trim().toUpperCase();
    var limpo = s.replace(/^\][A-Z]\d/, '').replace(/[^0-9A-Z]/g, '');
    if (/^\d{18}$/.test(limpo)) return {tipo: 'produto', valor: limpo};
    if (/^\d{12}$/.test(limpo) && endereco(limpo)) return {tipo: 'endereco', valor: endereco(limpo)};
    var m = /^1?([A-Z]{2}\d\d[A-Z]\d\d)$/.exec(limpo);
    if (m) return {tipo: 'endereco', valor: m[1]};
    return {tipo: 'nada', valor: s};
  }
  /** Leitura completa sem Enter: o coletor pode não mandar o Enter no fim. */
  function completo(lido) { return /^\D{0,3}(\d{18})$/.test(lido) || (/^\D{0,3}(\d{12})$/.test(lido)); }
  function igual(s) { return String(s || '').toUpperCase().replace(/O/g, '0').replace(/[^0-9A-Z]/g, ''); }
  /** Produto digitado: o mapa não mostra os números do código, então vale o lote (inteiro manda) ou parte do nome. O = zero. */
  function procurar(txt, itens) {
    var b = igual(txt), certos, partes;
    if (b.length < 2) return [];
    certos = itens.filter(function (i) { return igual(i[2]) === b; });
    if (certos.length) return certos;
    partes = itens.filter(function (i) { return igual(i[2]).indexOf(b) >= 0 || (b.length > 2 && igual(i[1]).indexOf(b) >= 0); });
    return partes;
  }
  function quantidade(txt) {
    var s = String(txt || '').trim();
    if (!/^(\d+|\d{1,3}(\.\d{3})+)$/.test(s)) return null;
    var n = Number(s.replace(/\./g, ''));
    return n > 0 && n <= 999999999 ? n : null;
  }
  function milhar(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  var api = {endereco: endereco, classificar: classificar, completo: completo, procurar: procurar, quantidade: quantidade, milhar: milhar};
  if (typeof module !== 'undefined') module.exports = api; else raiz.Regra = api;
})(this);
