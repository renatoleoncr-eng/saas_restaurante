# Project State

- Current Phase: 8 (Sistema de Diseño Semántico, Primitivas UI Blindadas y Guía Agent-Ready)
- Current Plan: 3
- Status: COMPLETED (100%)
- Target Release: Fase 8 - Sistema de Diseño Semántico y Componentes UI Base

## Plans in Phase 8:
1. `01-PLAN.md` (Wave 1: Tokens semánticos aislados + Tailwind darkMode: 'class' + ThemeContext + DESIGN_SYSTEM.md) - ✅ COMPLETED (Summary: `01-SUMMARY.md`)
2. `02-PLAN.md` (Wave 2: Helper cn.js + Primitivas UI Button, StatusBadge y ModalShell con z-[100] y useModalBackHandler) - ✅ COMPLETED (Summary: `02-SUMMARY.md`)
3. `03-PLAN.md` (Wave 3: ThemeProvider en App.jsx + Migración piloto PasswordChangeModal con CharCount y estado submitting) - ✅ COMPLETED (Summary: `03-SUMMARY.md`)

## Accumulated Decisions:
- Tailwind v3 configurado con `darkMode: 'class'` y paletas semánticas (`surface`, `ink`, `brand`).
- `html, body, #root` y modales de turnos (`.session-modal-*`) conservan 100% sus estilos originales para garantizar cero regresiones en salón, cocina y caja.
- `ModalShell` incorpora `useModalBackHandler` para soporte del botón físico/gestual Atrás en Android/móviles de mozos.
- `ModalShell` utiliza `z-[100]` por defecto y pila `activeModalIds` para que `Escape` solo cierre el modal superior cuando se abre anidado sobre `UserManagementModal` (`z-50`).
- `PasswordChangeModal` refactorizado con `ModalShell`, `Button` con prevención de doble submit (`loading={submitting}`) y contadores `<CharCount>` en todos sus campos.
