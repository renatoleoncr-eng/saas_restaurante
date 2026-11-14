---
phase: 8
plan: 01
wave: 1
depends_on: []
files_modified:
  - client/tailwind.config.js
  - client/src/index.css
  - client/src/contexts/ThemeContext.jsx
  - client/DESIGN_SYSTEM.md
autonomous: true
user_setup: []
discovery_level: 1

must_haves:
  truths:
    - "Tailwind v3 está configurado con darkMode: 'class' y tokens semánticos mapeados a variables CSS sin alterar el estilo base de html, body, #root ni .session-modal-*."
    - "ThemeContext inicializa en modo 'light' seguro y soporta color primario por restaurante/tenant validado."
    - "Existe una guía única client/DESIGN_SYSTEM.md con reglas concretas para humanos y agentes de IA."
  artifacts:
    - "client/tailwind.config.js habilita darkMode: 'class' y extiende theme.extend.colors con surface, ink, brand y status."
    - "client/src/index.css define :root y html.dark con variables CSS semánticas manteniendo intacto html, body, #root."
    - "client/src/contexts/ThemeContext.jsx exporta ThemeProvider y useTheme."
    - "client/DESIGN_SYSTEM.md documenta tokens, primitivas, jerarquía z-index, useModalBackHandler y CharInput/CharCount."
---

# Plan 8.1: Tokens Semánticos Aislados, Tailwind Config, ThemeContext y Guía Agent-Ready (Gestión Restaurante)

<objective>
Establecer la base de tokens semánticos, extender `client/tailwind.config.js` con `darkMode: 'class'` y colores semánticos, crear `ThemeContext.jsx` y documentar `client/DESIGN_SYSTEM.md`, garantizando **cero regresiones** en las pantallas actuales de salón, caja, cocina y carta virtual.

Purpose: Unificar tokens de diseño y estados operativos de restaurante sin alterar colores heredados de `html, body, #root` que afectarían vistas aún no migradas.
Output: `client/tailwind.config.js`, `client/src/index.css`, `client/src/contexts/ThemeContext.jsx` y `client/DESIGN_SYSTEM.md`.
</objective>

<context>
Load for context:
- client/package.json
- client/tailwind.config.js
- client/src/index.css
- client/src/contexts/RestaurantContext.jsx
- client/src/components/common/CharInput.jsx
- client/src/components/common/CharCount.jsx
</context>

<tasks>

<task type="auto" effort="medium">
  <name>Extender tailwind.config.js y definir variables semánticas aisladas en index.css</name>
  <files>client/tailwind.config.js, client/src/index.css</files>
  <action>
    1. En `client/tailwind.config.js`: agregar `darkMode: 'class'` y extender `theme.extend.colors` con tokens apuntando a variables CSS (`surface: { app: 'var(--surface-app)', card: 'var(--surface-card)', elevated: 'var(--surface-elevated)', muted: 'var(--surface-muted)' }`, `ink: { primary: 'var(--text-primary)', secondary: 'var(--text-secondary)', muted: 'var(--text-muted)' }`, `brand: { DEFAULT: 'var(--brand-primary)', hover: 'var(--brand-primary-hover)', soft: 'var(--brand-soft)' }`).
    2. En `client/src/index.css`: definir `:root` y `html.dark` con las variables CSS de superficie, texto, bordes, marca (`#2563eb`) y estados operativos (`--status-free-*`, `--status-occupied-*`, `--status-preparing-*`, `--status-ready-*`, `--status-alert-*`).
    3. Mantener **exactamente igual** el bloque `html, body, #root { background-color: #f3f4f6; ... }` y el bloque `@media (max-height: 600px) { .session-modal-* }` para no alterar ninguna vista existente (`WaiterMap`, `TableControl`, `CashRegisterView`, `PublicReceipt`).
    AVOID: usar `@custom-variant` de Tailwind v4 o cambiar `background-color` / `color` en `html, body, #root`, porque el proyecto usa Tailwind v3.3.3 y las vistas actuales dependen del fondo `#f3f4f6` y texto oscuro heredado.
  </action>
  <verify>cd client && npm run build</verify>
  <done>`npm run build` compila sin errores y `index.css` conserva intactos `html, body, #root` y `.session-modal-*`.</done>
</task>

<task type="auto" effort="low">
  <name>Crear ThemeContext seguro con fallback y acento por restaurante</name>
  <files>client/src/contexts/ThemeContext.jsx</files>
  <action>
    Crear `ThemeProvider` y `useTheme()` en `client/src/contexts/ThemeContext.jsx`:
    1. Inicializar `theme` en `'light'` por defecto.
    2. Consumir `useRestaurant()` de `./RestaurantContext` de forma segura (manejando el caso en que `useRestaurant()` sea `undefined` o `tenantInfo` sea `null`). Si `tenantInfo?.primaryColor` o `config?.primaryColor` es un color hexadecimal válido `/^#[0-9a-fA-F]{6}$/`, aplicar `--brand-primary` en `document.documentElement.style`.
    3. Retornar fallback seguro `{ theme: 'light', setTheme: () => {}, toggleTheme: () => {} }` si `useTheme()` se invoca fuera de `ThemeProvider`.
    AVOID: activar `html.dark` automáticamente por `prefers-color-scheme`, para no alterar componentes en terminales con SO en modo oscuro.
  </action>
  <verify>node -e "const fs=require('fs'); const c=fs.readFileSync('client/src/contexts/ThemeContext.jsx','utf8'); if(!c.includes('ThemeProvider')||!c.includes('useTheme')) process.exit(1);"</verify>
  <done>`ThemeContext.jsx` exporta `ThemeProvider` y `useTheme` con validación hex y fallback seguro.</done>
</task>

<task type="auto" effort="low">
  <name>Crear guía DESIGN_SYSTEM.md Agent-Ready para Gestión Restaurante</name>
  <files>client/DESIGN_SYSTEM.md</files>
  <action>
    Crear `client/DESIGN_SYSTEM.md` (máximo 180 líneas) documentando:
    1. Tokens semánticos (`surface-*`, `ink-*`, `brand`) y estados operativos de mesas, comandas y pagos.
    2. Uso obligatorio de `utils/cn.js` y primitivas `ui/Button`, `ui/StatusBadge`, `ui/ModalShell`.
    3. Reglas críticas de modales y apilamiento (`z-index`):
       - Sidebar/Header (`z-30` / `z-40`), Modales de primer nivel (`z-50`), Modales anidados / `ModalShell` (`z-[100]`), `QrPreviewModal` (`z-[300]`).
       - `ModalShell` integra `useModalBackHandler(isOpen, onClose)` y una pila de modales abiertos (`activeModalIds`) para que `Escape` solo cierre el modal superior.
    4. Regla obligatoria para formularios: todo `<input>` / `<textarea>` debe definir `maxLength={N}` y mostrar `CharCount` (o usar `CharInput` / `CharTextarea`), más `.trim().slice(0, MAX)` en backend.
    AVOID: referenciar `useVisualViewport` o `react-hot-toast` que no forman parte de `Gestion Restaurante`.
  </action>
  <verify>node -e "const fs=require('fs'); const c=fs.readFileSync('client/DESIGN_SYSTEM.md','utf8'); if(!c.includes('useModalBackHandler')||!c.includes('CharCount')||!c.includes('z-[100]')) process.exit(1);"</verify>
  <done>`client/DESIGN_SYSTEM.md` existe y documenta tokens, jerarquía `z-index`, `useModalBackHandler` y `CharCount`.</done>
</task>

</tasks>

<verification>
After all tasks, verify:
- [ ] `cd client && npm run build` termina con exit code 0.
- [ ] `html, body, #root` y `@media (max-height: 600px)` en `client/src/index.css` permanecen intactos.
- [ ] `client/tailwind.config.js`, `client/src/contexts/ThemeContext.jsx` y `client/DESIGN_SYSTEM.md` están listos.
</verification>

<success_criteria>
- [ ] All tasks verified
- [ ] Must-haves confirmed
</success_criteria>
