---
phase: 15
plan: 3
wave: 2
depends_on:
  - 02-PLAN-ICM_CATALOG_SYSTEM_MAP
files_modified:
  - map/objects/impresion/print-job.md
  - map/objects/impresion/print-agent-token.md
  - map/objects/salon-operacion/account.md
  - map/objects/salon-operacion/order.md
  - map/objects/caja-sunat/cash-session.md
  - map/objects/caja-sunat/invoice.md
  - map/processes/CONTEXT.md
  - map/processes/print-queue-dispatch.md
  - map/processes/order-to-kitchen.md
  - map/processes/checkout-and-sunat.md
  - map/effects/CONTEXT.md
  - map/AGENTS.md
autonomous: true
user_setup: []

must_haves:
  truths:
    - "High-churn object cards (impresion, salon-operacion, caja-sunat) are verified against server/models/index.js with exact line citations and first-order Hits / Does not hit waterfalls"
    - "Core runtime processes have verified step-by-step cards citing exact routes and utils"
    - "map/effects/CONTEXT.md maps both internal blast radius and external consumers (VPS /home/ubuntu/apps/gestion_makala, Windows print-agent scheduled task, SUNAT Hub)"
    - "Cold Walk Test passes under 8,000 tokens per lookup and python -I map/_tools/links.py reports 0 errors"
  artifacts:
    - "6 verified object cards with line citations and regenerated cluster _index.md files"
    - "3 verified process cards in map/processes/"
    - "map/effects/CONTEXT.md change-impact index"
---

# Plan 15.3: High-Churn Object Verification, Processes & Change-Impact Index (ICM Slices 2-5)

<objective>
Hydrate and verify the highest-churn object cards (`impresion`, `salon-operacion`, `caja-sunat`), document the 3 most critical runtime processes, build the bidirectional change-impact index (`map/effects/CONTEXT.md`), and validate the full workspace with the ICM Cold Walk Test.

Purpose: Turn the scaffolded map into a high-leverage operational guide that prevents regressions when editing orders, printing, or billing.
Output: Verified object cards, process cards, `map/effects/CONTEXT.md`, and passing Walk Test.
</objective>

<context>
Load for context:
- .agents/skills/icm-architect/references/system-map.md (Slices 2-5 & Walk test)
- map/AGENTS.md
- server/models/index.js
- server/routes/operation.routes.js
- server/routes/billing.routes.js
- server/routes/config.routes.js
- print-agent.js
</context>

<tasks>

<task type="auto">
  <name>Task 1: Verify High-Churn Object Cards (Slice 2)</name>
  <files>map/objects/impresion/print-job.md, map/objects/impresion/print-agent-token.md, map/objects/salon-operacion/account.md, map/objects/salon-operacion/order.md, map/objects/caja-sunat/cash-session.md, map/objects/caja-sunat/invoice.md</files>
  <action>
    Inspect exact definitions and line numbers in `server/models/index.js` and owning routes/utils for these 6 load-bearing models:
    - `PrintJob`, `PrintAgentToken` (`impresion/`)
    - `Account`, `Order` (`salon-operacion/`)
    - `CashSession`, `Invoice` (`caja-sunat/`)

    Update each card with all 7 required System Map sections:
    1. One sentence (product name + code name)
    2. Why this shape
    3. Shape + exact `path:line` citations
    4. Connected to (`owns`, `owned-by`, `joins`, `looks-like-but-is-not`)
    5. If you change this (`Hits` / `Does not hit` — first-order only)
    6. Surfaces table
    7. See (source file link)
    Mark frontmatter `status: verified` with current date and git commit hash (`git rev-parse --short HEAD`).
    Regenerate `_index.md` for `impresion`, `salon-operacion`, and `caja-sunat` using `python -I map/_tools/index.py`.

    AVOID: Marking any card `verified` without exact `path:line` citations, or copying field-by-field schema dumps instead of load-bearing constraints.
  </action>
  <verify>All 6 cards contain `status: verified`, valid `server/models/index.js:<line>` citations, and updated `_index.md` files.</verify>
  <done>6 highest-churn object cards verified against live source code.</done>
</task>

<task type="auto">
  <name>Task 2: Write Core Process Cards & Bidirectional Change-Impact Index (Slices 3 & 4)</name>
  <files>map/processes/CONTEXT.md, map/processes/print-queue-dispatch.md, map/processes/order-to-kitchen.md, map/processes/checkout-and-sunat.md, map/effects/CONTEXT.md, map/AGENTS.md</files>
  <action>
    1. Create `map/processes/CONTEXT.md` and 3 verified process cards (citing exact `path:line` in `server/routes/` and `server/utils/`):
       - `print-queue-dispatch.md`: Enqueue `PrintJob` -> `print-agent.js` poll/auth (`PrintAgentToken`) -> `print_raw.ps1` -> ack/retry.
       - `order-to-kitchen.md`: `POST /api/operations/...` -> stock/recipe validation -> `Order` creation -> Socket.IO emit (`CocinaBarraView`) + optional `PrintJob`.
       - `checkout-and-sunat.md`: `Account` payment (`Payment` + `CashSession`) -> optional SUNAT `Invoice` emission (`BillingConfig`).
    2. Create `map/effects/CONTEXT.md` mapping:
       - "If you are changing X, open these cards" (Models, Printing, Multi-tenant isolation, Billing/SUNAT, UI Modals/Theme).
       - External consumers pointing INTO this repo: VPS deploy path (`/home/ubuntu/apps/gestion_makala`, Docker container `restaurante-prod`), Windows Print Agent Scheduled Task (`task_print_agent.xml` -> `print-agent.js`), and `instalar_servicio_impresion.ps1` downloading from `/api/config/printers/agent-js`.
    3. Add `processes/` and `effects/CONTEXT.md` routing rows to `map/AGENTS.md`.

    AVOID: Duplicating full waterfalls inside `map/effects/CONTEXT.md` (keep it as a catalog pointing to the owning cards).
  </action>
  <verify>All process cards and `map/effects/CONTEXT.md` exist and link cleanly to object cards.</verify>
  <done>Core processes and bidirectional change-impact index are wired into `map/AGENTS.md`.</done>
</task>

<task type="auto">
  <name>Task 3: Cold Walk Test & Link Validation (Slice 5)</name>
  <files>map/AGENTS.md</files>
  <action>
    Run the ICM System Map Walk Test:
    1. Execute `python -I map/_tools/links.py` and verify 0 broken links across `map/`, plus validate every relative link in root `AGENTS.md` and `@./AGENTS.md` in `GEMINI.md`.
    2. Verify token budget: measure combined character/word size of `AGENTS.md` + `map/AGENTS.md` + `map/effects/CONTEXT.md` + 1 verified object card (confirm well under ~8,000 tokens / ~32,000 chars).
    3. Verify every `See` link lands on an actual source file in `server/`, `client/`, or root `print-agent.js`.
    4. Fix any broken link or bloated routing file until the Walk Test passes 100%.

    AVOID: Adding explanatory prose to work around a broken link; fix the link or file structure instead.
  </action>
  <verify>`python -I map/_tools/links.py` exits 0 with 0 broken links; combined Walk Test read stays well under 8,000 tokens.</verify>
  <done>ICM System Map passes Cold Walk Test and automated link verification.</done>
</task>

</tasks>

<verification>
After all tasks, verify:
- [ ] `python -I map/_tools/links.py` passes with 0 errors
- [ ] 6 high-churn object cards have `status: verified` + exact `path:line` citations
- [ ] 3 process cards and `map/effects/CONTEXT.md` exist and route cleanly from `map/AGENTS.md`
- [ ] Combined Walk Test context stays under 8,000 tokens
</verification>

<success_criteria>
- [ ] All tasks verified
- [ ] Must-haves confirmed
</success_criteria>
