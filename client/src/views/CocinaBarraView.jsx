import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import axios from 'axios';
import {
    ChefHat,
    Wine,
    Clock,
    CheckCircle2,
    Flame,
    RefreshCw,
    RotateCcw,
    AlertTriangle,
    X
} from 'lucide-react';
import { useRestaurant } from '../contexts/RestaurantContext';
import Button from '../components/ui/Button';
import StatusBadge from '../components/ui/StatusBadge';
import { formatTableName } from '../utils/tableUtils';
import { humanizeErrorMessage } from '../utils/errorUtils';
import { cn } from '../utils/cn';

const ACTIVE_TAB_KEY = 'cocina_barra_activeTab';
const TABS = [
    { id: 'cocina', label: 'cocina', Icon: ChefHat },
    { id: 'barra', label: 'barra', Icon: Wine }
];

const STATUS_ANNOUNCEMENTS = {
    pending: 'Pendiente',
    preparing: 'En preparación',
    ready: 'Listo',
    served: 'Entregado'
};

function getInitialTab() {
    try {
        const saved = localStorage.getItem(ACTIVE_TAB_KEY);
        return saved === 'cocina' || saved === 'barra' ? saved : 'cocina';
    } catch {
        return 'cocina';
    }
}

function formatElapsed(createdAt, now) {
    const parsed = createdAt ? new Date(createdAt).getTime() : NaN;
    if (Number.isNaN(parsed)) {
        return { text: 'Ahora', minutes: 0 };
    }
    const diffMs = Math.max(0, now - parsed);
    const minutes = Math.max(0, Math.floor(diffMs / 60000));

    if (minutes < 1) {
        return { text: 'Ahora', minutes: 0 };
    }
    if (minutes < 60) {
        return { text: `${minutes} min`, minutes };
    }
    const hours = Math.floor(minutes / 60);
    const remMinutes = minutes % 60;
    return {
        text: remMinutes > 0 ? `${hours} h ${remMinutes} min` : `${hours} h`,
        minutes
    };
}

function formatSubItem(subItem) {
    if (typeof subItem === 'string') return subItem;
    if (!subItem || typeof subItem !== 'object') return '';
    const qty = subItem.quantity && subItem.quantity > 1 ? `${subItem.quantity}x ` : '';
    const name = subItem.name || subItem.productName || subItem.label || '';
    const notes = subItem.notes ? ` (${subItem.notes})` : '';
    return `${qty}${name}${notes}`.trim();
}

function computeCountsFromItems(list) {
    let cocina = 0;
    let barra = 0;
    for (const item of list) {
        if (item.station === 'barra') barra += 1;
        else if (item.station === 'cocina') cocina += 1;
    }
    return { cocina, barra, total: list.length };
}

export default function CocinaBarraView() {
    const { socket, refreshTrigger, tenantSlug } = useRestaurant();

    const [items, setItems] = useState([]);
    const [counts, setCounts] = useState({ cocina: 0, barra: 0, total: 0 });
    const [activeTab, setActiveTab] = useState(getInitialTab);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState('');
    const [liveMessage, setLiveMessage] = useState('');
    const [updatingIds, setUpdatingIds] = useState({});
    const [now, setNow] = useState(() => Date.now());

    const isMountedRef = useRef(true);
    const fetchSeqRef = useRef(0);
    const refreshTimeoutRef = useRef(null);
    const didInitialMountRef = useRef(false);
    const tabRefs = useRef({});

    useEffect(() => {
        try {
            localStorage.setItem(ACTIVE_TAB_KEY, activeTab);
        } catch {
            // Ignore storage errors
        }
    }, [activeTab]);

    const getRequestConfig = useCallback(() => {
        const headers = {};
        try {
            const token = localStorage.getItem('token');
            if (token) {
                headers.Authorization = `Bearer ${token}`;
            }
        } catch {
            // Ignore storage errors
        }

        const hostname = window.location.hostname;
        if (tenantSlug && (hostname === 'localhost' || hostname === '127.0.0.1')) {
            headers['X-Tenant-Slug'] = tenantSlug;
        }

        return { headers };
    }, [tenantSlug]);

    const fetchPendingOrders = useCallback(async ({ silent = false } = {}) => {
        const seq = ++fetchSeqRef.current;

        if (silent) {
            setRefreshing(true);
        } else {
            setLoading(true);
        }

        try {
            const res = await axios.get('/api/orders/pending', getRequestConfig());
            if (!isMountedRef.current || seq !== fetchSeqRef.current) return;

            const fetchedItems = Array.isArray(res.data?.items) ? res.data.items : [];
            const fallbackCounts = computeCountsFromItems(fetchedItems);
            const rawCounts = res.data?.counts;

            const nextCounts = rawCounts
                ? {
                    cocina: typeof rawCounts.cocina === 'number' ? rawCounts.cocina : fallbackCounts.cocina,
                    barra: typeof rawCounts.barra === 'number' ? rawCounts.barra : fallbackCounts.barra,
                    total: typeof rawCounts.total === 'number' ? rawCounts.total : fetchedItems.length
                }
                : fallbackCounts;

            setItems(fetchedItems);
            setCounts(nextCounts);
            setError('');
        } catch (err) {
            if (!isMountedRef.current || seq !== fetchSeqRef.current) return;
            setError(humanizeErrorMessage(err));
        } finally {
            if (isMountedRef.current && seq === fetchSeqRef.current) {
                setLoading(false);
                setRefreshing(false);
            }
        }
    }, [getRequestConfig]);

    const scheduleRefresh = useCallback(() => {
        if (refreshTimeoutRef.current) {
            clearTimeout(refreshTimeoutRef.current);
        }
        refreshTimeoutRef.current = setTimeout(() => {
            if (isMountedRef.current) {
                fetchPendingOrders({ silent: true });
            }
        }, 150);
    }, [fetchPendingOrders]);

    // Initial mount load + elapsed timer + 20s fallback poll
    useEffect(() => {
        isMountedRef.current = true;
        fetchPendingOrders({ silent: false });

        const clockInterval = setInterval(() => {
            if (isMountedRef.current) {
                setNow(Date.now());
            }
        }, 15000);

        const pollInterval = setInterval(() => {
            if (isMountedRef.current) {
                fetchPendingOrders({ silent: true });
            }
        }, 20000);

        return () => {
            isMountedRef.current = false;
            clearInterval(clockInterval);
            clearInterval(pollInterval);
            if (refreshTimeoutRef.current) {
                clearTimeout(refreshTimeoutRef.current);
                refreshTimeoutRef.current = null;
            }
        };
    }, [fetchPendingOrders]);

    // Socket.IO subscriptions for automatic real-time updates
    useEffect(() => {
        if (!socket) return;

        const onRealtimeUpdate = () => {
            scheduleRefresh();
        };

        socket.on('new_order', onRealtimeUpdate);
        socket.on('order_updated', onRealtimeUpdate);
        socket.on('table_updated', onRealtimeUpdate);
        socket.on('connect', onRealtimeUpdate);

        return () => {
            socket.off('new_order', onRealtimeUpdate);
            socket.off('order_updated', onRealtimeUpdate);
            socket.off('table_updated', onRealtimeUpdate);
            socket.off('connect', onRealtimeUpdate);
        };
    }, [socket, scheduleRefresh]);

    // Context refreshTrigger sync (skip initial mount duplicate)
    useEffect(() => {
        if (!didInitialMountRef.current) {
            didInitialMountRef.current = true;
            return;
        }
        scheduleRefresh();
    }, [refreshTrigger, scheduleRefresh]);

    const handleTabKeyDown = (e, currentIndex) => {
        let nextIndex = null;
        if (e.key === 'ArrowRight') {
            nextIndex = (currentIndex + 1) % TABS.length;
        } else if (e.key === 'ArrowLeft') {
            nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
        } else if (e.key === 'Home') {
            nextIndex = 0;
        } else if (e.key === 'End') {
            nextIndex = TABS.length - 1;
        }

        if (nextIndex !== null) {
            e.preventDefault();
            const targetTab = TABS[nextIndex].id;
            setActiveTab(targetTab);
            tabRefs.current[targetTab]?.focus();
        }
    };

    const handleStatusChange = async (orderId, nextStatus) => {
        if (updatingIds[orderId]) return;

        setUpdatingIds((prev) => ({ ...prev, [orderId]: true }));
        setError('');

        try {
            const res = await axios.put(
                `/api/orders/${orderId}/status`,
                { status: nextStatus },
                getRequestConfig()
            );

            if (!isMountedRef.current) return;

            if (nextStatus === 'served') {
                setItems((prev) => {
                    const remaining = prev.filter((item) => item.id !== orderId);
                    setCounts(computeCountsFromItems(remaining));
                    return remaining;
                });
                setLiveMessage('Pedido marcado como Entregado');
                fetchPendingOrders({ silent: true });
            } else {
                const updatedAt = res.data?.updatedAt || new Date().toISOString();
                setItems((prev) =>
                    prev.map((item) =>
                        item.id === orderId
                            ? { ...item, status: nextStatus, updatedAt }
                            : item
                    )
                );
                setLiveMessage(`Pedido actualizado a ${STATUS_ANNOUNCEMENTS[nextStatus] || nextStatus}`);
            }
        } catch (err) {
            if (!isMountedRef.current) return;
            setError(humanizeErrorMessage(err));
        } finally {
            if (isMountedRef.current) {
                setUpdatingIds((prev) => {
                    const next = { ...prev };
                    delete next[orderId];
                    return next;
                });
            }
        }
    };

    const visibleItems = useMemo(
        () => items.filter((item) => item.station === activeTab),
        [items, activeTab]
    );

    return (
        <section className="min-h-full bg-surface-app text-ink-primary p-4 sm:p-6">
            <div className="max-w-7xl mx-auto space-y-4">
                {/* Header */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <h1 className="text-xl sm:text-2xl font-bold text-ink-primary">
                            Cocina / Barra
                        </h1>
                        <p className="text-sm text-ink-secondary">
                            Pedidos pendientes en tiempo real ({counts.total} en espera)
                        </p>
                    </div>
                    <Button
                        variant="secondary"
                        size="sm"
                        className="min-h-[44px]"
                        loading={refreshing}
                        icon={<RefreshCw className="w-4 h-4" />}
                        onClick={() => fetchPendingOrders({ silent: true })}
                    >
                        Actualizar
                    </Button>
                </div>

                {/* Live region for screen readers */}
                <div className="sr-only" aria-live="polite" aria-atomic="true">
                    {liveMessage}
                </div>

                {/* Dismissible Error Banner */}
                {error && (
                    <div
                        role="alert"
                        className="flex items-center justify-between gap-3 rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300"
                    >
                        <div className="flex items-center gap-2 min-w-0">
                            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span className="break-words">{error}</span>
                        </div>
                        <Button
                            variant="ghost"
                            size="sm"
                            aria-label="Cerrar aviso de error"
                            className="min-h-[44px] min-w-[44px] text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/40 shrink-0"
                            onClick={() => setError('')}
                        >
                            <X className="w-4 h-4" />
                        </Button>
                    </div>
                )}

                {/* Accessible Tabs (Always visible on desktop and mobile) */}
                <div
                    role="tablist"
                    aria-label="Estaciones de preparación"
                    className="flex items-center gap-2 border-b border-[var(--border-subtle)] overflow-x-auto"
                >
                    {TABS.map((tab, index) => {
                        const isSelected = activeTab === tab.id;
                        const count = counts[tab.id] ?? 0;
                        const TabIcon = tab.Icon;

                        return (
                            <button
                                key={tab.id}
                                ref={(el) => {
                                    tabRefs.current[tab.id] = el;
                                }}
                                id={`tab-${tab.id}`}
                                type="button"
                                role="tab"
                                aria-selected={isSelected}
                                tabIndex={isSelected ? 0 : -1}
                                onClick={() => setActiveTab(tab.id)}
                                onKeyDown={(e) => handleTabKeyDown(e, index)}
                                className={cn(
                                    'min-h-[44px] shrink-0 inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-t-lg border-b-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
                                    isSelected
                                        ? 'border-brand text-brand bg-surface-card'
                                        : 'border-transparent text-ink-secondary hover:text-ink-primary hover:bg-surface-muted'
                                )}
                            >
                                <TabIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
                                <span>{tab.label}</span>
                                <span
                                    className={cn(
                                        'px-2 py-0.5 text-xs font-bold rounded-full tabular-nums',
                                        isSelected
                                            ? 'bg-brand-soft text-brand'
                                            : 'bg-surface-muted text-ink-secondary'
                                    )}
                                >
                                    {count}
                                </span>
                            </button>
                        );
                    })}
                </div>

                {/* Active Station TabPanel */}
                <div
                    role="tabpanel"
                    aria-labelledby={`tab-${activeTab}`}
                    tabIndex={visibleItems.length === 0 ? 0 : undefined}
                    className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-xl"
                >
                    {loading && items.length === 0 ? (
                        <div className="bg-surface-card border border-[var(--border-subtle)] rounded-xl p-10 text-center text-ink-secondary">
                            <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-3 text-brand" aria-hidden="true" />
                            <p className="text-sm font-medium">Cargando pedidos de {activeTab}...</p>
                        </div>
                    ) : visibleItems.length === 0 ? (
                        <div className="bg-surface-card border border-[var(--border-subtle)] rounded-xl p-10 text-center text-ink-secondary">
                            {activeTab === 'cocina' ? (
                                <ChefHat className="w-10 h-10 mx-auto mb-3 text-ink-muted" aria-hidden="true" />
                            ) : (
                                <Wine className="w-10 h-10 mx-auto mb-3 text-ink-muted" aria-hidden="true" />
                            )}
                            <p className="text-base font-semibold text-ink-primary">
                                {activeTab === 'cocina'
                                    ? 'No hay pedidos pendientes en cocina'
                                    : 'No hay pedidos pendientes en barra'}
                            </p>
                            <p className="text-sm text-ink-muted mt-1">
                                Los nuevos pedidos aparecerán aquí automáticamente.
                            </p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                            {visibleItems.map((item) => {
                                const tableLabel = formatTableName(item.table, item.table?.area || item.table?.Area);
                                const elapsed = formatElapsed(item.createdAt, now);
                                const isUpdating = !!updatingIds[item.id];
                                const subItemsList = Array.isArray(item.subItems) ? item.subItems : [];

                                return (
                                    <article
                                        key={item.id}
                                        className="bg-surface-card border border-[var(--border-subtle)] rounded-xl p-4 shadow-sm flex flex-col justify-between gap-4"
                                    >
                                        <div className="space-y-3">
                                            {/* Card Header: Table, Waiter/Time, StatusBadge */}
                                            <div className="flex items-start justify-between gap-3">
                                                <div className="min-w-0">
                                                    <h2 className="text-base font-bold text-ink-primary truncate">
                                                        {tableLabel}
                                                    </h2>
                                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs text-ink-secondary">
                                                        {item.waiterName && (
                                                            <span className="truncate">{item.waiterName}</span>
                                                        )}
                                                        <span
                                                            className={cn(
                                                                'inline-flex items-center gap-1 tabular-nums',
                                                                elapsed.minutes >= 15 && 'text-amber-600 dark:text-amber-400 font-semibold'
                                                            )}
                                                        >
                                                            <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                                            {elapsed.text}
                                                        </span>
                                                    </div>
                                                </div>
                                                <StatusBadge
                                                    status={item.status}
                                                    pulse={item.status === 'preparing'}
                                                    className="shrink-0"
                                                />
                                            </div>

                                            {/* Product Name, Quantity & Presentation */}
                                            <div className="border-t border-[var(--border-subtle)] pt-3">
                                                <div className="text-lg font-bold text-ink-primary leading-snug">
                                                    <span className="text-brand mr-1.5 tabular-nums">
                                                        {item.quantity}x
                                                    </span>
                                                    <span>{item.productName}</span>
                                                    {item.presentation && (
                                                        <span className="text-sm font-medium text-ink-secondary ml-1.5">
                                                            ({item.presentation})
                                                        </span>
                                                    )}
                                                </div>

                                                {/* SubItems (Daily Menu / 2x1 combos) */}
                                                {subItemsList.length > 0 && (
                                                    <ul className="mt-2 space-y-1 rounded-lg bg-surface-muted border border-[var(--border-subtle)] px-3 py-2 text-xs text-ink-secondary">
                                                        {subItemsList.map((sub, idx) => {
                                                            const text = formatSubItem(sub);
                                                            if (!text) return null;
                                                            return (
                                                                <li key={idx} className="flex items-start gap-1.5">
                                                                    <span aria-hidden="true" className="text-ink-muted">•</span>
                                                                    <span>{text}</span>
                                                                </li>
                                                            );
                                                        })}
                                                    </ul>
                                                )}

                                                {/* Notes */}
                                                {item.notes && String(item.notes).trim() !== '' && (
                                                    <div className="mt-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-200">
                                                        <span className="font-bold">Nota:</span> {item.notes}
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        {/* Action Buttons */}
                                        <div className="pt-1">
                                            {item.status === 'pending' && (
                                                <Button
                                                    variant="primary"
                                                    size="md"
                                                    className="w-full min-h-[44px]"
                                                    icon={<Flame className="w-4 h-4" />}
                                                    loading={isUpdating}
                                                    disabled={isUpdating}
                                                    onClick={() => handleStatusChange(item.id, 'preparing')}
                                                >
                                                    Iniciar preparación
                                                </Button>
                                            )}

                                            {item.status === 'preparing' && (
                                                <div className="flex items-center gap-2">
                                                    <Button
                                                        variant="ghost"
                                                        size="sm"
                                                        className="min-h-[44px] shrink-0"
                                                        aria-label="Volver a Pendiente"
                                                        icon={<RotateCcw className="w-4 h-4" />}
                                                        disabled={isUpdating}
                                                        onClick={() => handleStatusChange(item.id, 'pending')}
                                                    >
                                                        Volver
                                                    </Button>
                                                    <Button
                                                        variant="success"
                                                        size="md"
                                                        className="flex-1 min-h-[44px]"
                                                        icon={<CheckCircle2 className="w-4 h-4" />}
                                                        loading={isUpdating}
                                                        disabled={isUpdating}
                                                        onClick={() => handleStatusChange(item.id, 'ready')}
                                                    >
                                                        Marcar listo
                                                    </Button>
                                                </div>
                                            )}

                                            {item.status === 'ready' && (
                                                <div className="flex items-center gap-2">
                                                    <Button
                                                        variant="ghost"
                                                        size="sm"
                                                        className="min-h-[44px] shrink-0"
                                                        aria-label="Volver a En preparación"
                                                        icon={<RotateCcw className="w-4 h-4" />}
                                                        disabled={isUpdating}
                                                        onClick={() => handleStatusChange(item.id, 'preparing')}
                                                    >
                                                        Volver
                                                    </Button>
                                                    <Button
                                                        variant="primary"
                                                        size="md"
                                                        className="flex-1 min-h-[44px]"
                                                        icon={<CheckCircle2 className="w-4 h-4" />}
                                                        loading={isUpdating}
                                                        disabled={isUpdating}
                                                        onClick={() => handleStatusChange(item.id, 'served')}
                                                    >
                                                        Entregado
                                                    </Button>
                                                </div>
                                            )}
                                        </div>
                                    </article>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        </section>
    );
}
