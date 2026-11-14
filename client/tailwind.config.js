/** @type {import('tailwindcss').Config} */
export default {
    darkMode: 'class',
    content: [
        "./index.html",
        "./src/**/*.{js,ts,jsx,tsx}",
    ],
    theme: {
        extend: {
            colors: {
                surface: {
                    app: 'var(--surface-app)',
                    card: 'var(--surface-card)',
                    elevated: 'var(--surface-elevated)',
                    muted: 'var(--surface-muted)'
                },
                ink: {
                    primary: 'var(--text-primary)',
                    secondary: 'var(--text-secondary)',
                    muted: 'var(--text-muted)'
                },
                brand: {
                    DEFAULT: 'var(--brand-primary)',
                    hover: 'var(--brand-primary-hover)',
                    soft: 'var(--brand-soft)'
                }
            }
        },
    },
    plugins: [],
}
