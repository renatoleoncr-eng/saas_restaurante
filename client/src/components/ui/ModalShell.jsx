import React, { useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useModalBackHandler } from '../../hooks/useModalBackHandler';
import { cn } from '../../utils/cn';

// Pila de modales activos para coordinar el evento Escape en modales anidados
const activeModalIds = [];

const SIZE_MAP = {
    sm: 'max-w-md',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl'
};

function ModalShellOpen({
    onClose,
    title,
    subtitle,
    icon,
    children,
    footer,
    size = 'md',
    closeOnEsc = true,
    closeOnBackdrop = true,
    className = '',
    headerVariant = 'default', // 'default' | 'brand'
    zIndexClass = 'z-[100]'
}) {
    const titleId = useId();
    const modalId = useId();

    // 1. Gestión de la pila de modales
    useEffect(() => {
        activeModalIds.push(modalId);
        return () => {
            const idx = activeModalIds.indexOf(modalId);
            if (idx !== -1) {
                activeModalIds.splice(idx, 1);
            }
        };
    }, [modalId]);

    // 2. Escape seguro: solo el modal en la cima de la pila captura y cierra
    useEffect(() => {
        if (!closeOnEsc) return;

        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                const isTopModal = activeModalIds[activeModalIds.length - 1] === modalId;
                if (isTopModal) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.stopImmediatePropagation) {
                        e.stopImmediatePropagation();
                    }
                    onClose?.();
                }
            }
        };

        window.addEventListener('keydown', handleKeyDown, { capture: true });
        return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
    }, [closeOnEsc, modalId, onClose]);

    const maxWidthClass = SIZE_MAP[size] || SIZE_MAP.md;

    const modalContent = (
        <div
            className={cn('fixed inset-0 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs overscroll-none select-none', zIndexClass)}
            onClick={closeOnBackdrop ? () => onClose?.() : undefined}
            role="presentation"
        >
            <div
                className={cn('bg-white dark:bg-slate-900 text-gray-900 dark:text-slate-100 rounded-2xl shadow-2xl w-full max-h-[92dvh] flex flex-col overflow-hidden border border-gray-200 dark:border-slate-800', maxWidthClass, className)}
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-labelledby={title ? titleId : undefined}
            >
                {/* Header */}
                {(title || icon) && (
                    <div
                        className={cn(
                            'flex justify-between items-center px-5 py-4 border-b shrink-0',
                            headerVariant === 'brand'
                                ? 'bg-blue-600 text-white border-blue-700'
                                : 'bg-gray-50/70 dark:bg-slate-800/70 border-gray-200 dark:border-slate-800'
                        )}
                    >
                        <div className="flex items-center gap-2.5 min-w-0 pr-2">
                            {icon && <span className="shrink-0">{icon}</span>}
                            <div className="min-w-0">
                                <h3
                                    id={titleId}
                                    className={cn(
                                        'text-base sm:text-lg font-bold truncate leading-tight',
                                        headerVariant === 'brand' ? 'text-white' : 'text-gray-800 dark:text-slate-100'
                                    )}
                                >
                                    {title}
                                </h3>
                                {subtitle && (
                                    <p
                                        className={cn(
                                            'text-xs truncate mt-0.5',
                                            headerVariant === 'brand' ? 'text-blue-100' : 'text-gray-500 dark:text-slate-400'
                                        )}
                                    >
                                        {subtitle}
                                    </p>
                                )}
                            </div>
                        </div>

                        <button
                            type="button"
                            onClick={() => onClose?.()}
                            aria-label="Cerrar modal"
                            className={cn(
                                'p-1.5 rounded-lg transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 cursor-pointer',
                                headerVariant === 'brand'
                                    ? 'text-white/80 hover:text-white hover:bg-white/10 focus-visible:ring-white'
                                    : 'text-gray-500 hover:text-gray-700 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 focus-visible:ring-blue-500'
                            )}
                        >
                            <X size={20} />
                        </button>
                    </div>
                )}

                {/* Body con scroll contenido */}
                <div className="p-5 sm:p-6 overflow-y-auto flex-1 overscroll-contain">
                    {children}
                </div>

                {/* Footer opcional */}
                {footer && (
                    <div className="px-5 py-3.5 bg-gray-50/80 dark:bg-slate-800/80 border-t border-gray-200 dark:border-slate-800 flex justify-end items-center gap-2.5 shrink-0">
                        {footer}
                    </div>
                )}
            </div>
        </div>
    );

    if (typeof document === 'undefined') return null;
    return createPortal(modalContent, document.body);
}

/**
 * ModalShell Component
 * Integra useModalBackHandler de manera segura y solo monta el árbol interno
 * cuando isOpen === true.
 */
export default function ModalShell({ isOpen, onClose, ...props }) {
    useModalBackHandler(Boolean(isOpen), onClose);

    if (!isOpen) return null;
    return <ModalShellOpen onClose={onClose} {...props} />;
}
