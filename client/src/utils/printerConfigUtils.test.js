import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    autoAssignAgent,
    validatePrinterConfig,
    parseWindowsPrinterOption,
    formatQueueErrorMessage
} from './printerConfigUtils.js';

describe('printerConfigUtils', () => {
    it('autoAssignAgent assigns single active agent to usb and windows_print without owner', () => {
        const res = autoAssignAgent(
            {
                caja: { type: 'usb', path: '\\\\?\\USB#1', printerName: '', agentId: '' },
                cocina: { type: 'windows_print', path: '', printerName: 'POS80', agentId: '' },
                barra: { type: 'ethernet', path: '192.168.1.50', printerName: '', agentId: '' }
            },
            ['PC-CAJA']
        );
        assert.equal(res.caja.agentId, 'PC-CAJA');
        assert.equal(res.cocina.agentId, 'PC-CAJA');
        assert.equal(res.barra.agentId, ''); // ethernet stays flexible
    });

    it('autoAssignAgent does NOT overwrite existing agentId or assign when 2+ agents are active', () => {
        const res1 = autoAssignAgent(
            { caja: { type: 'usb', path: '\\\\?\\USB#1', agentId: 'PC-OLD' } },
            ['PC-NEW']
        );
        assert.equal(res1.caja.agentId, 'PC-OLD');

        const res2 = autoAssignAgent(
            { caja: { type: 'usb', path: '\\\\?\\USB#1', agentId: '' } },
            ['PC-A', 'PC-B']
        );
        assert.equal(res2.caja.agentId, '');
    });

    it('blocks usb without agentId when 2+ active agents exist', () => {
        const v = validatePrinterConfig(
            { caja: { type: 'usb', path: '\\\\?\\USB#1', agentId: '' } },
            ['PC-A', 'PC-B']
        );
        assert.equal(v.valid, false);
        assert.equal(v.errors.caja, 'Elige la computadora a la que está conectada esta impresora');
    });

    it('blocks windows_print without agentId when 2+ active agents exist', () => {
        const v = validatePrinterConfig(
            { cocina: { type: 'windows_print', printerName: 'POS80', agentId: '' } },
            ['PC-A', 'PC-B']
        );
        assert.equal(v.valid, false);
        assert.equal(v.errors.cocina, 'Elige la computadora a la que está conectada esta impresora');
    });

    it('accepts usb and windows_print with 0 or 1 active agent when fields are filled', () => {
        const v0 = validatePrinterConfig(
            { caja: { type: 'usb', path: '\\\\?\\USB#1', agentId: '' } },
            []
        );
        assert.equal(v0.valid, true);

        const v1 = validatePrinterConfig(
            { cocina: { type: 'windows_print', printerName: 'POS80', agentId: 'PC-A' } },
            ['PC-A']
        );
        assert.equal(v1.valid, true);
    });

    it('requires path for usb and printerName for windows_print', () => {
        const v = validatePrinterConfig(
            {
                caja: { type: 'usb', path: '   ', agentId: 'PC-A' },
                cocina: { type: 'windows_print', printerName: '', agentId: 'PC-A' }
            },
            ['PC-A']
        );
        assert.equal(v.valid, false);
        assert.ok(v.errors.caja);
        assert.ok(v.errors.cocina);
    });

    it('validates ethernet IPv4 with optional port and rejects invalid IPs', () => {
        assert.equal(
            validatePrinterConfig({ barra: { type: 'ethernet', path: '192.168.1.50' } }, ['PC-A', 'PC-B']).valid,
            true
        );
        assert.equal(
            validatePrinterConfig({ barra: { type: 'ethernet', path: '192.168.1.50:9100' } }, []).valid,
            true
        );
        assert.equal(
            validatePrinterConfig({ barra: { type: 'ethernet', path: '999.168.1.50' } }, []).valid,
            false
        );
        assert.equal(
            validatePrinterConfig({ barra: { type: 'ethernet', path: '192.168.1.50:99999' } }, []).valid,
            false
        );
    });

    it('accepts offline selected agentId with a warning', () => {
        const v = validatePrinterConfig(
            { caja: { type: 'usb', path: '\\\\?\\USB#1', agentId: 'PC-OFFLINE' } },
            ['PC-A', 'PC-B']
        );
        assert.equal(v.valid, true);
        assert.ok(v.warnings.caja.includes('PC-OFFLINE'));
    });

    it('parseWindowsPrinterOption extracts both agentId and clean printerName', () => {
        assert.deepEqual(parseWindowsPrinterOption('[PC-CAJA] POS 80 Series'), {
            agentId: 'PC-CAJA',
            printerName: 'POS 80 Series'
        });
        assert.deepEqual(parseWindowsPrinterOption('POS 80 Series'), {
            agentId: '',
            printerName: 'POS 80 Series'
        });
    });

    it('formatQueueErrorMessage translates known backend/agent error codes', () => {
        assert.equal(formatQueueErrorMessage('AGENT_REQUIRED'), 'Asigna una computadora a esta impresora');
        assert.equal(formatQueueErrorMessage('agent_timeout'), 'La PC no respondió a tiempo');
        assert.ok(formatQueueErrorMessage('printer_not_found_on_agent:POS80 @PC-A').includes('no existe en esa PC'));
        assert.equal(formatQueueErrorMessage('usb_path_empty'), 'La ruta del puerto USB está vacía');
        assert.ok(formatQueueErrorMessage('invalid_ip:bad').includes('Dirección IP inválida'));
    });

    it('normalizes legacy "[HOST] Name" windows_print config so saving with 2+ agents succeeds (D1)', () => {
        const normalized = autoAssignAgent(
            { cocina: { type: 'windows_print', printerName: '[PC-CAJA] POS80', agentId: '' } },
            ['PC-CAJA', 'PC-BARRA']
        );
        assert.equal(normalized.cocina.agentId, 'PC-CAJA');
        assert.equal(normalized.cocina.printerName, 'POS80');
        const v = validatePrinterConfig(normalized, ['PC-CAJA', 'PC-BARRA']);
        assert.equal(v.valid, true);
    });
});
