---
phase: 8
plan: 03
wave: 3
depends_on: ["08-01", "08-02"]
files_modified:
  - client/src/App.jsx
  - client/src/components/PasswordChangeModal.jsx
autonomous: false
user_setup: []
discovery_level: 0

must_haves:
  truths:
    - "App.jsx envuelve la aplicación con ThemeProvider dentro de RestaurantProvider sin alterar rutas ni subdominios."
    - "PasswordChangeModal.jsx utiliza ModalShell y Button, define estado submitting explícito para bloquear doble envío e incluye CharCount en todos sus campos."
    - "PasswordChangeModal.jsx funciona tanto desde el menú de usuario en Dashboard como anidado dentro de UserManagementModal."
  artifacts:
    - "client/src/App.jsx incluye ThemeProvider dentro de RestaurantProvider."
    - "client/src/components/PasswordChangeModal.jsx usa ModalShell, Button, estado submitting y CharCount en los 4 inputs."
---

# Plan 8.3: Integración de ThemeProvider y Migración Piloto de PasswordChangeModal (Gestión Restaurante)

<objective>
Conectar `ThemeProvider` dentro de `RestaurantProvider` en `App.jsx` y migrar `PasswordChangeModal.jsx` a `ModalShell` + `Button` + `CharCount` con estado `submitting` anti doble-clic, validando tanto su uso directo desde `Dashboard` como anidado dentro de `UserManagementModal`.

Purpose: Comprobar en producción las nuevas primitivas UI en un flujo real (simple y anidado) con cero riesgo sobre la operación de mesas, comandas y caja.
Output: `App.jsx` y `PasswordChangeModal.jsx` actualizados y verificados con `vite build`.
</objective>

<context>
Load for context:
- client/src/App.jsx
- client/src/components/PasswordChangeModal.jsx
- client/src/components/UserManagementModal.jsx
- client/src/components/ui/ModalShell.jsx
- client/src/components/ui/Button.jsx
- client/src/components/common/CharCount.jsx
</context>

<tasks>

<task type="auto" effort="low">
  <name>Conectar ThemeProvider dentro de RestaurantProvider en App.jsx</name>
  <files>client/src/App.jsx</files>
  <action>
    En `client/src/App.jsx`: importar `ThemeProvider` de `./contexts/ThemeContext` y envolver `<AppRoutes />` dentro de `<RestaurantProvider><ThemeProvider><AppRoutes /></ThemeProvider></RestaurantProvider>`.
    AVOID: alterar la lógica de `PrivateRoute`, `SuperAdminRoute`, subdominio `admin` o `isLanding`, ni agregar un toggle de modo oscuro global en `Dashboard.jsx` antes de que las vistas internas (`WaiterMap`, `TableControl`, `CashRegisterView`) estén adaptadas a dark mode.
  </action>
  <verify>cd client && npm run build</verify>
  <done>`App.jsx` monta `ThemeProvider` dentro de `RestaurantProvider` y `npm run build` finaliza con exit code 0.</done>
</task>

<task type="auto" effort="medium">
  <name>Migrar PasswordChangeModal a ModalShell, Button, estado submitting y CharCount completo</name>
  <files>client/src/components/PasswordChangeModal.jsx</files>
  <action>
    Refactorizar `client/src/components/PasswordChangeModal.jsx` manteniendo intacto su contrato de props `{ targetUser, onClose }` y el endpoint `PUT /api/users/${targetUser.id}/password`:
    1. Declarar explícitamente `const [submitting, setSubmitting] = useState(false);`. En `handleSubmit`, retornar temprano si `submitting` es `true`, activar `setSubmitting(true)` antes de `axios.put` y restablecer `setSubmitting(false)` en `finally`.
    2. Reemplazar el `div` overlay manual (`fixed inset-0 ... z-50`) y la llamada directa a `useModalBackHandler(true, onClose)` por `<ModalShell isOpen={true} onClose={onClose} title={`Cambiar Contraseña: ${targetUser.username}`} icon={<Lock size={18} />} headerVariant="brand" size="sm">`.
    3. Agregar `<CharCount value={currentPassword} max={100} />`, `<CharCount value={newPassword} max={100} />` y `<CharCount value={confirmPassword} max={100} />` junto a las etiquetas de los 3 campos de contraseña (conservando el `<CharCount value={newPin} max={4} />` existente en el campo PIN).
    4. Reemplazar los botones manuales por `<Button variant="secondary" onClick={onClose} disabled={submitting}>Cancelar</Button>` y `<Button type="submit" loading={submitting} icon={<Save size={16} />}>Guardar</Button>`.
    AVOID: referenciar `submitting` sin declararlo con `useState(false)` o dejar la llamada duplicada a `useModalBackHandler` fuera de `ModalShell` (lo que haría `history.pushState` dos veces y requeriría pulsar dos veces Atrás en móvil).
  </action>
  <verify>cd client && npm run build</verify>
  <done>`PasswordChangeModal.jsx` usa `ModalShell` (`z-[100]`), `Button` con `loading={submitting}`, `CharCount` en los 4 inputs, sin doble `useModalBackHandler`, y compila sin errores.</done>
</task>

<task type="checkpoint:human-verify">
  <name>Verificación funcional de PasswordChangeModal directo y anidado en Gestión de Usuarios</name>
  <files>client/src/components/PasswordChangeModal.jsx</files>
  <action>
    Probar en el navegador:
    1. Abrir "Cambiar Contraseña" desde el menú de usuario en `Dashboard`, verificar contadores `0/100` y `0/4`, y cerrar con `Esc` o botón `X`.
    2. Abrir "Gestionar Usuarios" (`z-50`) y pulsar el botón de cambiar contraseña de un usuario para verificar que `PasswordChangeModal` (`z-[100]`) se muestra encima y que al pulsar `Escape` solo se cierra `PasswordChangeModal` sin cerrar `Gestionar Usuarios`.
  </action>
  <verify>Confirmación visual y funcional del usuario.</verify>
  <done>El usuario confirma funcionamiento correcto tanto directo como anidado y cero regresiones visuales.</done>
</task>

</tasks>

<verification>
After all tasks, verify:
- [ ] `cd client && npm run build` exitoso después de todos los cambios.
- [ ] `PasswordChangeModal.jsx` no duplica `useModalBackHandler`.
- [ ] Todos los inputs de `PasswordChangeModal.jsx` tienen `maxLength` y `CharCount`.
</verification>

<success_criteria>
- [ ] All tasks verified
- [ ] Must-haves confirmed
</success_criteria>
