import test from 'node:test';
import assert from 'node:assert/strict';
import { extractOrderErrorMessage } from './errorUtils.js';

test('500 legacy con details string no lanza TypeError y muestra error real de stock', () => {
    const err = {
        message: 'Request failed with status code 500',
        response: {
            status: 500,
            data: {
                error: 'Stock insuficiente de ingrediente: Coronita (Req: 1, Disp: 0)',
                details: 'Error interno en el servidor al procesar el pedido.'
            }
        }
    };

    const msg = extractOrderErrorMessage(err);
    assert.equal(msg, 'Stock insuficiente de ingrediente: Coronita (Req: 1, Disp: 0)');
});

test('400 con details como Array de 1 elemento devuelve el mensaje exacto', () => {
    const err = {
        response: {
            status: 400,
            data: {
                error: 'Stock insuficiente de ingrediente: Coronita (Req: 1, Disp: 0)',
                details: ['Stock insuficiente de ingrediente: Coronita (Req: 1, Disp: 0)']
            }
        }
    };

    const msg = extractOrderErrorMessage(err);
    assert.equal(msg, 'Stock insuficiente de ingrediente: Coronita (Req: 1, Disp: 0)');
});

test('400 con details como Array de múltiples elementos los une con salto de línea', () => {
    const err = {
        response: {
            status: 400,
            data: {
                error: 'Stock insuficiente para completar el pedido',
                details: [
                    'Stock insuficiente: Cerveza Pilsen (Req: 2, Disp: 1)',
                    'Stock insuficiente: Coronita (Req: 1, Disp: 0)'
                ]
            }
        }
    };

    const msg = extractOrderErrorMessage(err);
    assert.equal(
        msg,
        'Stock insuficiente: Cerveza Pilsen (Req: 2, Disp: 1)\nStock insuficiente: Coronita (Req: 1, Disp: 0)'
    );
});

test('400 con details array vacío cae al campo error', () => {
    const err = {
        response: {
            status: 400,
            data: {
                error: 'Cuenta no activa',
                details: []
            }
        }
    };

    const msg = extractOrderErrorMessage(err);
    assert.equal(msg, 'Cuenta no activa');
});

test('Error de red sin response retorna mensaje humanizado de conectividad', () => {
    const err = new Error('Network Error');

    const msg = extractOrderErrorMessage(err);
    assert.match(msg, /No se pudo conectar con el servidor central/i);
});

test('Error nulo o vacío retorna el fallback indicado', () => {
    assert.equal(extractOrderErrorMessage(null, 'Error al enviar el pedido.'), 'Error al enviar el pedido.');
    assert.equal(extractOrderErrorMessage({}, 'Error al enviar el pedido.'), 'Error al enviar el pedido.');
});
