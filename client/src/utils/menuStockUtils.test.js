import test from 'node:test';
import assert from 'node:assert/strict';
import { getEffectiveStock, isProductOutOfStock } from './menuStockUtils.js';

function makeAlitasProduct(ingredientStock, { largestFirst = true } = {}) {
    const alitasIngredient = { id: 1, name: 'Alitas de pollo( unid)', stock: ingredientStock };
    const variants = [
        { id: 1, name: '6 BBQ', price: 30 },
        { id: 2, name: '6 Acevichadas', price: 30 },
        { id: 3, name: '6 Bufalo', price: 30 },
        { id: 4, name: '12 BBQ', price: 40 },
        { id: 5, name: '12 Acevichadas', price: 40 },
        { id: 6, name: '12 Bufalo', price: 40 },
    ];

    const smallRecipes = [
        { presentation: '6 BBQ', quantity: 6, Ingredient: alitasIngredient },
        { presentation: '6 Acevichadas', quantity: 6, Ingredient: alitasIngredient },
        { presentation: '6 Bufalo', quantity: 6, Ingredient: alitasIngredient },
    ];
    const largeRecipes = [
        { presentation: '12 BBQ', quantity: 12, Ingredient: alitasIngredient },
        { presentation: '12 Acevichadas', quantity: 12, Ingredient: alitasIngredient },
        { presentation: '12 Bufalo', quantity: 12, Ingredient: alitasIngredient },
    ];

    return {
        id: 101,
        name: 'Alitas de Pollo',
        type: 'food',
        requiresPreparation: true,
        isStockManaged: false,
        stock: 0,
        ProductVariants: variants,
        Recipes: largestFirst ? [...largeRecipes, ...smallRecipes] : [...smallRecipes, ...largeRecipes],
    };
}

test('1. Bug principal: Alitas con stock 8 y Recipes[0]=12 unid sigue disponible por variantes de 6 unid', () => {
    const prod = makeAlitasProduct(8, { largestFirst: true });
    assert.equal(getEffectiveStock(prod), 1);
    assert.equal(isProductOutOfStock(prod, [], [], [], [prod]), false);
});

test('2. Agotado real: Alitas con stock 5 bloquea el producto completo', () => {
    const prod = makeAlitasProduct(5, { largestFirst: true });
    assert.equal(getEffectiveStock(prod), 0);
    assert.equal(isProductOutOfStock(prod, [], [], [], [prod]), true);
});

test('3. Presentación específica: 12 BBQ da 0 y 6 BBQ da 1 con stock 8', () => {
    const prod = makeAlitasProduct(8, { largestFirst: true });
    assert.equal(getEffectiveStock(prod, '12 BBQ'), 0);
    assert.equal(getEffectiveStock(prod, '6 BBQ'), 1);
});

test('4. Legacy JSON presentations sin ProductVariants calcula el máximo entre variantes', () => {
    const ing = { id: 2, name: 'Alitas', stock: 8 };
    const prod = {
        id: 102,
        name: 'Alitas Legacy',
        type: 'food',
        requiresPreparation: true,
        isStockManaged: false,
        presentations: JSON.stringify([
            { name: 'Grande 12', price: 40 },
            { name: 'Chica 6', price: 30 },
        ]),
        Recipes: [
            { presentation: 'Grande 12', quantity: 12, Ingredient: ing },
            { presentation: 'Chica 6', quantity: 6, Ingredient: ing },
        ],
    };
    assert.equal(getEffectiveStock(prod), 1);
    assert.equal(isProductOutOfStock(prod, [], [], [], [prod]), false);
});

test('5. Receta base agotada + variante con receta propia disponible devuelve el stock de la variante', () => {
    const prod = {
        id: 103,
        name: 'Plato Mixto',
        type: 'food',
        requiresPreparation: true,
        isStockManaged: false,
        ProductVariants: [
            { id: 1, name: 'Normal', price: 25 },
            { id: 2, name: 'Especial', price: 35 },
        ],
        Recipes: [
            { presentation: null, quantity: 1, Ingredient: { id: 10, stock: 0 } },
            { presentation: 'Especial', quantity: 1, Ingredient: { id: 11, stock: 3 } },
        ],
    };
    assert.equal(getEffectiveStock(prod), 3);
    assert.equal(isProductOutOfStock(prod, [], [], [], [prod]), false);
});

test('6. No regresión: producto sin variantes con receta base calcula Math.floor(stock / quantity)', () => {
    const prod = {
        id: 104,
        name: 'Lomo Saltado',
        type: 'food',
        requiresPreparation: true,
        isStockManaged: false,
        Recipes: [
            { presentation: null, quantity: 2, Ingredient: { id: 12, stock: 9 } },
        ],
    };
    assert.equal(getEffectiveStock(prod), 4);
    assert.equal(isProductOutOfStock(prod, [], [], [], [prod]), false);
});

test('7. No regresión: producto preparado sin recetas devuelve 0 y está agotado', () => {
    const prod = {
        id: 105,
        name: 'Ceviche Sin Receta',
        type: 'food',
        requiresPreparation: true,
        isStockManaged: false,
        Recipes: [],
    };
    assert.equal(getEffectiveStock(prod), 0);
    assert.equal(isProductOutOfStock(prod, [], [], [], [prod]), true);
});

test('8. No regresión: producto isStockManaged con variantes directas suma stock de variantes', () => {
    const prod = {
        id: 106,
        name: 'Cerveza',
        type: 'drink',
        requiresPreparation: false,
        isStockManaged: true,
        stock: 0,
        ProductVariants: [
            { id: 1, name: 'Personal', stock: 4 },
            { id: 2, name: 'Grande', stock: 6 },
        ],
        Recipes: [],
    };
    assert.equal(getEffectiveStock(prod), 10);
    assert.equal(isProductOutOfStock(prod, [], [], [], [prod]), false);
});

test('9. Carrito lleno: Alitas con stock 8 (máx 1 porción de 6) queda agotado al agregar 1 al carrito', () => {
    const prod = makeAlitasProduct(8, { largestFirst: true });
    const cart = [{ productId: 101, presentation: '6 BBQ', quantity: 1 }];
    assert.equal(isProductOutOfStock(prod, cart, [], [], [prod]), true);
});
