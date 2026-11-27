---
phase: 9
plan: 02
wave: 2
depends_on:
  - "01"
files_modified:
  - client/src/components/AccountsHistoryTab.jsx
  - client/src/components/BillingConfigModal.jsx
  - client/src/components/RecipeModal.jsx
  - client/src/components/AdminLayoutManager.jsx
  - client/src/components/InvoiceManagementModal.jsx
autonomous: true
user_setup: []
discovery_level: 1

must_haves:
  truths:
    - "Las acciones asociadas a la tecla Enter en inputs de búsqueda y recetas no se activan mientras el usuario está en proceso de composición de texto (IME / teclados móviles)."
    - "El ordenamiento de mesas en la vista de administración utiliza métodos inmutables modernos."
    - "La agrupación de ítems pendientes en facturación emplea Object.groupBy nativo con fallback defensivo."
  artifacts:
    - "AccountsHistoryTab.jsx verifica `e.isComposing || e.keyCode === 229` antes de ejecutar la búsqueda."
    - "BillingConfigModal.jsx verifica `e.isComposing || e.keyCode === 229` antes de buscar cliente."
    - "RecipeModal.jsx verifica `e.isComposing || e.keyCode === 229` antes de agregar ingrediente."
    - "AdminLayoutManager.jsx implementa toSorted defensivo para la lista de mesas."
    - "InvoiceManagementModal.jsx implementa Object.groupBy con fallback para compatibilidad universal."
---

# Plan 9.2: Entradas IME-Safe y Modernización de Colecciones ES2024 (Modern Web Guidance)

<objective>
Blindar los listeners de teclado frente a eventos de composición IME en búsquedas de clientes y recetas, y modernizar la manipulación de arrays y objetos en la administración de áreas y facturación utilizando métodos nativos inmutables recomendados por **Modern Web Guidance**.

Purpose: Prevenir envíos o búsquedas fantasma al pulsar Enter en teclados predictivos o lectores ópticos de caja, y optimizar la legibilidad y rendimiento de datos en memoria sin mutaciones secundarias.
Output: `AccountsHistoryTab.jsx`, `BillingConfigModal.jsx`, `RecipeModal.jsx`, `AdminLayoutManager.jsx`, `InvoiceManagementModal.jsx`.
</objective>

<context>
Load for context:
- client/src/components/AccountsHistoryTab.jsx
- client/src/components/BillingConfigModal.jsx
- client/src/components/RecipeModal.jsx
- client/src/components/AdminLayoutManager.jsx
- client/src/components/InvoiceManagementModal.jsx
</context>

<tasks>

<task type="auto" effort="low">
  <name>Blindar onKeyDown Enter frente a composiciones IME</name>
  <files>client/src/components/AccountsHistoryTab.jsx, client/src/components/BillingConfigModal.jsx, client/src/components/RecipeModal.jsx</files>
  <action>
    1. En `client/src/components/AccountsHistoryTab.jsx` (línea ~627):
       Modificar el listener del input:
       `onKeyDown={(e) => { if (e.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') searchClientData(); }}`
    2. En `client/src/components/BillingConfigModal.jsx` (línea ~1254):
       Modificar el listener del input:
       `onKeyDown={(e) => { if (e.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') handleSearchClient(); }}`
    3. En `client/src/components/RecipeModal.jsx` (línea ~318):
       Modificar la comprobación:
       `if (e.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') addIngredient(section);`
    AVOID: cambiar el comportamiento de las funciones `searchClientData`, `handleSearchClient` ni `addIngredient`.
  </action>
  <verify>node -e "const fs=require('fs'); const a=fs.readFileSync('client/src/components/AccountsHistoryTab.jsx','utf8'); const b=fs.readFileSync('client/src/components/BillingConfigModal.jsx','utf8'); const r=fs.readFileSync('client/src/components/RecipeModal.jsx','utf8'); if(!a.includes('isComposing')||!b.includes('isComposing')||!r.includes('isComposing')) process.exit(1); console.log('OK');"</verify>
  <done>Los tres componentes descartan eventos de tecla Enter durante composición activa de caracteres.</done>
</task>

<task type="auto" effort="low">
  <name>Modernizar ordenamiento y agrupación con toSorted y Object.groupBy</name>
  <files>client/src/components/AdminLayoutManager.jsx, client/src/components/InvoiceManagementModal.jsx</files>
  <action>
    1. En `client/src/components/AdminLayoutManager.jsx` (línea ~295):
       Reemplazar `[...area.Tables].sort((a, b) => (parseInt(a.number) || 0) - (parseInt(b.number) || 0))`
       por:
       `(area.Tables.toSorted ? area.Tables.toSorted((a, b) => (parseInt(a.number) || 0) - (parseInt(b.number) || 0)) : [...area.Tables].sort((a, b) => (parseInt(a.number) || 0) - (parseInt(b.number) || 0)))`
    2. En `client/src/components/InvoiceManagementModal.jsx` (líneas ~290-297):
       Actualizar `groupedItems` para usar `Object.groupBy` cuando esté disponible:
       ```javascript
       const groupedItems = useMemo(() => {
           if (typeof Object.groupBy === 'function') {
               return Object.groupBy(pendingItems, item => item.group);
           }
           const groups = {};
           pendingItems.forEach(item => {
               if (!groups[item.group]) groups[item.group] = [];
               groups[item.group].push(item);
           });
           return groups;
       }, [pendingItems]);
       ```
    AVOID: modificar la estructura del objeto retornado (`groups[item.group]`) para no romper el renderizado de la lista en `InvoiceManagementModal`.
  </action>
  <verify>node -e "const fs=require('fs'); const adm=fs.readFileSync('client/src/components/AdminLayoutManager.jsx','utf8'); const inv=fs.readFileSync('client/src/components/InvoiceManagementModal.jsx','utf8'); if(!adm.includes('toSorted')||!inv.includes('Object.groupBy')) process.exit(1); console.log('OK');"</verify>
  <done>`AdminLayoutManager.jsx` y `InvoiceManagementModal.jsx` emplean APIs estándar ES2023/ES2024 con degradación elegante.</done>
</task>

</tasks>

<verification>
After all tasks, verify:
- [ ] `cd client && npm run build` finaliza con exit code 0.
- [ ] `npx -y modern-web-guidance@latest legacy-scan client/src --json` reporta `0` hallazgos en `autofill-sign-in-form`, `autofill-sign-up-form`, `dark-mode-toggle` e `ime-safe-enter-submit`; y los únicos 2 avisos restantes en `js` corresponden estrictamente a las ramas *fallback* protegidas por `toSorted` y `Object.groupBy`.
</verification>

<success_criteria>
- [ ] Protección `isComposing` integrada en los 3 componentes.
- [ ] Métodos `toSorted` y `Object.groupBy` aplicados como ruta principal con fallbacks seguros.
- [ ] `legacy-scan` sin hallazgos accionables (0 en formularios, tema e IME; solo fallbacks intencionales en `js/*`).
</success_criteria>
