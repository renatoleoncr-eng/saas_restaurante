# Fase 13 — Investigación: Impresión multitenant fiable

> Discovery Level 3 (arquitectura + modelo de datos + multitenant). Evidencia recolectada leyendo código; **nada de esto se ejecutó contra producción** salvo donde se indica.

## Objetivo de la fase
Cada restaurante (tenant) controla **sus propias impresoras** (USB / Spooler de Windows / Ethernet) sin interferir con otros tenants, y una impresora ligada a una PC **solo imprime desde esa PC**. Debe escalar a miles de tenants.

## Modelo mental actual
```
UI → POST /api/... → printTicket(tenantId) → sendToPrinter → PrintJob (BD)
   → print-agent.js (1 por PC, long-poll /api/config/printers/pending) → print_raw.ps1 → USB | Spooler | TCP:9100
```
Tenant se resuelve por subdominio (`tenantMiddleware`, `server/middleware/tenant.middleware.js`). El agente se conecta a `https://<slug>.maksuites.com.pe`, así que `req.tenant` **sí está disponible** en sus endpoints — simplemente no se usa.

## Hallazgos (ordenados por severidad)

| ID | Hallazgo | Evidencia | Tipo |
|----|----------|-----------|------|
| F1 | **Config de impresoras por tenant probablemente nunca se lee.** `Setting` tiene PK entera `id` (migración en `sync.js:217`), pero `getPrintersConfig` usa `Setting.findByPk('printer_config_<id>')` y `findByPk('printer_config')`. MySQL compara `id = 'texto'` → 0 → sin filas → config "disabled". El guardado usa `findOne({key, TenantId})`. | `printer.js:223-229` vs `config.routes.js:93` | **P0 — por verificar con test (Plan 13.1)** |
| F2 | `getPendingJobs*` **no filtra por `TenantId`**: un agente de cualquier tenant puede reclamar trabajos de otro (comandas, facturas). | `printer.js:802-871` | P0 aislamiento |
| F3 | Trabajos sin `targetAgentId` los reclama **cualquier** agente; para `usb`/`windows_print` solo funciona en la PC con el cable → falla y queda `failed` sin reintento. | `printer.js:809-815`, `print_raw.ps1:63-91`, `printer.js:876-886` | P0 causa raíz de lo reportado |
| F4 | El instalador **tiene hardcodeado** `https://makala.maksuites.com.pe` (`instalar_servicio_impresion.ps1:29` y `server/bin/Installer.cs:95`). Un tenant nuevo que lo use conectaría el agente al tenant Makala. | grep | P0 onboarding |
| F5 | `global.connectedAgents` está indexado solo por hostname: `agent-status` lista agentes de **todos** los tenants y dos PCs con el mismo hostname en tenants distintos se pisan. `restart` también es global. | `index.js:69-90`, `config.routes.js:325-345` | P0 aislamiento |
| F6 | `printEvent.emit('new_job')` es global: con N agentes cada trabajo despierta a los N long-polls (N consultas a BD). Con miles de tenants = tormenta de consultas. | `printer.js:278`, `index.js:119-142` | P1 escala |
| F7 | `pingServer` cada **1 s** por agente (POST con lista de impresoras). 1 000 tenants = ~1 000 req/s solo de ping. | `print-agent.js:286` | P1 escala |
| F8 | Trabajos en `processing` si el agente muere se quedan hasta 24 h y luego se borran (nunca se reintentan). `fail` es definitivo. | `printer.js:876-906` | P1 fiabilidad |
| F9 | Reclamo no atómico (`findAll` + `update`) y candado `isFetchingJobs` solo en memoria de 1 proceso (devuelve `[]` a la 2ª petición simultánea). | `printer.js:796-871` | P1 |
| F10 | Endpoint `/config/printers/test` no pasa `TenantId` al encolar (`config.routes.js:142`) → con filtro por tenant el trabajo de prueba no se imprimiría. | `config.routes.js:142` | Bloqueante para el fix |
| F11 | Rutas del agente duplicadas en `index.js` (sin auth, activas) y `config.routes.js` (tras `authMiddleware`, inalcanzables para el agente). Confusión y riesgo de divergencia. | `index.js:73-164` vs `config.routes.js:155-310` | Deuda |
| F12 | Endpoints del agente **sin autenticación**: conocer el subdominio basta para leer/ack trabajos del tenant (tickets con datos de venta) y para inyectar pings falsos. | `index.js:441` | **P0 seguridad → Planes 13.6/13.7** |
| F13 | El agente no valida localmente si puede imprimir (nombre de impresora Windows no existe, ruta USB vacía) antes de lanzar PowerShell; el error llega genérico. | `print-agent.js:163-204` | P2 diagnóstico |
| F14 | `scripts/setup_printer_network.ps1` intenta IP fija en una Xprinter USB; solo sirve en modelos con puerto de red. | script | Info |
| F15 | **El instalador nunca pasa la URL del servidor al agente**: la tarea programada ejecuta solo `"$AgentFile"` (sin argumentos) y `print-agent.js` usa `process.argv[2] \|\| 'https://makala.maksuites.com.pe'`. Todo agente instalado apunta a Makala aunque el `.ps1` se parametrice. | `instalar_servicio_impresion.ps1:222`, `print-agent.js:19` | P0 onboarding → Planes 13.4/13.7 (archivo `print-agent.config.json`) |
| F16 | No hay rate limit ni `app.set('trust proxy')`: `req.ip` detrás de nginx sería la IP del proxy; imposible limitar intentos de token por origen sin configurarlo. | grep `rate-limit`/`trust proxy` en `server/` | P1 seguridad → Plan 13.7 |

## Decisiones de diseño
1. **Dueño explícito**: `usb` y `windows_print` **requieren** agente. `ethernet` puede ser "cualquier PC del local" (misma LAN → misma alcanzabilidad).
2. **Compatibilidad 1 PC/local**: si el tenant tiene exactamente **1 agente activo** y la impresora no especifica agente, se autoasigna (la mayoría de los tenants). Con ≥2 agentes y sin dueño → error claro `AGENT_REQUIRED`, nunca "aleatorio".
3. **Aislamiento por `req.tenant.id`** en ping / pending / ack / status / restart / claim. El `TenantId` sale del subdominio, **nunca del body**.
4. **Claim atómico**: seleccionar candidatos → `UPDATE ... WHERE id IN (...) AND status='pending'` con `claimToken` → leer por `claimToken`. Portable MySQL/SQLite (el harness de tests usa SQLite).
5. **Eventos por tenant** (`new_job:<tenantId>`), no globales.
6. **Reintento acotado**: `processing` > 120 s vuelve a `pending` (máximo 3 reclamos en total) → luego `failed('agent_timeout')`. El lote de reclamo se limita a 5 trabajos para que el último no supere el umbral mientras el agente procesa en serie. Riesgo asumido: duplicado si el agente imprimió y perdió el ack; aceptable vs. perder una comanda.
7. **Sin endpoint `release`**: si el agente no puede imprimir, hace `ack(false, motivo específico)` visible en la UI (menos superficie).
8. **Sin cambios de esquema manuales**: MySQL usa `sync({ alter: { drop: false } })` (ver `sync.js:204-207`), las columnas nuevas se agregan solas.
9. Servidor es **un solo proceso** (`server.listen`, sin cluster): registro de agentes en memoria es válido; multi-instancia → Fase 14.

### Autenticación del agente con token (Planes 13.6 / 13.7 / 13.4 / 13.8)
10. **Token por agente (no por tenant)**: formato `pa_<32 bytes base64url>`. En BD solo se guarda `SHA-256(token)` (`PrintAgentToken.tokenHash`, único) + prefijo visible (`pa_XXXXXXXX`) para mostrar en la UI. El token completo se muestra **una sola vez** al crearlo.
11. **Emisión**: un admin autenticado (`requireRole('admin')`) crea el token desde la UI y descarga el instalador `.ps1` **con el token incrustado** (`POST /config/printers/agent-installer`). El instalador escribe `print-agent.config.json` en `%ProgramData%\RestauranteAgente` con `{ serverUrl, token }` (ACL restringida). Así se resuelve también F15.
12. **Transporte**: solo header `Authorization: Bearer <token>`; **nunca** query string (los proxies registran URLs). El token nunca se registra en logs.
13. **Verificación**: el token debe pertenecer al tenant del subdominio (`req.tenant.id`), si no → 401 (un token de A no sirve en el subdominio de B). Caché en memoria 60 s (hash → registro) para no consultar BD en cada long-poll; la revocación invalida la entrada al instante.
14. **Vinculación a la PC (trust-on-first-use)**: `agentId` del token queda nulo hasta el primer uso y luego se fija al hostname; otro hostname con el mismo token → 401 `agent_mismatch`.
15. **Migración sin romper campo**: modo por tenant en `Setting` clave `agent_auth_mode` = `warn` | `enforce` (default global por env `PRINT_AGENT_AUTH_DEFAULT`, `warn`). En `warn` se aceptan agentes sin token (marcados `authenticated:false` en la UI), pero un token **presentado e inválido/revocado se rechaza siempre**. Cambiar a `enforce` se bloquea si hay agentes activos sin token (salvo `force`). El `.exe` heredado y los agentes 1.3.1 siguen funcionando mientras el tenant esté en `warn`.
16. **Anti fuerza bruta**: limitador en memoria `20 fallos/min` por `tenantId+ip` → 429 con `Retry-After`; requiere `app.set('trust proxy', 1)` verificado contra `nginx/` (F16).
17. En `enforce`, el endpoint público de instalador sin token deja de servirse (403); solo el flujo autenticado entrega instalador con token.
18. **Higiene de Git en ejecución**: el repositorio tiene archivos sin seguimiento (`tests/`, `.gsd/phases/9/VERIFICATION.md`). El ejecutor SIEMPRE debe usar `git add <archivos_del_plan>` explícito y NUNCA `git add -A` ni `git add .`.
19. **URL segura en instaladores**: validar siempre `req.tenant.slug` contra `/^[a-z0-9-]+$/` y construir la URL con `MAIN_DOMAIN` (`docker-compose.yml`), nunca desde `req.headers.host` crudo. Los `catch` del `printerAgentRouter` devuelven mensajes genéricos sin filtrar `err.message`.

## Fuera de alcance (Fase 14 propuesta)
- (Movido a la Fase 13) ~~Token de agente~~. Pendiente en Fase 14: rotación automática de tokens, expiración, y firma HMAC de cada petición (anti-replay).
- Registro/cola en Redis para multi-instancia; SSE/WebSocket en vez de long-poll.
- Rebuild de `MakalaAgentSetup.exe` parametrizado por tenant (Plan 13.3 entrega instalador `.ps1` por tenant mientras tanto).
- UUID persistente de agente (en vez de hostname), auto-actualización del agente, retención/limpieza configurable.
