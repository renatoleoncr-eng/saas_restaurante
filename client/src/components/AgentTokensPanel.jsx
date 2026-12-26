import React, { useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import {
    Shield, Download, KeyRound, Trash2, Copy, Check,
    AlertTriangle, RefreshCw, Monitor, CheckCircle2, Loader2, ChevronDown
} from 'lucide-react';
import { Button } from './ui/Button';
import ModalShell from './ui/ModalShell';
import StatusBadge from './ui/StatusBadge';
import CharCount from './common/CharCount';
import { classifyToken, formatLastSeen, canEnforce, maskToken } from '../utils/agentTokenUtils';

const MAX_LABEL_LEN = 60;

const TOKEN_STATUS_MAP = {
    active: { status: 'available', label: 'Conectada', pulse: true },
    inactive: { status: 'closed', label: 'Desconectada', pulse: false },
    unused: { status: 'pending', label: 'Pendiente', pulse: false },
    revoked: { status: 'cancelled', label: 'Desvinculada', pulse: false }
};

function mapApiError(err, fallback) {
    const status = err?.response?.status;
    if (status === 401) return 'Tu sesión expiró. Vuelve a iniciar sesión.';
    if (status === 403) return 'Solo un administrador puede conectar o desvincular computadoras.';
    if (status === 409) return err?.response?.data?.message || err?.response?.data?.error || 'Conflicto al aplicar la operación.';
    if (status === 429) return 'Demasiados intentos. Espera un momento antes de reintentar.';
    return err?.response?.data?.error || fallback;
}

function formatCountdown(msRemaining) {
    const totalSec = Math.max(0, Math.floor(msRemaining / 1000));
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${String(sec).padStart(2, '0')}`;
}

export default function AgentTokensPanel() {
    const [tokens, setTokens] = useState([]);
    const [authMode, setAuthMode] = useState('warn');
    const [unauthAgents, setUnauthAgents] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    // Guided 2-step pairing flow
    const [label, setLabel] = useState('');
    const [creating, setCreating] = useState(false);
    const [pairingModal, setPairingModal] = useState(null); // { code, expiresAt, label, pairedAgentId }
    const [pairingCountdown, setPairingCountdown] = useState('');
    const [pairingCopied, setPairingCopied] = useState(false);
    const baselineTokenIdsRef = useRef(new Set());

    // Advanced one-time secret / installer modals
    const [createdTokenModal, setCreatedTokenModal] = useState(null);
    const [copied, setCopied] = useState(false);
    const [confirmedCopied, setConfirmedCopied] = useState(false);
    const [installerNotice, setInstallerNotice] = useState(null);

    // Revoke confirmation modal
    const [revokeTarget, setRevokeTarget] = useState(null);
    const [revoking, setRevoking] = useState(false);

    // Enforce protection confirmation modal
    const [enforceConfirm, setEnforceConfirm] = useState(null);
    const [updatingMode, setUpdatingMode] = useState(false);

    const fetchAll = useCallback(async () => {
        try {
            const [tokensRes, modeRes] = await Promise.all([
                axios.get('/api/config/printers/agent-tokens'),
                axios.get('/api/config/printers/agent-auth-mode')
            ]);
            const nextTokens = Array.isArray(tokensRes.data) ? tokensRes.data : [];
            setTokens(nextTokens);
            setAuthMode(modeRes.data?.mode === 'enforce' ? 'enforce' : 'warn');
            setUnauthAgents(
                Array.isArray(modeRes.data?.activeUnauthenticatedAgents)
                    ? modeRes.data.activeUnauthenticatedAgents
                    : []
            );
            setError('');
            return nextTokens;
        } catch (err) {
            setError(mapApiError(err, 'No se pudo cargar la lista de computadoras conectadas.'));
            return null;
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchAll();
        const interval = setInterval(fetchAll, 15000);
        return () => clearInterval(interval);
    }, [fetchAll]);

    // Live polling & countdown while pairing modal is open
    useEffect(() => {
        if (!pairingModal || pairingModal.pairedAgentId) return;

        const updateTimer = () => {
            const left = new Date(pairingModal.expiresAt).getTime() - Date.now();
            setPairingCountdown(left > 0 ? formatCountdown(left) : 'Vencido');
        };
        updateTimer();
        const tickId = setInterval(updateTimer, 1000);

        const pollId = setInterval(async () => {
            const list = await fetchAll();
            if (!Array.isArray(list)) return;
            const newlyPaired = list.find(
                (t) => !baselineTokenIdsRef.current.has(t.id) && !t.revokedAt && Boolean(t.agentId)
            );
            if (newlyPaired) {
                setPairingModal((prev) => (prev ? { ...prev, pairedAgentId: newlyPaired.agentId } : null));
            }
        }, 3000);

        return () => {
            clearInterval(tickId);
            clearInterval(pollId);
        };
    }, [pairingModal, fetchAll]);

    const handleStartPairing = async () => {
        const cleanLabel = label.trim().slice(0, MAX_LABEL_LEN) || 'PC Caja';
        setCreating(true);
        setError('');
        try {
            baselineTokenIdsRef.current = new Set(tokens.map((t) => t.id));
            const res = await axios.post('/api/config/printers/pairing-code', { label: cleanLabel });
            setLabel('');
            setPairingCopied(false);
            setPairingModal({
                code: res.data.code,
                expiresAt: res.data.expiresAt,
                label: res.data.label || cleanLabel,
                pairedAgentId: null
            });
        } catch (err) {
            setError(mapApiError(err, 'No se pudo generar el código de conexión.'));
        } finally {
            setCreating(false);
        }
    };

    const handleCopyPairingCode = async () => {
        if (!pairingModal?.code) return;
        try {
            await navigator.clipboard.writeText(pairingModal.code);
            setPairingCopied(true);
        } catch (_) {
            setPairingCopied(false);
        }
    };

    // Advanced: download pre-configured .ps1
    const handleDownloadPs1 = async () => {
        const cleanLabel = label.trim().slice(0, MAX_LABEL_LEN) || 'PC Caja';
        setCreating(true);
        setError('');
        try {
            const res = await axios.post(
                '/api/config/printers/agent-installer',
                { label: cleanLabel },
                { responseType: 'blob' }
            );
            const blobUrl = URL.createObjectURL(new Blob([res.data], { type: 'application/octet-stream' }));
            const link = document.createElement('a');
            link.href = blobUrl;
            link.download = 'instalar_servicio_impresion.ps1';
            document.body.appendChild(link);
            link.click();
            link.remove();
            URL.revokeObjectURL(blobUrl);

            setLabel('');
            setInstallerNotice({ label: cleanLabel });
            await fetchAll();
        } catch (err) {
            setError(mapApiError(err, 'No se pudo generar el instalador .ps1.'));
        } finally {
            setCreating(false);
        }
    };

    // Advanced: create token only
    const handleCreateTokenOnly = async () => {
        const cleanLabel = label.trim().slice(0, MAX_LABEL_LEN) || 'PC Caja';
        setCreating(true);
        setError('');
        try {
            const res = await axios.post('/api/config/printers/agent-tokens', { label: cleanLabel });
            setLabel('');
            setCopied(false);
            setConfirmedCopied(false);
            setCreatedTokenModal({ label: res.data.label || cleanLabel, token: res.data.token });
            await fetchAll();
        } catch (err) {
            setError(mapApiError(err, 'No se pudo crear el token del agente.'));
        } finally {
            setCreating(false);
        }
    };

    const handleLabelKeyDown = (e) => {
        if (e.isComposing || e.nativeEvent?.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') {
            e.preventDefault();
            handleStartPairing();
        }
    };

    const handleCopyToken = async () => {
        if (!createdTokenModal?.token) return;
        try {
            await navigator.clipboard.writeText(createdTokenModal.token);
            setCopied(true);
        } catch (_) {
            setCopied(false);
        }
    };

    const handleCloseTokenModal = () => {
        if (!confirmedCopied) return;
        setCreatedTokenModal(null);
        setCopied(false);
        setConfirmedCopied(false);
    };

    const handleConfirmRevoke = async () => {
        if (!revokeTarget) return;
        setRevoking(true);
        setError('');
        try {
            await axios.delete(`/api/config/printers/agent-tokens/${revokeTarget.id}`);
            setRevokeTarget(null);
            await fetchAll();
        } catch (err) {
            setError(mapApiError(err, 'No se pudo desvincular la computadora.'));
        } finally {
            setRevoking(false);
        }
    };

    const applyAuthMode = async (nextMode, force = false) => {
        setUpdatingMode(true);
        setError('');
        try {
            await axios.put('/api/config/printers/agent-auth-mode', { mode: nextMode, force });
            setEnforceConfirm(null);
            await fetchAll();
        } catch (err) {
            if (err?.response?.status === 409 && Array.isArray(err?.response?.data?.agents)) {
                setEnforceConfirm({ blockingAgents: err.response.data.agents });
            } else {
                setError(mapApiError(err, 'No se pudo actualizar el nivel de protección.'));
            }
        } finally {
            setUpdatingMode(false);
        }
    };

    const handleToggleEnforce = () => {
        const nextMode = authMode === 'enforce' ? 'warn' : 'enforce';
        if (nextMode === 'enforce') {
            const check = canEnforce(
                unauthAgents.map((a) => (typeof a === 'string' ? { agentId: a, authenticated: false } : a))
            );
            if (!check.allowed) {
                setEnforceConfirm({ blockingAgents: check.blockingAgents });
                return;
            }
        }
        applyAuthMode(nextMode, false);
    };

    const now = Date.now();

    return (
        <section
            aria-label="Computadoras conectadas para impresión"
            className="mt-6 rounded-xl border border-subtle bg-surface p-5 shadow-sm space-y-5"
        >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-subtle pb-4">
                <div className="flex items-start gap-2.5">
                    <Shield className="w-5 h-5 text-brand mt-0.5 shrink-0" />
                    <div>
                        <h4 className="font-bold text-ink text-sm sm:text-base">
                            Computadoras de Impresión Autorizadas
                        </h4>
                        <p className="text-xs text-ink-muted">
                            Conecta las PCs del local en 2 pasos. Solo las computadoras autorizadas reciben tickets.
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <StatusBadge
                        status={authMode === 'enforce' ? 'available' : 'pending'}
                        label={authMode === 'enforce' ? 'Protección completa activa' : 'Protección básica'}
                        size="sm"
                    />
                    <Button
                        variant={authMode === 'enforce' ? 'secondary' : 'primary'}
                        size="sm"
                        className="min-h-[44px] sm:min-h-[36px]"
                        loading={updatingMode}
                        onClick={handleToggleEnforce}
                    >
                        {authMode === 'enforce' ? 'Bajar a básica' : 'Activar protección completa'}
                    </Button>
                    <Button
                        variant="ghost"
                        size="sm"
                        className="min-h-[44px] sm:min-h-[36px]"
                        aria-label="Actualizar lista de computadoras"
                        onClick={fetchAll}
                    >
                        <RefreshCw className="w-4 h-4" />
                    </Button>
                </div>
            </div>

            {error && (
                <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-3 py-2.5 text-xs text-red-700 dark:text-red-300"
                >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                </div>
            )}

            {/* Flujo guiado principal (2 pasos) */}
            <div className="rounded-lg border border-subtle bg-surface-muted/40 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                    <label htmlFor="agent-token-label" className="text-xs font-bold uppercase text-ink-muted">
                        Nombre para identificar la computadora (opcional)
                    </label>
                    <CharCount value={label} max={MAX_LABEL_LEN} />
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                    <input
                        id="agent-token-label"
                        type="text"
                        maxLength={MAX_LABEL_LEN}
                        value={label}
                        onChange={(e) => setLabel(e.target.value)}
                        onKeyDown={handleLabelKeyDown}
                        placeholder="Ej. PC Caja Principal, PC Cocina..."
                        className="flex-1 min-h-[44px] sm:min-h-[40px] px-3 py-2 rounded-lg border border-subtle bg-surface text-sm text-ink focus:outline-none focus:ring-2 focus:ring-brand"
                    />
                    <Button
                        variant="primary"
                        size="md"
                        className="min-h-[44px] sm:min-h-[40px]"
                        loading={creating}
                        icon={<Monitor className="w-4 h-4" />}
                        onClick={handleStartPairing}
                    >
                        Conectar nueva computadora
                    </Button>
                </div>
            </div>

            {/* Lista de computadoras autorizadas */}
            {loading ? (
                <p className="text-xs text-ink-muted py-2">Cargando computadoras registradas...</p>
            ) : tokens.length === 0 ? (
                <p className="text-xs text-ink-muted py-2">
                    Aún no hay computadoras autorizadas. Pulsa <strong>Conectar nueva computadora</strong> para empezar.
                </p>
            ) : (
                <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                        <thead>
                            <tr className="border-b border-subtle text-ink-muted uppercase">
                                <th className="py-2 pr-3 font-semibold">Nombre</th>
                                <th className="py-2 pr-3 font-semibold">PC vinculada</th>
                                <th className="py-2 pr-3 font-semibold">Última actividad</th>
                                <th className="py-2 pr-3 font-semibold">Estado</th>
                                <th className="py-2 text-right font-semibold">Acción</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-subtle">
                            {tokens.map((tk) => {
                                const stateKey = classifyToken(tk, now);
                                const badge = TOKEN_STATUS_MAP[stateKey] || TOKEN_STATUS_MAP.inactive;
                                return (
                                    <tr key={tk.id} className="text-ink">
                                        <td className="py-2.5 pr-3 font-medium">
                                            <div>{tk.label}</div>
                                            <div className="font-mono text-[10px] text-ink-muted">{maskToken(tk.tokenPrefix)}</div>
                                        </td>
                                        <td className="py-2.5 pr-3 font-mono">
                                            {tk.agentId || <span className="text-ink-muted">Pendiente</span>}
                                        </td>
                                        <td className="py-2.5 pr-3 text-ink-muted">
                                            {formatLastSeen(tk.lastSeenAt, now)}
                                        </td>
                                        <td className="py-2.5 pr-3">
                                            <StatusBadge
                                                status={badge.status}
                                                label={badge.label}
                                                pulse={badge.pulse}
                                                size="sm"
                                            />
                                        </td>
                                        <td className="py-2.5 text-right">
                                            {!tk.revokedAt ? (
                                                <Button
                                                    variant="danger"
                                                    size="sm"
                                                    className="min-h-[44px] sm:min-h-[36px]"
                                                    icon={<Trash2 className="w-3.5 h-3.5" />}
                                                    onClick={() => setRevokeTarget(tk)}
                                                >
                                                    Desvincular
                                                </Button>
                                            ) : (
                                                <span className="text-ink-muted">—</span>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}

            {/* Opciones avanzadas colapsadas para soporte */}
            <details className="rounded-lg border border-subtle bg-surface-muted/20 px-4 py-3 text-xs text-ink-muted">
                <summary className="cursor-pointer font-semibold text-ink flex items-center gap-1.5 select-none">
                    <ChevronDown className="w-4 h-4" />
                    <span>Opciones avanzadas (soporte técnico)</span>
                </summary>
                <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                        variant="secondary"
                        size="sm"
                        className="min-h-[44px] sm:min-h-[36px]"
                        loading={creating}
                        icon={<Download className="w-4 h-4" />}
                        onClick={handleDownloadPs1}
                    >
                        Descargar script (.ps1)
                    </Button>
                    <Button
                        variant="secondary"
                        size="sm"
                        className="min-h-[44px] sm:min-h-[36px]"
                        loading={creating}
                        icon={<KeyRound className="w-4 h-4" />}
                        onClick={handleCreateTokenOnly}
                    >
                        Crear solo token manual
                    </Button>
                </div>
            </details>

            {/* Modal guiado de 2 pasos (Código de 6 caracteres + Instalador .exe) */}
            <ModalShell
                isOpen={Boolean(pairingModal)}
                onClose={() => setPairingModal(null)}
                title={pairingModal?.pairedAgentId ? '¡Computadora conectada!' : 'Conectar nueva computadora'}
                maxWidth="max-w-lg"
                footer={
                    <Button variant="primary" onClick={() => setPairingModal(null)}>
                        {pairingModal?.pairedAgentId ? 'Listo' : 'Cerrar'}
                    </Button>
                }
            >
                {pairingModal?.pairedAgentId ? (
                    <div className="space-y-4 text-center py-2">
                        <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
                        <p className="text-sm text-ink">
                            La computadora <strong className="font-mono">{pairingModal.pairedAgentId}</strong> quedó
                            vinculada como <strong>{pairingModal.label}</strong> y lista para imprimir.
                        </p>
                    </div>
                ) : (
                    <div className="space-y-5 text-sm text-ink">
                        <div className="rounded-lg border border-subtle p-4 space-y-2">
                            <p className="text-xs font-bold uppercase text-ink-muted">
                                Paso 1 — En la computadora del restaurante
                            </p>
                            <p className="text-xs text-ink-muted">
                                Descarga y haz doble clic en el instalador de Windows:
                            </p>
                            <a
                                href="/api/agent/setup-exe"
                                download="MakalaAgentSetup.exe"
                                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors"
                            >
                                <Download className="w-4 h-4" />
                                <span>Descargar Instalador (Windows)</span>
                            </a>
                        </div>

                        <div className="rounded-lg border border-subtle p-4 space-y-3">
                            <div className="flex items-center justify-between">
                                <p className="text-xs font-bold uppercase text-ink-muted">
                                    Paso 2 — Escribe este código en el instalador
                                </p>
                                <span className="text-xs font-mono text-ink-muted">
                                    Válido: {pairingCountdown}
                                </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 rounded-lg border border-subtle bg-surface-muted/50 px-4 py-3">
                                <span className="font-mono text-2xl sm:text-3xl font-black tracking-widest select-all">
                                    {pairingModal?.code}
                                </span>
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    icon={pairingCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                                    onClick={handleCopyPairingCode}
                                >
                                    {pairingCopied ? 'Copiado' : 'Copiar'}
                                </Button>
                            </div>
                        </div>

                        <div className="flex items-center justify-center gap-2 text-xs text-ink-muted">
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Esperando que la computadora se conecte...</span>
                        </div>
                    </div>
                )}
            </ModalShell>

            {/* Modal avanzado: Token creado (visible UNA sola vez) */}
            <ModalShell
                isOpen={Boolean(createdTokenModal)}
                onClose={handleCloseTokenModal}
                title="Token creado — cópialo ahora"
                maxWidth="max-w-lg"
                footer={
                    <Button variant="primary" disabled={!confirmedCopied} onClick={handleCloseTokenModal}>
                        Cerrar
                    </Button>
                }
            >
                <div className="space-y-4 text-sm text-ink">
                    <p>
                        Token para <strong>{createdTokenModal?.label}</strong>. Se muestra{' '}
                        <strong>una sola vez</strong> y no podrá recuperarse después.
                    </p>
                    <div className="flex items-center gap-2 rounded-lg border border-subtle bg-surface-muted/50 p-3">
                        <code className="flex-1 break-all font-mono text-xs select-all">
                            {createdTokenModal?.token}
                        </code>
                        <Button
                            variant="secondary"
                            size="sm"
                            icon={copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                            onClick={handleCopyToken}
                        >
                            {copied ? 'Copiado' : 'Copiar'}
                        </Button>
                    </div>
                    <label className="flex items-center gap-2 text-xs cursor-pointer select-none">
                        <input
                            type="checkbox"
                            checked={confirmedCopied}
                            onChange={(e) => setConfirmedCopied(e.target.checked)}
                            className="w-4 h-4 rounded"
                        />
                        <span>Ya copié y guardé este token en un lugar seguro.</span>
                    </label>
                </div>
            </ModalShell>

            {/* Modal avanzado: Aviso de .ps1 descargado */}
            <ModalShell
                isOpen={Boolean(installerNotice)}
                onClose={() => setInstallerNotice(null)}
                title="Script descargado"
                maxWidth="max-w-md"
                footer={
                    <Button variant="primary" onClick={() => setInstallerNotice(null)}>
                        Entendido
                    </Button>
                }
            >
                <div className="space-y-3 text-sm text-ink">
                    <p>
                        El script para <strong>{installerNotice?.label}</strong> contiene su llave de acceso incrustada.
                    </p>
                    <p className="text-xs text-ink-muted">
                        Elimínalo después de ejecutarlo en la computadora; no podrá volver a recuperarse.
                    </p>
                </div>
            </ModalShell>

            {/* Modal: Confirmación de desvinculación */}
            <ModalShell
                isOpen={Boolean(revokeTarget)}
                onClose={() => !revoking && setRevokeTarget(null)}
                title="Desvincular computadora"
                maxWidth="max-w-md"
                footer={
                    <>
                        <Button variant="secondary" disabled={revoking} onClick={() => setRevokeTarget(null)}>
                            Cancelar
                        </Button>
                        <Button variant="danger" loading={revoking} onClick={handleConfirmRevoke}>
                            Desvincular ahora
                        </Button>
                    </>
                }
            >
                <p className="text-sm text-ink">
                    ¿Seguro que deseas desvincular <strong>{revokeTarget?.label}</strong> (
                    <span className="font-mono">{revokeTarget?.agentId || 'pendiente'}</span>)? Dejará de recibir
                    impresiones de inmediato.
                </p>
            </ModalShell>

            {/* Modal: Computadoras sin protección bloqueando modo estricto */}
            <ModalShell
                isOpen={Boolean(enforceConfirm)}
                onClose={() => !updatingMode && setEnforceConfirm(null)}
                title="Hay computadoras con versión anterior conectadas"
                maxWidth="max-w-md"
                footer={
                    <>
                        <Button variant="secondary" disabled={updatingMode} onClick={() => setEnforceConfirm(null)}>
                            Cancelar
                        </Button>
                        <Button
                            variant="danger"
                            loading={updatingMode}
                            onClick={() => applyAuthMode('enforce', true)}
                        >
                            Activar de todos modos
                        </Button>
                    </>
                }
            >
                <div className="space-y-3 text-sm text-ink">
                    <p>
                        Estas computadoras aún no fueron vinculadas con código y dejarán de imprimir si activas la
                        protección completa ahora:
                    </p>
                    <ul className="list-disc pl-5 font-mono text-xs space-y-1">
                        {(enforceConfirm?.blockingAgents || []).map((name) => (
                            <li key={name}>{name}</li>
                        ))}
                    </ul>
                    <p className="text-xs text-ink-muted">
                        Recomendación: vincúlalas primero con <strong>Conectar nueva computadora</strong> y luego activa
                        la protección completa.
                    </p>
                </div>
            </ModalShell>
        </section>
    );
}
