# Dicta — notas por voz

Habla y se guarda. Di *«hoy gasté 200 pesos en tacos»* o *«tengo que pagar la luz el 15»* y la app lo transcribe, detecta el monto, la categoría y la fecha, y lo guarda. Después pregunta *«¿cuánto gasté este mes?»* o *«¿qué tengo el sábado?»*.

- App web instalable (PWA), sin servidor ni build: `index.html`, `styles.css`, `parser.js`, `app.js`.
- Dictado con el reconocimiento de voz de Chrome (Android o escritorio).
- Datos en el dispositivo; sincronización opcional con un repositorio **privado** de GitHub como archivos Markdown (`notas/AAAA-MM-DD.md`), compatibles con Obsidian.
- Preguntas: respuestas locales para gastos, fechas y pendientes; con clave de API de Anthropic, Claude lee las notas y responde cualquier pregunta.
- Pruebas del analizador: `node tests/parser.test.js`.

Publicada con GitHub Pages.
