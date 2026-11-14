import React from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '../../utils/cn';

export const Button = React.forwardRef(({
    variant = 'primary',
    size = 'md',
    loading = false,
    loadingText,
    disabled = false,
    type = 'button',
    icon,
    className = '',
    children,
    ...props
}, ref) => {
    const baseStyles = 'inline-flex items-center justify-center font-medium rounded-lg transition-colors select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 disabled:opacity-50 disabled:cursor-not-allowed';

    const sizeStyles = {
        sm: 'min-h-[36px] px-3 py-1.5 text-xs gap-1.5',
        md: 'min-h-[40px] px-4 py-2 text-sm gap-2',
        lg: 'min-h-[46px] px-5 py-2.5 text-base gap-2.5'
    };

    const variantStyles = {
        primary: 'bg-blue-600 text-white hover:bg-blue-700 active:bg-blue-800 shadow-sm',
        secondary: 'bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 active:bg-gray-100 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700 dark:hover:bg-slate-700 shadow-sm',
        danger: 'bg-red-600 text-white hover:bg-red-700 active:bg-red-800 shadow-sm',
        success: 'bg-emerald-600 text-white hover:bg-emerald-700 active:bg-emerald-800 shadow-sm',
        outline: 'border border-blue-600 text-blue-600 hover:bg-blue-50 active:bg-blue-100 dark:border-blue-400 dark:text-blue-400 dark:hover:bg-blue-950/40',
        ghost: 'text-gray-600 hover:bg-gray-100 active:bg-gray-200 dark:text-slate-300 dark:hover:bg-slate-800'
    };

    const chosenSize = sizeStyles[size] || sizeStyles.md;
    const chosenVariant = variantStyles[variant] || variantStyles.primary;

    return (
        <button
            ref={ref}
            type={type}
            disabled={disabled || loading}
            aria-busy={loading || undefined}
            className={cn(baseStyles, chosenSize, chosenVariant, className)}
            {...props}
        >
            {loading ? (
                <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    {loadingText || children}
                </>
            ) : (
                <>
                    {icon && <span className="shrink-0">{icon}</span>}
                    {children}
                </>
            )}
        </button>
    );
});

Button.displayName = 'Button';
export default Button;
