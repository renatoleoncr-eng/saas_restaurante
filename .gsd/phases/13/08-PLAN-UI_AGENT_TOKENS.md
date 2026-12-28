---
phase: 13
plan: 8
wave: 1
depends_on: []
files_modified:
  - client/src/utils/agentTokenUtils.js
  - client/src/utils/agentTokenUtils.test.js
  - client/src/components/AgentTokensPanel.jsx
autonomous: true

must_haves:
  truths:
    - "El admin crea un token, lo ve UNA sola vez en un modal con botón copiar, y no puede recuperarlo después"
    - "El admin descarga el instalador ya configurado (serverUrl + token) con un clic"
    - "El admin ve por token: etiqueta, prefijo, PC vinculada, último contacto y estado (activo/inactivo/revocado/sin usar)"
    - "No se puede activar 'Exigir token' mientras haya agentes activos sin token, salvo confirmación explícita"
    - "Todo usa primitivas Button/ModalShell/StatusBadge y tokens semánticos (sin colores hardcodeados nuevos)"
  artifacts:
    - "client/src/components/AgentTokensPanel.jsx autocontenido (props: ninguna; usa axios)"
---

# Plan 13.8: Panel de tokens de agente (UI autocontenida)

<objective>
Crear un componente autocontenido para administrar tokens, descargar el instalador y conmutar el modo de autenticación. Se monta en el modal de configuración en el Plan 13.5 (evita tocar `BillingConfigModal.jsx` en la misma ola).

Purpose: dar al administrador de cada restaurante control propio sin intervención del soporte.
Output: utilidades puras con tests + `AgentTokensPanel.jsx`.
</objective>

<context>
Load for context:
- .gsd/phases/13/RESEARCH.md (decisiones 10-17)
- client/DESIGN_SYSTEM.md
- Ubicar primitivas con `Select-String -Path client\src -Pattern "export (default )?(function|const) (Button|ModalShell|StatusBadge|CharCount)"` antes de importar
- client/src/utils/errorUtils.test.js (patrón de tests)
- Contrato de la API del Plan 13.7
</context>

<tasks>

<task type="auto">
  <name>Utilidades puras + tests</name>
  <files>client/src/utils/agentTokenUtils.js, client/src/utils/agentTokenUtils.test.js</files>
  <action>
    ESM sin React:
    - `classifyToken(token, now)` → `'revoked' | 'unused' | 'active' | 'inactive'` (`active` = `lastSeenAt` ≤ 60 s; `unused` = sin `lastSeenAt`).
    - `formatLastSeen(lastSeenAt, now)` → "hace 5 s / 3 min / 2 h / nunca" (español).
    - `canEnforce(agents)` → `{ allowed, blockingAgents }` (`blockingAgents` = agentes activos con `authenticated === false`).
    - `maskToken(prefix)` → `pa_XXXXXXXX••••••••`.
    Tests (≥10) con reloj inyectado.
  </action>
  <verify>node --test "c:\Antigravity\Gestion Restaurante\client\src\utils\agentTokenUtils.test.js"</verify>
  <done>Tests en verde (exit code 0).</done>
</task>

<task type="auto">
  <name>AgentTokensPanel.jsx</name>
  <files>client/src/components/AgentTokensPanel.jsx</files>
  <action>
    Componente funcional con:
    - Lista de tokens (`GET /api/config/printers/agent-tokens`, refresco cada 15 s mientras esté montado, con limpieza del intervalo al desmontar) usando `StatusBadge` para el estado y `formatLastSeen`.
    - "Nuevo agente": campo etiqueta con `maxLength={60}` y contador `<CharCount>` (ámbar al 80-90 %, rojo al límite); si soporta Enter en `onKeyDown`, incluir guarda React 18 IME-safe: `if (e.isComposing || e.nativeEvent?.isComposing || e.keyCode === 229) return;`. Al enviar → `POST agent-installer` con `responseType:'blob'` y descarga el `.ps1`; mostrar en `ModalShell` el aviso "Este instalador contiene el token. Guárdalo en un lugar seguro; no se podrá volver a ver" (si se prefiere solo token: `POST agent-tokens` + modal con botón Copiar y confirmación obligatoria "Ya lo copié" antes de cerrar).
    - "Revocar" con confirmación en `ModalShell` → `DELETE agent-tokens/:id`.
    - Interruptor "Exigir token a todos los agentes": `GET/PUT agent-auth-mode`; si `canEnforce(...)` no permite, mostrar los PCs bloqueantes y pedir confirmación `force` explícita.
    - Botones con `Button` (`type="button"`, `loading`), objetivos táctiles ≥ 44 px en móvil; sin `fixed inset-0` manual ni colores hardcodeados nuevos; manejo de errores con mensajes en español (401/403/409/429).
    AVOID: guardar el token en `localStorage`/estado global o mostrarlo en la lista; solo vive en el estado del modal y se descarta al cerrar.
  </action>
  <verify>cd "c:\Antigravity\Gestion Restaurante\client" ; npm run build; if ($LASTEXITCODE -ne 0) { exit 1 }; if (Select-String -Path "c:\Antigravity\Gestion Restaurante\client\src\components\AgentTokensPanel.jsx" -Pattern "localStorage|fixed inset-0") { exit 1 }</verify>
  <done>Build de Vite exitoso; el componente no referencia `localStorage` ni muestra `token` fuera del modal de creación.</done>
</task>

</tasks>

<verification>
- [ ] `node --test client/src/utils/agentTokenUtils.test.js`
- [ ] `npm run build` del cliente
- [ ] `Select-String AgentTokensPanel.jsx -Pattern "localStorage|fixed inset-0"` → 0 coincidencias
</verification>

<success_criteria>
- [ ] Un admin puede emitir, descargar y revocar sin ayuda técnica
</success_criteria>
