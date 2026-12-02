// Pruebas del analizador: node tests/parser.test.js
const P = require('../parser.js');
const REF = new Date(2026, 11, 2, 13, 0); // miércoles 2 de diciembre de 2026
let fail = 0, ok = 0;
function eq(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) ok++; else { fail++; console.log('✗', name, '\n   obtuve:', g, '\n   quería:', w); }
}
function note(text, want) {
  const n = P.parseNote(text, REF);
  const got = {};
  for (const k of Object.keys(want)) got[k] = n[k];
  eq(text, got, want);
}

// números con letras
eq('num1', P.convertNumberWords('gasté doscientos cincuenta pesos'), 'gasté 250 pesos');
eq('num2', P.convertNumberWords('pagué mil quinientos'), 'pagué 1500');
eq('num3', P.convertNumberWords('dos mil trescientos pesos'), 'pagué'.length ? '2300 pesos' : '');
eq('num4', P.convertNumberWords('treinta y cinco pesos'), '35 pesos');
eq('num5', P.convertNumberWords('me compré un taco'), 'me compré un taco');
eq('num6', P.convertNumberWords('a la una de la tarde'), 'a las 1 de la tarde');
eq('num7', P.convertNumberWords('un millón doscientos mil'), '1200000');

// gastos
note('hoy gasté 200 pesos en tacos', { type: 'gasto', amount: 200, cur: 'MXN', cat: 'comida', date: '2026-12-02', text: 'Tacos' });
note('gasté doscientos pesos en tacos', { type: 'gasto', amount: 200, cat: 'comida', text: 'Tacos' });
note('ayer pagué 350 de la luz', { type: 'gasto', amount: 350, cat: 'servicios', date: '2026-12-01' });
note('compré unos tenis por 1,200 pesos', { type: 'gasto', amount: 1200, cat: 'ropa' });
note('gasté $85.50 en el camión', { type: 'gasto', amount: 85.5, cat: 'transporte' });
note('el lunes gasté 500 pesos en gasolina', { type: 'gasto', amount: 500, cat: 'transporte', date: '2026-11-30' });
note('el 3 de noviembre pagué 1200 de renta', { type: 'gasto', amount: 1200, date: '2026-11-03', cat: 'servicios' });
note('gasté 2 mil pesos en una consola', { type: 'gasto', amount: 2000 });
note('compré 8 tacos', { type: 'nota' });
note('gasté 15 dólares en steam', { type: 'gasto', amount: 15, cur: 'USD', cat: 'entretenimiento' });

// ingresos
note('hoy me pagaron 3000 pesos', { type: 'ingreso', amount: 3000, date: '2026-12-02' });
note('cobré mil quinientos pesos por la página', { type: 'ingreso', amount: 1500 });

// pendientes
note('tengo que pagar la luz el 15', { type: 'pendiente', date: '2026-12-15', text: 'Pagar la luz' });
note('tengo que entregar el proyecto mañana a las 5 de la tarde', { type: 'pendiente', date: '2026-12-03', time: '17:00', text: 'Entregar el proyecto' });
note('recuérdame comprar el regalo de mi novia el viernes', { type: 'pendiente', date: '2026-12-04' });
note('necesito comprar carbón y carne para el sábado', { type: 'pendiente', date: '2026-12-05' });
note('tengo que ir al dentista el lunes a las 10 de la mañana', { type: 'pendiente', date: '2026-12-07', time: '10:00' });
note('tengo que llamar a mi mamá', { type: 'pendiente', date: null, text: 'Llamar a mi mamá' });
note('hay que renovar el dominio el 20 de diciembre', { type: 'pendiente', date: '2026-12-20' });
note('tengo que estudiar dentro de 3 días', { type: 'pendiente', date: '2026-12-05' });
note('tengo que pagar la tarjeta el 1 de enero', { type: 'pendiente', date: '2027-01-01' });
note('tengo que ir al súper a las 5 y media', { type: 'pendiente', time: '17:30' });
note('el próximo martes tengo junta', { type: 'pendiente', date: '2026-12-08' });
note('tengo que pagar el internet pasado mañana', { type: 'pendiente', date: '2026-12-04' });
note('quiero hacer una carne asada el sábado', { type: 'pendiente', date: '2026-12-05' });

// notas
note('se me ocurrió una app para el gimnasio', { type: 'nota' });
note('mi examen es el 15 de diciembre', { type: 'pendiente', date: '2026-12-15' });

// preguntas
eq('q1', P.isQuestion('cuánto gasté este mes'), true);
eq('q2', P.isQuestion('qué tengo que hacer mañana'), true);
eq('q3', P.isQuestion('qué necesito para lo que quiero hacer el sábado'), true);
eq('q4', P.isQuestion('hoy gasté 200 pesos en tacos'), false);
eq('q5', P.isQuestion('tengo que pagar la luz'), false);
eq('q6', P.isQuestion('cuando llegue a casa tengo que lavar'), false);
eq('q7', P.isQuestion('cuándo es mi examen'), true);

// consultas sobre notas guardadas
const mk = (text, ts) => { const n = P.parseNote(text, ts); return { id: text, ts: ts.toISOString(), ...n }; };
const notes = [
  mk('hoy gasté 200 pesos en tacos', new Date(2026, 11, 2, 9)),
  mk('ayer gasté 150 en uber', new Date(2026, 11, 2, 9, 5)),
  mk('el 20 de noviembre gasté 800 pesos en el súper', new Date(2026, 10, 25)),
  mk('gasté 120 pesos en tacos', new Date(2026, 10, 3)),
  mk('hoy me pagaron 3000 pesos', new Date(2026, 11, 1)),
  mk('el sábado quiero hacer una carne asada', new Date(2026, 11, 2, 10)),
  mk('necesito comprar carbón para el sábado', new Date(2026, 11, 2, 11)),
  mk('tengo que pagar la luz el 15', new Date(2026, 11, 2, 12)),
];
let r = P.runQuery(notes, 'cuánto gasté este mes', REF);
eq('gastos mes', [r.intent, r.total], ['gastos', 350]);
r = P.runQuery(notes, 'cuánto gasté en noviembre', REF);
eq('gastos nov', [r.intent, r.total], ['gastos', 920]);
r = P.runQuery(notes, 'cuánto gasté en comida en noviembre', REF);
eq('gastos nov comida', r.total, 920);
r = P.runQuery(notes, 'cuánto gasté en transporte este mes', REF);
eq('gastos transp', r.total, 150);
r = P.runQuery(notes, 'cuánto gasté en tacos', REF);
eq('gastos tacos', r.total, 200);
r = P.runQuery(notes, 'cuánto he ganado este mes', REF);
eq('ingresos', [r.intent, r.total], ['ingresos', 3000]);
r = P.runQuery(notes, 'qué tengo que hacer el sábado', REF);
eq('sabado', r.rows.length, 2);
r = P.runQuery(notes, 'qué necesito para lo que quiero hacer el sábado', REF);
eq('sabado2', r.rows.length, 2);
r = P.runQuery(notes, 'qué pendientes tengo', REF);
eq('pend', r.rows.length, 3);
r = P.runQuery(notes, 'qué tengo el 15 de diciembre', REF);
eq('15dic', r.rows.length, 1);

console.log(`\n${ok} bien, ${fail} mal`);
process.exit(fail ? 1 : 0);
