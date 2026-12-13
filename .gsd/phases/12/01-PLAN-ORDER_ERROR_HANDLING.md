---
phase: 12
plan: 1
wave: 1
depends_on: []
files_modified:
  - server/routes/operation.routes.js
  - client/src/utils/errorUtils.js
  - client/src/components/TableControl.jsx
  - client/src/components/CartSidebar.jsx
  - client/src/utils/errorUtils.test.js
autonomous: true
user_setup: []

must_haves:
  truths:
    - "Un error en POST /api/orders (400, 500 o error de red) nunca deja el botón bloqueado en 'Enviando...' ni deja isSendingRef.current en true"
    - "Cuando POST /api/orders responde con details como string (ej. 500 legacy) o como Array (400), el frontend no lanza TypeError y muestra el error real en CartSidebar"
    - "Cuando un trago 2x1 o producto falla por stock insuficiente de ingrediente/producto o falta de receta en POST /api/orders, el backend responde HTTP 400 con { error, details: [message] } en lugar de HTTP 500"
    - "Los mensajes multi-línea de stock insuficiente se renderizan con saltos de línea visibles en móvil y desktop dentro de CartSidebar"
  artifacts:
    - "server/routes/operation.routes.js devuelve 400 + details[] para errores de validación de stock/receta en POST /api/orders"
    - "client/src/utils/errorUtils.js exporta extractOrderErrorMessage(err, fallback) con validación segura Array.isArray(details)"
    - "client/src/components/TableControl.jsx libera isSendingOrder e isSendingRef dentro de finally y usa extractOrderErrorMessage"
    - "client/src/components/CartSidebar.jsx renderiza orderError con whitespace-pre-line"
    - "client/src/utils/errorUtils.test.js pasa al 100% con node --test"
  key_links:
    - "TableControl.jsx -> extractOrderErrorMessage (errorUtils.js) -> humanizeErrorMessage"
    - "operation.routes.js POST /orders catch -> statusCode 400 -> { error, details: [err.message] }"
---

# Plan 12.1: Fix de Bloqueo "Enviando..." y Manejo de Errores de Stock en Pedidos (2x1 y Carta)

<objective>
Corregir el bug por el cual, al fallar un pedido (como una promoción 2x1 sin stock de ingrediente, ej. `Coronita`), el botón de enviar en móvil/desktop se queda congelado indefinidamente en `"Enviando..."` sin mostrar el error al mozo.

Purpose:
1. En `TableControl.jsx:641`, `err.response?.data?.details?.join('\n')` lanza `TypeError: details.join is not a function` cuando el backend envía `details` como string (respuesta `500`), abortando el `catch` antes de ejecutar `setOrderError(...)`, `setIsSendingOrder(false)` e `isSendingRef.current = false`.
2. `humanizeErrorMessage(err, errorMsg)` solo acepta 1 parámetro, descartando `errorMsg`.
3. En `operation.routes.js`, los errores de negocio de stock insuficiente (incluyendo recetas 2x1 en línea 1784) y recetas faltantes devuelven HTTP `500` con `details` string en lugar de HTTP `400` con `details` array como la pre-validación de la línea 1699.

Output: Backend clasificando errores de stock/receta como `400`, frontend blindado con `finally` + `extractOrderErrorMessage`, soporte multi-línea en `CartSidebar`, y tests unitarios pasando con `node --test` + `vite build`.
</objective>

<context>
Discovery Level: 0 (Skip — causa raíz ya confirmada en logs de producción `restaurante-prod` y código fuente local; solo patrones internos existentes).

Load for context:
- server/routes/operation.routes.js (líneas 1185-1215, 1290-1325, 1415-1470, 1775-1790, 2045-2060)
- client/src/utils/errorUtils.js (completo)
- client/src/components/TableControl.jsx (líneas 585-648)
- client/src/components/CartSidebar.jsx (líneas 384-392)
</context>

<tasks>

<task type="auto">
  <name>Clasificar errores de stock y receta como HTTP 400 en POST /api/orders</name>
  <files>server/routes/operation.routes.js</files>
  <action>
    1. Definir un helper local `createValidationError(message)` antes de los helpers de deducción de stock en `server/routes/operation.routes.js` que cree `const err = new Error(message); err.statusCode = 400; return err;`.
    2. Reemplazar los `throw new Error(...)` de reglas de negocio de stock/receta por `throw createValidationError(...)` en:
       - Receta faltante (líneas ~1191, ~1208, ~1296, ~1422).
       - Stock insuficiente de ingrediente en receta regular (línea ~1316).
       - Stock insuficiente en producto/variante directa (línea ~1462).
       - Stock insuficiente de ingrediente en promoción 2x1 (`DrinkItemRecipes`, línea ~1784).
    3. En el bloque `catch (err)` de `POST /orders` (líneas ~2050-2059), después de `if (t) await t.rollback();`:
       - Si `err.statusCode === 400`: responder `return res.status(400).json({ error: err.message, details: [err.message] });` (mismo contrato que el retorno de la línea 1699).
       - Si es otro error (500 inesperado): mantener `res.status(500).json({ error: err.message, details: "Error interno en el servidor al procesar el pedido.", stack: process.env.NODE_ENV === 'debug' ? err.stack : undefined });`.

    AVOID: No modificar la lógica de transacciones (`t.rollback()`), locks (`lock: true`) ni el cálculo de deducción de stock; tampoco cambiar errores genuinos de BD/sistema a 400.
  </action>
  <verify>node --check "c:\Antigravity\Gestion Restaurante\server\routes\operation.routes.js"</verify>
  <done>`node --check` sale con código 0 y todos los errores de stock/receta dentro de `POST /orders` tienen `statusCode = 400` y devuelven `{ error, details: [err.message] }`.</done>
</task>

<task type="auto">
  <name>Blindar extracción de error y liberación de estado "Enviando..." en frontend</name>
  <files>client/src/utils/errorUtils.js, client/src/components/TableControl.jsx, client/src/components/CartSidebar.jsx</files>
  <action>
    1. En `client/src/utils/errorUtils.js`, exportar una función pura `extractOrderErrorMessage(err, fallback = 'Error al enviar el pedido.')`:
       - Leer `const data = err?.response?.data;`.
       - Si `Array.isArray(data?.details) && data.details.length > 0`, tomar `data.details.join('\n')` y retornarlo pasado por `humanizeErrorMessage(...)`.
       - Si no, tomar `data?.error || data?.message || (typeof data?.details === 'string' ? data.details : null) || err?.message`.
       - Si existe texto candidato, retornar `humanizeErrorMessage(candidate)`; si `err` es nulo/vacío o no hay texto, retornar `fallback`.
    2. En `client/src/components/TableControl.jsx`:
       - Importar `extractOrderErrorMessage` desde `../utils/errorUtils`.
       - En `executeSendOrder` (líneas 585-647), reemplazar el bloque `catch` para usar `setOrderError(extractOrderErrorMessage(err, 'Error al enviar el pedido.'));` y mover `setIsSendingOrder(false); isSendingRef.current = false;` a un bloque `finally { setIsSendingOrder(false); isSendingRef.current = false; }`, eliminando los resets duplicados en `try`, `catch` y en el `if (!newAccount)` early return.
    3. En `client/src/components/CartSidebar.jsx` (línea 386):
       - Agregar `whitespace-pre-line` al `div` de `{orderError}` para mostrar correctamente múltiples líneas de stock faltante.

    AVOID: Nunca llamar `.join()` sobre `details` sin validar `Array.isArray(details)`; nunca pasar un segundo argumento a `humanizeErrorMessage` (solo recibe 1 parámetro); nunca dejar `setIsSendingOrder(false)` únicamente dentro de `try`/`catch` sin `finally`.
  </action>
  <verify>cd "c:\Antigravity\Gestion Restaurante\client" ; npm run build</verify>
  <done>`vite build` compila sin errores; `TableControl.jsx` libera el estado de envío en `finally` y delega el formateo a `extractOrderErrorMessage`.</done>
</task>

<task type="auto">
  <name>Crear suite de tests unitarios ESM para extractOrderErrorMessage</name>
  <files>client/src/utils/errorUtils.test.js</files>
  <action>
    Crear `client/src/utils/errorUtils.test.js` usando el runner nativo `node:test` y `node:assert/strict` (sin instalar dependencias nuevas; `client/package.json` usa `"type": "module"`).
    Cubrir al menos 6 casos:
    1. Error 500 legacy con `details` como string y `error` de stock insuficiente (`Coronita (Req: 1, Disp: 0)`) → NO lanza `TypeError` y muestra el mensaje real de stock, no el string genérico de `details`.
    2. Error 400 con `details` como Array de 1 elemento (`['Stock insuficiente de ingrediente: Coronita (Req: 1, Disp: 0)']`) → retorna ese mensaje exacto.
    3. Error 400 con `details` como Array de múltiples elementos → los une con `\n`.
    4. Error 400 con `details: []` vacío y `error` definido → cae a `error`.
    5. Error de red sin `response` (`new Error('Network Error')`) → retorna mensaje humanizado de conectividad.
    6. Error `null` o `{}` sin mensaje → retorna el `fallback`.

    AVOID: No usar Jest/Vitest (no están instalados en `client/package.json`). Usar exclusivamente `node:test` + `node:assert/strict`.
  </action>
  <verify>node --test "c:\Antigravity\Gestion Restaurante\client\src\utils\errorUtils.test.js"</verify>
  <done>Todos los tests en `errorUtils.test.js` pasan (exit code 0).</done>
</task>

</tasks>

<verification>
After all tasks, verify:
- [ ] `node --check "c:\Antigravity\Gestion Restaurante\server\routes\operation.routes.js"` pasa sin errores
- [ ] `node --test "c:\Antigravity\Gestion Restaurante\client\src\utils\errorUtils.test.js"` pasa todos los casos
- [ ] `npm run build` en `client/` termina con éxito
- [ ] Grep confirma que no queda ningún `details?.join` sin `Array.isArray` en `client/src/`
</verification>

<success_criteria>
- [ ] All tasks verified
- [ ] Must-haves confirmed
- [ ] Listo para ejecutar con `/GSD Executor` y desplegar a VPS siguiendo la skill `deploy-restaurante` (incluyendo `docker image prune -f` post-build)
</success_criteria>
