import React from 'react';
import { cn } from '../../utils/cn';

const STATUS_MAP = {
    // Libres / Disponibles
    free: { label: 'Libre', bg: 'bg-emerald-50 dark:bg-emerald-950/40', text: 'text-emerald-700 dark:text-emerald-300', border: 'border-emerald-200 dark:border-emerald-800', dot: 'bg-emerald-500' },
    available: { label: 'Disponible', bg: 'bg-emerald-50 dark:bg-emerald-950/40', text: 'text-emerald-700 dark:text-emerald-300', border: 'border-emerald-200 dark:border-emerald-800', dot: 'bg-emerald-500' },

    // Ocupadas / Abiertas
    occupied: { label: 'Ocupada', bg: 'bg-blue-50 dark:bg-blue-950/40', text: 'text-blue-700 dark:text-blue-300', border: 'border-blue-200 dark:border-blue-800', dot: 'bg-blue-500' },
    open: { label: 'Abierta', bg: 'bg-blue-50 dark:bg-blue-950/40', text: 'text-blue-700 dark:text-blue-300', border: 'border-blue-200 dark:border-blue-800', dot: 'bg-blue-500' },

    // Cocina / En preparación / Pendiente
    pending: { label: 'Pendiente', bg: 'bg-orange-50 dark:bg-orange-950/40', text: 'text-orange-700 dark:text-orange-300', border: 'border-orange-200 dark:border-orange-800', dot: 'bg-orange-500' },
    preparing: { label: 'En preparación', bg: 'bg-[var(--status-preparing-bg)]', text: 'text-[var(--status-preparing-text)]', border: 'border-amber-300 dark:border-amber-700', dot: 'bg-amber-500' },

    // Listo / Entregado / Pagado
    ready: { label: 'Listo', bg: 'bg-[var(--status-ready-bg)]', text: 'text-[var(--status-ready-text)]', border: 'border-emerald-300 dark:border-emerald-700', dot: 'bg-emerald-500' },
    served: { label: 'Entregado', bg: 'bg-[var(--status-free-bg)]', text: 'text-[var(--status-free-text)]', border: 'border-emerald-200 dark:border-emerald-800', dot: 'bg-emerald-600' },
    paid: { label: 'Pagado', bg: 'bg-teal-50 dark:bg-teal-950/40', text: 'text-teal-700 dark:text-teal-300', border: 'border-teal-200 dark:border-teal-800', dot: 'bg-teal-500' },

    // Anulado / Deuda / Alerta
    cancelled: { label: 'Anulado', bg: 'bg-red-50 dark:bg-red-950/40', text: 'text-red-700 dark:text-red-300', border: 'border-red-200 dark:border-red-800', dot: 'bg-red-500' },
    debt: { label: 'Con Deuda', bg: 'bg-red-50 dark:bg-red-950/40', text: 'text-red-700 dark:text-red-300', border: 'border-red-200 dark:border-red-800', dot: 'bg-red-500' },
    alert: { label: 'Alerta', bg: 'bg-red-50 dark:bg-red-950/40', text: 'text-red-700 dark:text-red-300', border: 'border-red-200 dark:border-red-800', dot: 'bg-red-500' },

    // Cerrado / Inactivo / Neutro
    closed: { label: 'Cerrado', bg: 'bg-gray-100 dark:bg-gray-800', text: 'text-gray-700 dark:text-gray-300', border: 'border-gray-200 dark:border-gray-700', dot: 'bg-gray-400' },
    neutral: { label: 'General', bg: 'bg-gray-100 dark:bg-gray-800', text: 'text-gray-700 dark:text-gray-300', border: 'border-gray-200 dark:border-gray-700', dot: 'bg-gray-400' }
};

export default function StatusBadge({
    status,
    label,
    dot = true,
    pulse = false,
    size = 'md',
    className = ''
}) {
    const config = STATUS_MAP[status] || {
        label: label || status || 'Estado',
        bg: 'bg-gray-100 dark:bg-gray-800',
        text: 'text-gray-700 dark:text-gray-300',
        border: 'border-gray-200 dark:border-gray-700',
        dot: 'bg-gray-400'
    };

    const displayText = label || config.label;
    const sizeClasses = size === 'sm'
        ? 'text-[11px] px-2 py-0.5 gap-1'
        : 'text-xs px-2.5 py-1 gap-1.5';

    return (
        <span className={cn('inline-flex items-center font-medium rounded-full border', config.bg, config.text, config.border, sizeClasses, className)}>
            {dot && (
                <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', config.dot, pulse && 'animate-pulse')} aria-hidden="true" />
            )}
            <span className="truncate">{displayText}</span>
        </span>
    );
}
