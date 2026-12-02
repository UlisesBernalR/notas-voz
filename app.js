/* Dicta — notas por voz. Todo corre en tu dispositivo; la sincronización con GitHub es opcional. */
(() => {
  'use strict';
  const P = window.Parser;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------------- almacenamiento local ---------------- */
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (_) { toast('No pude guardar en este dispositivo (¿poco espacio?)'); return false; } },
  };
  let notes = LS.get('dicta.notes', []);
  const settings = Object.assign({ autosave: true, speak: true, lang: 'es-MX', ghRepo: 'UlisesBernalR/notas-voz-datos', ghToken: '', aiKey: '', aiModel: 'claude-sonnet-5-5' }, LS.get('dicta.settings', {}));
  const meta = Object.assign({ shas: {}, dirty: [], last: null, readme: false, lastError: '' }, LS.get('dicta.meta', {}));
  const saveNotes = () => LS.set('dicta.notes', notes);
  const saveSettings = () => LS.set('dicta.settings', settings);
  const saveMeta = () => LS.set('dicta.meta', meta);

  /* ---------------- utilidades ---------------- */
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const today = () => P.ymd(new Date());
  const dayOf = (iso) => P.ymd(new Date(iso));
  const live = () => notes.filter((n) => !n.del);
  const money = (n, cur = 'MXN') => { try { return new Intl.NumberFormat('es-MX', { style: 'currency', currency: cur || 'MXN', maximumFractionDigits: 2 }).format(n || 0); } catch (_) { return '$' + (n || 0); } };
  const DOW = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  const MON = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  function chipDate(d) {
    const t = today();
    if (d === t) return 'hoy';
    const dd = P.fromYmd(d);
    const diff = Math.round((dd - P.fromYmd(t)) / 864e5);
    if (diff === 1) return 'mañana';
    if (diff === -1) return 'ayer';
    return DOW[dd.getDay()] + ' ' + dd.getDate() + ' ' + MON[dd.getMonth()] + (dd.getFullYear() !== new Date().getFullYear() ? ' ' + dd.getFullYear() : '');
  }
  function dayHead(d) {
    const t = today();
    if (d === t) return 'Hoy';
    if (d === P.ymd(P.addDays(P.fromYmd(t), -1))) return 'Ayer';
    const dd = P.fromYmd(d);
    return P.DAYS[dd.getDay()] + ' ' + dd.getDate() + ' de ' + P.MONTHS[dd.getMonth()];
  }
  const hhmm = (iso) => new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });

  let toastTimer = null;
  function toast(msg, action) {
    const el = $('#toast');
    el.innerHTML = '<span></span>' + (action ? '<button type="button"></button>' : '');
    el.firstChild.textContent = msg;
    if (action) {
      const b = el.querySelector('button');
      b.textContent = action.label;
      b.onclick = () => { el.hidden = true; action.fn(); };
    }
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, action ? 7000 : 3500);
  }

  /* ---------------- notas ---------------- */
  function describe(n) {
    switch (n.type) {
      case 'gasto': return 'Gasto de ' + money(n.amount, n.cur) + (n.cat ? ' en ' + n.cat : '') + (n.date && n.date !== today() ? ' · ' + chipDate(n.date) : '');
      case 'ingreso': return 'Ingreso de ' + money(n.amount, n.cur) + (n.date && n.date !== today() ? ' · ' + chipDate(n.date) : '');
      case 'pendiente': return 'Pendiente' + (n.date ? ' para ' + chipDate(n.date) : '') + (n.time ? ' a las ' + n.time : '');
      default: return 'Nota';
    }
  }

  function markDirty(n) {
    const d = dayOf(n.ts);
    if (!meta.dirty.includes(d)) meta.dirty.push(d);
    saveMeta();
  }

  function splitChunks(text) {
    return text
      .split(/\n+|(?<!\d)[.;!]+(?!\d)|\b(?:además|ademas|otra cosa|por cierto|ah y|y también|y tambien)\b/i)
      .map((s) => (s || '').trim())
      .filter((s) => s.length >= 3);
  }

  function addFromText(text) {
    const chunks = splitChunks(text);
    if (!chunks.length) return;
    const now = new Date();
    const created = [];
    for (const c of chunks) {
      const p = P.parseNote(c, now);
      const n = { id: uid(), ts: now.toISOString(), upd: Date.now(), type: p.type, text: p.text, raw: p.raw, amount: p.amount, cur: p.cur, cat: p.cat, date: p.date, time: p.time, done: false, del: false, pushed: false };
      notes.push(n);
      created.push(n);
      markDirty(n);
    }
    saveNotes();
    render();
    schedulePush();
    const msg = created.length === 1 ? 'Guardado: ' + describe(created[0]) : created.length + ' notas guardadas';
    toast(msg, { label: 'Deshacer', fn: () => { created.forEach((n) => removeNote(n.id)); render(); } });
  }

  function removeNote(id) {
    const i = notes.findIndex((n) => n.id === id);
    if (i < 0) return;
    const n = notes[i];
    if (!n.pushed) notes.splice(i, 1);
    else { n.del = true; n.upd = Date.now(); markDirty(n); }
    saveNotes();
    schedulePush();
  }

  function toggleDone(id) {
    const n = notes.find((x) => x.id === id);
    if (!n) return;
    n.done = !n.done; n.upd = Date.now();
    markDirty(n); saveNotes(); render(); schedulePush();
  }

  /* ---------------- entrada: texto o voz ---------------- */
  function handleInput(text, voice) {
    text = (text || '').trim();
    if (!text) return;
    if (P.isQuestion(text)) { ask(text, { voice }); return; }
    if (voice && !settings.autosave) {
      show('inicio');
      $('#quickInput').value = text;
      $('#quickInput').focus();
      toast('Revisa el texto y toca la flecha para guardar');
      return;
    }
    addFromText(text);
  }

  /* ---------------- dictado (Web Speech) ---------------- */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, listening = false, finalText = '', interimText = '';
  function setListening(on) {
    listening = on;
    $('#mic').classList.toggle('on', on);
    $('#mic').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('#live').hidden = !on;
    if (!on) $('#liveText').textContent = '';
  }
  function stopSpeaking() { try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (_) { /* nada */ } }
  function toggleMic() {
    if (listening) { try { rec.stop(); } catch (_) { /* nada */ } return; }
    if (!SR) { toast('Este navegador no tiene dictado. Usa Chrome, o escribe en la caja.'); $('#quickInput').focus(); return; }
    stopSpeaking();
    rec = new SR();
    rec.lang = settings.lang || 'es-MX';
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    finalText = ''; interimText = '';
    let failed = false;
    rec.onstart = () => setListening(true);
    rec.onresult = (e) => {
      let f = '', i = '';
      for (let k = 0; k < e.results.length; k++) { const r = e.results[k]; if (r.isFinal) f += r[0].transcript + ' '; else i += r[0].transcript; }
      finalText = f.trim(); interimText = i;
      $('#liveText').textContent = (f + i).trim();
    };
    rec.onerror = (e) => {
      failed = true;
      const m = { 'not-allowed': 'Permite el micrófono para poder dictar.', 'service-not-allowed': 'Permite el micrófono para poder dictar.', 'no-speech': 'No te escuché, intenta otra vez.', 'network': 'El dictado necesita internet.', 'audio-capture': 'No encuentro el micrófono.' };
      if (e.error !== 'aborted') toast(m[e.error] || 'No pude escucharte (' + e.error + ').');
    };
    rec.onend = () => {
      setListening(false);
      const text = (finalText + ' ' + interimText).trim();
      if (text) handleInput(text, true);
      else if (!failed) toast('No te escuché, intenta otra vez.');
    };
    try { rec.start(); } catch (_) { setListening(false); toast('No pude iniciar el micrófono.'); }
  }

  /* ---------------- voz de respuesta ---------------- */
  function speak(text) {
    if (!settings.speak || !window.speechSynthesis || !text) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = settings.lang || 'es-MX';
      window.speechSynthesis.speak(u);
    } catch (_) { /* nada */ }
  }
  function spokenMoney(n) {
    const r = Math.round(n * 100) / 100;
    if (Number.isInteger(r)) return r + ' pesos';
    const pesos = Math.floor(r), cents = Math.round((r - pesos) * 100);
    return pesos + ' pesos con ' + cents + ' centavos';
  }
  function spokenSummary(res) {
    const lbl = res.range ? res.range.label : '';
    if (res.intent === 'gastos') return res.rows.length ? 'En ' + lbl + ' gastaste ' + spokenMoney(res.total) + '.' : 'No tengo gastos registrados en ' + lbl + '.';
    if (res.intent === 'ingresos') return res.rows.length ? 'En ' + lbl + ' recibiste ' + spokenMoney(res.total) + '.' : 'No tengo ingresos registrados en ' + lbl + '.';
    if (res.intent === 'balance') return 'En ' + lbl + ' ingresaron ' + spokenMoney(res.balance.ingresos) + ', gastaste ' + spokenMoney(res.balance.gastos) + ' y te quedan ' + spokenMoney(res.balance.neto) + '.';
    const items = res.rows.map((n) => n.text || n.raw);
    if (!items.length && !(res.overdue && res.overdue.length)) return 'No encontré nada anotado sobre eso.';
    const all = (res.overdue || []).map((n) => 'atrasado: ' + (n.text || n.raw)).concat(items);
    return 'Encontré ' + all.length + ': ' + all.slice(0, 5).join('; ') + '.';
  }

  /* ---------------- vistas ---------------- */
  let view = 'inicio';
  function show(name) {
    view = name;
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + name));
    $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    window.scrollTo({ top: 0 });
    render();
  }

  function noteRow(n) {
    const isPend = n.type === 'pendiente';
    const tags = [];
    if (n.amount != null) tags.push('<span class="tag money' + (n.type === 'ingreso' ? ' in' : '') + '">' + (n.type === 'ingreso' ? '+' : '') + money(n.amount, n.cur) + '</span>');
    if (n.type === 'gasto' && n.cat) tags.push('<span class="tag">' + esc(n.cat) + '</span>');
    if (n.date && (isPend || n.type === 'nota')) {
      const late = isPend && !n.done && n.date < today();
      tags.push('<span class="tag date' + (late ? ' late' : '') + '">' + (late ? 'atrasado · ' : '') + chipDate(n.date) + (n.time ? ' · ' + n.time : '') + '</span>');
    } else if ((n.type === 'gasto' || n.type === 'ingreso') && n.date && n.date !== dayOf(n.ts)) {
      tags.push('<span class="tag date">' + chipDate(n.date) + '</span>');
    } else if (isPend && n.time) {
      tags.push('<span class="tag date">' + n.time + '</span>');
    }
    const main = n.text || (n.type === 'gasto' ? (n.cat ? n.cat.charAt(0).toUpperCase() + n.cat.slice(1) : 'Gasto') : n.type === 'ingreso' ? 'Ingreso' : n.raw);
    const lead = isPend
      ? '<button class="check" data-act="toggle" aria-label="Marcar como hecha">✓</button>'
      : '<span class="ico ' + n.type + '">' + ({ gasto: '💸', ingreso: '💰', nota: '📝' }[n.type] || '📝') + '</span>';
    return '<div class="note' + (n.done ? ' done' : '') + '" role="button" tabindex="0" data-id="' + esc(n.id) + '">' + lead +
      '<div class="body"><div class="txt">' + esc(main) + '</div>' + (tags.length ? '<div class="meta">' + tags.join('') + '</div>' : '') + '</div></div>';
  }

  function sumGastos(from, to) {
    let total = 0, count = 0;
    for (const n of live()) if (n.type === 'gasto' && (n.cur || 'MXN') === 'MXN' && n.date >= from && n.date <= to) { total += n.amount || 0; count++; }
    return { total, count };
  }

  function renderInicio() {
    const h = new Date().getHours();
    $('#greet').textContent = h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
    $('#today').textContent = new Date().toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
    const t = today();
    const open = live().filter((n) => n.type === 'pendiente' && !n.done);
    const hoy = open.filter((n) => n.date && n.date <= t);
    const late = open.filter((n) => n.date && n.date < t).length;
    $('#tileHoy').textContent = hoy.length;
    $('#tileHoySub').textContent = hoy.length ? (late ? late + ' atrasado' + (late > 1 ? 's' : '') : 'pendiente' + (hoy.length > 1 ? 's' : '')) : 'nada para hoy';
    const d = new Date();
    const mr = P.monthRange(d.getFullYear(), d.getMonth());
    const g = sumGastos(mr.from, mr.to);
    $('#tileMesLabel').textContent = 'Gastado en ' + P.MONTHS[d.getMonth()];
    $('#tileMes').textContent = money(g.total).replace(/\.00$/, '');
    $('#tileMesSub').textContent = g.count ? g.count + (g.count > 1 ? ' gastos' : ' gasto') : 'sin gastos aún';
    const ex = ['Hoy gasté 200 pesos en tacos', 'Tengo que pagar la luz el 15', '¿Cuánto gasté este mes?', '¿Qué tengo mañana?'];
    $('#examples').innerHTML = ex.map((e) => '<button class="chip" type="button" data-fill="' + esc(e) + '">' + esc(e) + '</button>').join('');
    const recent = live().slice().sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, 14);
    if (!recent.length) { $('#recent').innerHTML = '<div class="empty">Aún no hay notas.<br>Toca el micrófono y di, por ejemplo:<br><em>«hoy gasté 200 pesos en tacos»</em></div>'; return; }
    let html = '', last = '';
    for (const n of recent) {
      const dk = dayOf(n.ts);
      if (dk !== last) { html += '<div class="day-head">' + esc(dayHead(dk)) + '</div>'; last = dk; }
      html += noteRow(n);
    }
    $('#recent').innerHTML = html;
  }

  function renderPendientes() {
    const t = today();
    const all = live().filter((n) => n.type === 'pendiente');
    const open = all.filter((n) => !n.done);
    const tomorrow = P.ymd(P.addDays(P.fromYmd(t), 1));
    const weekEnd = P.ymd(P.addDays(P.fromYmd(t), 7 - ((P.fromYmd(t).getDay() + 6) % 7) - 1));
    const groups = [
      ['Atrasados', 'late', open.filter((n) => n.date && n.date < t)],
      ['Hoy', '', open.filter((n) => n.date === t)],
      ['Mañana', '', open.filter((n) => n.date === tomorrow)],
      ['Esta semana', '', open.filter((n) => n.date && n.date > tomorrow && n.date <= weekEnd)],
      ['Más adelante', '', open.filter((n) => n.date && n.date > tomorrow && n.date > weekEnd)],
      ['Sin fecha', '', open.filter((n) => !n.date)],
    ];
    const byDate = (a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.time || '').localeCompare(b.time || '') || a.ts.localeCompare(b.ts);
    let html = '';
    for (const [name, cls, list] of groups) {
      if (!list.length) continue;
      html += '<div class="group-title ' + cls + '">' + name + '<span class="count">' + list.length + '</span></div><div class="list">' + list.sort(byDate).map(noteRow).join('') + '</div>';
    }
    const done = all.filter((n) => n.done).sort((a, b) => b.upd - a.upd).slice(0, 8);
    if (done.length) html += '<div class="group-title">Hechos recientes</div><div class="list">' + done.map(noteRow).join('') + '</div>';
    $('#pendList').innerHTML = html || '<div class="empty">No tienes pendientes.<br>Di algo como <em>«tengo que pagar la luz el 15»</em>.</div>';
    const badge = $('#badgePend');
    const due = open.filter((n) => n.date && n.date <= t).length;
    badge.hidden = !due; badge.textContent = due;
  }

  let gm = { y: new Date().getFullYear(), m: new Date().getMonth() };
  function barsHtml(byCat) {
    const entries = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
    const max = entries.length ? entries[0][1] : 1;
    return '<div class="bars">' + entries.map(([c, v]) => '<div class="bar-row"><span class="name">' + esc(c) + '</span><span class="amt">' + money(v) + '</span><div class="bar"><i style="width:' + Math.max(3, Math.round((v / max) * 100)) + '%"></i></div></div>').join('') + '</div>';
  }
  function renderGastos() {
    $('#mLabel').textContent = P.MONTHS[gm.m] + ' ' + gm.y;
    const mr = P.monthRange(gm.y, gm.m);
    const list = live().filter((n) => (n.type === 'gasto' || n.type === 'ingreso') && n.date >= mr.from && n.date <= mr.to);
    const gastos = list.filter((n) => n.type === 'gasto');
    const ingresos = list.filter((n) => n.type === 'ingreso');
    const sum = (a) => a.filter((n) => (n.cur || 'MXN') === 'MXN').reduce((s, n) => s + (n.amount || 0), 0);
    const tg = sum(gastos), ti = sum(ingresos);
    const byCat = {};
    gastos.filter((n) => (n.cur || 'MXN') === 'MXN').forEach((n) => { byCat[n.cat || 'otros'] = (byCat[n.cat || 'otros'] || 0) + (n.amount || 0); });
    const others = list.filter((n) => (n.cur || 'MXN') !== 'MXN');
    let html = '<div class="card"><div class="muted small">Gastado</div><div class="big">' + money(tg) + '</div>' +
      '<div class="split"><div><small>Ingresos</small><b class="pos">' + money(ti) + '</b></div><div><small>Balance</small><b class="' + (ti - tg >= 0 ? 'pos' : 'neg') + '">' + money(ti - tg) + '</b></div></div>' +
      (Object.keys(byCat).length ? barsHtml(byCat) : '') +
      (others.length ? '<p class="muted small">Además hay ' + others.length + ' movimiento(s) en otra moneda: ' + others.map((n) => money(n.amount, n.cur)).join(', ') + '.</p>' : '') + '</div>';
    $('#gastoSummary').innerHTML = html;
    if (!list.length) { $('#gastoList').innerHTML = '<div class="empty">Sin movimientos en ' + P.MONTHS[gm.m] + '.<br>Di <em>«hoy gasté 200 pesos en tacos»</em>.</div>'; return; }
    let out = '', last = '';
    for (const n of list.slice().sort((a, b) => b.date.localeCompare(a.date) || b.ts.localeCompare(a.ts))) {
      if (n.date !== last) { out += '<div class="day-head">' + esc(dayHead(n.date)) + '</div>'; last = n.date; }
      out += noteRow(n);
    }
    $('#gastoList').innerHTML = out;
  }

  function renderPreguntar() {
    const ex = ['¿Cuánto gasté este mes?', '¿Cuánto gasté en comida?', '¿Qué tengo mañana?', '¿Qué pendientes tengo?', '¿Cuánto gasté el mes pasado?'];
    $('#askExamples').innerHTML = ex.map((e) => '<button class="chip" type="button" data-ask="' + esc(e) + '">' + esc(e) + '</button>').join('');
  }

  function render() {
    renderInicio(); renderPendientes();
    if (view === 'gastos') renderGastos();
    if (view === 'preguntar') renderPreguntar();
    updateSyncDot();
  }

  /* ---------------- preguntas ---------------- */
  function md(text) {
    const blocks = esc(text).split(/\n{2,}/);
    return blocks.map((b) => {
      const lines = b.split('\n');
      if (lines.every((l) => /^\s*[-*•]\s+/.test(l))) return '<ul>' + lines.map((l) => '<li>' + l.replace(/^\s*[-*•]\s+/, '') + '</li>').join('') + '</ul>';
      return '<p>' + lines.join('<br>') + '</p>';
    }).join('').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  }

  function answerHtml(res) {
    const rows = (list) => '<div class="list">' + list.map(noteRow).join('') + '</div>';
    if (res.intent === 'gastos' || res.intent === 'ingresos') {
      const word = res.intent === 'gastos' ? 'gastos' : 'ingresos';
      if (!res.rows.length) return '<div class="card answer"><div class="title">' + esc(res.title) + '</div><p>No tengo ' + word + ' registrados en ese periodo.</p></div>';
      const others = Object.entries(res.byCur).filter(([c]) => c !== 'MXN');
      return '<div class="card answer"><div class="title">' + esc(res.title) + '</div><div class="big">' + money(res.total) + '</div>' +
        '<div class="muted small">' + res.rows.length + ' ' + (res.rows.length === 1 ? 'movimiento' : 'movimientos') + (res.note ? ' · ' + esc(res.note) : '') + '</div>' +
        (others.length ? '<p class="muted small">Otras monedas: ' + others.map(([c, v]) => money(v, c)).join(', ') + '</p>' : '') +
        (res.intent === 'gastos' && Object.keys(res.byCat).length > 1 ? barsHtml(res.byCat) : '') + '</div>' + rows(res.rows.slice(0, 40));
    }
    if (res.intent === 'balance') {
      const b = res.balance;
      return '<div class="card answer"><div class="title">' + esc(res.title) + '</div><div class="big ' + (b.neto >= 0 ? 'pos' : 'neg') + '">' + money(b.neto) + '</div>' +
        '<div class="split"><div><small>Ingresos</small><b class="pos">' + money(b.ingresos) + '</b></div><div><small>Gastos</small><b class="neg">' + money(b.gastos) + '</b></div></div>' +
        (Object.keys(res.byCat).length ? barsHtml(res.byCat) : '') + '</div>';
    }
    const late = res.overdue && res.overdue.length ? '<div class="group-title late">Atrasados</div>' + rows(res.overdue) : '';
    if (!res.rows.length && !late) return '<div class="card answer"><div class="title">' + esc(res.title) + '</div><p>No encontré nada anotado sobre eso. Prueba con otras palabras o pregúntale a Claude (Ajustes).</p></div>';
    return '<div class="card answer"><div class="title">' + esc(res.title) + '</div><div class="muted small">' + (res.rows.length) + ' ' + (res.rows.length === 1 ? 'nota' : 'notas') + '</div></div>' + late + rows(res.rows);
  }

  async function askClaude(question) {
    const lines = live().slice().sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, 700).map((n) =>
      [n.id.slice(-5), 'creada ' + dayOf(n.ts), n.type, 'fecha ' + (n.date || '-') + (n.time ? ' ' + n.time : ''), n.amount != null ? n.amount + ' ' + (n.cur || 'MXN') : '-', n.cat || '-', n.type === 'pendiente' ? (n.done ? 'hecho' : 'abierto') : '-'].join(' | ') +
      ' | ' + (n.text || '') + (n.raw && n.raw !== n.text ? ' (dicho: ' + n.raw + ')' : ''));
    const system = 'Eres el asistente de Dicta, una app de notas por voz. Respondes en español de México, breve y directo, solo con base en las notas del usuario. ' +
      'Si te preguntan qué necesitas para algo, relaciona las notas entre sí (por fecha y tema) y dilo en una lista corta. Si faltan datos, dilo sin inventar. ' +
      'Montos en pesos mexicanos salvo que la nota indique otra moneda. Hoy es ' + new Date().toLocaleDateString('es-MX', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }) + ' (' + today() + ').';
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': settings.aiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model: settings.aiModel || 'claude-sonnet-5-5', max_tokens: 800, system, messages: [{ role: 'user', content: 'Notas (id | creada | tipo | fecha | monto | categoría | estado | texto):\n' + (lines.join('\n') || '(sin notas)') + '\n\nPregunta: ' + question }] }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data.error && data.error.message) || 'Error ' + res.status);
    return (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  }

  let askSeq = 0;
  async function ask(text, opts = {}) {
    const my = ++askSeq;
    show('preguntar');
    $('#askInput').value = text;
    const box = $('#answer');
    const res = P.runQuery(live(), text, new Date());
    if (settings.aiKey) {
      box.innerHTML = '<div class="card answer"><div class="thinking">Claude está leyendo tus notas…</div></div>';
      try {
        const out = await askClaude(text);
        if (my !== askSeq) return;
        box.innerHTML = '<div class="card answer"><div class="title">Claude</div><div class="prose">' + md(out) + '</div></div>';
        if (opts.voice) speak(out.replace(/[*_#`]/g, '').replace(/\n+/g, '. '));
        return;
      } catch (e) {
        if (my !== askSeq) return;
        box.innerHTML = '<p class="muted small">No pude usar Claude (' + esc(e.message) + '). Esto es lo que encontré:</p>' + answerHtml(res);
        if (opts.voice) speak(spokenSummary(res));
        return;
      }
    }
    box.innerHTML = answerHtml(res);
    if (opts.voice) speak(spokenSummary(res));
  }

  /* ---------------- edición ---------------- */
  let editing = null;
  function openEdit(id) {
    const n = notes.find((x) => x.id === id);
    if (!n) return;
    editing = n;
    $('#editTitle').textContent = n.type === 'pendiente' ? 'Editar pendiente' : n.type === 'gasto' ? 'Editar gasto' : n.type === 'ingreso' ? 'Editar ingreso' : 'Editar nota';
    $('#editText').value = n.raw || n.text;
    $('#editPreview').textContent = '→ ' + describe(n);
    $('#editDone').hidden = n.type !== 'pendiente';
    $('#editDone').textContent = n.done ? 'Reabrir' : 'Marcar hecha';
    $('#editDlg').showModal();
  }
  function saveEdit() {
    if (!editing) return;
    const text = $('#editText').value.trim();
    if (!text) return;
    const p = P.parseNote(text, new Date(editing.ts));
    Object.assign(editing, { type: p.type, text: p.text, raw: p.raw, amount: p.amount, cur: p.cur, cat: p.cat, date: p.date, time: p.time, upd: Date.now() });
    markDirty(editing); saveNotes(); render(); schedulePush();
    $('#editDlg').close(); editing = null;
  }

  /* ---------------- Markdown (formato del repositorio) ---------------- */
  function serialize(n) {
    const o = { id: n.id, ts: n.ts, upd: n.upd, type: n.type, text: n.text, raw: n.raw, amount: n.amount, cur: n.cur, cat: n.cat, date: n.date, time: n.time, done: !!n.done };
    if (n.del) o.del = true;
    return JSON.stringify(o).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/--/g, '-\\u002d');
  }
  function renderLine(n) {
    const one = (s) => String(s == null ? '' : s).replace(/\s*\n\s*/g, ' ').trim();
    const tail = ' <!--n:' + serialize(n) + '-->';
    const text = one(n.text || n.raw);
    if (n.del) return '- ~~' + text + '~~ _(eliminada)_' + tail;
    const money2 = n.amount != null ? (n.cur && n.cur !== 'MXN' ? n.amount.toFixed(2) + ' ' + n.cur : '$' + n.amount.toFixed(2)) : '';
    const t = hhmm(n.ts);
    if (n.type === 'pendiente') return '- [' + (n.done ? 'x' : ' ') + '] ' + text + (n.date ? ' 📅 ' + n.date : '') + (n.time ? ' ⏰ ' + n.time : '') + (money2 ? ' 💲' + money2 : '') + ' #pendiente' + tail;
    if (n.type === 'gasto' || n.type === 'ingreso') {
      const extra = n.date && n.date !== dayOf(n.ts) ? ' (' + n.date + ')' : '';
      return '- ' + t + (n.type === 'gasto' ? ' 💸 ' : ' 💰 ') + '**' + money2 + '**' + extra + ' · ' + (n.cat || '') + (text ? ' · ' + text : '') + ' #' + n.type + (n.raw && n.raw !== n.text ? ' — _«' + one(n.raw) + '»_' : '') + tail;
    }
    return '- ' + t + ' 📝 ' + text + (n.date ? ' 📅 ' + n.date : '') + (n.time ? ' ⏰ ' + n.time : '') + ' #nota' + tail;
  }
  function markerObj(line) {
    const m = /<!--n:(\{.*\})-->/.exec(line);
    if (!m) return null;
    try { const o = JSON.parse(m[1]); return o && o.id ? o : null; } catch (_) { return null; }
  }
  function buildDayFile(day, existing, dayNotes) {
    const byId = new Map(dayNotes.map((n) => [n.id, n]));
    const used = new Set();
    let lines;
    if (existing) lines = existing.replace(/\r\n/g, '\n').split('\n');
    else lines = ['---', 'fecha: ' + day, '---', '# ' + day + ' (' + P.DAYS[P.fromYmd(day).getDay()] + ')', ''];
    lines = lines.map((line) => {
      const o = markerObj(line);
      if (o && byId.has(o.id)) { used.add(o.id); return renderLine(byId.get(o.id)); }
      return line;
    });
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    const add = dayNotes.filter((n) => !used.has(n.id)).sort((a, b) => a.ts.localeCompare(b.ts)).map(renderLine);
    return lines.concat(add).join('\n') + '\n';
  }
  function exportMarkdown() {
    const days = {};
    notes.forEach((n) => { (days[dayOf(n.ts)] = days[dayOf(n.ts)] || []).push(n); });
    const out = Object.keys(days).sort().map((d) => buildDayFile(d, '', days[d])).join('\n');
    download('dicta-notas.md', out, 'text/markdown');
  }
  function download(name, content, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type: type + ';charset=utf-8' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ---------------- sincronización con GitHub ---------------- */
  const b64enc = (str) => {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  };
  const b64dec = (b64) => {
    const bin = atob(String(b64).replace(/\s/g, ''));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  };
  const ghReady = () => !!settings.ghToken && /^[\w.-]+\/[\w.-]+$/.test((settings.ghRepo || '').trim());
  async function gh(path, opts = {}) {
    const res = await fetch('https://api.github.com' + path, {
      ...opts, cache: 'no-store',
      headers: Object.assign({ Authorization: 'Bearer ' + settings.ghToken.trim(), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, opts.body ? { 'Content-Type': 'application/json' } : {}),
    });
    if (res.status === 404) return { status: 404 };
    const data = await res.json().catch(() => null);
    if (!res.ok) { const e = new Error((data && data.message) || res.statusText); e.status = res.status; throw e; }
    return { status: res.status, data };
  }
  const repo = () => settings.ghRepo.trim();

  function upsertRemote(r) {
    if (!r || !r.id || !r.ts) return;
    const local = notes.find((n) => n.id === r.id);
    if (!local) { notes.push(Object.assign({ del: false, done: false }, r, { pushed: true })); return; }
    if ((r.upd || 0) > (local.upd || 0)) Object.assign(local, r, { pushed: true, del: !!r.del });
    else if ((local.upd || 0) > (r.upd || 0)) markDirty(local);
  }
  function mergeRemote(text) {
    String(text).split('\n').forEach((line) => { const o = markerObj(line); if (o) upsertRemote(o); });
  }

  async function pool(items, size, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (i < items.length) { const it = items[i++]; await fn(it); } }));
  }

  async function pull() {
    let tree;
    try { tree = await gh('/repos/' + repo() + '/git/trees/HEAD?recursive=1'); }
    catch (e) { if (e.status === 409) return; throw e; }
    if (tree.status === 404) throw Object.assign(new Error('No encuentro el repositorio o el token no tiene acceso.'), { status: 404 });
    const files = (tree.data.tree || []).filter((f) => f.type === 'blob' && /^notas\/\d{4}-\d{2}-\d{2}\.md$/.test(f.path));
    const todo = files.filter((f) => meta.shas[f.path] !== f.sha);
    await pool(todo, 4, async (f) => {
      const b = await gh('/repos/' + repo() + '/git/blobs/' + f.sha);
      mergeRemote(b64dec(b.data.content));
      meta.shas[f.path] = f.sha;
    });
    saveNotes();
  }

  async function push() {
    for (const day of meta.dirty.slice()) {
      const path = 'notas/' + day + '.md';
      for (let attempt = 0; attempt < 2; attempt++) {
        const r = await gh('/repos/' + repo() + '/contents/' + path);
        let sha = null, text = '';
        if (r.status === 200) { sha = r.data.sha; text = b64dec(r.data.content); mergeRemote(text); }
        const dayNotes = notes.filter((n) => dayOf(n.ts) === day);
        const out = buildDayFile(day, text, dayNotes);
        try {
          const put = await gh('/repos/' + repo() + '/contents/' + path, { method: 'PUT', body: JSON.stringify(Object.assign({ message: 'Dicta: ' + day, content: b64enc(out) }, sha ? { sha } : {})) });
          dayNotes.forEach((n) => { n.pushed = true; });
          meta.shas[path] = put.data.content.sha;
          meta.dirty = meta.dirty.filter((d) => d !== day);
          saveNotes(); saveMeta();
          break;
        } catch (e) {
          if ((e.status === 409 || e.status === 422) && attempt === 0) continue;
          throw e;
        }
      }
    }
  }

  const LEEME = '# Notas de Dicta\n\nEste repositorio lo escribe la app **Dicta** (notas por voz). Cada día es un archivo en `notas/AAAA-MM-DD.md`, compatible con Obsidian.\n\n' +
    'Cada línea es una nota y termina con un comentario `<!--n:{...}-->` con sus datos en JSON (no lo borres, la app lo usa para sincronizar):\n\n' +
    '- `- [ ] texto 📅 fecha ⏰ hora #pendiente` — pendiente (`[x]` = hecho)\n- `- hh:mm 💸 **$monto** · categoría · concepto #gasto` — gasto\n- `- hh:mm 💰 **$monto** · … #ingreso` — ingreso\n- `- hh:mm 📝 texto #nota` — nota o idea\n\n' +
    'Campos del JSON: `type` (gasto, ingreso, pendiente, nota), `amount`, `cur`, `cat`, `date` (fecha del gasto o del pendiente), `time`, `done`, `text` (limpio) y `raw` (lo que dijiste).\n' +
    'Las notas eliminadas quedan tachadas con `del: true`.\n';
  async function ensureReadme() {
    if (meta.readme) return;
    const r = await gh('/repos/' + repo() + '/contents/LEEME.md');
    if (r.status === 404) await gh('/repos/' + repo() + '/contents/LEEME.md', { method: 'PUT', body: JSON.stringify({ message: 'Dicta: leeme', content: b64enc(LEEME) }) });
    meta.readme = true; saveMeta();
  }

  let syncing = false, again = false, pushTimer = null, syncState = '';
  function schedulePush() { if (!ghReady()) { updateSyncDot(); return; } updateSyncDot(); clearTimeout(pushTimer); pushTimer = setTimeout(() => sync({ pull: false }), 1500); }
  async function sync(opts = {}) {
    if (!ghReady()) { updateSyncDot(); return false; }
    if (syncing) { again = true; return false; }
    syncing = true; syncState = 'busy'; updateSyncDot();
    let ok = false;
    try {
      if (opts.pull !== false) await pull();
      await push();
      await ensureReadme();
      meta.last = Date.now(); meta.lastError = ''; ok = true; syncState = '';
    } catch (e) {
      if (e instanceof TypeError) { meta.lastError = 'Sin conexión. Se enviará cuando vuelva el internet.'; syncState = 'offline'; }
      else { meta.lastError = e.status === 401 ? 'El token no es válido o expiró.' : e.status === 403 ? 'El token no tiene permiso (necesita Contents: lectura y escritura).' : e.message; syncState = 'error'; }
    } finally {
      syncing = false; saveMeta(); saveNotes();
      render(); setSyncMsg();
      if (again) { again = false; setTimeout(() => sync({ pull: false }), 300); }
    }
    return ok;
  }
  function updateSyncDot() {
    const el = $('#syncBtn');
    let st = 'off', title = 'Sin sincronizar (solo en este dispositivo)';
    if (ghReady()) {
      if (syncState === 'busy') { st = 'busy'; title = 'Sincronizando…'; }
      else if (syncState === 'error') { st = 'error'; title = meta.lastError; }
      else if (syncState === 'offline' || meta.dirty.length) { st = 'pending'; title = meta.dirty.length + ' día(s) por enviar'; }
      else { st = 'ok'; title = meta.last ? 'Sincronizado ' + new Date(meta.last).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) : 'Listo para sincronizar'; }
    }
    el.dataset.state = st; el.title = title; el.setAttribute('aria-label', title);
  }
  function setSyncMsg(text) {
    const el = $('#syncMsg');
    if (!el) return;
    if (text) { el.textContent = text; return; }
    if (!ghReady()) { el.textContent = 'Sin configurar: tus notas solo están en este dispositivo.'; return; }
    el.textContent = meta.lastError ? '⚠ ' + meta.lastError : meta.last ? '✓ Última sincronización: ' + new Date(meta.last).toLocaleString('es-MX') + (meta.dirty.length ? ' · ' + meta.dirty.length + ' día(s) pendientes' : '') : 'Listo. Toca «Probar y sincronizar».';
  }
  async function testGh() {
    saveSettings();
    if (!ghReady()) { setSyncMsg('Escribe el repositorio (usuario/nombre) y pega el token.'); return; }
    setSyncMsg('Probando…');
    try {
      const r = await gh('/repos/' + repo());
      if (r.status === 404) { setSyncMsg('No encuentro ese repositorio, o el token no tiene acceso a él.'); return; }
      const warn = r.data.private ? '' : ' ⚠ Ese repositorio es PÚBLICO: cualquiera vería tus notas. Usa uno privado.';
      setSyncMsg('Conectado a ' + r.data.full_name + (r.data.private ? ' (privado) ✓' : '') + warn);
      if (r.data.private) { notes.forEach((n) => markDirty(n)); await sync(); }
    } catch (e) { setSyncMsg(e.status === 401 ? 'El token no es válido o expiró.' : 'No pude conectar: ' + e.message); }
  }

  /* ---------------- ajustes ---------------- */
  function bindSettings() {
    $('#setAutosave').checked = !!settings.autosave;
    $('#setSpeak').checked = !!settings.speak;
    $('#setLang').value = settings.lang;
    $('#setRepo').value = settings.ghRepo;
    $('#setToken').value = settings.ghToken;
    $('#setAiKey').value = settings.aiKey;
    $('#setAiModel').value = settings.aiModel;
    const link = (id, key, type) => $(id).addEventListener('change', (e) => { settings[key] = type === 'bool' ? e.target.checked : e.target.value.trim(); saveSettings(); updateSyncDot(); setSyncMsg(); });
    link('#setAutosave', 'autosave', 'bool'); link('#setSpeak', 'speak', 'bool'); link('#setLang', 'lang');
    link('#setRepo', 'ghRepo'); link('#setToken', 'ghToken'); link('#setAiKey', 'aiKey'); link('#setAiModel', 'aiModel');
    $('#btnTest').addEventListener('click', testGh);
    $('#btnSyncNow').addEventListener('click', async () => { saveSettings(); const ok = await sync(); if (ok) toast('Sincronizado ✓'); });
    $('#btnExportMd').addEventListener('click', exportMarkdown);
    $('#btnExportJson').addEventListener('click', () => download('dicta-copia.json', JSON.stringify({ version: 1, notes }, null, 1), 'application/json'));
    $('#fileImport').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const data = JSON.parse(await f.text());
        const list = Array.isArray(data) ? data : data.notes;
        let c = 0;
        (list || []).forEach((r) => { if (r && r.id && r.ts) { const had = notes.some((n) => n.id === r.id); upsertRemote(r); const n = notes.find((x) => x.id === r.id); if (n) { n.pushed = false; markDirty(n); } if (!had) c++; } });
        saveNotes(); render(); schedulePush();
        toast(c + ' nota(s) importadas');
      } catch (_) { toast('Ese archivo no parece una copia de Dicta.'); }
      e.target.value = '';
    });
    $('#btnWipe').addEventListener('click', () => {
      if (!confirm('¿Borrar todas las notas de ESTE dispositivo? Si sincronizas con GitHub, las del repositorio no se tocan y volverían a bajar.')) return;
      notes = []; meta.dirty = []; meta.shas = {}; saveNotes(); saveMeta(); render(); toast('Datos locales borrados');
    });
  }

  /* ---------------- arranque ---------------- */
  function init() {
    // pestañas
    $$('.tab').forEach((t) => t.addEventListener('click', () => show(t.dataset.tab)));
    $('#btnSettings').addEventListener('click', () => { show('ajustes'); setSyncMsg(); });
    $('#syncBtn').addEventListener('click', () => { if (!ghReady()) { show('ajustes'); setSyncMsg(); } else sync().then((ok) => toast(ok ? 'Sincronizado ✓' : (meta.lastError || 'No se pudo sincronizar'))); });
    $('#mic').addEventListener('click', toggleMic);
    $('#quickForm').addEventListener('submit', (e) => { e.preventDefault(); const v = $('#quickInput').value; $('#quickInput').value = ''; handleInput(v, false); });
    $('#askForm').addEventListener('submit', (e) => { e.preventDefault(); const v = $('#askInput').value.trim(); if (v) ask(v, {}); });
    $('#mPrev').addEventListener('click', () => { gm.m--; if (gm.m < 0) { gm.m = 11; gm.y--; } renderGastos(); });
    $('#mNext').addEventListener('click', () => { gm.m++; if (gm.m > 11) { gm.m = 0; gm.y++; } renderGastos(); });
    document.addEventListener('click', (e) => {
      const go = e.target.closest('[data-go]'); if (go) { show(go.dataset.go); return; }
      const chip = e.target.closest('[data-fill]'); if (chip) { handleInput(chip.dataset.fill, false); return; }
      const aq = e.target.closest('[data-ask]'); if (aq) { ask(aq.dataset.ask, {}); return; }
      const tg = e.target.closest('[data-act="toggle"]');
      if (tg) { e.stopPropagation(); toggleDone(tg.closest('.note').dataset.id); return; }
      const row = e.target.closest('.note[data-id]'); if (row) openEdit(row.dataset.id);
    });
    document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('note')) { e.preventDefault(); openEdit(e.target.dataset.id); } });
    $('#editSave').addEventListener('click', saveEdit);
    $('#editCancel').addEventListener('click', () => $('#editDlg').close());
    $('#editDelete').addEventListener('click', () => { if (!editing) return; const id = editing.id; $('#editDlg').close(); removeNote(id); editing = null; render(); toast('Nota eliminada'); });
    $('#editDone').addEventListener('click', () => { if (!editing) return; const id = editing.id; $('#editDlg').close(); editing = null; toggleDone(id); });
    $('#editText').addEventListener('input', () => { const p = P.parseNote($('#editText').value || ' ', new Date(editing ? editing.ts : Date.now())); $('#editPreview').textContent = '→ ' + describe(p); });

    // instalar como app
    let deferred = null;
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; $('#installBox').hidden = false; });
    $('#installBtn').addEventListener('click', async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('#installBox').hidden = true; });
    window.addEventListener('appinstalled', () => { $('#installBox').hidden = true; });

    // sincronización automática
    window.addEventListener('online', () => sync());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });

    bindSettings();
    render();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
    sync();
  }
  init();
  window.__dicta = { get notes() { return notes; }, addFromText, handleInput, sync, show };
})();
