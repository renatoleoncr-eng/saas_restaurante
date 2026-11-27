# Fase 9: Modern Web Platform & Observability Readiness (Gestión Restaurante)

## Objetivo
Implementar las mejoras de plataforma web moderna detectadas por la auditoría de **Modern Web Guidance** (accesibilidad de credenciales, sincronización de `color-scheme`, eventos de teclado seguros con IME, y métodos inmutables de colecciones) y blindar la **observabilidad y salud en producción** (enfoque Dynatrace: probe profundo de MySQL/RAM en `/api/health` y depuración de dependencias pesadas en el contenedor de producción).

## Justificación
1. **Frontend (MWG)**:
   - Los campos de autenticación carecen de atributos estándar `autoComplete`, degradando la experiencia en gestores de contraseñas.
   - El modo oscuro solo conmuta una clase CSS en el DOM sin sincronizar `color-scheme`, provocando que inputs nativos y scrollbars permanezcan en modo claro.
   - Los listeners `onKeyDown` sin filtro `e.isComposing` disparan búsquedas prematuras en lectores ópticos y teclados móviles.
   - Operaciones con arrays y objetos usan patrones redundantes en lugar de las APIs nativas modernas.
2. **Backend & Infraestructura (Dynatrace Readiness)**:
   - El endpoint `/api/health` actual retorna un objeto JSON estático `{ status: 'ok' }` sin verificar la conexión real a MySQL ni reportar memoria de proceso (heap/rss).
   - `playwright` figura en dependencias de producción de `server/package.json` a pesar de usarse solo en scripts locales de prueba, inflando la imagen Docker en la VPS y elevando el riesgo de consumo de memoria.

---

## Must-Haves (Goal-Backward Verification)

### Verdades Comprobables (Truths)
1. Los gestores de contraseñas reconocen los campos de inicio de sesión, registro y cambio de contraseña con `autoComplete` estándar sin alertas de formularios inseguros.
2. Al activar el modo oscuro, los controles nativos del navegador (scrollbars, datepickers y selects) se adaptan automáticamente gracias a `color-scheme: dark`.
3. Presionar Enter en búsquedas de clientes y recetas dentro de dispositivos móviles o con composición IME no dispara búsquedas accidentales.
4. El ordenamiento en `AdminLayoutManager` y la agrupación en `InvoiceManagementModal` utilizan métodos modernos inmutables sin romper compatibilidad en navegadores existentes.
5. El endpoint `/api/health` responde con status 200 y métricas reales (estado de MySQL, memoria y uptime), o 503 si la base de datos no está disponible.
6. `server/package.json` no incluye `playwright` en dependencias de producción.

### Artefactos Generados / Modificados
- `client/index.html` y `client/src/contexts/ThemeContext.jsx`
- `client/src/views/Login.jsx`, `client/src/views/Register.jsx` y `client/src/components/PasswordChangeModal.jsx`
- `client/src/components/AccountsHistoryTab.jsx`, `client/src/components/BillingConfigModal.jsx` y `client/src/components/RecipeModal.jsx`
- `client/src/components/AdminLayoutManager.jsx` y `client/src/components/InvoiceManagementModal.jsx`
- `server/index.js` y `server/package.json`

---

## Estructura de Waves y Planes

| Wave | Plan | Nombre | Archivos |
| :--- | :--- | :--- | :--- |
| **Wave 1** | `01-PLAN-MODERN_WEB_CORE.md` | Sincronización de `color-scheme` y Autofill de Credenciales | `client/index.html`, `ThemeContext.jsx`, `Login.jsx`, `Register.jsx`, `PasswordChangeModal.jsx` |
| **Wave 1** | `03-PLAN-OBSERVABILITY_HEALTH.md` | Health Check Profundo de Producción e Higiene de Contenedor | `server/index.js`, `server/package.json`, `server/package-lock.json` |
| **Wave 2** | `02-PLAN-INPUTS_COLLECTIONS.md` | Entradas IME-Safe y Modernización de Colecciones ES2024 | `AccountsHistoryTab.jsx`, `BillingConfigModal.jsx`, `RecipeModal.jsx`, `AdminLayoutManager.jsx`, `InvoiceManagementModal.jsx` |
