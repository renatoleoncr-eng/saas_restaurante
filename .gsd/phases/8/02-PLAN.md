---
phase: 8
plan: 02
wave: 2
depends_on: ["08-01"]
files_modified:
  - client/src/utils/cn.js
  - client/src/components/ui/Button.jsx
  - client/src/components/ui/StatusBadge.jsx
  - client/src/components/ui/ModalShell.jsx
autonomous: true
user_setup: []
discovery_level: 0

must_haves:
  truths:
    - "cn() combina clsx y tailwind-merge sin conflictos de clases."
    - "Button estandariza variantes, tamaños táctiles para mozos/caja, estado loading con aria-busy y type='button' por defecto."
    - "StatusBadge unifica los estados de mesas, comandas y pagos en un mapa declarativo en español."
    - "ModalShell integra useModalBackHandler, pila de modales para Escape, z-[100] por defecto para soportar modales anidados y createPortal."
  artifacts:
    - "client/src/utils/cn.js exporta cn(...inputs)."
    - "client/src/components/ui/Button.jsx existe y soporta variant, size, loading, disabled."
    - "client/src/components/ui/StatusBadge.jsx existe con mapeo de estados de restaurante."
    - "client/src/components/ui/ModalShell.jsx existe con useModalBackHandler, activeModalIds y z-[100]."
---

# Plan 8.2: Utilidad `cn` y Primitivas UI Blindadas (Gestión Restaurante)

<objective>
Crear el helper `cn.js` (usando `clsx` y `tailwind-merge` ya instalados) y las 3 primitivas UI base (`Button`, `StatusBadge` y `ModalShell`) en `client/src/components/ui/`, blindando el soporte de modales anidados (`z-[100]`, `useModalBackHandler` y pila de `Escape`).

Purpose: Eliminar duplicación en modales y botones de salón/caja asegurando compatibilidad total con modales padres como `UserManagementModal` (`z-50`) y overlays superiores como `QrPreviewModal` (`z-[300]`).
Output: `cn.js`, `Button.jsx`, `StatusBadge.jsx` y `ModalShell.jsx`.
</objective>

<context>
Load for context:
- client/package.json
- client/src/hooks/useModalBackHandler.js
- client/src/components/UserManagementModal.jsx
- client/src/components/common/QrPreviewModal.jsx
- client/DESIGN_SYSTEM.md
</context>

<tasks>

<task type="auto" effort="low">
  <name>Crear helper cn.js y componente Button táctil con prevención de doble clic</name>
  <files>client/src/utils/cn.js, client/src/components/ui/Button.jsx</files>
  <action>
    1. Crear `client/src/utils/cn.js` exportando `export function cn(...inputs) { return twMerge(clsx(inputs)); }` y `export default cn;`.
    2. Crear `client/src/components/ui/Button.jsx` con props `variant` (`'primary' | 'secondary' | 'danger' | 'success' | 'ghost' | 'outline'`), `size` (`'sm' | 'md' | 'lg'`), `loading` (`boolean`), `disabled` (`boolean`), `type` (default `'button'`), `icon`, `className`, `children`, `...rest`.
    3. Garantizar área táctil mínima (`min-h-[36px]` en `sm`, `min-h-[40px]` en `md`, `min-h-[46px]` en `lg`), `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`, y bloqueo de clics + spinner `<Loader2 className="w-4 h-4 animate-spin shrink-0" />` cuando `loading` es `true` (`disabled={disabled || loading}`, `aria-busy={loading || undefined}`).
    AVOID: poner `type="submit"` por defecto para no causar envíos accidentales de formularios al pulsar botones secundarios.
  </action>
  <verify>node -e "const fs=require('fs'); const b=fs.readFileSync('client/src/components/ui/Button.jsx','utf8'); if(!b.includes('aria-busy')||!b.includes(\"type = 'button'\")) process.exit(1);"</verify>
  <done>`cn.js` y `Button.jsx` existen con variantes, tamaños táctiles y prevención de doble clic.</done>
</task>

<task type="auto" effort="low">
  <name>Crear StatusBadge para estados de mesas, cocina y pagos</name>
  <files>client/src/components/ui/StatusBadge.jsx</files>
  <action>
    Crear `client/src/components/ui/StatusBadge.jsx` usando un diccionario estático `STATUS_MAP` en español:
    - `free` / `available` -> `Libre` (verde)
    - `occupied` / `open` -> `Ocupada` (azul)
    - `pending` / `preparing` -> `En Preparación` (ámbar)
    - `ready` / `paid` -> `Listo` / `Pagado` (esmeralda)
    - `cancelled` / `debt` / `alert` -> `Anulado` / `Deuda` (rojo)
    - `closed` / `neutral` -> `Cerrado` (gris)
    Soportar props `status`, `label` (override opcional), `dot` (`boolean`), `size` (`'sm' | 'md'`) y `className` vía `cn()`.
    AVOID: mostrar claves en inglés si se recibe un `status` no registrado; usar fallback neutro limpio.
  </action>
  <verify>node -e "const fs=require('fs'); const c=fs.readFileSync('client/src/components/ui/StatusBadge.jsx','utf8'); if(!c.includes('STATUS_MAP')) process.exit(1);"</verify>
  <done>`StatusBadge.jsx` cubre los estados operativos del restaurante con etiquetas en español.</done>
</task>

<task type="auto" effort="high">
  <name>Crear ModalShell con useModalBackHandler, pila de Escape y z-[100]</name>
  <files>client/src/components/ui/ModalShell.jsx</files>
  <action>
    Crear `client/src/components/ui/ModalShell.jsx` integrando:
    1. `useModalBackHandler(Boolean(isOpen), onClose)` (`../../hooks/useModalBackHandler`) para que el botón Atrás en móviles cierre el modal activo y sincronice `window.history` correctamente al cerrar con `X` o guardar.
    2. Si `!isOpen`, retornar `null` después de `useModalBackHandler`.
    3. **Pila de modales (`activeModalIds`) para `Escape`:** Al estar abierto (`isOpen === true`), registrar un `modalId` único en `activeModalIds`. En el listener `keydown` (`{ capture: true }`), si `e.key === 'Escape'` y `activeModalIds[activeModalIds.length - 1] === modalId`, ejecutar `e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); onClose();`. Así, si `PasswordChangeModal` está abierto sobre `UserManagementModal`, pulsar `Escape` solo cierra `PasswordChangeModal`.
    4. **Portal y `z-index`:** Renderizar vía `createPortal(..., document.body)` con `zIndexClass = 'z-[100]'` por defecto (encima de modales `z-50` como `UserManagementModal` y debajo de `QrPreviewModal` `z-[300]`).
    5. Soportar `title`, `icon`, `headerVariant` (`'default' | 'brand'` para cabeceras azules como la de `PasswordChangeModal`), `size` (`'sm' | 'md' | 'lg' | 'xl'`), `closeOnBackdrop` (default `true`), `footer` opcional y atributos `role="dialog"` + `aria-modal="true"`.
    AVOID: usar `z-50` por defecto en `ModalShell`, porque `PasswordChangeModal` se abre anidado dentro de `UserManagementModal` (que ya usa `z-50`).
  </action>
  <verify>cd client && npm run build</verify>
  <done>`ModalShell.jsx` compila en Vite, usa `z-[100]`, integra `useModalBackHandler` y maneja pila de `Escape`.</done>
</task>

</tasks>

<verification>
After all tasks, verify:
- [ ] `cd client && npm run build` pasa sin errores.
- [ ] `cn.js`, `Button.jsx`, `StatusBadge.jsx` y `ModalShell.jsx` existen y exportan correctamente.
</verification>

<success_criteria>
- [ ] All tasks verified
- [ ] Must-haves confirmed
</success_criteria>
