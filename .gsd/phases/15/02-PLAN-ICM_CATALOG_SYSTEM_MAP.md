---
phase: 15
plan: 2
wave: 1
depends_on: []
files_modified:
  - AGENTS.md
  - GEMINI.md
  - map/AGENTS.md
  - map/CONTEXT.md
  - map/_meta/schema.md
  - map/_templates/object.md
  - map/_templates/process.md
  - map/_tools/index.py
  - map/_tools/links.py
  - map/objects/CONTEXT.md
autonomous: true
user_setup: []

must_haves:
  truths:
    - "A cold agent opening root AGENTS.md answers 'where am I' and 'where do I go for task X' in under 60 lines"
    - "GEMINI.md is a one-line pointer (@./AGENTS.md) with zero duplicated content"
    - "All 32 Sequelize models are cataloged as stub object cards across 6 clusters with auto-generated _index.md files"
    - "python -I map/_tools/links.py passes with zero broken links"
  artifacts:
    - "AGENTS.md (<60 lines) and GEMINI.md (1 line) at root"
    - "map/AGENTS.md, map/CONTEXT.md, map/_meta/schema.md, map/_templates/, map/_tools/"
    - "map/objects/<cluster>/_index.md generated for all 6 clusters"
---

# Plan 15.2: Root Entry Catalog & System Map Scaffold (ICM Slice 1)

<objective>
Establish the L0/L1 ICM routing layer (`AGENTS.md` + `GEMINI.md` pointer) and scaffold the `map/` System Map catalog with stub cards for all 32 Sequelize models across 6 functional clusters.

Purpose: Give any future AI agent instant orientation and 2-hop navigation across the entire restaurant SaaS codebase without loading monolithic files.
Output: Root `AGENTS.md`, `GEMINI.md`, and complete `map/` catalog with generated cluster indexes.
</objective>

<context>
Load for context:
- .agents/skills/icm-architect/SKILL.md
- .agents/skills/icm-architect/references/core.md
- .agents/skills/icm-architect/references/system-map.md
- .agents/skills/icm-architect/assets/templates/entry.md
- server/models/index.js
</context>

<tasks>

<task type="auto">
  <name>Task 1: Create Root AGENTS.md and GEMINI.md Pointer</name>
  <files>AGENTS.md, GEMINI.md</files>
  <action>
    1. Create `AGENTS.md` at the project root (strictly under 60 lines, UTF-8) containing ONLY:
       - One-sentence identity: Multi-tenant Restaurant Management SaaS (Makala / Mak Suites) with Node/Express + Sequelize/MySQL backend, React/Tailwind frontend, and local Windows print agent.
       - "Where things live" table routing to: `server/`, `client/`, `print-agent.js`, `map/` (System Map), `client/DESIGN_SYSTEM.md`, `.gsd/STATE.md`, `.agents/skills/`, `tests/`.
       - "Route by task" table (e.g., changing a model/API -> `map/AGENTS.md`, UI work -> `client/DESIGN_SYSTEM.md`, deploy -> `.gemini` `deploy-restaurante` skill, active phase state -> `.gsd/STATE.md`).
    2. Create `GEMINI.md` at the project root containing exactly one line: `@./AGENTS.md`.

    AVOID: Putting business logic, architecture essays, or code snippets inside `AGENTS.md` (ICM Invariant #2: routing only, zero content payload).
  </action>
  <verify>`(Get-Content AGENTS.md -Encoding UTF8).Count -le 60` and `Get-Content GEMINI.md -Encoding UTF8` equals `@./AGENTS.md`.</verify>
  <done>Root entry catalog and Gemini pointer exist, stay under 60 lines, and contain only routing pointers.</done>
</task>

<task type="auto">
  <name>Task 2: Scaffold map/ Foundation (Catalog, Schema, Templates, Tools)</name>
  <files>map/AGENTS.md, map/CONTEXT.md, map/_meta/schema.md, map/_templates/object.md, map/_templates/process.md, map/_tools/index.py, map/_tools/links.py, map/objects/CONTEXT.md</files>
  <action>
    1. Copy `object.md` and `process.md` from `.agents/skills/icm-architect/assets/templates/` into `map/_templates/`.
    2. Copy `index.py` and `links.py` from `.agents/skills/icm-architect/scripts/` into `map/_tools/`.
    3. Create `map/_meta/schema.md` defining the closed node types (`object`, `process`), allowed `universe` values (`live`, `leftover`, `ghost`), allowed `status` values (`stub`, `verified`, `stale`), and kebab-case slug convention.
    4. Create `map/AGENTS.md` (L0 of the map, <45 lines) with cluster routing and a compact "Name collisions" table (product term vs code identifier, e.g., Comanda/Mesa = `Account` + `Order`, Cocina/Barra = `CocinaBarraView` + `PrintJob`, Boleta/Factura SUNAT = `Invoice` + `BillingConfig`, Turno de Caja = `CashSession`).
    5. Create `map/CONTEXT.md` explaining how to walk the map, the 3 universes, and how to regenerate indexes (`python -I map/_tools/index.py`).
    6. Create `map/objects/CONTEXT.md` listing the 6 noun clusters and their one-line scope.

    AVOID: Creating empty `map/processes/` or `map/effects/` directories in this plan (ICM System Map rule: never create empty folders before populating them in Plan 15.3).
  </action>
  <verify>All 8 files exist and `python -I map/_tools/links.py` runs without syntax errors.</verify>
  <done>`map/` foundation matches ICM System Map skeleton with zero empty directories.</done>
</task>

<task type="auto">
  <name>Task 3: Create 32 Object Stub Cards & Generate Cluster Indexes</name>
  <files>map/objects/tenancy-auth/*.md, map/objects/salon-operacion/*.md, map/objects/catalogo-inventario/*.md, map/objects/caja-sunat/*.md, map/objects/impresion/*.md, map/objects/marketing-personal/*.md</files>
  <action>
    Generate frontmatter stub cards (`status: stub`, `universe: live`, `entity: server/models/index.js`, with `# ModelName` heading and exact line citation) deterministically via a one-shot Python script reading `sequelize.define(...)` from `server/models/index.js`, grouped into 6 clusters:
    1. `tenancy-auth/`: `tenant.md`, `user.md`, `restaurant-config.md`, `setting.md`, `audit-log.md`
    2. `salon-operacion/`: `area.md`, `table.md`, `account.md`, `order.md`, `reservation.md`
    3. `catalogo-inventario/`: `product.md`, `product-variant.md`, `daily-menu.md`, `ingredient.md`, `recipe.md`, `ingredient-movement.md`, `product-movement.md`
    4. `caja-sunat/`: `cash-session.md`, `payment.md`, `expense.md`, `billing-config.md`, `invoice.md`
    5. `impresion/`: `print-job.md`, `print-agent-token.md`, `print-agent-pairing-code.md`
    6. `marketing-personal/`: `promotion.md`, `promotion-group.md`, `drink-promotion.md`, `drink-promotion-item.md`, `drink-item-recipe.md`, `qr-account.md`, `attendance.md`

    Then run `python -I map/_tools/index.py objects/tenancy-auth objects/salon-operacion objects/catalogo-inventario objects/caja-sunat objects/impresion objects/marketing-personal` to auto-generate all 6 `_index.md` files, and validate both `python -I map/_tools/links.py` (for `map/`) AND all relative links in root `AGENTS.md` + `@./AGENTS.md` in `GEMINI.md`.

    AVOID: Hand-editing any `_index.md` file (ICM Invariant #9: generated indexes are rebuilt by script, never hand-edited) or writing 32 stub files one by one manually.
  </action>
  <verify>`python -I map/_tools/links.py` passes with 0 broken links, root `AGENTS.md`/`GEMINI.md` links resolve, and 6 `_index.md` files exist totaling 32 object entries.</verify>
  <done>All 32 models are indexed across 6 clusters and navigable in ≤2 hops from root `AGENTS.md`.</done>
</task>

</tasks>

<verification>
After all tasks, verify:
- [ ] Root `AGENTS.md` (<60 lines) and `GEMINI.md` (`@./AGENTS.md`) exist
- [ ] 6 cluster `_index.md` files generated by `index.py` cover all 32 models
- [ ] `python -I map/_tools/links.py` passes cleanly
- [ ] No empty `processes/` or `effects/` folders exist yet
</verification>

<success_criteria>
- [ ] All tasks verified
- [ ] Must-haves confirmed
</success_criteria>
