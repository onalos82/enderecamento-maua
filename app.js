/* app.js — guarda cada registro no coletor ANTES de dizer "guardado" e envia depois (D-955). */
(function () {
  'use strict';
  var VERSAO = '1.7.1', LOTE = 100, PRAZO = 30000;
  var $ = function (id) { return document.getElementById(id); };
  var db, dados = null, cfg = {}, regs = [], enviando = false, falha = '', mostrar = 30;
  var at = {prod: null, end: null, novo: false, amed: null}, relogio = null, campo = null, aMaoLivre = false, trava = 0, aberto = '';
  var st = {end: null, item: null}, filtro = {busca: '', rua: '', lado: ''};

  /* ---- memória do coletor (IndexedDB) ---- */
  function abrir() {
    return new Promise(function (ok, nao) {
      var r = indexedDB.open('maua', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('cfg'); r.result.createObjectStore('regs', {keyPath: 'id'}); };
      r.onsuccess = function () { ok(r.result); }; r.onerror = function () { nao(r.error); };
    });
  }
  function gravar(loja, valores, chave) {
    return new Promise(function (ok, nao) {
      var t;
      try {
        t = db.transaction(loja, 'readwrite', {durability: 'strict'});
        valores.forEach(function (v) { if (chave) t.objectStore(loja).put(v, chave); else t.objectStore(loja).put(v); });
      } catch (ex) { nao(ex); return; }
      t.oncomplete = function () { ok(); };
      t.onerror = t.onabort = function () { nao(t.error || new Error('gravação interrompida')); };
    });
  }
  function ler(loja, chave) {
    return new Promise(function (ok, nao) {
      var o = db.transaction(loja).objectStore(loja), r = chave ? o.get(chave) : o.getAll();
      r.onsuccess = function () { ok(r.result); }; r.onerror = function () { nao(r.error); };
    });
  }
  function guardarCfg() { return gravar('cfg', [cfg], 'cfg'); }
  function novoId() {
    var a = new Uint8Array(16); crypto.getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }

  /* ---- servidor ---- */
  function chamar(corpo) {
    var c = new AbortController(), t = setTimeout(function () { c.abort(); }, PRAZO);
    corpo.codigo = corpo.codigo || cfg.codigo;
    return fetch(SERVIDOR, {method: 'POST', body: JSON.stringify(corpo), signal: c.signal})   // texto puro: sem pergunta prévia do navegador
      .then(function (r) { if (!r.ok) throw new Error('resposta ' + r.status); return r.json(); })
      .then(function (j) { clearTimeout(t); return j; }, function (e) { clearTimeout(t); throw e; });
  }
  // na ordem em que foram feitos: o estorno nunca chega antes do registro que ele desfaz
  function pendentes() { return regs.filter(function (r) { return r.estado === 'espera'; }).sort(function (a, b) { return a.ordem - b.ordem; }); }
  function receberPos(p) { if (p && (!cfg.pos || p.em >= cfg.pos.em)) cfg.pos = {em: p.em, lista: p.lista, quando: agora()}; }
  function enviar(aMao) {
    var p = pendentes().slice(0, LOTE);
    if (enviando || !cfg.codigo) return Promise.resolve();
    if (!p.length) { if (aMao) avisar('ok', 'Nada esperando: está tudo na planilha.'); return Promise.resolve(); }
    enviando = true; rede();
    return chamar({acao: 'enviar', registros: p.map(function (r) { var c = Object.assign({}, r); delete c.estado; delete c.motivo; return c; })}).then(function (j) {
      if (!j.ok) throw new Error(j.erro || 'a planilha recusou');
      var ok = {}, nao = {}, mudou = [];
      (j.aceitos || []).forEach(function (i) { ok[i] = 1; }); (j.recusados || []).forEach(function (x) { nao[x.id] = x.motivo; });
      p.forEach(function (r) {
        if (ok[r.id]) { r.estado = 'enviado'; mudou.push(r); } else if (nao[r.id]) { r.estado = 'recusado'; r.motivo = nao[r.id]; mudou.push(r); }
      });
      falha = ''; cfg.ultimo = agora(); receberPos(j.pos);
      return gravar('regs', mudou).then(guardarCfg).then(function () { return mudou.length; });
    }).then(function (n) {
      enviando = false; pintar();
      if (n && pendentes().length) return enviar(aMao);
      if (aMao) avisar('ok', 'Enviado.');
    }, function (e) {
      enviando = false; falha = navigator.onLine === false || e.name === 'AbortError' || e instanceof TypeError ? 'sem internet' : e.message;
      pintar(); if (aMao) avisar('erro', 'Não enviou (' + falha + '). Os registros continuam guardados neste coletor.');
    });
  }
  function baixar(codigo) {
    return chamar({acao: 'dados', codigo: codigo}).then(function (j) {
      if (!j.ok) throw new Error(j.erro);
      // com registro esperando, a lista nova pode já contar com ele e somaria em dobro: quem traz a lista é o envio
      if (!pendentes().length) receberPos(j.pos);
      delete j.pos;
      return gravar('cfg', [j], 'dados').then(function () { usar(j); return cfg.codigo ? guardarCfg() : null; });
    });
  }
  function usar(j) {
    dados = {emissao: j.emissao, itens: {}, ativos: {}, inativos: {}};
    j.itens.forEach(function (i) { dados.itens[i[0]] = i; });
    j.ativos.forEach(function (e) { dados.ativos[e] = 1; }); j.inativos.forEach(function (e) { dados.inativos[e] = 1; });
    dados.pares = j.pares || Amed.pares();               // lista guardada pela 1.6.0 não traz os pares: valem os conhecidos
  }
  function lista() { return Object.keys(dados.itens).map(function (k) { return dados.itens[k]; }); }
  function mesmoLote(a, b) { var f = function (x) { return String(x || '').toUpperCase().replace(/O/g, '0').replace(/[^0-9A-Z]/g, ''); }; return f(a) === f(b); }

  /* ---- tela ---- */
  function agora() {
    var d = new Date(), z = function (n) { return ('0' + n).slice(-2); };
    return z(d.getDate()) + '/' + z(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + z(d.getHours()) + ':' + z(d.getMinutes()) + ':' + z(d.getSeconds());
  }
  function avisar(tipo, txt) { var m = $('msg'); m.className = 'msg ' + tipo; m.textContent = txt; m.hidden = !txt; if (tipo === 'erro' && navigator.vibrate) navigator.vibrate([150, 80, 150]); }
  function girar(txt) { $('gira').hidden = !txt; $('g-txt').textContent = txt || ''; }
  function rede() {
    var n = pendentes().length, e = $('rede'), rec = regs.filter(function (r) { return r.estado === 'recusado'; }).length;
    if (rec) { e.className = 'erro'; e.textContent = rec + ' registro(s) recusado(s): veja em Registros'; }
    else if (enviando) { e.className = ''; e.textContent = 'Enviando ' + n + '...'; }
    else if (n) { e.className = 'espera'; e.textContent = n + ' guardado(s) no coletor, esperando envio' + (falha ? ' · ' + falha : ''); }
    else { e.className = 'ok'; e.textContent = regs.length ? 'Tudo enviado à planilha' : 'Pronto para guardar'; }
  }
  function tela(nome) {
    fecharTeclado();
    ['codigo', 'quem', 'guardar', 'saida', 'saldo', 'registros', 'envio'].forEach(function (t) { $('t-' + t).hidden = t !== nome; });
    $('abas').hidden = nome === 'codigo' || nome === 'quem';
    Array.prototype.forEach.call(document.querySelectorAll('nav button'), function (b) { b.classList.toggle('ativa', b.dataset.aba === nome); });
    if (nome === 'quem') nomes();
    pintar();
    if (nome === 'guardar') passo();
    if (nome === 'saida') { sPasso(); atualizar(); }
    if (nome === 'saldo') { atualizar(); $('lbusca').focus(); }
  }
  function nomes() {
    var d = $('nomes'); d.textContent = ''; $('quem').value = '';
    (cfg.nomes || []).forEach(function (n) { var b = document.createElement('button'); b.className = 'b'; b.textContent = n; b.onclick = function () { entrarComo(n); }; d.appendChild(b); });
  }
  function entrarComo(n) {
    n = n.trim().replace(/\s+/g, ' ').toUpperCase();
    if (n.length < 2) { avisar('erro', 'Escreva o seu nome.'); return; }
    cfg.quem = n; cfg.nomes = [n].concat((cfg.nomes || []).filter(function (x) { return x !== n; })).slice(0, 8);
    guardarCfg().then(function () { avisar('', ''); tela('guardar'); }, erroGravar);
  }
  function passo() {
    fecharTeclado(); $('achados').textContent = '';
    var i = at.prod && dados.itens[at.prod];
    $('q-atual').textContent = cfg.quem;
    $('cx-prod').hidden = !i; $('cx-novo').hidden = !at.novo; $('cx-end').hidden = !at.end;
    if (i) { $('p-nome').textContent = i[1]; $('p-lote').textContent = i[2]; $('p-val').textContent = i[3]; }
    $('e-cod').textContent = at.end || '';
    var a = at.amed, falta = !!a || !at.prod || !at.end;          // na caixa da AMED o leitor fica aberto: cada QR soma uma caixa
    $('ler').hidden = !falta; $('fim').hidden = falta; $('limpar').hidden = !at.prod && !at.end && !a;
    $('pede').textContent = a ? (!at.end ? 'Agora leia o endereço' : 'Leia a próxima caixa do mesmo lote, ou guarde') :
      at.prod ? 'Agora leia o endereço' : at.end ? 'Agora leia o produto no mapa ou o QR da AMED' : 'Leia o produto no mapa, o QR da AMED ou o endereço';
    pintarAmed();
    if (!falta) { $('r-qtd').textContent = 'Quantidade' + (i ? ' em ' + i[4] : ''); conta(); }
    focar();
  }
  /* ---- caixa da AMED (letras 1-A e 2-A de 19/12/2026): cada QR é uma caixa; ou digita as caixas; caixa aberta à parte ---- */
  function totalAmed() { var a = at.amed; return !a ? 0 : a.aberta ? (a.caixas - 1) * a.q.quantidade + a.aberta : a.caixas * a.q.quantidade; }
  function pintarAmed() {
    var a = at.amed; $('cx-amed').hidden = !a; if (campo !== 'acx') $('a-edita').hidden = true; if (!a) return;
    var i = a.codigo && dados.itens[a.codigo], d = $('a-escolha'), t = totalAmed();
    $('a-nome').textContent = i ? i[1] : Amed.nome(a.q.produto); $('a-lote').textContent = i ? i[2] : a.q.lote; $('a-val').textContent = i ? i[3] : '—';
    $('a-espera').hidden = !(a.codigo && !i); d.textContent = '';
    if (!a.codigo) {
      var p = document.createElement('p'); p.className = 'msg aviso'; p.style.margin = '8px 0 0';
      p.textContent = 'Confira o nome na etiqueta da caixa e toque no produto certo (fabricação ' + a.q.fabricacao + ').'; d.appendChild(p);
      a.opcoes.forEach(function (o) {
        var b = document.createElement('button'); b.className = 'b esc'; b.textContent = o[1] + ' · lote ' + o[2] + ' · val. ' + o[3];
        b.onclick = function () { a.codigo = o[0]; avisar('', ''); passo(); }; d.appendChild(b);
      });
      var n = document.createElement('button'); n.className = 'b esc'; n.textContent = 'Nenhum destes: fica aguardando o lote no Listo';
      n.onclick = function () { a.codigo = 'AMED-' + a.q.produto; avisar('', ''); passo(); }; d.appendChild(n);
    }
    $('a-conta').textContent = a.caixas + (a.caixas === 1 ? ' caixa' : ' caixas') + (a.aberta ? ' (1 aberta com ' + Regra.milhar(a.aberta) + ')' : '') + ' = ' + Regra.milhar(t) + (i ? ' ' + i[4] : '');
    $('a-como').textContent = (a.lidas.length ? a.lidas.length + ' lida(s) uma a uma' : '') + (a.digitado != null ? (a.lidas.length ? ' · ' : '') + 'digitou ' + a.digitado : '') +
      (a.aberta ? ' · ' + Regra.milhar(a.caixas - 1) + ' × ' + Regra.milhar(a.q.quantidade) + ' + ' + Regra.milhar(a.aberta) : ' · ' + Regra.milhar(a.caixas) + ' × ' + Regra.milhar(a.q.quantidade));
    $('a-salvar').disabled = !(at.end && a.codigo && t > 0);
    $('a-salvar').textContent = !a.codigo ? 'Escolha o produto acima' : !at.end ? 'Leia o endereço' : 'Guardar ' + Regra.milhar(t) + (i ? ' ' + i[4] : '') + ' em ' + at.end;
  }
  function amedLido(q) {
    var a = at.amed, ja = (cfg.vistas || {})[q.caixa];
    if (at.prod) { avisar('erro', 'Há um produto do mapa na tela. Guarde ou comece de novo antes de ler a caixa da AMED.'); return; }
    if (ja) { avisar('erro', 'Esta caixa já foi guardada (' + ja + '). Não somou de novo.'); return; }
    if (q.loteDuvida) { avisar('erro', 'O leitor não mandou o traço do lote (' + q.lote + '). Não somou: leia a caixa de novo.'); return; }
    if (a && a.lidas.indexOf(q.caixa) >= 0) { avisar('erro', 'Esta caixa já foi lida agora. Não somou de novo.'); return; }
    if (a && (a.q.produto !== q.produto || a.q.lote !== q.lote)) { avisar('erro', 'Outro produto ou lote (' + q.lote + '). Guarde a caixa da tela, ou comece de novo.'); return; }
    if (!a) {
      var r = Amed.resolver(q, lista(), dados.pares), opcoes = r.certos.length ? r.certos : r.parecidos;
      a = at.amed = {q: q, caixas: 0, lidas: [], digitado: null, aberta: 0, opcoes: opcoes, codigo: r.codigo || (opcoes.length ? '' : 'AMED-' + q.produto)};
    }
    a.lidas.push(q.caixa); a.caixas += 1;
    if (a.digitado != null) avisar('aviso', 'Você tinha digitado ' + a.digitado + ' caixas e leu mais uma: agora são ' + a.caixas + '. Confira.');
    else avisar(q.avisos.length ? 'aviso' : 'ok', (a.caixas === 1 ? 'Caixa lida.' : 'Mais uma caixa: ' + a.caixas + '.') + (q.avisos.length ? ' O leitor trocou sinais do QR: confira o lote ' + q.lote + '.' : ''));
  }
  function editarAmed(modo) {
    if (!at.amed) return;
    $('acx').dataset.modo = modo; $('acx').value = ''; $('a-edita').hidden = false;
    $('a-pede').textContent = modo === 'caixas' ? 'Quantas caixas fechadas e abertas, ao todo?' : 'Quanto tem na caixa aberta (em unidades do Listo)? Apagar e OK tira a caixa aberta.';
    abrirTeclado('acx');
  }
  function aplicarAmed() {
    var a = at.amed, n = Regra.quantidade($('acx').value), modo = $('acx').dataset.modo;
    $('acx').value = ''; $('a-edita').hidden = true;
    if (a && modo === 'caixas' && n) {
      if (a.lidas.length > 1 && n !== a.lidas.length) avisar('aviso', 'Você leu ' + a.lidas.length + ' caixas uma a uma e digitou ' + n + ': vale o digitado. Confira.');
      else avisar('', '');
      a.caixas = n; a.digitado = n;
    } else if (a && modo === 'aberta') {
      if (n && n >= a.q.quantidade) avisar('erro', 'A caixa aberta tem de ter menos que a cheia (' + Regra.milhar(a.q.quantidade) + ').');
      else { a.aberta = n || 0; avisar('', ''); }
    }
    passo();
  }
  /** Alerta, não trava: o total do produto, somando os lotes, ficaria mais de 10% acima do mapa do ZZ. */
  function confereZZ(i, q, prod) {
    var zz = Regra.noZZ(i[1], i[4], dados.itens), ja = !zz ? 0 : Regra.porProduto(Regra.saldos(cfg.pos ? cfg.pos.lista : [], pendentes()), dados.itens, '')
      .reduce(function (s, p) { return p.nome === i[1] && p.un === i[4] ? p.total : s; }, 0);
    return !Regra.excede(ja + q, zz) || confirm('ATENÇÃO: confira a quantidade.\n\n' + prod + '\nJá guardado: ' + Regra.milhar(ja) + '\nCom este: ' + Regra.milhar(ja + q) + ' ' + i[4] +
      '\nNo mapa do ZZ: ' + Regra.milhar(zz) + '\n\nPassa ' + Regra.milhar(Math.round((ja + q - zz) * 100 / zz)) + '% do total. Guardar mesmo assim?');
  }
  function salvarAmed() {
    var a = at.amed, q = totalAmed(), i = a && dados.itens[a.codigo];
    if (!a || !at.end || !a.codigo || !q) return;
    if (i && !confereZZ(i, q, i[1])) return;
    $('a-salvar').disabled = true;                        // toque duplo não guarda duas vezes
    var r = {id: novoId(), tipo: 'GUARDAR', quem: cfg.quem, coletor: cfg.coletor, codigo: a.codigo, produto: i ? i[1] : Amed.nome(a.q.produto), lote: i ? i[2] : a.q.lote,
      validade: i ? i[3] : '', endereco: at.end, quantidade: q, unidade: i ? i[4] : '', hora: agora(), ordem: Date.now(), estado: 'espera',
      amed: a.q.produto, fabricacao: a.q.fabricacao, por_caixa: a.q.quantidade, caixas: a.caixas, series: a.lidas.join(' ')};
    cfg.vistas = cfg.vistas || {}; a.lidas.forEach(function (c) { cfg.vistas[c] = r.hora; });   // a mesma caixa não soma duas vezes neste coletor
    gravar('regs', [r]).then(function () { return guardarCfg().catch(function () { /* o registro já está no coletor: só perde a lista de caixas vistas */ }); }).then(function () {
      regs.push(r); limpar(); avisar('ok', 'Guardado: ' + Regra.milhar(q) + ' ' + r.unidade + ' do lote ' + r.lote + ' em ' + r.endereco + (i ? '.' : ', aguardando o lote no Listo.')); pintar(); enviar();
    }, function (e) { a.lidas.forEach(function (c) { delete cfg.vistas[c]; }); $('a-salvar').disabled = false; erroGravar(e); });
  }
  function focar() {
    if (!$('t-saida').hidden) { if ($('s-fim').hidden) $('sbipe').focus(); return; }
    if ($('t-guardar').hidden) return;
    if ($('ler').hidden) $('qtd').focus(); else $('bipe').focus();
  }
  function conta() {
    var q = Regra.quantidade($('qtd').value), i = at.prod && dados.itens[at.prod], t = '';
    if (q && i && i[5] > 1) {
      var c = Math.floor(q / i[5]), s = q % i[5];
      t = Regra.milhar(q) + ' ' + i[4] + ' = ' + Regra.milhar(c) + ' ' + i[6] + ' de ' + Regra.milhar(i[5]) + (s ? ' + ' + Regra.milhar(s) + ' ' + i[4] : '');
    } else if (q) t = Regra.milhar(q);
    $('conta').textContent = t;
    var lote = i ? i[2] : $('n-lote').value.trim().toUpperCase();
    $('salvar').textContent = lote ? 'Lote ' + lote + ' confere · Guardar' : 'Guardar';
    $('salvar').disabled = !q;
  }
  /* ---- teclado da página: o do Android não abre em muitos coletores, e aqui só aparece quando chamado ---- */
  function fecharTeclado() { campo = null; $('teclado').hidden = true; document.body.classList.remove('comteclado'); }
  function abrirTeclado(id) {
    var t = $('teclado'), num = id === 'qtd' || id === 'sqtd' || id === 'acx'; campo = id;
    t.textContent = ''; t.className = num ? 'numeros' : '';
    (num ? ['123', '456', '789', '<0'] : ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM-/<']).forEach(function (l) {
      var d = document.createElement('div'); l.split('').forEach(function (c) { d.appendChild(tecla(c === '<' ? '\u232b' : c, '', c)); });
      if (num && l === '<0') d.appendChild(tecla('OK', 'ok', 'ok'));
      t.appendChild(d);
    });
    if (!num) { var u = document.createElement('div'); u.appendChild(tecla('FECHAR', 'larga', 'fechar')); u.appendChild(tecla('ESPAÇO', 'larga', ' ')); u.appendChild(tecla('OK', 'larga ok', 'ok')); t.appendChild(u); }
    t.hidden = false; document.body.classList.add('comteclado'); $(id).focus(); $(id).scrollIntoView({block: 'center'});
  }
  function tecla(rotulo, classe, valor) {
    var b = document.createElement('button'); b.type = 'button'; b.className = classe; b.textContent = rotulo;
    b.setAttribute('aria-label', valor === '<' ? 'Apagar o último' : rotulo);
    b.addEventListener('mousedown', function (e) { e.preventDefault(); });          // não tira o foco do campo
    b.onclick = function () {
      var c = $(campo); if (!c) return;
      if (valor === 'fechar') { fecharTeclado(); return; }
      if (valor === 'ok') { if (campo === 'bipe') digitado(c.value); else if (campo === 'sbipe') sDigitado(c.value); else if (campo === 'acx') { fecharTeclado(); aplicarAmed(); } else fecharTeclado(); return; }
      c.value = valor === '<' ? c.value.slice(0, -1) : c.value + valor;
      if (campo === 'qtd') conta(); else if (campo === 'sqtd') sConta(); else if (campo === 'acx') { /* só o número */ } else if (campo === 'busca') buscar(); else if (campo === 'lbusca') saldo(); else { clearTimeout(relogio); aMaoLivre = true; $('achados').textContent = ''; }
    };
    return b;
  }
  /** Digitado à mão: código, endereço, lote ou nome. O que não serve fica no campo, para corrigir. */
  function digitado(txt) {
    if (!txt.trim()) return;
    if (Regra.classificar(txt).tipo !== 'nada') { lido(txt); return; }
    var l = at.prod ? [] : Regra.procurar(txt, Object.keys(dados.itens).map(function (k) { return dados.itens[k]; }));
    if (!l.length) { avisar('erro', at.prod ? 'Endereço não reconhecido. Exemplo: BA02A01.' : 'Não achei esse lote, produto ou endereço. Corrija ou apague.'); return; }
    if (l.length === 1) { lido(l[0][0]); return; }
    avisar('', ''); fecharTeclado();
    var d = $('achados'); d.textContent = '';
    var p = document.createElement('p'); p.className = 'fraco'; p.textContent = l.length > 20 ? 'Muitos produtos (' + l.length + '): mostrando 20. Digite mais.' : 'Qual é o da caixa?'; d.appendChild(p);
    l.slice(0, 20).forEach(function (i) {
      var b = document.createElement('button'); b.className = 'b esc'; b.textContent = i[1] + ' · lote ' + i[2] + ' · ' + i[3]; b.onclick = function () { lido(i[0]); }; d.appendChild(b);
    });
  }
  function apagarBipe() { clearTimeout(relogio); $('bipe').value = ''; $('achados').textContent = ''; aMaoLivre = false; avisar('', ''); $('bipe').focus(); }

  function lido(txt) {
    var r = Regra.classificar(txt), q = Amed.qr(txt); $('bipe').value = ''; aMaoLivre = false; avisar('', '');
    if (q) { amedLido(q); passo(); return; }
    if (r.tipo === 'produto' && at.amed) avisar('erro', 'Há uma caixa da AMED na tela. Guarde ou comece de novo antes de ler outro produto.');
    else if (r.tipo === 'produto') { at.prod = r.valor; at.novo = !dados.itens[r.valor]; }
    else if (r.tipo === 'endereco') {
      var e = erroEndereco(r.valor);
      if (e) avisar('erro', e); else at.end = r.valor;
    } else if (r.valor) avisar('erro', Regra.fora(r.valor) || 'Código não reconhecido: ' + r.valor.slice(0, 40) + '. Leia o código da linha do produto, o QR da AMED ou a etiqueta do endereço.');
    passo();
  }
  /* ---- saída para a SOMA ---- */
  function erroEndereco(e) {
    return dados.inativos[e] ? e + ' está inativo.' : /^ZZ/.test(e) ? 'Este é o código do ZZ. Leia a etiqueta da posição.' : !dados.ativos[e] ? e + ' não existe em Mauá. Pode ser uma etiqueta antiga.' : '';
  }
  function aqui() {
    return Regra.saldos(cfg.pos ? cfg.pos.lista : [], pendentes()).filter(function (x) { return x.endereco === st.end && x.q > 0; }).map(function (x) {
      var i = dados.itens[x.codigo]; x.nome = i ? i[1] : x.produto || 'A IDENTIFICAR'; x.un = i ? i[4] : ''; x.val = i ? i[3] : ''; return x;
    }).sort(function (a, b) { return a.nome < b.nome ? -1 : 1; });
  }
  function sPasso() {
    fecharTeclado();
    var l = st.end && !st.item ? aqui() : [], d = $('s-itens'); d.textContent = '';
    $('s-cx').hidden = !st.end; $('s-end').textContent = st.end || ''; $('s-fim').hidden = !st.item; $('s-ler').hidden = !!st.item; $('s-limpar').hidden = !st.end;
    $('s-pede').textContent = st.end ? (l.length ? 'Toque no item ou leia o produto no mapa' : 'Leia o produto no mapa') : 'Leia o endereço de onde sai';
    if (st.end && !st.item && !l.length) { var p = document.createElement('p'); p.className = 'fraco'; p.textContent = 'Este coletor não conhece nada guardado aqui. Outro coletor pode ter guardado sem enviar ainda.'; d.appendChild(p); }
    l.forEach(function (x) {
      var b = document.createElement('button'); b.className = 'b esc'; b.style.marginBottom = '8px'; b.textContent = x.nome + ' · lote ' + x.lote;
      var n = document.createElement('div'); n.className = 'num'; n.textContent = Regra.milhar(x.q) + ' ' + x.un; b.appendChild(n);
      b.onclick = function () { st.item = x; avisar('', ''); sPasso(); }; d.appendChild(b);
    });
    if (st.item) {
      $('s-nome').textContent = st.item.nome; $('s-lote').textContent = st.item.lote; $('s-tem').textContent = Regra.milhar(st.item.q) + ' ' + st.item.un;
      $('s-tudo').hidden = st.item.q <= 0; $('s-tudo').textContent = 'Sai tudo: ' + Regra.milhar(st.item.q) + ' ' + st.item.un;
      $('s-rqtd').textContent = 'Ou só uma parte' + (st.item.un ? ', em ' + st.item.un : ''); $('sqtd').value = ''; sConta();
    }
    $('s-de').textContent = cfg.pos ? 'Quantidades da planilha em ' + cfg.pos.quando + ', mais o que este coletor ainda não enviou.' : 'Quantidades só deste coletor: a planilha ainda não foi consultada.';
    focar();
  }
  function sConta() {
    var q = Regra.quantidade($('sqtd').value), x = st.item;
    $('s-conta').textContent = !q ? '' : q > x.q ? 'Mais do que está registrado aqui (' + Regra.milhar(x.q) + ')' : 'Sai ' + Regra.milhar(q) + ' · fica ' + Regra.milhar(x.q - q) + ' ' + x.un;
    $('s-salvar').disabled = !q;
  }
  function sLido(txt) {
    var r = Regra.classificar(txt), e, q = Amed.qr(txt); $('sbipe').value = ''; aMaoLivre = false; avisar('', '');
    if (q) {
      var x = Amed.resolver(q, lista(), dados.pares), cods = x.codigo ? [x.codigo] : x.certos.map(function (i) { return i[0]; });
      var achou = !st.end ? [] : aqui().filter(function (y) { return cods.indexOf(y.codigo) >= 0 || (y.codigo === 'AMED-' + q.produto && mesmoLote(y.lote, q.lote)); });
      if (!st.end) avisar('erro', 'Leia primeiro o endereço de onde sai.');
      else if (achou.length === 1) st.item = achou[0];
      else if (achou.length) avisar('aviso', 'Há mais de um item desta caixa aqui: toque no certo.');
      else avisar('erro', 'Esta caixa da AMED não está registrada em ' + st.end + '.');
      sPasso(); return;
    }
    if (r.tipo === 'endereco') { e = erroEndereco(r.valor); if (e) avisar('erro', e); else st = {end: r.valor, item: null}; }
    else if (r.tipo === 'produto' && !st.end) avisar('erro', 'Leia primeiro o endereço de onde sai.');
    else if (r.tipo === 'produto') {
      var l = aqui().filter(function (x) { return x.codigo === r.valor; }), i = dados.itens[r.valor];
      if (l.length) st.item = l[0];
      else if (i) st.item = {endereco: st.end, codigo: i[0], lote: i[2], nome: i[1], un: i[4], val: i[3], q: 0};
      else avisar('erro', 'Este código não está no mapa nem neste endereço.');
    } else if (r.valor) avisar('erro', Regra.fora(r.valor) || 'Código não reconhecido: ' + r.valor.slice(0, 40) + '.');
    sPasso();
  }
  function sDigitado(txt) {
    if (!txt.trim()) return;
    if (Regra.classificar(txt).tipo !== 'nada') { sLido(txt); return; }
    var l = st.end ? aqui() : [], a = Regra.procurar(txt, l.map(function (x, k) { return [k, x.nome, x.lote]; }));
    if (a.length === 1) { st.item = l[a[0][0]]; $('sbipe').value = ''; avisar('', ''); sPasso(); return; }
    avisar('erro', !st.end ? 'Endereço não reconhecido. Exemplo: BA02A01.' : a.length ? 'Há mais de um assim: toque no item da lista.' : 'Não achei esse item neste endereço. Corrija ou apague.');
  }
  function sLimpar() { st = {end: null, item: null}; $('sbipe').value = $('sqtd').value = ''; sPasso(); }
  function sSalvar() {
    var q = Regra.quantidade($('sqtd').value), x = st.item;
    if (!q || !x) { avisar('erro', 'Informe a quantidade que sai.'); return; }
    if (q > x.q && !confirm('Registrado em ' + st.end + ': ' + Regra.milhar(x.q) + '. Registrar a saída de ' + Regra.milhar(q) + ' mesmo assim?')) return;
    $('s-salvar').disabled = true;
    var r = {id: novoId(), tipo: 'SAIDA', quem: cfg.quem, coletor: cfg.coletor, codigo: x.codigo, produto: x.nome, lote: x.lote, validade: x.val,
      endereco: st.end, quantidade: q, unidade: x.un, hora: agora(), ordem: Date.now(), estado: 'espera'};
    gravar('regs', [r]).then(function () {
      regs.push(r); sLimpar(); avisar('ok', 'Saída registrada: ' + Regra.milhar(q) + ' ' + r.unidade + ' do lote ' + r.lote + ', de ' + r.endereco + '.'); pintar(); enviar();
    }, function (e) { $('s-salvar').disabled = false; erroGravar(e); });
  }
  /** Traz o que os outros coletores guardaram, se houver internet. Nunca mexe no item já escolhido. */
  function atualizar() {
    if (!cfg.codigo) return;
    (pendentes().length ? enviar() : baixar(cfg.codigo)).then(function () { if (!$('t-saida').hidden && !st.item && !$('sbipe').value && campo !== 'sbipe') sPasso(); saldo(); }, function () { /* sem internet: vale a última lista */ });
  }

  /* ---- saldo por produto e lote, somando todos os endereços ---- */
  function saldo() {
    if ($('t-saldo').hidden) return;
    var l = Regra.porProduto(Regra.saldos(cfg.pos ? cfg.pos.lista : [], pendentes()), dados.itens, $('lbusca').value), d = $('l-lista'); d.textContent = '';
    $('l-de').textContent = cfg.pos ? 'Todos os coletores, pela planilha em ' + cfg.pos.quando + ', mais o que este ainda não enviou.' : 'Só deste coletor: a planilha ainda não foi consultada.';
    if (!l.length) d.innerHTML = '<p class="fraco">Nada guardado com essa busca.</p>';
    l.forEach(function (p) {
      var c = document.createElement('div'), n = document.createElement('div'), r = document.createElement('span'), t = document.createElement('div');
      var ab = aberto === p.nome + '|' + p.un, qt = p.lotes.reduce(function (s, x) { return s + x.ends.length; }, 0);
      c.className = 'caixa saldo'; c.setAttribute('role', 'button'); c.setAttribute('aria-expanded', ab); c.onclick = function () { aberto = ab ? '' : p.nome + '|' + p.un; saldo(); }; n.textContent = p.nome; r.className = 'rot'; r.style.marginTop = '6px'; r.textContent = 'Total do produto';
      t.className = 'num'; t.textContent = Regra.milhar(p.total) + ' ' + p.un; c.appendChild(n); c.appendChild(r); c.appendChild(t);
      var zz = Regra.noZZ(p.nome, p.un, dados.itens);
      if (zz) {
        var w = document.createElement('div'), passa = Regra.excede(p.total, zz); w.className = passa ? 'msg erro alerta' : 'fraco'; if (passa) w.style.margin = '6px 0';
        w.textContent = 'No mapa do ZZ: ' + Regra.milhar(zz) + ' ' + p.un + (passa ? ' · ' + Regra.milhar(Math.round((p.total - zz) * 100 / zz)) + '% a mais. Confira.' : ''); c.appendChild(w);
      }
      p.lotes.forEach(function (x) {
        var i = document.createElement('div'), e = document.createElement('span'), q = document.createElement('b'); i.className = 'lt' + (x.q < 0 ? ' saiu' : '');
        e.textContent = 'Lote ' + x.lote + (x.val ? ' · val. ' + x.val : ''); q.textContent = Regra.milhar(x.q) + ' ' + p.un; i.appendChild(e); i.appendChild(q); c.appendChild(i);
        if (ab) x.ends.forEach(function (z) {
          var o = document.createElement('div'), g = document.createElement('span'), h = document.createElement('span'); o.className = 'en' + (z.q < 0 ? ' saiu' : '');
          g.className = 'num'; g.textContent = z.endereco; h.textContent = Regra.milhar(z.q) + ' ' + p.un; o.appendChild(g); o.appendChild(h); c.appendChild(o);
        });
      });
      var v = document.createElement('div'); v.className = 'abre'; v.textContent = ab ? 'Esconder endereços' : 'Ver ' + qt + (qt === 1 ? ' endereço' : ' endereços'); c.appendChild(v);
      d.appendChild(c);
    });
  }

  /* ---- busca e filtros dos registros ---- */
  function buscar() { filtro.busca = $('busca').value; mostrar = 30; pintar(); }
  function chips(id, chave, opcoes) {
    var d = $(id); d.textContent = '';
    opcoes.forEach(function (o) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = o[1]; b.className = filtro[chave] === o[0] ? 'ativo' : '';
      b.setAttribute('aria-pressed', filtro[chave] === o[0]); b.onclick = function () { filtro[chave] = o[0]; mostrar = 30; pintar(); }; d.appendChild(b);
    });
  }
  function limpar() { at = {prod: null, end: null, novo: false, amed: null}; $('a-edita').hidden = true; $('qtd').value = $('n-prod').value = $('n-lote').value = ''; passo(); }
  function erroGravar(e) { girar(''); avisar('erro', 'NÃO GUARDOU: o coletor recusou a gravação (' + (e && e.message || e) + '). Anote no papel e avise o responsável.'); }
  function salvar() {
    var q = Regra.quantidade($('qtd').value), i = dados.itens[at.prod];
    if (!q) { avisar('erro', 'Informe a quantidade.'); return; }
    var lote = i ? i[2] : $('n-lote').value.trim().toUpperCase(), prod = i ? i[1] : $('n-prod').value.trim().toUpperCase();
    if (!lote || !prod) { avisar('erro', 'Escreva o produto e o lote que estão na caixa.'); return; }
    if (i && !confereZZ(i, q, prod)) return;
    $('salvar').disabled = true;                          // toque duplo não guarda duas vezes
    var r = {id: novoId(), tipo: 'GUARDAR', quem: cfg.quem, coletor: cfg.coletor, codigo: at.prod, produto: prod, lote: lote, validade: i ? i[3] : '',
      endereco: at.end, quantidade: q, unidade: i ? i[4] : '', hora: agora(), ordem: Date.now(), estado: 'espera'};
    gravar('regs', [r]).then(function () {
      regs.push(r); limpar(); avisar('ok', 'Guardado: ' + Regra.milhar(q) + ' ' + r.unidade + ' do lote ' + lote + ' em ' + r.endereco + '.'); pintar(); enviar();
    }, function (e) { $('salvar').disabled = false; erroGravar(e); });
  }
  function jaEstornado(id) { return regs.some(function (r) { return r.estorna_id === id && r.estado !== 'recusado'; }); }
  function estornar(o) {
    if (jaEstornado(o.id) || !confirm('Estornar ' + (o.tipo === 'SAIDA' ? 'a saída de ' : '') + Regra.milhar(o.quantidade) + ' ' + o.unidade + ' do lote ' + o.lote + ' em ' + o.endereco + '?')) return;
    var r = Object.assign({}, o, {id: novoId(), tipo: 'ESTORNO', estorna_id: o.id, estorna_tipo: o.tipo, quem: cfg.quem, hora: agora(), ordem: Date.now(), estado: 'espera'});
    gravar('regs', [r]).then(function () {
      if (o.series && cfg.vistas) { String(o.series).split(' ').forEach(function (c) { delete cfg.vistas[c]; }); guardarCfg(); }   // as caixas podem ser lidas de novo
      regs.push(r); avisar('ok', 'Estornado.'); pintar(); enviar();
    }, erroGravar);
  }
  function pintar() {
    rede(); $('n-pend').textContent = pendentes().length; $('ult').textContent = cfg.ultimo ? 'Último envio: ' + cfg.ultimo : 'Nada enviado ainda';
    $('info').textContent = dados ? 'Mapa do ZZ de ' + dados.emissao + ' · coletor ' + cfg.coletor : '';
    saldo();
    if ($('t-registros').hidden) return;
    var ruas = Object.keys(dados.ativos).map(function (e) { return e.slice(0, 2); }).filter(function (r, k, t) { return t.indexOf(r) === k; }).sort();
    chips('c-rua', 'rua', [['', 'Todas']].concat(ruas.map(function (r) { return [r, r]; }))); chips('c-lado', 'lado', [['', 'Todos'], ['impar', 'Ímpar'], ['par', 'Par']]);
    var porRua = filtro.rua || filtro.lado;              // filtrou a rua: lista na ordem de andar; senão, o mais recente primeiro
    var l = $('lista'), ord = regs.filter(function (r) { return Regra.passa(r, filtro); }).sort(function (a, b) { return porRua && a.endereco !== b.endereco ? (a.endereco < b.endereco ? -1 : 1) : b.ordem - a.ordem; }); l.textContent = '';
    $('r-conta').textContent = ord.length + ' de ' + regs.length + ' registro(s) deste coletor';
    if (regs.length && !ord.length) l.innerHTML = '<p class="fraco">Nenhum registro com esse filtro.</p>';
    if (!regs.length) l.innerHTML = '<p class="fraco">Nenhum registro neste coletor. Leia um produto na aba Guardar.</p>';
    ord.slice(0, mostrar).forEach(function (r) {
      var d = document.createElement('div'), est = jaEstornado(r.id); d.className = 'reg' + (r.tipo === 'SAIDA' ? ' saiu' : '');
      var a = document.createElement('div'); a.className = 'num' + (est ? ' riscado' : ''); a.style.fontSize = '18px';
      a.textContent = (r.tipo === 'ESTORNO' ? (r.estorna_tipo === 'SAIDA' ? 'ESTORNO DE SAÍDA ' : 'ESTORNO ') : r.tipo === 'SAIDA' ? 'SAÍDA ' : '') + r.endereco + ' · ' + Regra.milhar(r.quantidade) + ' ' + r.unidade; d.appendChild(a);
      var b = document.createElement('div'); b.className = 'fraco';
      b.textContent = r.produto + ' · lote ' + r.lote + (r.caixas ? ' · ' + r.caixas + ' cx da AMED' : '') + ' · ' + r.quem + ' · ' + r.hora + ' · ' +
        (r.estado === 'enviado' ? 'na planilha' : r.estado === 'recusado' ? 'RECUSADO: ' + r.motivo : 'esperando envio');
      d.appendChild(b);
      if (r.tipo !== 'ESTORNO' && !est && r.estado !== 'recusado') {
        var x = document.createElement('button'); x.className = 'b'; x.textContent = 'Estornar'; x.onclick = function () { x.disabled = true; estornar(r); x.disabled = false; }; d.appendChild(x);
      }
      l.appendChild(d);
    });
    $('mais').hidden = ord.length <= mostrar;
  }
  function copia() {
    var c = ['id', 'tipo', 'estorna_id', 'quem', 'coletor', 'codigo', 'produto', 'lote', 'validade', 'endereco', 'quantidade', 'unidade', 'hora', 'estado', 'amed', 'fabricacao', 'por_caixa', 'caixas', 'series'];
    var t = '\ufeff' + [c.join(';')].concat(regs.map(function (r) { return c.map(function (k) { return '"' + String(r[k] === undefined ? '' : r[k]).replace(/"/g, '""') + '"'; }).join(';'); })).join('\r\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([t], {type: 'text/csv'}));
    a.download = 'maua_' + cfg.coletor + '_' + agora().replace(/\D/g, '') + '.csv'; document.body.appendChild(a); a.click(); a.remove();
  }

  /* ---- ligações ---- */
  $('entrar').onclick = function () {
    var c = $('codigo').value.trim().toUpperCase(); if (!c) return;
    avisar('', ''); girar('Preparando o coletor...');
    baixar(c).then(function () { cfg.codigo = c; cfg.coletor = cfg.coletor || 'C' + novoId().slice(0, 4).toUpperCase(); return guardarCfg(); })
      .then(function () { girar(''); tela(cfg.quem ? 'guardar' : 'quem'); }, function (e) {
        girar(''); avisar('erro', e instanceof TypeError || e.name === 'AbortError' ? 'Sem internet. A primeira vez precisa dela.' : 'Não preparou: ' + e.message);
      });
  };
  $('comecar').onclick = function () { entrarComo($('quem').value); };
  $('trocar').onclick = function (e) { e.preventDefault(); tela('quem'); };
  /* ---- leitor: só vale código inteiro. O leitor pode parar no meio, mandar o Enter cedo ou repetir; nada disso vira erro ---- */
  function achado(v) { return Regra.achar(v, dados.itens, Object.assign({}, dados.ativos, dados.inativos)); }
  function ligarLeitor(id, ler, aMao) {
    var c = $(id), aceitar = function (v) { clearTimeout(relogio); trava = Date.now() + 700; ler(v); };
    function desistir() { var f = Regra.fora(c.value); c.value = ''; avisar(f ? 'erro' : 'aviso', f || 'A leitura veio pela metade. Leia de novo, ou toque em Teclado para digitar.'); }
    c.addEventListener('input', function () {
      clearTimeout(relogio);
      if (!c.value) { aMaoLivre = false; return; }
      if (Amed.qr(c.value)) { relogio = setTimeout(function () { aceitar(c.value); }, 80); return; }      // QR da AMED inteiro (termina na data)
      var cod = achado(c.value);
      if (cod) { relogio = setTimeout(function () { aceitar(achado(c.value) || cod); }, 80); return; }      // espera o Enter do próprio leitor
      if (aMaoLivre) return;
      // código inteiro que não está no mapa: espera mais, para não confundir com um pedaço
      if (Regra.classificar(c.value).tipo !== 'nada') relogio = setTimeout(function () { aceitar(c.value); }, 700);
      else relogio = setTimeout(desistir, 2500);
    });
    c.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== 'Tab') return;
      e.preventDefault();
      var cod = achado(c.value);
      if (Amed.qr(c.value)) aceitar(c.value);
      else if (cod) aceitar(cod);
      else if (aMaoLivre) { clearTimeout(relogio); aMao(c.value); }
      else if (Regra.classificar(c.value).tipo !== 'nada') aceitar(c.value);
      else if (Regra.fora(c.value)) { clearTimeout(relogio); relogio = setTimeout(desistir, 700); }   // código de outro tipo: avisa logo, se nada mais chegar
      // senão o Enter chegou antes do resto do código: continua esperando
    });
  }
  /** Quantidade: o fim de uma leitura, ou uma leitura repetida, não pode virar número. */
  function semResto(id, feito) {
    var c = $(id), bom = '';
    c.addEventListener('focus', function () { bom = c.value; });
    c.addEventListener('input', function () {
      if (Date.now() < trava) { trava = Date.now() + 400; c.value = bom = ''; }
      else if (achado(c.value)) { c.value = ''; avisar('aviso', 'Uma leitura caiu na quantidade e foi apagada. Digite a quantidade.'); }
      feito();
    });
    c.addEventListener('keydown', function (e) { if (e.key === 'Enter' && Date.now() < trava) { e.preventDefault(); e.stopImmediatePropagation(); } });
  }
  /** Busca: espera a leitura acabar antes de refazer a lista; leitura nova substitui a anterior. */
  function ligarBusca(id, feito) {
    var c = $(id), r = null;
    function ver() {
      clearTimeout(r); var q = Amed.qr(c.value), cod = !q && achado(c.value), x = cod && Regra.classificar(cod);
      if (q) {                                            // QR da AMED: abre o produto e os endereços daquele lote
        var y = Amed.resolver(q, lista(), dados.pares), i = y.codigo && dados.itens[y.codigo];
        c.value = i ? y.codigo : q.lote; aberto = i ? i[1] + '|' + i[4] : Amed.nome(q.produto) + '|'; c.select();
      } else if (x) { c.value = x.valor; c.select(); }
      feito();
    }
    c.addEventListener('input', function () { clearTimeout(r); r = setTimeout(ver, 250); });
    c.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); ver(); } });
  }
  ligarLeitor('bipe', lido, digitado); ligarLeitor('sbipe', sLido, sDigitado);
  $('s-teclado').onclick = function () { if (campo === 'sbipe') fecharTeclado(); else { clearTimeout(relogio); aMaoLivre = true; abrirTeclado('sbipe'); } };
  $('s-apagar').onclick = function () { clearTimeout(relogio); $('sbipe').value = ''; aMaoLivre = false; avisar('', ''); $('sbipe').focus(); };
  $('sq-teclado').onclick = function () { if (campo === 'sqtd') fecharTeclado(); else abrirTeclado('sqtd'); };
  $('sq-apagar').onclick = function () { $('sqtd').value = ''; sConta(); };
  $('sqtd').addEventListener('click', function () { if (campo !== 'sqtd') abrirTeclado('sqtd'); }); semResto('sqtd', sConta);
  $('s-tudo').onclick = function () { $('sqtd').value = st.item.q; fecharTeclado(); sConta(); };
  $('s-salvar').onclick = sSalvar; $('s-limpar').onclick = function () { avisar('', ''); sLimpar(); };
  $('b-teclado').onclick = function () { if (campo === 'busca') fecharTeclado(); else abrirTeclado('busca'); };
  $('l-teclado').onclick = function () { if (campo === 'lbusca') fecharTeclado(); else abrirTeclado('lbusca'); };
  $('l-apagar').onclick = function () { $('lbusca').value = ''; saldo(); $('lbusca').focus(); }; ligarBusca('lbusca', saldo);
  $('b-apagar').onclick = function () { $('busca').value = ''; buscar(); }; ligarBusca('busca', buscar);
  $('digitar').onclick = function () { if (campo === 'bipe') fecharTeclado(); else { clearTimeout(relogio); aMaoLivre = true; abrirTeclado('bipe'); } };
  $('apagar').onclick = apagarBipe;
  $('q-teclado').onclick = function () { if (campo === 'qtd') fecharTeclado(); else abrirTeclado('qtd'); };
  $('q-apagar').onclick = function () { $('qtd').value = ''; conta(); $('qtd').focus(); };
  $('qtd').addEventListener('click', function () { if (campo !== 'qtd') abrirTeclado('qtd'); });
  semResto('qtd', conta); $('n-lote').addEventListener('input', conta);
  $('qtd').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (Regra.classificar(this.value).tipo !== 'nada') { this.value = ''; conta(); avisar('erro', 'Isso é um código, não a quantidade. Digite a quantidade.'); }
  });
  $('a-caixas').onclick = function () { editarAmed('caixas'); }; $('a-aberta').onclick = function () { editarAmed('aberta'); }; $('a-salvar').onclick = salvarAmed;
  (function () {                                          // número de caixas: uma leitura que cair aqui é apagada inteira
    var lixo = 0, c = $('acx');
    c.addEventListener('input', function () { if (/\D/.test(c.value) || Date.now() < lixo) { lixo = Date.now() + 400; c.value = ''; avisar('aviso', 'Uma leitura caiu no número e foi apagada. Digite o número no teclado da tela.'); } });
    c.addEventListener('keydown', function (e) { if (e.key === 'Enter') e.preventDefault(); });
  })();
  $('salvar').onclick = salvar; $('limpar').onclick = function () { avisar('', ''); limpar(); };
  $('enviar').onclick = function () { enviar(true); }; $('copia').onclick = copia; $('mais').onclick = function () { mostrar += 30; pintar(); };
  Array.prototype.forEach.call(document.querySelectorAll('nav button'), function (b) { b.onclick = function () { avisar('', ''); tela(b.dataset.aba); }; });
  window.addEventListener('online', function () { enviar(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { focar(); enviar(); } });
  setInterval(function () { enviar(); }, 60000);

  $('ver').textContent = 'Endereçamento Mauá ' + VERSAO;
  girar('Abrindo...');
  abrir().then(function (d) { db = d; return Promise.all([ler('cfg', 'cfg'), ler('cfg', 'dados'), ler('regs')]); }).then(function (v) {
    cfg = v[0] || {}; regs = v[2] || []; if (v[1]) usar(v[1]);
    girar(''); tela(!cfg.codigo || !dados ? 'codigo' : cfg.quem ? 'guardar' : 'quem');
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    if (cfg.codigo) { enviar(); baixar(cfg.codigo).then(pintar, function () { /* sem internet: vale a lista que já está no coletor */ }); }
  }).catch(function (e) { girar(''); avisar('erro', 'Este navegador não consegue guardar registros (' + (e && e.message || e) + '). Use o Chrome, fora da janela anônima.'); });
  // versão nova chegou: troca sozinha, mas nunca no meio de um registro
  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener('controllerchange', function () {
    var v = setInterval(function () { if (!at.prod && !at.end && !at.amed && !st.end && !$('bipe').value && !$('sbipe').value && !enviando) { clearInterval(v); location.reload(); } }, 1000);
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(function () { return navigator.serviceWorker.ready; })
    .then(function () { $('ver').textContent = 'Endereçamento Mauá ' + VERSAO + ' · abre sem internet'; }, function () { avisar('aviso', 'Esta página ainda não abre sem internet neste aparelho.'); });
  else avisar('aviso', 'Este navegador não abre a página sem internet. Use o Chrome.');
})();
