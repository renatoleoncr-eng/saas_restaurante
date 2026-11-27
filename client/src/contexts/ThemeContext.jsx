import React, { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react';
import { useRestaurant } from './RestaurantContext';

const ThemeContext = createContext({
    theme: 'light',
    setTheme: () => {},
    toggleTheme: () => {}
});

export const ThemeProvider = ({ children }) => {
    // Lectura defensiva de RestaurantContext (puede no estar montado en rutas públicas)
    let restaurantContext = null;
    try {
        restaurantContext = useRestaurant();
    } catch {
        restaurantContext = null;
    }

    const tenantInfo = restaurantContext?.tenantInfo;
    const config = restaurantContext?.config;

    const [theme, setThemeState] = useState(() => {
        try {
            const saved = localStorage.getItem('restaurante_theme');
            return saved === 'dark' ? 'dark' : 'light';
        } catch {
            return 'light';
        }
    });

    useEffect(() => {
        try {
            localStorage.setItem('restaurante_theme', theme);
        } catch {
            // Ignorar errores de storage en navegadores privados
        }

        if (theme === 'dark') {
            document.documentElement.classList.add('dark');
            document.documentElement.style.colorScheme = 'dark';
        } else {
            document.documentElement.classList.remove('dark');
            document.documentElement.style.colorScheme = 'light';
        }
    }, [theme]);

    // Acento de marca opcional por restaurante (tenant)
    useEffect(() => {
        const customColor = tenantInfo?.primaryColor || config?.primaryColor;
        if (customColor && typeof customColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(customColor)) {
            document.documentElement.style.setProperty('--brand-primary', customColor);
        }
    }, [tenantInfo?.primaryColor, config?.primaryColor]);

    const setTheme = useCallback((newTheme) => {
        setThemeState(newTheme === 'dark' ? 'dark' : 'light');
    }, []);

    const toggleTheme = useCallback(() => {
        setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
    }, []);

    const value = useMemo(() => ({
        theme,
        setTheme,
        toggleTheme
    }), [theme, setTheme, toggleTheme]);

    return (
        <ThemeContext.Provider value={value}>
            {children}
        </ThemeContext.Provider>
    );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useTheme = () => useContext(ThemeContext);
