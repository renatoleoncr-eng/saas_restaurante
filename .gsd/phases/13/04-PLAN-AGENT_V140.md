---
phase: 13
plan: 4
wave: 1
depends_on: []
files_modified:
  - print-agent.js
  - tests/print-agent.mock.test.mjs
autonomous: true

must_haves:
  truths:
    - "El agente hace ping cada 10 s (no cada 1 s) con jitter inicial aleatorio"
    - "Tras una caída del servidor, los agentes reconectan escalonados (jitter), no todos a la vez"
    - "El agente rechaza localmente, con motivo específico, trabajos que no puede imprimir (impresora Windows inexistente, ruta USB vacía)"
    - "AGENT_VERSION = 1.4.0"
    - "El agente lee serverUrl y token de print-agent.config.json (precedencia: argv[2] > config > default Makala)"
    - "Todas las peticiones (poll, ping, ack) envían Authorization: Bearer <token> cuando hay token; el token jamás aparece en logs ni en la URL"
    - "Ante 401 el agente espera 60 s (sin martillar al servidor) y registra [AUTH] sin imprimir el token"
  artifacts:
    - "print-agent.js: pingServer cada 10000 ms, backoff con jitter, precheck local, lectura de config y Bearer"
---

# Plan 13.4: Agente v1.4.0 (escala y diagnóstico)

<objective>
Reducir carga por agente y mejorar el diagnóstico en campo.

Purpose: Hallazgos F7 y F13.
Output: `print-agent.js` v1.4.0 + prueba con servidor mock.
</objective>

<context>
Load for context:
- print-agent.js completo (306 líneas, ya conocido)
- Contrato de `/pending` y `/ack` del Plan 13.3
</context>

<tasks>

<task type="auto">
  <name>Ping 10 s, jitter y versión 1.4.0</name>
  <files>print-agent.js</files>
  <action>
    - `AGENT_VERSION = "1.4.0"` (comentario: "v1.4.0 - ping 10s, jitter, precheck local").
    - `setInterval(pingServer, 10000)`; primer ping tras `Math.random()*2000` ms.
    - Backoff de errores: `delay = min(prev*2 || 1000, 30000) + Math.random()*1000`.
    - Mantener el contrato actual (`agentId = os.hostname()`), sin tokens (Fase 14).
    AVOID: cambiar el nombre/ruta de archivo o añadir dependencias npm porque el agente se descarga como un único archivo (`/api/config/printers/agent-js`) y corre con node portable.
  </action>
  <verify>node --check "c:\Antigravity\Gestion Restaurante\print-agent.js"</verify>
  <done>Versión 1.4.0; ping cada 10 s; backoff con jitter.</done>
</task>

<task type="auto">
  <name>Precheck local con motivo específico + prueba con servidor mock</name>
  <files>print-agent.js, tests/print-agent.mock.test.mjs</files>
  <action>
    En `processJobs`, antes de `execFile`: 
    - `windows_print`: si `printerName` vacío o no está (case-insensitive) en `cachedPrinters` (cuando ya hay lista) → `ackJob(id,false,'printer_not_found_on_agent:<nombre> @<hostname>')` y continuar.
    - `usb`: si `path` vacío → `ackJob(id,false,'usb_path_empty')`.
    - `ethernet`: validar `ip[:port]` con regex IPv4 → si no, `ackJob(id,false,'invalid_ip:<valor>')`.
    Prueba `tests/print-agent.mock.test.mjs` (`node:test`): copiar `print-agent.js` a un directorio temporal (`fs.mkdtempSync(path.join(os.tmpdir(), 'print-agent-test-'))`) y ejecutar el agente desde ahí (así su `print-agent.log` y `print-agent.config.json` son aislados y NUNCA tocan el `print-agent.log` de 80 KB del repositorio; limpiar el directorio temporal en `after`/`finally`). Levantar `http.createServer` en puerto aleatorio que sirva un trabajo `windows_print` con impresora inexistente (y otro `ethernet` con IP inválida `invalid_ip:` como caso determinista) en el primer `/pending` y registre el `POST /ack`; ejecutar el agente con `child_process.spawn(process.execPath,[tempAgentPath, url], { cwd: tempDir })`, esperar el ack (timeout 10 s), afirmar `success:false` y mensaje esperado, y matar el proceso. No requiere impresora ni PowerShell (el precheck corta antes).
    AVOID: depender de `Get-Printer` en el test: si `cachedPrinters` aún está vacío el precheck de Windows no aplica, así que el test usa ethernet inválida (`invalid_ip:`) como caso determinista adicional.
  </action>
  <verify>node --test "c:\Antigravity\Gestion Restaurante\tests\print-agent.mock.test.mjs"</verify>
  <done>La prueba pasa: el agente reporta `invalid_ip:` y/o `printer_not_found_on_agent` sin tocar hardware.</done>
</task>

<task type="auto">
  <name>Config local y autenticación Bearer</name>
  <files>print-agent.js, tests/print-agent.mock.test.mjs</files>
  <action>
    - Al inicio: leer `path.join(__dirname,'print-agent.config.json')` (si existe) con `JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''))` (tolera BOM). `serverUrl = process.argv[2] || cfg.serverUrl || 'https://makala.maksuites.com.pe'`; `agentToken = process.env.PRINT_AGENT_TOKEN || cfg.token || ''`. Variable de módulo, nunca incluida en `log()`.
    - Añadir `Authorization: Bearer ${agentToken}` a `poll()`, `pingServer()` y `ackJob()` solo si hay token.
    - `401`: `log('[AUTH] El servidor rechazó el token (revocado o inválido). Reintento en 60s')`, `setTimeout(poll, 60000 + jitter)`; `429`: respetar `Retry-After`.
    - `agent-ping` ya no envía `authenticated` (lo decide el servidor).
    - Ampliar la prueba mock (siempre corriendo sobre la copia en directorio temporal `tempDir` para no tocar el `print-agent.log` del repo): (a) con `PRINT_AGENT_TOKEN=pa_test` el servidor mock recibe `Authorization: Bearer pa_test` en `/pending`, `/agent-ping` y `/ack`; (b) respuesta 401 → el agente NO vuelve a llamar antes de ~60 s (comprobar con reloj, máx. 3 s de espera y 1 sola petición); (c) el `print-agent.log` dentro de `tempDir` NO contiene `pa_test`; (d) `print-agent.config.json` con BOM en `tempDir` se interpreta bien.
    AVOID: pasar el token por argumento de línea de comandos (visible en el listado de procesos); AVOID registrar cabeceras.
  </action>
  <verify>node --check "c:\Antigravity\Gestion Restaurante\print-agent.js"; node --test "c:\Antigravity\Gestion Restaurante\tests\print-agent.mock.test.mjs"</verify>
  <done>Las 4 comprobaciones de la prueba pasan; el log no contiene el token.</done>
</task>

</tasks>

<verification>
- [ ] `node --check print-agent.js`
- [ ] `node --test tests/print-agent.mock.test.mjs`
- [ ] `Select-String print-agent.js -Pattern "setInterval\(pingServer, 1000\)"` → 0 coincidencias
</verification>

<success_criteria>
- [ ] Carga de ping reducida 10× por agente
- [ ] Errores de campo legibles en la UI (vía `/queue`)
</success_criteria>
