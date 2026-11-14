# Sistema de Diseño — Gestión Restaurante (Makala)

> Guía unificada de tokens, componentes y patrones para desarrolladores y agentes de IA.

---

## 1. Tokens Semánticos y Clases Tailwind

No usar colores hexadecimales directos en componentes nuevos. Utilizar los tokens semánticos definidos en `tailwind.config.js`:

| Token Tailwind | Variable CSS | Modo Claro | Modo Oscuro | Uso |
|----------------|--------------|------------|-------------|-----|
| `bg-surface-app` | `--surface-app` | `#f3f4f6` | `#0f172a` | Fondo de la aplicación |
| `bg-surface-card`| `--surface-card`| `#ffffff` | `#1e293b` | Tarjetas de mesas, modales y pedidos |
| `bg-surface-elevated`| `--surface-elevated`| `#ffffff` | `#334155` | Menús flotantes, dropdowns |
| `text-ink-primary` | `--text-primary` | `#111827` | `#f8fafc` | Texto principal de alto contraste |
| `text-ink-secondary` | `--text-secondary`| `#4b5563` | `#cbd5e1` | Subtítulos y descripciones |
| `text-ink-muted` | `--text-muted` | `#9ca3af` | `#64748b` | Ayudas y placeholders |
| `bg-brand` | `--brand-primary` | `#2563eb` | `#3b82f6` | Acciones principales |
| `border-subtle` | `--border-subtle` | `#e5e7eb` | `#334155` | Divisores de cuenta y lista de platos |

---

## 2. Estados Operativos de Restaurante (`StatusBadge`)

Mapeo de estados de salón, cocina y caja:

- **Libre / Disponible (`free` / `available`):** Verde (`bg-emerald-50 text-emerald-700`)
- **Ocupada / Abierta (`occupied` / `open`):** Azul (`bg-blue-50 text-blue-700`)
- **En Preparación / Pendiente (`preparing` / `pending`):** Ámbar (`bg-amber-50 text-amber-700`)
- **Listo / Pagado (`ready` / `paid`):** Esmeralda (`bg-teal-50 text-teal-700`)
- **Anulado / Deuda / Alerta (`cancelled` / `debt` / `alert`):** Rojo (`bg-red-50 text-red-700`)
- **Cerrado / Inactivo (`closed` / `neutral`):** Gris (`bg-gray-100 text-gray-700`)

Uso:
```jsx
import StatusBadge from './components/ui/StatusBadge';
<StatusBadge status="occupied" />
```

---

## 3. Primitivas UI y Helper `cn()`

1. **Helper `cn`:** Toda concatenación de clases Tailwind debe usar `import cn from '@/utils/cn'` (combina `clsx` y `tailwind-merge` sin colisiones).
2. **`ui/Button`:**
   - Alturas mínimas táctiles para mozos y caja: `sm` (≥ 36px), `md` (≥ 40px), `lg` (≥ 46px).
   - Bloqueo de doble clic automático: prop `loading` con spinner `Loader2` y `aria-busy`.
   - `type="button"` por defecto para evitar submits accidentales.
3. **Todo componente base debe cubrir:** `default`, `hover`, `focus-visible`, `disabled`, `loading`, `error`.

---

## 4. Modales Táctiles, Botón Atrás y Pila (`ModalShell`)

1. **Integración obligatoria con `useModalBackHandler`:**
   - En móviles de mozos, presionar el botón "Atrás" de Android o gesto deslizar debe cerrar el modal activo sin salirse de la aplicación.
   - `ModalShell` integra `useModalBackHandler(isOpen, onClose)` automáticamente.
2. **Pila de modales (`activeModalIds`):**
   - Si un modal se abre sobre otro (ej. `PasswordChangeModal` sobre `UserManagementModal`), presionar `Escape` solo cierra el modal superior.
3. **Jerarquía estricta de `z-index`:**
   - Sidebar móvil y Header: `z-30` / `z-40`
   - Modales principales de pantalla completa: `z-50`
   - Modales estándar y anidados (`ModalShell`): `z-[100]`
   - Overlays superiores como maximizador de QR (`QrPreviewModal`): `z-[300]`

---

## 5. Regla Obligatoria de Formularios (`CharCount`)

- Todo campo de texto (`<input>`, `<textarea>`) debe definir `maxLength={N}` y mostrar el componente `<CharCount value={val} max={N} />` o utilizar los componentes wrapper `CharInput` / `CharTextarea`.
- **Backend:** Blindaje defensivo con `(campo || '').trim().slice(0, MAX)`.
