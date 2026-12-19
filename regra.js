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
  /** Acha um código inteiro e conhecido no que chegou, mesmo com resto de outra leitura em volta. O último vale. */
  function achar(txt, itens, ends) {
    var s = String(txt || '').replace(/\D/g, ''), k, e;
    for (k = s.length - 12; k >= 0; k--) {
      if (itens[s.substr(k, 18)]) return s.substr(k, 18);
      e = endereco(s.substr(k, 12));
      if (e && (ends[e] || e === 'ZZ99Z99')) return s.substr(k, 12);
    }
    return '';
  }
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
  /** Filtro da aba Registros. lado: 'par' | 'impar' pelo número da coluna (BA02A01 = par). */
  function passa(r, f) {
    var b = igual(f.busca);
    if (f.rua && r.endereco.slice(0, 2) !== f.rua) return false;
    if (f.lado && (Number(r.endereco.slice(2, 4)) % 2 === 0 ? 'par' : 'impar') !== f.lado) return false;
    return !b || igual(r.produto).indexOf(b) >= 0 || igual(r.lote).indexOf(b) >= 0 || igual(r.endereco).indexOf(b) >= 0 || r.codigo === b;
  }
  /** Quanto o registro soma (+) ou tira (-) do endereço. */
  function efeito(r) {
    if (r.tipo === 'ESTORNO') return r.estorna_tipo === 'SAIDA' ? r.quantidade : -r.quantidade;
    return r.tipo === 'SAIDA' ? -r.quantidade : r.quantidade;
  }
  /** O que há em cada endereço: a lista da planilha mais o que este coletor ainda não enviou. */
  function saldos(lista, espera) {
    var m = {}, soma = function (e, c, l, q, p) {
      var k = e + '|' + c + '|' + l;
      if (!m[k]) m[k] = {endereco: e, codigo: c, lote: l, produto: p, q: 0};
      m[k].q += q;
    };
    lista.forEach(function (x) { soma(x[0], x[1], x[2], x[3], x[4]); });
    espera.forEach(function (r) { soma(r.endereco, r.codigo, r.lote, efeito(r), r.produto); });
    return Object.keys(m).map(function (k) { return m[k]; });
  }
  /** Total do produto no mapa do ZZ, somando os lotes. 0 = não se sabe, e aí não há alerta. */
  function noZZ(nome, un, itens) {
    return Object.keys(itens).reduce(function (s, k) { var i = itens[k]; return i[1] === nome && i[4] === un ? s + (Number(i[7]) || 0) : s; }, 0);
  }
  /** Passou de 10% acima do ZZ? Conta inteira, para 10% exatos não alertarem por arredondamento. */
  function excede(total, zz) { return zz > 0 && total * 10 > zz * 11; }
  /** Saldo por produto, com os lotes dentro. A busca escolhe o produto; o total é sempre o do produto inteiro. */
  function porProduto(lista, itens, busca) {
    var m = {}, b = igual(busca);
    lista.forEach(function (x) {
      var i = itens[x.codigo], nome = i ? i[1] : x.produto || 'A IDENTIFICAR', un = i ? i[4] : '', k = nome + '|' + un, l = x.codigo + '|' + x.lote;
      if (!m[k]) m[k] = {nome: nome, un: un, total: 0, lotes: {}};
      if (!m[k].lotes[l]) m[k].lotes[l] = {lote: x.lote, codigo: x.codigo, val: i ? i[3] : '', q: 0, ends: []};
      m[k].total += x.q; m[k].lotes[l].q += x.q;
      if (x.q) m[k].lotes[l].ends.push({endereco: x.endereco, q: x.q});
    });
    return Object.keys(m).map(function (k) {
      m[k].lotes = Object.keys(m[k].lotes).map(function (l) { return m[k].lotes[l]; }).filter(function (l) { l.ends.sort(function (a, c) { return a.endereco < c.endereco ? -1 : 1; }); return l.ends.length; }).sort(function (a, c) { return a.lote < c.lote ? -1 : 1; });
      return m[k];
    }).filter(function (p) {
      return p.lotes.length && (!b || igual(p.nome).indexOf(b) >= 0 || p.lotes.some(function (l) { return igual(l.lote).indexOf(b) >= 0 || l.codigo === b; }));
    }).sort(function (a, c) { return a.nome < c.nome ? -1 : 1; });
  }
  function quantidade(txt) {
    var s = String(txt || '').trim();
    if (!/^(\d+|\d{1,3}(\.\d{3})+)$/.test(s)) return null;
    var n = Number(s.replace(/\./g, ''));
    return n > 0 && n <= 999999999 ? n : null;
  }
  function milhar(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  /** Dígito de controle dos códigos de barras de produto e de caixa (8, 12, 13 ou 14 dígitos). */
  function gtin(s) {
    if (!/^(\d{8}|\d{12,14})$/.test(s)) return false;
    var soma = 0, n = s.length;
    for (var k = 0; k < n - 1; k++) soma += Number(s[n - 2 - k]) * (k % 2 ? 1 : 3);
    return (10 - soma % 10) % 10 === Number(s[n - 1]);
  }
  /** Código que não é desta tela: diz o que é, para o operador não insistir. '' = não se sabe (pode ser leitura pela metade). */
  function fora(lido) {
    var d = String(lido || '').trim().replace(/^\][A-Z]\d/, '');
    if (/^VOL\s*\d+\/\d+/i.test(d) || /^GS\d{11}$/.test(d) || /^00\d{18}$/.test(d) || /^https?:\/\//i.test(d))
      return 'Etiqueta de transporte ou de bula: não é do produto. Leia o QR da AMED ou a etiqueta do Listo.';
    if (gtin(d) || /^01\d{14}/.test(d) || /^\(01\)/.test(d)) return 'Código do fabricante: esta tela ainda não usa. Leia o QR da AMED ou a etiqueta do Listo.';
    return '';
  }
  var api = {endereco: endereco, classificar: classificar, achar: achar, procurar: procurar, passa: passa, efeito: efeito, saldos: saldos, porProduto: porProduto, noZZ: noZZ, excede: excede, quantidade: quantidade, milhar: milhar, gtin: gtin, fora: fora};
  if (typeof module !== 'undefined') module.exports = api; else raiz.Regra = api;
})(this);
