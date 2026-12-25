import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { Shield, Download, KeyRound, Trash2, Copy, Check, AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from './ui/Button';
import ModalShell from './ui/ModalShell';
import StatusBadge from './ui/StatusBadge';
import CharCount from './common/CharCount';
import { classifyToken, formatLastSeen, canEnforce, maskToken } from '../utils/agentTokenUtils';

const MAX_LABEL_LEN = 60;

const TOKEN_STATUS_MAP = {
    active: { status: 'available', label: 'Activo', pulse: true },
    inactive: { status: 'closed', label: 'Inactivo', pulse: false },
    unused: { status: 'pending', label: 'Sin usar', pulse: false },
    revoked: { status: 'cancelled', label: 'Revocado', pulse: false }
};

function mapApiError(err, fallback) {
    const status = err?.response?.status;
    if (status === 401) return 'Tu sesión expiró. Vuelve a iniciar sesión.';
    if (status === 403) return 'Solo un administrador puede gestionar los tokens de agentes.';
    if (status === 409) return err?.response?.data?.message || err?.response?.data?.error || 'Conflicto al aplicar la operación.';
    if (status === 429) return 'Demasiados intentos. Espera un momento antes de reintentar.';
    return err?.response?.data?.error || fallback;
}

export default function AgentTokensPanel() {
    const [tokens, setTokens] = useState([]);
    const [authMode, setAuthMode] = useState('warn');
    const [unauthAgents, setUnauthAgents] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    // Create form
    const [label, setLabel] = useState('');
    const [creating, setCreating] = useState(false);

    // One-time secret modal (token only)
    const [createdTokenModal, setCreatedTokenModal] = useState(null); // { label, token }
    const [copied, setCopied] = useState(false);
    const [confirmedCopied, setConfirmedCopied] = useState(false);

    // Installer notice modal
    const [installerNotice, setInstallerNotice] = useState(null); // { label }

    // Revoke confirmation modal
    const [revokeTarget, setRevokeTarget] = useState(null);
    const [revoking, setRevoking] = useState(false);

    // Enforce confirmation modal
    const [enforceConfirm, setEnforceConfirm] = useState(null); // { blockingAgents: string[] }
    const [updatingMode, setUpdatingMode] = useState(false);

    const fetchAll = useCallback(async () => {
        try {
            const [tokensRes, modeRes] = await Promise.all([
                axios.get('/api/config/printers/agent-tokens'),
                axios.get('/api/config/printers/agent-auth-mode')
            ]);
            setTokens(Array.isArray(tokensRes.data) ? tokensRes.data : []);
            setAuthMode(modeRes.data?.mode === 'enforce' ? 'enforce' : 'warn');
            setUnauthAgents(
                Array.isArray(modeRes.data?.activeUnauthenticatedAgents)
                    ? modeRes.data.activeUnauthenticatedAgents
                    : []
            );
            setError('');
        } catch (err) {
            setError(mapApiError(err, 'No se pudo cargar la lista de tokens de agentes.'));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchAll();
        const interval = setInterval(fetchAll, 15000);
        return () => clearInterval(interval);
    }, [fetchAll]);

    const handleDownloadInstaller = async () => {
        const cleanLabel = label.trim().slice(0, MAX_LABEL_LEN);
        if (!cleanLabel) {
            setError('Ingresa una etiqueta para identificar la computadora (ej. PC Caja).');
            return;
        }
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
            setError(mapApiError(err, 'No se pudo generar el instalador autenticado.'));
        } finally {
            setCreating(false);
        }
    };

    const handleCreateTokenOnly = async () => {
        const cleanLabel = label.trim().slice(0, MAX_LABEL_LEN);
        if (!cleanLabel) {
            setError('Ingresa una etiqueta para identificar la computadora (ej. PC Caja).');
            return;
        }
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
            handleDownloadInstaller();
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
            setError(mapApiError(err, 'No se pudo revocar el token.'));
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
                setError(mapApiError(err, 'No se pudo actualizar el modo de autenticación.'));
            }
        } finally {
            setUpdatingMode(false);
        }
    };

    const handleToggleEnforce = () => {
        const nextMode = authMode === 'enforce' ? 'warn' : 'enforce';
        if (nextMode === 'enforce') {
            const check = canEnforce(
                unauthAgents.map(a => (typeof a === 'string' ? { agentId: a, authenticated: false } : a))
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
            aria-label="Autenticación de agentes de impresión"
            className="mt-6 rounded-xl border border-subtle bg-surface p-5 shadow-sm space-y-5"
        >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-subtle pb-4">
                <div className="flex items-start gap-2.5">
                    <Shield className="w-5 h-5 text-brand mt-0.5 shrink-0" />
                    <div>
                        <h4 className="font-bold text-ink text-sm sm:text-base">
                            Seguridad de Agentes de Impresión (Tokens)
                        </h4>
                        <p className="text-xs text-ink-muted">
                            Cada computadora usa su propio token. Al revocarlo, deja de recibir tickets de inmediato.
                        </p>
                    </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                    <StatusBadge
                        status={authMode === 'enforce' ? 'available' : 'pending'}
                        label={authMode === 'enforce' ? 'Token obligatorio' : 'Modo transición (warn)'}
                        size="sm"
                    />
                    <Button
                        variant={authMode === 'enforce' ? 'secondary' : 'primary'}
                        size="sm"
                        className="min-h-[44px] sm:min-h-[36px]"
                        loading={updatingMode}
                        onClick={handleToggleEnforce}
                    >
                        {authMode === 'enforce' ? 'Volver a transición' : 'Exigir token'}
                    </Button>
                    <Button
                        variant="ghost"
                        size="sm"
                        className="min-h-[44px] sm:min-h-[36px]"
                        aria-label="Actualizar lista de tokens"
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

            {/* Crear nuevo agente */}
            <div className="rounded-lg border border-subtle bg-surface-muted/40 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                    <label htmlFor="agent-token-label" className="text-xs font-bold uppercase text-ink-muted">
                        Nuevo agente (etiqueta de computadora)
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
                        icon={<Download className="w-4 h-4" />}
                        onClick={handleDownloadInstaller}
                    >
                        Descargar instalador
                    </Button>
                    <Button
                        variant="secondary"
                        size="md"
                        className="min-h-[44px] sm:min-h-[40px]"
                        loading={creating}
                        icon={<KeyRound className="w-4 h-4" />}
                        onClick={handleCreateTokenOnly}
                    >
                        Solo token
                    </Button>
                </div>
            </div>

            {/* Lista de tokens */}
            {loading ? (
                <p className="text-xs text-ink-muted py-2">Cargando tokens registrados...</p>
            ) : tokens.length === 0 ? (
                <p className="text-xs text-ink-muted py-2">
                    Aún no hay tokens creados. Crea uno y descarga el instalador en la PC del restaurante.
                </p>
            ) : (
                <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                        <thead>
                            <tr className="border-b border-subtle text-ink-muted uppercase">
                                <th className="py-2 pr-3 font-semibold">Etiqueta</th>
                                <th className="py-2 pr-3 font-semibold">Prefijo</th>
                                <th className="py-2 pr-3 font-semibold">PC vinculada</th>
                                <th className="py-2 pr-3 font-semibold">Último contacto</th>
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
                                        <td className="py-2.5 pr-3 font-medium">{tk.label}</td>
                                        <td className="py-2.5 pr-3 font-mono text-ink-muted">
                                            {maskToken(tk.tokenPrefix)}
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
                                                    Revocar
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

            {/* Modal: Token creado (visible UNA sola vez) */}
            <ModalShell
                isOpen={Boolean(createdTokenModal)}
                onClose={handleCloseTokenModal}
                title="Token creado — cópialo ahora"
                maxWidth="max-w-lg"
                footer={
                    <Button
                        variant="primary"
                        disabled={!confirmedCopied}
                        onClick={handleCloseTokenModal}
                    >
                        Cerrar
                    </Button>
                }
            >
                <div className="space-y-4 text-sm text-ink">
                    <p>
                        Este es el token para <strong>{createdTokenModal?.label}</strong>. Por seguridad se muestra{' '}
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

            {/* Modal: Aviso de instalador descargado */}
            <ModalShell
                isOpen={Boolean(installerNotice)}
                onClose={() => setInstallerNotice(null)}
                title="Instalador descargado"
                maxWidth="max-w-md"
                footer={
                    <Button variant="primary" onClick={() => setInstallerNotice(null)}>
                        Entendido
                    </Button>
                }
            >
                <div className="space-y-3 text-sm text-ink">
                    <p>
                        El instalador para <strong>{installerNotice?.label}</strong> contiene su token de acceso
                        incrustado.
                    </p>
                    <p className="text-xs text-ink-muted">
                        Guárdalo en un lugar seguro o elimínalo después de instalarlo en la computadora; el token no se
                        podrá volver a ver.
                    </p>
                </div>
            </ModalShell>

            {/* Modal: Confirmación de revocación */}
            <ModalShell
                isOpen={Boolean(revokeTarget)}
                onClose={() => !revoking && setRevokeTarget(null)}
                title="Revocar token de agente"
                maxWidth="max-w-md"
                footer={
                    <>
                        <Button variant="secondary" disabled={revoking} onClick={() => setRevokeTarget(null)}>
                            Cancelar
                        </Button>
                        <Button variant="danger" loading={revoking} onClick={handleConfirmRevoke}>
                            Revocar ahora
                        </Button>
                    </>
                }
            >
                <p className="text-sm text-ink">
                    ¿Seguro que deseas revocar el token <strong>{revokeTarget?.label}</strong>? La computadora{' '}
                    <span className="font-mono">{revokeTarget?.agentId || 'vinculada'}</span> dejará de imprimir de
                    inmediato.
                </p>
            </ModalShell>

            {/* Modal: Agentes sin token bloqueando enforce */}
            <ModalShell
                isOpen={Boolean(enforceConfirm)}
                onClose={() => !updatingMode && setEnforceConfirm(null)}
                title="Hay computadoras activas sin token"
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
                            Forzar modo estricto
                        </Button>
                    </>
                }
            >
                <div className="space-y-3 text-sm text-ink">
                    <p>
                        Las siguientes computadoras están imprimiendo sin token y dejarán de funcionar si activas el
                        modo estricto ahora:
                    </p>
                    <ul className="list-disc pl-5 font-mono text-xs space-y-1">
                        {(enforceConfirm?.blockingAgents || []).map((name) => (
                            <li key={name}>{name}</li>
                        ))}
                    </ul>
                    <p className="text-xs text-ink-muted">
                        Recomendación: instala primero el agente con token en esas PCs y luego activa el modo estricto.
                    </p>
                </div>
            </ModalShell>
        </section>
    );
}
