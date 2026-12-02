/* Dicta — analizador de frases en español (sin dependencias, funciona en navegador y en Node).
   Convierte lo que dices ("hoy gasté 200 pesos en tacos", "tengo que pagar la luz el 15")
   en una nota estructurada, y responde preguntas simples sobre las notas guardadas. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Parser = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAYS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
  const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const MONTH_RE = '(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)';
  const DAY_RE = '(lunes|martes|miercoles|jueves|viernes|sabado|domingo)';

  /* ---------- utilidades ---------- */
  function normChar(c) {
    const l = c.toLowerCase();
    if (l.length !== 1) return c;
    const d = l.normalize('NFD');
    return d.length ? d[0] : l;
  }
  // minúsculas y sin acentos (ñ→n), conservando la longitud
  function norm(s) { return s.split('').map(normChar).join(''); }
  const pad = (n) => String(n).padStart(2, '0');
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function fromYmd(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  function daysInMonth(y, m) { return new Date(y, m + 1, 0).getDate(); }
  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function mondayOf(d) { const x = startOfDay(d); const wd = (x.getDay() + 6) % 7; return addDays(x, -wd); }

  function replaceN(s, re, repl) {
    const t = norm(s);
    let out = '', last = 0, m;
    re.lastIndex = 0;
    while ((m = re.exec(t))) {
      out += s.slice(last, m.index) + (typeof repl === 'function' ? repl(m) : repl);
      last = m.index + m[0].length;
      if (m[0].length === 0) re.lastIndex++;
    }
    return out + s.slice(last);
  }

  /* ---------- números escritos con letras ---------- */
  const NUM = Object.create(null);
  const setNum = (words, cat, base) => words.forEach((w, i) => { NUM[w] = { cat, v: base + i }; });
  setNum(['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve'], 'unit', 1);
  NUM.un = { cat: 'unit', v: 1 }; NUM.una = { cat: 'unit', v: 1 };
  setNum(['diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciseis', 'diecisiete', 'dieciocho', 'diecinueve'], 'teen', 10);
  NUM.veinte = { cat: 'tens', v: 20 };
  ['veintiuno', 'veintidos', 'veintitres', 'veinticuatro', 'veinticinco', 'veintiseis', 'veintisiete', 'veintiocho', 'veintinueve']
    .forEach((w, i) => { NUM[w] = { cat: 'twenty', v: 21 + i }; });
  NUM.veintiun = { cat: 'twenty', v: 21 };
  ['treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'].forEach((w, i) => { NUM[w] = { cat: 'tens', v: 30 + i * 10 }; });
  NUM.cien = { cat: 'hundred', v: 100 }; NUM.ciento = { cat: 'hundred', v: 100 };
  ['doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos']
    .forEach((w, i) => { NUM[w] = { cat: 'hundred', v: (i + 2) * 100 }; });
  ['doscientas', 'trescientas', 'cuatrocientas', 'quinientas', 'seiscientas', 'setecientas', 'ochocientas', 'novecientas']
    .forEach((w, i) => { NUM[w] = { cat: 'hundred', v: (i + 2) * 100 }; });
  NUM.mil = { cat: 'mil', v: 1000 };
  NUM.millon = { cat: 'mill', v: 1e6 }; NUM.millones = { cat: 'mill', v: 1e6 };

  const NEXT = {
    hundred: ['tens', 'teen', 'twenty', 'unit', 'mil', 'mill'],
    tens: ['unit', 'mil', 'mill'], twenty: ['mil', 'mill'], teen: ['mil', 'mill'], unit: ['mil', 'mill'],
    mil: ['hundred', 'tens', 'teen', 'twenty', 'unit'],
    mill: ['hundred', 'tens', 'teen', 'twenty', 'unit', 'mil'],
  };

  function runValue(words) {
    let total = 0, cur = 0;
    for (const w of words) {
      const n = NUM[w];
      if (n.cat === 'mil') { cur = (cur || 1) * 1000; total += cur; cur = 0; }
      else if (n.cat === 'mill') { cur = (cur || 1) * 1e6; total += cur; cur = 0; }
      else cur += n.v;
    }
    return total + cur;
  }

  function convertNumberWords(s) {
    s = replaceN(s, /\ba la una\b/g, 'a las 1');
    s = replaceN(s, /\bprimero de\b/g, '1 de');
    const t = norm(s);
    const tokRe = /[a-zñ0-9]+/g;
    const toks = [];
    let m;
    while ((m = tokRe.exec(t))) toks.push({ w: m[0], i: m.index, e: m.index + m[0].length });
    const has = (w) => w in NUM;
    const reps = [];
    let k = 0;
    while (k < toks.length) {
      if (!has(toks[k].w)) { k++; continue; }
      const idxs = [k];
      let prevCat = NUM[toks[k].w].cat;
      let j = k + 1;
      while (j < toks.length) {
        let jj = j;
        let w = toks[j].w;
        if (w === 'y' && prevCat === 'tens' && j + 1 < toks.length && has(toks[j + 1].w) && NUM[toks[j + 1].w].cat === 'unit') { jj = j + 1; w = toks[jj].w; }
        if (!has(w)) break;
        const n = NUM[w];
        if (!NEXT[prevCat].includes(n.cat)) break;
        idxs.push(jj);
        prevCat = n.cat;
        j = jj + 1;
      }
      const words = idxs.map((i) => toks[i].w);
      const last = idxs[idxs.length - 1];
      // "un", "una", "uno" sueltos no son cantidades ("un taco")
      if (words.length === 1 && ['un', 'una', 'uno'].includes(words[0])) { k = last + 1; continue; }
      // "5 por ciento" no es 100
      if (words[0] === 'ciento' && k > 0 && toks[k - 1].w === 'por') { k = last + 1; continue; }
      // "2 mil" / "3 millones": el número ya viene en dígitos, "mil" se queda como multiplicador
      if (words.length === 1 && ['mil', 'millon', 'millones'].includes(words[0]) && k > 0 && /^\d+$/.test(toks[k - 1].w)) { k = last + 1; continue; }
      reps.push({ s: toks[idxs[0]].i, e: toks[last].e, val: runValue(words) });
      k = last + 1;
    }
    let out = '', lastEnd = 0;
    for (const r of reps) { out += s.slice(lastEnd, r.s) + String(r.val); lastEnd = r.e; }
    return out + s.slice(lastEnd);
  }

  /* ---------- números en dígitos ---------- */
  function parseNum(str) {
    str = String(str).replace(/[.,]+$/, '');
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(str)) return parseFloat(str.replace(/,/g, ''));
    if (/^\d{1,3}(\.\d{3})+$/.test(str)) return parseFloat(str.replace(/\./g, ''));
    if (/^\d+,\d{1,2}$/.test(str)) return parseFloat(str.replace(',', '.'));
    return parseFloat(str.replace(/,/g, ''));
  }

  /* ---------- hora ---------- */
  function extractTime(t) {
    let m;
    const fix = (h, mi, marker) => {
      if (h > 24 || mi > 59) return null;
      if (/^(pm|p\.m\.|tarde|noche)/.test(marker) && h < 12) h += 12;
      else if (/^(am|a\.m\.|manana|madrugada)/.test(marker) && h === 12) h = 0;
      else if (!marker && h >= 1 && h <= 7) h += 12;
      if (h === 24) h = 0;
      return pad(h) + ':' + pad(mi);
    };
    const markerRe = '(?:\\s*(am|pm|a\\.m\\.|p\\.m\\.|(?:de|en|por)\\s+la\\s+(?:manana|tarde|noche|madrugada)))?';
    const clean = (mk) => (mk || '').replace(/^(de|en|por)\s+la\s+/, '');
    // "a las 5", "a las 5:30", "a las 5 y media"
    const re1 = new RegExp('\\ba\\s+las?\\s+(\\d{1,2})(?::(\\d{2}))?(?:\\s+y\\s+(media|cuarto))?' + markerRe, 'g');
    if ((m = re1.exec(t))) {
      let mi = m[2] ? +m[2] : m[3] === 'media' ? 30 : m[3] === 'cuarto' ? 15 : 0;
      const v = fix(+m[1], mi, clean(m[4]));
      if (v) return { time: v, span: [m.index, m.index + m[0].length] };
    }
    const re2 = new RegExp('\\b(\\d{1,2}):(\\d{2})' + markerRe, 'g');
    if ((m = re2.exec(t))) {
      const v = fix(+m[1], +m[2], clean(m[3]));
      if (v) return { time: v, span: [m.index, m.index + m[0].length] };
    }
    const re3 = /\b(\d{1,2})\s*(am|pm)\b/g;
    if ((m = re3.exec(t))) {
      const v = fix(+m[1], 0, m[2]);
      if (v) return { time: v, span: [m.index, m.index + m[0].length] };
    }
    if ((m = /\ba\s+(?:medio\s?dia|mediodia)\b/.exec(t))) return { time: '12:00', span: [m.index, m.index + m[0].length] };
    if ((m = /\ba\s+medianoche\b/.exec(t))) return { time: '00:00', span: [m.index, m.index + m[0].length] };
    return null;
  }

  /* ---------- fechas ---------- */
  function resolveDayMonth(day, month, year, ref, dir) {
    const r = startOfDay(ref);
    if (year) { if (year < 100) year += 2000; return new Date(year, month, day); }
    let d = new Date(r.getFullYear(), month, day);
    if (dir === 'future') { if (d < r) d = new Date(r.getFullYear() + 1, month, day); }
    else if (dir === 'past') { if (d > r) d = new Date(r.getFullYear() - 1, month, day); }
    else { if (addDays(r, -180) > d) d = new Date(r.getFullYear() + 1, month, day); }
    return d;
  }

  function weekdayDate(wd, ref, mode) {
    const r = startOfDay(ref);
    const cur = r.getDay();
    if (mode === 'past') { let diff = (cur - wd + 7) % 7; if (diff === 0) diff = 7; return addDays(r, -diff); }
    if (mode === 'thisOrNext') { return addDays(r, (wd - cur + 7) % 7); }
    let diff = (wd - cur + 7) % 7; if (diff === 0) diff = 7; return addDays(r, diff);
  }

  // dir: 'past' | 'future' | 'any'
  function extractDate(t, ref, dir) {
    const r = startOfDay(ref);
    let m;
    const out = (date, m0) => ({ date: ymd(date), span: [m0.index, m0.index + m0[0].length] });

    // "15 de diciembre (de 2026)"
    let re = new RegExp('\\b(?:el\\s+|este\\s+|para\\s+el\\s+)?(\\d{1,2})\\s+(?:de\\s+)?' + MONTH_RE + '(?:\\s+(?:de|del)\\s+(\\d{4}))?\\b', 'g');
    while ((m = re.exec(t))) {
      const day = +m[1];
      const mi = MONTHS.indexOf(m[2] === 'setiembre' ? 'septiembre' : m[2]);
      if (day >= 1 && day <= 31) return out(resolveDayMonth(day, mi, m[3] ? +m[3] : null, r, dir), m);
    }
    // 15/12, 15/12/2026
    re = /\b(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?\b/g;
    while ((m = re.exec(t))) {
      const day = +m[1], mo = +m[2];
      if (day >= 1 && day <= 31 && mo >= 1 && mo <= 12) return out(resolveDayMonth(day, mo - 1, m[3] ? +m[3] : null, r, dir), m);
    }
    // dentro de N días / en N semanas / hace N días
    if ((m = /\b(?:dentro de|en)\s+(\d+)\s+(dias?|semanas?|meses|mes)\b/.exec(t))) {
      const n = +m[1];
      const d = /dia/.test(m[2]) ? addDays(r, n) : /semana/.test(m[2]) ? addDays(r, n * 7) : new Date(r.getFullYear(), r.getMonth() + n, r.getDate());
      return out(d, m);
    }
    if ((m = /\bhace\s+(\d+)\s+(dias?|semanas?|meses|mes)\b/.exec(t))) {
      const n = +m[1];
      const d = /dia/.test(m[2]) ? addDays(r, -n) : /semana/.test(m[2]) ? addDays(r, -n * 7) : new Date(r.getFullYear(), r.getMonth() - n, r.getDate());
      return out(d, m);
    }
    if ((m = /\bpasado manana\b/.exec(t))) return out(addDays(r, 2), m);
    if ((m = /\b(?:anteayer|antier|antes de ayer)\b/.exec(t))) return out(addDays(r, -2), m);
    if ((m = /\b(?:ayer|anoche)\b/.exec(t))) return out(addDays(r, -1), m);
    if ((m = /\b(?:hoy|esta\s+(?:noche|tarde|manana))\b/.exec(t))) return out(r, m);
    re = /\bmanana\b/g;
    while ((m = re.exec(t))) {
      const before = t.slice(0, m.index);
      if (/\b(?:la|esta|cada|toda la|de la|por la|en la)\s+$/.test(before)) continue;
      return out(addDays(r, 1), m);
    }
    // día de la semana
    re = new RegExp('\\b(?:(el|este|proximo|siguiente|ese|del)\\s+)?' + DAY_RE + '(?:\\s+(pasado|proximo|que viene))?\\b', 'g');
    if ((m = re.exec(t))) {
      const wd = DAYS.indexOf(m[2]);
      const pre = m[1], suf = m[3];
      let mode;
      if (suf === 'pasado') mode = 'past';
      else if (suf === 'proximo' || suf === 'que viene' || pre === 'proximo' || pre === 'siguiente') mode = 'next';
      else if (pre === 'este') mode = 'thisOrNext';
      else mode = dir === 'past' ? 'past' : 'next';
      return out(weekdayDate(wd, r, mode), m);
    }
    if ((m = /\b(?:la\s+)?(?:proxima semana|semana que viene|siguiente semana)\b/.exec(t))) return out(addDays(mondayOf(r), 7), m);
    if ((m = /\b(?:este\s+|el\s+)?fin de semana\b/.exec(t))) {
      const sat = weekdayDate(6, r, 'thisOrNext');
      return out(dir === 'past' ? addDays(sat, -7) : sat, m);
    }
    if ((m = /\b(?:a\s+)?fin(?:es)? de mes\b/.exec(t))) return out(new Date(r.getFullYear(), r.getMonth() + 1, 0), m);
    if ((m = /\b(?:el\s+)?(?:proximo mes|mes que viene)\b/.exec(t))) return out(new Date(r.getFullYear(), r.getMonth() + 1, 1), m);
    // "el 15" (día del mes)
    re = /\b(?:el\s+dia|para el dia|el|para el|dia)\s+(\d{1,2})\b(?!\s*(?:%|por ciento|:|pesos|de\s+\w+))/g;
    while ((m = re.exec(t))) {
      const day = +m[1];
      if (day < 1 || day > 31) continue;
      let y = r.getFullYear(), mo = r.getMonth();
      if (dir === 'past') { if (day > r.getDate()) { mo -= 1; } }
      else { if (day < r.getDate()) { mo += 1; } }
      let d = new Date(y, mo, 1);
      if (day > daysInMonth(d.getFullYear(), d.getMonth())) continue;
      d = new Date(d.getFullYear(), d.getMonth(), day);
      return out(d, m);
    }
    return null;
  }

  /* ---------- categorías ---------- */
  const CATEGORIES = [
    ['comida', /\b(taco|tacos|comida|comer|cena|cenar|desayuno|almuerzo|restaurante|super|supermercado|mandado|despensa|tortilla|pizza|hamburguesa|cafe|cafecito|refresco|antojito|snack|botana|pan|helado|elote|torta|sushi|pollo|carne|fruta|verdura|oxxo|walmart|soriana|chedraui|starbucks|mcdonalds|dominos|kfc|burger)/],
    ['transporte', /\b(gasolina|gas del coche|uber|didi|taxi|camion|metro|metrobus|pasaje|caseta|estacionamiento|transporte|combi|autobus|boleto de camion|tarjeta de transporte|cabify)/],
    ['servicios', /\b(luz|cfe|agua|internet|telefono|recarga|renta|gas|telmex|izzi|megacable|totalplay|plan del celular|predial|saldo)\b/],
    ['suscripciones', /\b(netflix|spotify|disney|youtube premium|hbo|max|prime|amazon prime|suscripcion|crunchyroll|icloud|google one|chatgpt|claude)/],
    ['salud', /\b(medicina|medicinas|doctor|farmacia|consulta|dentista|medico|hospital|analisis|vitaminas|lentes|terapia|gimnasio|gym)/],
    ['ropa', /\b(ropa|zapatos|tenis|playera|pantalon|camisa|sudadera|chamarra|calcetines|vestido|short)/],
    ['entretenimiento', /\b(cine|juego|videojuego|steam|fiesta|antro|concierto|salida|boleto|bar|cerveza|cervezas|chela|chelas|karaoke|boliche|xbox|playstation|nintendo)/],
    ['escuela', /\b(libro|libros|cuaderno|colegiatura|copias|utiles|material|escuela|papeleria|impresion|impresiones|proyecto|curso|inscripcion)/],
    ['regalos', /\b(regalo|regalos|flores|ramo|detalle|aniversario|cumpleanos)/],
    ['mascotas', /\b(perro|gato|croquetas|veterinario|mascota|arena para gato)/],
    ['tecnologia', /\b(cable|cargador|audifonos|celular|compu|computadora|laptop|memoria|dominio|hosting|api|teclado|mouse|pantalla|bocina|raspberry|arduino|usb|bateria)/],
    ['hogar', /\b(mueble|limpieza|detergente|foco|herramienta|cocina|jabon|papel de bano|escoba|decoracion|ferreteria)/],
  ];
  function detectCategory(t) {
    for (const [name, re] of CATEGORIES) if (re.test(t)) return name;
    return null;
  }

  /* ---------- tipo de nota ---------- */
  const RE_PEND = /\b(tengo que|tenemos que|tienes que|debo|debemos|necesito|necesitamos|hay que|recuerdame|recordarme|recordar|no olvidar|no olvides|acordarme|me toca|me falta|pendiente|por hacer|quiero hacer|quiero ir|voy a|vamos a|toca)\b/;
  const RE_GASTO = /\b(gaste|gastamos|pague|pagamos|compre|compramos|me cobraron|me costo|costo|desembolse|gasto|invertí|invertimos)\b/;
  const RE_INGRESO = /\b(me pagaron|me depositaron|cobre|gane|recibi|me llego|me llegaron|me cayo|me cayeron|me dieron|ingreso|vendi|me transfirieron)\b/;

  function capitalize(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

  /* ---------- análisis principal ---------- */
  function parseNote(text, refDate) {
    const ref = refDate ? new Date(refDate) : new Date();
    const raw = String(text || '').normalize('NFC').replace(/\s+/g, ' ').trim();
    let s = convertNumberWords(raw);
    let t = norm(s);
    const mask = new Array(s.length).fill(false);
    const markSpan = (sp) => { if (sp) for (let i = sp[0]; i < sp[1]; i++) mask[i] = true; };
    const maskedT = () => t.split('').map((c, i) => (mask[i] ? ' ' : c)).join('');

    // 1) tipo preliminar según verbos
    let type = 'nota';
    if (RE_PEND.test(t)) type = 'pendiente';
    else if (RE_GASTO.test(t)) type = 'gasto';
    else if (RE_INGRESO.test(t)) type = 'ingreso';
    const dir = type === 'gasto' || type === 'ingreso' ? 'past' : type === 'pendiente' ? 'future' : 'any';

    // 2) hora y fecha
    const tm = extractTime(t);
    let time = null;
    if (tm) { time = tm.time; markSpan(tm.span); }
    const dt = extractDate(maskedT(), ref, dir);
    let date = null;
    if (dt) { date = dt.date; markSpan(dt.span); }

    {
      const re = /\b(?:por|en|de)\s+la\s+(?:manana|tarde|noche|madrugada)\b/g;
      let mm; const tt = maskedT();
      while ((mm = re.exec(tt))) markSpan([mm.index, mm.index + mm[0].length]);
    }

    // 3) monto (sobre el texto sin fecha ni hora)
    let amount = null, cur = 'MXN';
    let amtEnd = -1;
    const markAmt = (sp) => { markSpan(sp); amtEnd = Math.max(amtEnd, sp[1]); };
    {
      const mt = maskedT();
      let m;
      const mult = (x) => (x === 'mil' ? 1000 : /mill/.test(x || '') ? 1e6 : 1);
      const curOf = (w) => (/dolar|usd/.test(w) ? 'USD' : /euro|eur/.test(w) ? 'EUR' : 'MXN');
      const find = (re, fn) => { re.lastIndex = 0; const mm = re.exec(mt); if (mm) { fn(mm); return true; } return false; };
      const setAmt = (mm, numIdx, multIdx, curIdx) => {
        amount = parseNum(mm[numIdx]) * mult(mm[multIdx]);
        if (curIdx) cur = curOf(mm[curIdx] || '');
        markAmt([mm.index, mm.index + mm[0].length]);
      };
      find(/\$\s*(\d[\d.,]*)(?:\s*(mil|millones|millon))?(?:\s*(pesos|mxn|dolares|usd|euros))?/g, (mm) => { setAmt(mm, 1, 2); if (mm[3]) cur = curOf(mm[3]); })
        || find(/\b(\d[\d.,]*)\s*(mil|millones|millon)?\s*(?:de\s+)?(pesos|peso|mxn|varos|baros|lanas|dolares|dolar|usd|euros|eur)\b/g, (mm) => setAmt(mm, 1, 2, 3))
        || find(/\b(?:gaste|gastamos|pague|pagamos|cobre|gane|recibi|me pagaron|me depositaron|me cobraron|me costo|costo|me dieron|me cayeron|me cayo|me llegaron|me llego|vendi|desembolse)\b[^\d]{0,18}?(\d[\d.,]*)(?:\s*(mil|millones|millon))?(?!\s*[:%])/g, (mm) => {
          amount = parseNum(mm[1]) * mult(mm[2]);
          const idx = mm[0].lastIndexOf(mm[1]);
          markAmt([mm.index + idx, mm.index + idx + mm[1].length + (mm[2] ? mm[0].length - idx - mm[1].length : 0)]);
        })
        || find(/\b(?:compre|compramos)\b[^\d]{0,40}?\bpor\s+(\d[\d.,]*)(?:\s*(mil|millones|millon))?/g, (mm) => {
          amount = parseNum(mm[1]) * mult(mm[2]);
          const idx = mm[0].lastIndexOf(mm[1]);
          markAmt([mm.index + idx, mm.index + mm[0].length]);
        });
      if (amount != null && !isFinite(amount)) amount = null;
      if (amount != null && amtEnd >= 0) { // "500 pesos de internet" → "internet"
        const m2 = /^(\s+de\s+)(?=\S)/.exec(t.slice(amtEnd));
        if (m2) for (let i = amtEnd; i < amtEnd + m2[1].length; i++) mask[i] = true;
      }
    }

    // 4) tipo definitivo
    if (type === 'gasto' && amount == null) type = 'nota';
    if (type === 'ingreso' && amount == null) type = 'nota';
    if (type === 'nota' && date && date > ymd(startOfDay(ref))) type = 'pendiente';
    if (type === 'nota' && time && !date) { type = 'pendiente'; date = ymd(startOfDay(ref)); }
    if (type === 'gasto' || type === 'ingreso') { if (!date) date = ymd(startOfDay(ref)); }

    // 5) texto limpio
    const kept = s.split('').map((c, i) => (mask[i] ? ' ' : c)).join('').replace(/\s+/g, ' ').trim();
    let clean = kept;
    const stripLead = (re) => { for (let i = 0; i < 4; i++) { const n = norm(clean); const m = re.exec(n); if (!m) break; clean = clean.slice(m[0].length).trim(); } };
    if (type === 'pendiente') {
      stripLead(/^(?:oye |por favor |a ver |ah |ya )?(?:recuerdame que|recuerdame|recordarme que|recordarme|recordar que|recordar|no olvidar|no olvides|acordarme de|hay que|tengo que|tenemos que|tienes que|debo de|debo|debemos|necesito que|necesito|necesitamos|me toca|me falta|tambien|ademas)\s+/);
      stripLead(/^(?:que|de)\s+/);
    } else if (type === 'gasto' || type === 'ingreso') {
      stripLead(/^(?:hoy |ayer |anoche |anteayer |antier |esta (?:manana|tarde|noche) )?(?:yo |ya |ahorita |oye |ah )?(?:gaste|gastamos|pague|pagamos|compre|compramos|cobre|gane|recibi|me pagaron|me depositaron|me cobraron|me costo|costo|me dieron|vendi|desembolse|tuve un gasto de|tuve un gasto|gasto|ingreso|me llego|me llegaron|me cayo|me cayeron|me transfirieron)\s*/);
      stripLead(/^(?:como|aprox\.?|aproximadamente|unos|unas|casi|mas o menos|total|en total|de)\s+/);
      stripLead(/^(?:en|de|por|para|a|al)\s+/);
      stripLead(/^(?:el|la|los|las|un|una|unos|unas)\s+(?=\S+\s*\S)/);
    }
    for (let i = 0; i < 4; i++) {
      const n = norm(clean);
      const m = /\s+(?:para|el|la|en|a|a las|de|del|al|y|que|por|con|como|hoy|ayer|este|esta)$/.exec(n);
      if (!m) break;
      clean = clean.slice(0, clean.length - m[0].length).trim();
    }
    clean = clean.replace(/^[,.;:\s-]+|[,.;:\s-]+$/g, '');
    let display = clean;
    if (!display) display = type === 'gasto' || type === 'ingreso' ? '' : raw;
    if (type === 'nota') display = raw;
    display = capitalize(display);

    const cat = type === 'gasto' ? (detectCategory(norm(raw)) || 'otros') : type === 'ingreso' ? 'ingreso' : null;
    return { type, text: display, raw, amount, cur: amount != null ? cur : null, cat, date, time };
  }

  /* ---------- preguntas ---------- */
  const STOP = new Set('de la el los las un una unos unas que en y a o para por con sin sobre mi mis tu me te se lo al del es son fue hay tengo tiene tienen dime dame cual cuales cuando donde como quien quienes cuanto cuantos cuanta cuantas necesito algo todo todos todas lo ese esa eso este esta esto mas muy ya no si'.split(' '));

  function isQuestion(text) {
    const t = norm(String(text || '').trim()).replace(/^(?:oye|a ver|claude|dicta|ey|hola)[, ]+/, '');
    if (/[?¿]/.test(text)) return true;
    return /^(?:cuanto|cuantos|cuanta|cuantas|cual|cuales|donde|quien|quienes|dime|dame|muestrame|muestra|ensename|resumeme|resumen|listame|lista|busca|buscame|que (?:tengo|necesito|debo|hay|gaste|he|me|falta|pendientes|compre|pague|hice|dije|anote|apunte|guarde|ingrese|gane|cobre|todo|es lo que)|en que (?:gaste|he|me)|cuando (?:es|son|tengo|fue|toca|era|vence)|como voy|tengo (?:algo|pendientes|que hacer)|hay algo)\b/.test(t);
  }

  function monthRange(y, m) {
    return { from: ymd(new Date(y, m, 1)), to: ymd(new Date(y, m + 1, 0)) };
  }

  function extractRange(t, ref) {
    const r = startOfDay(ref);
    const one = (d, label) => ({ from: ymd(d), to: ymd(d), label });
    let m;
    if ((m = new RegExp('\\b(?:en|durante|del mes de|de)\\s+' + MONTH_RE + '(?:\\s+(?:de|del)\\s+(\\d{4}))?\\b').exec(t)) && !/\b\d{1,2}\s+de\s+/.test(t.slice(Math.max(0, m.index - 4), m.index + 3))) {
      const mo = MONTHS.indexOf(m[1] === 'setiembre' ? 'septiembre' : m[1]);
      let y = m[2] ? +m[2] : r.getFullYear();
      if (!m[2] && new Date(y, mo, 1) > r) y -= 1;
      return { ...monthRange(y, mo), label: MONTHS[mo] + ' ' + y };
    }
    if (new RegExp('\\b' + MONTH_RE + '\\b').test(t) && !/\b\d{1,2}\s+(?:de\s+)?(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/.test(t)) {
      const mm = new RegExp('\\b' + MONTH_RE + '(?:\\s+(?:de|del)\\s+(\\d{4}))?\\b').exec(t);
      const mo = MONTHS.indexOf(mm[1] === 'setiembre' ? 'septiembre' : mm[1]);
      let y = mm[2] ? +mm[2] : r.getFullYear();
      if (!mm[2] && new Date(y, mo, 1) > r) y -= 1;
      return { ...monthRange(y, mo), label: MONTHS[mo] + ' ' + y };
    }
    if (/\b(?:el\s+)?mes pasado\b/.test(t)) { const d = new Date(r.getFullYear(), r.getMonth() - 1, 1); return { ...monthRange(d.getFullYear(), d.getMonth()), label: MONTHS[d.getMonth()] + ' ' + d.getFullYear() }; }
    if (/\b(?:este mes|en el mes|del mes|el mes actual|mes actual)\b/.test(t)) return { ...monthRange(r.getFullYear(), r.getMonth()), label: 'este mes (' + MONTHS[r.getMonth()] + ')' };
    if (/\b(?:proximo mes|mes que viene)\b/.test(t)) { const d = new Date(r.getFullYear(), r.getMonth() + 1, 1); return { ...monthRange(d.getFullYear(), d.getMonth()), label: MONTHS[d.getMonth()] + ' ' + d.getFullYear() }; }
    if (/\bsemana pasada\b/.test(t)) { const a = addDays(mondayOf(r), -7); return { from: ymd(a), to: ymd(addDays(a, 6)), label: 'la semana pasada' }; }
    if (/\b(?:proxima semana|semana que viene)\b/.test(t)) { const a = addDays(mondayOf(r), 7); return { from: ymd(a), to: ymd(addDays(a, 6)), label: 'la próxima semana' }; }
    if (/\b(?:esta semana|en la semana|la semana)\b/.test(t)) { const a = mondayOf(r); return { from: ymd(a), to: ymd(addDays(a, 6)), label: 'esta semana' }; }
    if (/\bano pasado\b/.test(t)) { const y = r.getFullYear() - 1; return { from: y + '-01-01', to: y + '-12-31', label: String(y) }; }
    if (/\b(?:este ano|en el ano|del ano)\b/.test(t)) { const y = r.getFullYear(); return { from: y + '-01-01', to: y + '-12-31', label: String(y) }; }
    const dt = extractDate(t, r, 'any');
    if (dt) return { from: dt.date, to: dt.date, label: labelDate(dt.date, r), single: true };
    if (/\b(?:todo|siempre|en total|historial)\b/.test(t)) return { from: '0000-01-01', to: '9999-12-31', label: 'todo el historial', all: true };
    return null;
  }

  function labelDate(d, ref) {
    const r = ymd(startOfDay(ref || new Date()));
    if (d === r) return 'hoy';
    if (d === ymd(addDays(fromYmd(r), 1))) return 'mañana';
    if (d === ymd(addDays(fromYmd(r), -1))) return 'ayer';
    const x = fromYmd(d);
    return DAYS[x.getDay()] + ' ' + x.getDate() + ' de ' + MONTHS[x.getMonth()];
  }

  function parseQuery(text, ref) {
    const r = ref ? new Date(ref) : new Date();
    const s = convertNumberWords(String(text || ''));
    const t = norm(s).replace(/[¿?]/g, ' ').replace(/\s+/g, ' ').trim();
    const range = extractRange(t, r);
    let intent = 'buscar';
    if (/\b(?:cuanto me queda|balance|saldo|ahorre|ahorro|cuanto llevo)\b/.test(t)) intent = 'balance';
    else if (/\b(?:gaste|gastado|gastos|gasto|gastamos|pague|pagado|compre|costo|llevo gastado)\b/.test(t)) intent = 'gastos';
    else if (/\b(?:gane|ganado|gano|ganando|cobre|cobrado|recibi|recibido|ingresos?|ingrese|me pagaron|me depositaron|vendi)\b/.test(t)) intent = 'ingresos';
    else if (/\b(?:pendientes?|por hacer|tareas?|tengo que|tengo|debo|necesito|me falta|que hay|hay algo|agenda|que toca|voy a|quiero hacer|para el|para hoy|para manana)\b/.test(t)) intent = 'pendientes';
    const cat = detectCategory(t);
    const kw = t.split(/[^a-zñ0-9]+/).filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w));
    return { intent, range, cat, kw, t };
  }

  const inRange = (d, rg) => d && d >= rg.from && d <= rg.to;
  const live = (notes) => notes.filter((n) => !n.del);

  function sumBy(list) {
    const byCur = {};
    const byCat = {};
    for (const n of list) {
      const c = n.cur || 'MXN';
      byCur[c] = (byCur[c] || 0) + (n.amount || 0);
      if (c === 'MXN') byCat[n.cat || 'otros'] = (byCat[n.cat || 'otros'] || 0) + (n.amount || 0);
    }
    return { byCur, byCat };
  }

  function score(note, kw) {
    const hay = norm((note.text || '') + ' ' + (note.raw || ''));
    let sc = 0;
    for (const w of kw) { const stem = w.length > 5 ? w.slice(0, w.length - 1) : w; if (hay.includes(stem)) sc += 1; }
    return sc;
  }

  function runQuery(allNotes, text, ref) {
    const r = ref ? new Date(ref) : new Date();
    const notes = live(allNotes);
    const q = parseQuery(text, r);
    const today = ymd(startOfDay(r));
    const res = { intent: q.intent, range: q.range, rows: [], total: null, byCur: {}, byCat: {}, title: '', note: '' };

    if (q.intent === 'gastos' || q.intent === 'ingresos' || q.intent === 'balance') {
      const rg = q.range || { ...monthRange(r.getFullYear(), r.getMonth()), label: 'este mes (' + MONTHS[r.getMonth()] + ')' };
      res.range = rg;
      const wantType = q.intent === 'ingresos' ? 'ingreso' : 'gasto';
      let list = notes.filter((n) => (n.type === 'gasto' || n.type === 'ingreso') && inRange(n.date, rg));
      const extra = q.kw.filter((w) => !['gaste', 'gastado', 'gastos', 'gasto', 'gastamos', 'pague', 'pagado', 'compre', 'costo', 'llevo', 'gane', 'cobre', 'recibi', 'ingresos', 'ingreso', 'ingrese', 'pagaron', 'depositaron', 'vendi', 'queda', 'balance', 'saldo', 'ahorre', 'ahorro', 'mes', 'semana', 'pasado', 'pasada', 'este', 'esta', 'ano', 'hoy', 'ayer', 'manana', 'total', 'pesos', 'dinero', 'plata', 'lana', 'llevo', 'cuanto', 'cuanta'].includes(w) && !MONTHS.includes(w) && !DAYS.includes(w) && !/^\d+$/.test(w));
      if (q.cat) list = list.filter((n) => n.cat === q.cat);
      else if (extra.length && q.intent !== 'balance') {
        const f = list.filter((n) => score(n, extra) > 0);
        if (f.length) { list = f; res.note = 'Filtrado por: ' + extra.join(', '); }
      }
      if (q.intent === 'balance') {
        const g = sumBy(list.filter((n) => n.type === 'gasto'));
        const i = sumBy(list.filter((n) => n.type === 'ingreso'));
        res.rows = list;
        res.title = 'Balance de ' + rg.label;
        res.balance = { ingresos: i.byCur.MXN || 0, gastos: g.byCur.MXN || 0, neto: (i.byCur.MXN || 0) - (g.byCur.MXN || 0) };
        res.byCat = g.byCat;
        return res;
      }
      list = list.filter((n) => n.type === wantType);
      const sm = sumBy(list);
      res.rows = list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      res.byCur = sm.byCur; res.byCat = sm.byCat; res.total = sm.byCur.MXN || 0;
      res.title = (wantType === 'gasto' ? 'Gastos de ' : 'Ingresos de ') + rg.label + (q.cat ? ' · ' + q.cat : '');
      return res;
    }

    if (q.intent === 'pendientes') {
      const rg = q.range;
      let list;
      if (rg && rg.from !== '0000-01-01') {
        list = notes.filter((n) => n.type !== 'gasto' && n.type !== 'ingreso' && inRange(n.date, rg));
        res.title = 'Lo que tienes ' + (rg.single ? '' : 'en ') + rg.label;
        const overdue = rg.from <= today && rg.to >= today ? notes.filter((n) => n.type === 'pendiente' && !n.done && n.date && n.date < today) : [];
        res.overdue = overdue;
      } else {
        list = notes.filter((n) => n.type === 'pendiente' && !n.done);
        res.title = 'Pendientes abiertos';
      }
      res.rows = list.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.time || '').localeCompare(b.time || ''));
      return res;
    }

    // búsqueda de texto
    const kw = q.kw.filter((w) => !DAYS.includes(w) && !MONTHS.includes(w));
    const scored = notes.map((n) => ({ n, sc: score(n, kw) })).filter((x) => x.sc > 0).sort((a, b) => b.sc - a.sc || (b.n.ts || '').localeCompare(a.n.ts || ''));
    res.rows = scored.slice(0, 15).map((x) => x.n);
    res.title = kw.length ? 'Notas que mencionan «' + kw.join(' ') + '»' : 'Notas recientes';
    if (!kw.length) res.rows = notes.slice().sort((a, b) => (b.ts || '').localeCompare(a.ts || '')).slice(0, 10);
    return res;
  }

  return { parseNote, isQuestion, runQuery, parseQuery, convertNumberWords, extractDate, extractTime, norm, ymd, fromYmd, addDays, labelDate, MONTHS, DAYS, CATEGORIES, monthRange };
});
