---
phase: 14
plan: 3
wave: 1
depends_on: []
files_modified:
  - client/src/components/AgentTokensPanel.jsx
autonomous: true

must_haves:
  truths:
    - "La vista principal muestra un flujo guiado de 2 pasos: (1) Descargar instalador (.exe) y (2) Ingresar código de 6 caracteres"
    - "Al generar un código, la UI muestra el código grande (ABC-234) con cuenta regresiva y detecta automáticamente cuando la PC se conecta"
    - "Las opciones técnicas (Solo token, Descargar .ps1) quedan ocultas bajo un desplegable 'Opciones avanzadas'"
    - "Sin jerga técnica ('warn', 'enforce', 'Bearer') visible en la vista principal"
  artifacts:
    - "client/src/components/AgentTokensPanel.jsx simplificado con flujo de emparejamiento guiado"
---

# Plan 14.3: UI guiada de 2 pasos en AgentTokensPanel

<objective>
Transformar la sección de seguridad de agentes en un asistente simple de 2 pasos entendible por cualquier dueño de restaurante o cajero.

Purpose: Reducir la carga cognitiva a 2 acciones (descargar `.exe` + escribir 6 caracteres).
Output: `AgentTokensPanel.jsx` actualizado + build de Vite verificado.
</objective>

<context>
Load for context:
- .gsd/phases/14/RESEARCH.md
- client/src/components/AgentTokensPanel.jsx (actual)
- Endpoints del Plan 14.1 (`POST /api/config/printers/pairing-code`)
</context>

<tasks>

<task type="auto">
  <name>Flujo guiado de 2 pasos + detección en vivo de conexión</name>
  <files>client/src/components/AgentTokensPanel.jsx</files>
  <action>
    1. Reemplazar el formulario principal de 2 botones técnicos por un único flujo amigable:
       - Botón primario **"Conectar nueva computadora"** (etiqueta opcional con default `"PC Caja"`, `maxLength={60}` + `<CharCount>` + guarda IME).
       - Al hacer clic: llama `POST /api/config/printers/pairing-code` y abre `ModalShell` con:
         - **Paso 1:** Botón **"Descargar Instalador (Windows)"** (`/api/agent/setup-exe`).
         - **Paso 2:** Código grande y legible (ej. `ABC-234`) con botón copiar y cuenta regresiva de 10 min.
         - Indicador en vivo *"Esperando que la computadora se conecte..."* (hace polling cada 3 s a `GET /api/config/printers/agent-tokens` mientras el modal está abierto; guarda el `Set` de IDs existentes antes de abrir el modal y solo marca **"¡Computadora conectada correctamente!"** cuando aparece un token con un ID **nuevo** y `agentId` poblado — evita falsos positivos si el restaurante ya tenía otra PC conectada, W3).
    2. Reemplazar textos técnicos en la vista principal:
       - *"Modo transición (warn)"* → **"Protección básica"**
       - *"Token obligatorio"* → **"Protección completa activa"**
       - *"Exigir token"* → **"Activar protección completa"**
    3. Mover *"Descargar script (.ps1)"* y *"Crear solo token"* dentro de un `<details>` colapsado **"Opciones avanzadas (soporte técnico)"**.
    AVOID: usar `localStorage` o `fixed inset-0`; mantener primitivas `Button`, `ModalShell`, `StatusBadge`, `CharCount`.
  </action>
  <verify>cd "c:\Antigravity\Gestion Restaurante\client" ; npm run build; if ($LASTEXITCODE -ne 0) { exit 1 }; if (Select-String -Path "c:\Antigravity\Gestion Restaurante\client\src\components\AgentTokensPanel.jsx" -Pattern "localStorage|fixed inset-0") { exit 1 }</verify>
  <done>Build de Vite exitoso; flujo principal reducido a 2 pasos sin jerga técnica.</done>
</task>

</tasks>

<verification>
- [ ] `cd client ; npm run build` en verde
- [ ] Sin `localStorage` ni `fixed inset-0`
</verification>

<success_criteria>
- [ ] Un usuario no técnico conecta una nueva PC en 2 pasos sin ver PowerShell ni tokens largos
</success_criteria>
