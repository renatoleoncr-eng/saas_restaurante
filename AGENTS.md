# Gestión Restaurante (Makala / Mak Suites)

Multi-tenant Restaurant Management SaaS: Node.js/Express + Sequelize/MySQL backend, React/Tailwind frontend, and local Windows thermal print agent.

## Where things live

| Path | Role |
|---|---|
| [map/AGENTS.md](map/AGENTS.md) | **System Map**: models, core processes, and change-impact index |
| `server/` | Express API (`routes/`), Sequelize models (`models/index.js`), utils & tests |
| `client/` | React + Vite + Tailwind UI (`src/views/`, `src/components/`) |
| [client/DESIGN_SYSTEM.md](client/DESIGN_SYSTEM.md) | UI tokens, dark mode, `ModalShell`, `Button`, `StatusBadge` standards |
| `print-agent.js` | Local Windows thermal print agent (**DO NOT MOVE** — 5 hardwired referrers) |
| [.gsd/STATE.md](.gsd/STATE.md) | Active GSD phase status, checkpoints, and accumulated decisions |
| `tests/` | E2E and print-agent mock tests |
| `nginx/`, `Dockerfile`, `docker-compose.yml` | Production deployment config (VPS `/home/ubuntu/apps/gestion_makala`) |
| `_archive/` | Legacy one-off root scripts (never load into normal agent context) |

## Route by task

| If you need to... | Go to |
|---|---|
| Understand a model, route, or blast radius | [map/AGENTS.md](map/AGENTS.md) |
| Check what breaks before editing code | [map/effects/CONTEXT.md](map/effects/CONTEXT.md) |
| Build or edit UI views/modals | [client/DESIGN_SYSTEM.md](client/DESIGN_SYSTEM.md) |
| Check active phase or resume GSD work | [.gsd/STATE.md](.gsd/STATE.md) |
| Run print-agent or installer changes | [map/objects/impresion/print-job.md](map/objects/impresion/print-job.md) |

## Guardrails

- Keep this file under 60 lines (routing only; no payload).
- Never expose DB ports publicly in `docker-compose.yml` (`127.0.0.1:` only).
- Stage Git changes explicitly (`git add <files>`); never `git add .`.
