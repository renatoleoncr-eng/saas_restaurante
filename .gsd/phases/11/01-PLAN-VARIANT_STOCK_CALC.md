---
phase: 11
plan: 1
wave: 1
depends_on: []
files_modified:
  - client/src/utils/menuStockUtils.js
  - client/src/components/TableControl.jsx
  - client/src/utils/menuStockUtils.test.js
autonomous: true
user_setup: []

must_haves:
  truths:
    - "Un producto con variantes y recetas por presentación permanece seleccionable mientras al menos una variante tenga stock > 0, sin importar el orden de Recipes devuelto por la BD"
    - "La tarjeta de producto, el filtro de grilla y el badge ('Con Stock' vs 'Agotado') usan la misma fuente de verdad y nunca muestran 'Con Stock' en un botón deshabilitado"
    - "Cuando todas las variantes quedan sin stock (ej. 5 alitas cuando la presentación mínima requiere 6), el producto se marca Agotado y se deshabilita"
    - "No existen regresiones en productos sin variantes, productos preparados sin receta (badge 'Receta'), productos de stock directo (isStockManaged) ni Menú del Día"
  artifacts:
    - "client/src/utils/menuStockUtils.js actualizado con cálculo multi-variante orden-independiente"
    - "client/src/components/TableControl.jsx alineado sin contradicción entre badge y disabled"
    - "client/src/utils/menuStockUtils.test.js con batería de pruebas unitarias pasando en node --test"
  key_links:
    - "getEffectiveStock(prod, null) evalúa todas las variantes disponibles y retorna Math.max(...variantStocks) en lugar de usar solo uniquePres[0]"
    - "TableControl.jsx usa la misma evaluación de disponibilidad en búsqueda, grilla y badge"
---

# Plan 11.1: Fix de Cálculo de Stock Efectivo en Productos con Variantes

<objective>
Corregir el bug por el cual un producto con múltiples variantes y recetas por presentación (como Alitas de Pollo) se bloquea (`disabled` + `opacity-60`) mostrando simultáneamente el badge azul `CON STOCK` cuando la primera fila de `Recipes` devuelta por la base de datos corresponde a una presentación más grande (ej. 10-12 unidades) que supera el stock actual (ej. 8 unidades), aun cuando presentaciones menores (ej. 6 unidades) sí tienen stock disponible.

Purpose: Eliminar la dependencia accidental del orden de filas en `product.Recipes` (MySQL sin `ORDER BY` sobre `Recipe`) y garantizar coherencia total entre disponibilidad de variantes, filtro de grilla, buscador y badge de stock.
Output: `menuStockUtils.js` corregido, `TableControl.jsx` sincronizado y suite de pruebas unitarias verificada con `node --test` y `vite build`.
</objective>

<context>
Load for context:
- client/src/utils/menuStockUtils.js
- client/src/components/TableControl.jsx (líneas 900-955 y 1265-1455)
- server/routes/product.routes.js (líneas 14-42, solo referencia del query GET /products)
</context>

<tasks>

<task type="auto">
  <name>Escribir pruebas unitarias (TDD Red) para stock efectivo de productos con variantes</name>
  <files>client/src/utils/menuStockUtils.test.js</files>
  <action>
    Crear una suite de pruebas puras ESM usando el runner nativo `node:test` y `node:assert/strict` (sin instalar dependencias nuevas; `client/package.json` ya declara `"type": "module"`).
    Cubrir explícitamente los siguientes escenarios:
    1. **Bug principal (orden invertido de Recipes):** Producto `Alitas de Pollo` (`requiresPreparation: true, isStockManaged: false`) con 6 `ProductVariants` (3 de 6 unid a S/ 30 y 3 de 12 unid a S/ 40), insumo con `stock: 8`, donde `Recipes[0]` pertenece a la variante de 12 unid (S/ 40) y `Recipes[1]` a la de 6 unid (S/ 30). Esperado: `getEffectiveStock(prod)` retorna `1` (NO `0`) y `isProductOutOfStock(prod, [], [], [], [prod])` retorna `false`.
    2. **Agotado real:** Mismo producto con insumo `stock: 5`. Esperado: `getEffectiveStock(prod)` retorna `0` y `isProductOutOfStock` retorna `true`.
    3. **Presentación específica:** `getEffectiveStock(prod, '12 BBQ')` retorna `0` y `getEffectiveStock(prod, '6 BBQ')` retorna `1` cuando `stock: 8`.
    4. **Legacy JSON `presentations` sin `ProductVariants`:** Verifica que también calcula el máximo entre variantes si no hay `ProductVariants` relacionales.
    5. **Receta base + recetas por variante:** Si existe receta `presentation: null` con insumo en `0`, pero una variante tiene receta propia con stock `3`, el producto base retorna `3`.
    6. **No regresión — Producto sin variantes con receta base:** Calcula `Math.floor(stock / quantity)` normalmente.
    7. **No regresión — Producto preparado sin recetas (`Recipes: []`):** Retorna `0` e `isProductOutOfStock === true`.
    8. **No regresión — Producto `isStockManaged: true` con variantes directas:** Sigue sumando stock de variantes cuando no hay recetas.

    AVOID: No usar Jest ni Vitest porque no están instalados en `client/package.json`. Usar `node:test` y `node:assert/strict` nativos de Node.js.
  </action>
  <verify>node --test client/src/utils/menuStockUtils.test.js (debe fallar en el caso 1 confirmando la reproducción del bug)</verify>
  <done>Archivo `client/src/utils/menuStockUtils.test.js` creado y el caso 1 reproduce exactamente el fallo (`0 !== 1`).</done>
</task>

<task type="auto">
  <name>Corregir getEffectiveStock y isProductOutOfStock para evaluar todas las variantes</name>
  <files>client/src/utils/menuStockUtils.js</files>
  <action>
    En `client/src/utils/menuStockUtils.js`:
    1. Extraer un helper interno puro `getVariantNames(product)` que obtenga los nombres de variantes no vacíos (`.filter(Boolean)`) en orden de prioridad:
       - `product.ProductVariants` (si tiene elementos) -> `product.ProductVariants.map(v => v?.name).filter(Boolean)`
       - `product.presentations` (parseando JSON de forma segura si es string) -> `variants.map(v => v?.name).filter(Boolean)`
       - `[...new Set(product.Recipes.map(r => r.presentation))].filter(Boolean)` como fallback si las variantes solo existen en recetas.
       El `.filter(Boolean)` en las 3 fuentes es obligatorio para impedir recursión infinita si existiera una variante con `name` vacío.
    2. En `getEffectiveStock(product, presentation = null)`, dentro del bloque `if (product.Recipes && product.Recipes.length > 0)`:
       - Cuando `presentation` es truthy: mantener la lógica actual (buscar recetas exactas de esa `presentation`, y si no hay, fallback a `presentation === null`).
       - Cuando `presentation` es `null` (consulta del producto general):
         - Obtener `variantNames = getVariantNames(product)`.
         - Si `variantNames.length > 0`: calcular `getEffectiveStock(product, name)` para cada variante y devolver `Math.max(0, ...stocks)`.
         - Si `variantNames.length === 0`: mantener el cálculo sobre recetas base (`r.presentation === null`).
       - Esto garantiza que el resultado sea 100% independiente del orden en que MySQL/Sequelize devuelva `product.Recipes` y evita cualquier recursión infinita porque solo invoca con `name` no vacío.
    3. En `isProductOutOfStock(prod, cart, parsedEntries, parsedMains, products)`:
       - Mantener la fórmula única determinística `(displayStock - cartQty) <= 0` apoyada en el nuevo `getEffectiveStock(prod)` (que ya devuelve el máximo stock disponible entre variantes).
       - Mantener intacta la validación `isMissingRecipe` (`prod.requiresPreparation && !prod.isStockManaged && prod.type !== 'menu' && (!prod.Recipes || prod.Recipes.length === 0)`).

    AVOID: No usar `uniquePres[0]` ni depender de índices del array `product.Recipes`, porque `GET /api/products` no garantiza orden fijo en `Recipes` tras ediciones o recreaciones de recetas en BD.
  </action>
  <verify>node --test client/src/utils/menuStockUtils.test.js</verify>
  <done>Todos los tests en `client/src/utils/menuStockUtils.test.js` pasan en verde (0 fallos).</done>
</task>

<task type="auto">
  <name>Alinear disponibilidad de tarjetas en TableControl.jsx y validar build de producción</name>
  <files>client/src/components/TableControl.jsx</files>
  <action>
    Revisar las dos renderizaciones de tarjetas de producto en `client/src/components/TableControl.jsx`:
    - Bloque de resultados de búsqueda (alrededor de líneas 1273-1315)
    - Bloque de grilla estándar de productos (alrededor de líneas 1373-1415)

    Asegurar que `isOutOfStock` y `renderStockOrLibreBadge` usen una única fuente de verdad:
    - En ambos bloques (búsqueda y grilla), usar `const isOutOfStock = isProductOutOfStockLocal(prod);` (que internamente usa `getEffectiveStock(prod)` y descuenta `cartQty`).
    - En el fallback legacy de `prod.presentations` (líneas ~1301 y ~1401), mapear `stock: getEffectiveStock(prod, v.name)` al construir `variantsList` para que tenga paridad con `ProductVariants`.
    - En `renderStockOrLibreBadge` (líneas 913-931), cuando `hasVariants && variantsList.length > 1`, evaluar `if (isOutOfStock)` para mostrar `Agotado` (garantizando que nunca muestre `Con Stock` en un botón deshabilitado, incluso si el stock se agotó por ítems ya agregados en `cart`).
    - Al hacer commit atómico, usar `git add` explícito únicamente sobre los 3 archivos de `files_modified` (nunca `git add -A` por archivos untracked preexistentes).

    AVOID: No tocar estilos de layout, clases Tailwind ni el modal de selección de variantes (ya filtra correctamente por `v.stock > 0` en líneas 1033-1038).
  </action>
  <verify>cd client; npm run build; cd ..; node --test client/src/utils/menuStockUtils.test.js</verify>
  <done>`npm run build` en `client/` termina con código 0 sin warnings/errores de sintaxis y `node --test` pasa al 100%.</done>
</task>

</tasks>

<verification>
After all tasks, verify:
- [ ] `node --test client/src/utils/menuStockUtils.test.js` pasa todos los casos (incluido Alitas con stock 8 y `Recipes[0]` = variante de 12 unid)
- [ ] `npm run build` en `client/` compila limpio (exit code 0)
- [ ] No existe ningún escenario donde `renderStockOrLibreBadge` muestre `Con Stock` mientras `<button disabled={isOutOfStock}>` esté deshabilitado
</verification>

<success_criteria>
- [ ] All tasks verified
- [ ] Must-haves confirmed
- [ ] Zero regressions in single-variant products, direct stock products, recipes-less prepared products, and Daily Menu
</success_criteria>
