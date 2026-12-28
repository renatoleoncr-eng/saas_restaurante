---
phase: 13
plan: 5
wave: 5
depends_on: ["13.8", "13.9"]
files_modified:
  - client/src/utils/printerConfigUtils.js
  - client/src/utils/printerConfigUtils.test.js
  - client/src/components/BillingConfigModal.jsx
autonomous: false

must_haves:
  truths:
    - "Una impresora usb o de cola Windows no se puede guardar sin PC asignada cuando el local tiene 2+ agentes"
    - "Con 1 solo agente activo, la PC se asigna automáticamente"
    - "No existe la opción 'Aleatorio (Cualquier PC)' para usb/windows_print; en ethernet se llama 'Cualquier PC del local'"
    - "El usuario ve el último error de cada impresora (p. ej. 'printer_not_found_on_agent')"
    - "Sin colores/modales hardcodeados nuevos: se usan primitivas y tokens existentes"
    - "AgentTokensPanel (Plan 13.8) está montado en la pestaña de impresoras y los agentes sin token se marcan con una advertencia"
  artifacts:
    - "client/src/utils/printerConfigUtils.js exporta validatePrinterConfig, autoAssignAgent"
---

# Plan 13.5: UI de asignación de PC por impresora

<objective>
Impedir en la UI la configuración que causó el problema (impresora física sin dueño) y mostrar diagnóstico.

Purpose: Hallazgo F3 (lado cliente) + visibilidad de F13.
Output: utilidades puras con tests + `BillingConfigModal` ajustado + checkpoint humano con impresoras reales.
</objective>

<context>
Load for context:
- .gsd/phases/13/RESEARCH.md
- client/src/components/BillingConfigModal.jsx líneas 60-150 (estado `printers`, `checkAgentStatus`) y 1776-1960 (tarjetas de impresora) — leer solo esos rangos
- client/src/utils/errorUtils.test.js (patrón de tests `node:test` del cliente, `"type":"module"`)
- client/DESIGN_SYSTEM.md (tokens y primitivas)
</context>

<tasks>

<task type="auto">
  <name>Validación pura de configuración + tests</name>
  <files>client/src/utils/printerConfigUtils.js, client/src/utils/printerConfigUtils.test.js</files>
  <action>
    ESM puro, sin React:
    - `autoAssignAgent(printers, activeAgentIds)`: si `activeAgentIds.length===1`, rellena `agentId` en cada impresora `usb`/`windows_print` sin dueño (no pisa un `agentId` ya elegido).
    - `validatePrinterConfig(printers, activeAgentIds)` → `{ valid, errors: { caja?:string, cocina?:string, barra?:string } }`. Reglas: usb/windows_print requieren `agentId` si hay ≥2 agentes (mensaje: "Elige la computadora a la que está conectada esta impresora"); usb requiere `path`; windows_print requiere `printerName`; ethernet requiere IPv4 con puerto opcional (`192.168.1.50` o `192.168.1.50:9100`); `agentId` elegido que no esté activo se acepta (agente apagado temporalmente) pero devuelve `warnings`.
    Tests (≥10) incluyendo 0/1/2 agentes y IP inválida.
  </action>
  <verify>node --test "c:\Antigravity\Gestion Restaurante\client\src\utils\printerConfigUtils.test.js"</verify>
  <done>Tests en verde (exit code 0).</done>
</task>

<task type="auto">
  <name>Integrar en BillingConfigModal (selector, errores, cola)</name>
  <files>client/src/components/BillingConfigModal.jsx</files>
  <action>
    - Para `windows_print`, el desplegable combinado "[HOST] Nombre" (ver `checkAgentStatus`, línea ~138) debe fijar **ambos** campos a la vez: `agentId = HOST` y `printerName = Nombre` (sin prefijo); el selector de PC queda derivado/solo lectura en ese tipo para no tener dos fuentes de verdad.
    - Mostrar el selector "Computadora" para `usb` **y** `windows_print` (hoy se oculta en `windows_print`, línea ~1891) con asterisco de obligatorio; para `ethernet` opción por defecto "Cualquier PC del local". Eliminar el texto "Aleatorio (Cualquier PC)".
    - Antes de `POST /api/config/printers`: ejecutar `autoAssignAgent` y `validatePrinterConfig`; si hay errores, mostrarlos bajo cada tarjeta y no guardar. Reutilizar `activeAgents` ya calculado.
    - Al abrir la pestaña y tras "Probar": `GET /api/config/printers/queue`; mostrar bajo cada tarjeta el último `failed` de esa `printerKey` con el `errorMessage` traducido: `AGENT_REQUIRED`, `agent_timeout` ("La PC no respondió"), `printer_not_found_on_agent:*` ("La impresora no existe en esa PC"), `usb_path_empty`, `invalid_ip:*`.
    - Si el "Probar" devuelve 409 `AGENT_REQUIRED`, resaltar el selector.
    - Montar `<AgentTokensPanel />` (Plan 13.8) en la misma pestaña, debajo de las tarjetas de impresora (una sola línea de import + una de uso). En el selector "Computadora" mostrar un indicador de advertencia junto a los agentes con `authenticated === false` (dato de `agent-status`).
    - Cumplir reglas del proyecto: `maxLength` y contador en inputs de texto nuevos (ninguno previsto), `type="button"` en botones nuevos, sin colores hardcodeados nuevos fuera de lo existente en la tarjeta.
    AVOID: refactorizar el modal completo (2 068 líneas) en este plan; cambios quirúrgicos solo en el bloque de impresoras para no regresionar facturación SUNAT.
  </action>
  <verify>cd "c:\Antigravity\Gestion Restaurante\client" ; npm run build</verify>
  <done>Build de Vite exitoso; el bloque de impresoras muestra selector obligatorio y mensajes de error.</done>
</task>

<task type="checkpoint:human-verify">
  <name>Prueba con impresoras reales (matriz)</name>
  <files>(ninguno)</files>
  <action>
    Tras desplegar con la skill `deploy-restaurante` (recordar `docker image prune -f` en la VPS) y reinstalar el agente 1.4.0 en la PC del local, el usuario ejecuta la matriz:
    1. Ethernet (IP fija) → "Probar" imprime.
    2. USB asignada a PC-A → imprime desde PC-A.
    3. (Si hay 2ª PC) USB asignada a PC-A con agente corriendo también en PC-B → solo PC-A imprime; PC-B no recibe nada.
    4. Apagar el agente 30 s, imprimir, encender → el trabajo sale al reconectar (o `agent_timeout` visible en la UI).
    5. Desde otro subdominio de prueba, confirmar que `agent-status` no muestra la PC del restaurante anterior.
    6. Token: crear "PC Caja" → descargar instalador → instalar → el agente aparece "autenticado" y vinculado a su hostname.
    7. Revocar ese token → en ≤ 1 minuto el agente deja de recibir trabajos y la UI muestra el motivo; reinstalar con un token nuevo restablece la impresión.
    8. Con el agente heredado 1.3.1 (sin token) en modo `warn` sigue imprimiendo; al intentar "Exigir token" la UI lo bloquea y lista la PC; tras actualizar a 1.4.0 con token, se puede activar `enforce` y un `curl` a `/api/config/printers/pending` sin cabecera devuelve 401.
  </action>
  <verify>El usuario confirma cada ítem de la matriz.</verify>
  <done>Ítems 1, 2, 4, 5, 6, 7 y 8 confirmados (3 si hay segunda PC).</done>
</task>

</tasks>

<verification>
- [ ] `node --test client/src/utils/printerConfigUtils.test.js`
- [ ] `npm run build` del cliente
- [ ] Matriz con impresoras reales confirmada por el usuario
</verification>

<success_criteria>
- [ ] Imposible guardar una impresora física sin dueño en locales con 2+ PCs
- [ ] Errores de impresión visibles sin abrir logs de la PC
</success_criteria>
