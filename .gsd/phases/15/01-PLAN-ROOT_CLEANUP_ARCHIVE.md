---
phase: 15
plan: 1
wave: 1
depends_on: []
files_modified:
  - _archive/CONTEXT.md
  - .gitignore
autonomous: true
user_setup: []

must_haves:
  truths:
    - "Zero live code, Docker, PM2, or Windows print-agent installers break after root cleanup"
    - "print-agent.js and all 5 of its referrers remain untouched in place"
    - "All ~42 dead/temporary root scripts and dumps are safely preserved in _archive/root-legacy/ with verified hash parity before removal from root"
  artifacts:
    - "_archive/CONTEXT.md exists and documents archived files and why they were moved"
    - "Root directory contains only live app config, installers, entry catalog, and top-level folders"
---

# Plan 15.1: Root Cleanup & Safe Archive Migration (ICM Restructure)

<objective>
Clean up ~42 historical one-off patch scripts, temporary diffs, and local dumps polluting the repository root by migrating them safely to `_archive/root-legacy/` using the ICM copy-verify-remove protocol.

Purpose: Eliminate noise so cold agents opening the root directory immediately see live architecture instead of 40+ dead scripts.
Output: Clean repository root, `_archive/root-legacy/` preserving every moved file with SHA-256 parity, `_archive/CONTEXT.md`, and updated `.gitignore`.
</objective>

<context>
Load for context:
- .agents/skills/icm-architect/SKILL.md (Restructure mode steps 3-6)
- .gitignore
- Dockerfile
- docker-compose.yml
- ecosystem.config.js
</context>

<tasks>

<task type="auto">
  <name>Task 1: Referrer & Case-Fold Safety Audit</name>
  <files>Dockerfile, docker-compose.yml, ecosystem.config.js, iniciar_impresiones.bat, task_print_agent.xml, instalar_servicio_impresion.ps1</files>
  <action>
    Run a read-only PowerShell audit scanning `server/`, `client/`, `nginx/`, `tests/`, `scripts/`, `Dockerfile`, `docker-compose.yml`, `ecosystem.config.js`, `iniciar_impresiones.bat`, `task_print_agent.xml`, and `instalar_servicio_impresion.ps1` for any reference to the candidate dead root files:
    - `add_mark_voided_res.py`, `audit_scopes.js`, `check_data.js`, `check_end.py`, `check_modal_end.py`, `check_order_schema.js`, `check_sunat_logs.js`, `check_users.js`, `database.sqlite`, `debug_tables.js`, `diff.txt`, `diff_utf8.txt`, `fix_helpers.js`, `fix_helpers_2.js`, `fix_isStaff.py`, `fix_payment_modal.py`, `fix_print_lock.py`, `fix_qr.js`, `fix_qr_url.js`, `fix_skill.js`, `fix_sync.js`, `patch_idor_2.js`, `patch_imports.js`, `patch_res.py`, `patch_sockets.js`, `patch_sockets_2.js`, `patch_timezone.js`, `print-agent.log`, `products_raw.json`, `query.sql`, `refactor.py`, `refactor2.py`, `refactor3.py`, `refactor4.py`, `refactor5.py`, `refactor_canvas.js`, `refactor_findbypk.js`, `refactor_io_emit.js`, `replace_modal.py`, `temp_helpers.txt`, `test-libre.js`, `test-validate-pin.js`, `test_db.js`, `test_log_write.js`, `test_performance_api.js`.

    AVOID: Touching or moving `print-agent.js`, `instalar_servicio_impresion.ps1`, `configurar_impresora_local.ps1`, `desinstalar_servicio_impresion.ps1`, `iniciar_impresiones.bat`, `task_print_agent.xml`, `deploy.sh`, `Dockerfile`, `docker-compose.yml`, `ecosystem.config.js`, `package.json`, `package-lock.json`, `AUDIT-REPORT.md`, or `DEBUG.md` because they have live referrers or active operational roles.
    If any candidate file has a live referrer, remove it from the migration list and report it.
  </action>
  <verify>PowerShell script exits 0 and prints `0 live referrers found` for all files kept in the migration list.</verify>
  <done>Verified safe migration list with zero live referrers and zero case-fold collisions in `_archive/root-legacy/`.</done>
</task>

<task type="auto">
  <name>Task 2: Copy-Verify-Remove Migration to _archive/root-legacy/</name>
  <files>_archive/CONTEXT.md</files>
  <action>
    1. Create `_archive/root-legacy/` directory.
    2. For each file in the verified migration list from Task 1:
       - Compute SHA-256 hash of source file.
       - Copy file to `_archive/root-legacy/<name>`.
       - Compute SHA-256 hash of destination file and assert exact match.
    3. Only after 100% file count and hash parity are confirmed, remove the original copies from the project root.
    4. Write `_archive/CONTEXT.md` (UTF-8) documenting the archive date, why these files were moved (ICM Restructure), and the exact list of archived files.

    AVOID: Using `Remove-Item` before hash parity verification succeeds, or using PowerShell `Get-Content | Set-Content` without `-Encoding UTF8`.
  </action>
  <verify>Compare archived file count against migrated list; confirm root no longer has `refactor*.py`, `fix_*.js`, `patch_*.js`, `diff.txt`; confirm `_archive/CONTEXT.md` exists.</verify>
  <done>All dead root files safely preserved in `_archive/root-legacy/` with verified SHA-256 parity and removed from root.</done>
</task>

<task type="auto">
  <name>Task 3: Update .gitignore and Verify Print/Server Integrity</name>
  <files>.gitignore</files>
  <action>
    1. Add `_archive/` to `.gitignore` so dead binaries/dumps (`database.sqlite`, `print-agent.log`, legacy scripts) are never re-committed. Note: 31 of the moved root files were previously tracked in Git, so `git status` will cleanly show them as `D` (deleted) while preserved on disk under `_archive/root-legacy/`.
    2. Run existing server unit/integration tests using PowerShell-safe file expansion: `node --test (Get-ChildItem server\utils\*.test.js | ForEach-Object FullName)` to confirm zero regressions.

    AVOID: Running `git add .` — keep git staging explicit per `.gsd/STATE.md` hygiene rules (do not stage `.gsd/phases/13/`, `.gsd/phases/14/`, or `tests/e2e/`).
  </action>
  <verify>`node --test (Get-ChildItem server\utils\*.test.js | ForEach-Object FullName)` passes and `Test-Path print-agent.js` is True.</verify>
  <done>`.gitignore` excludes `_archive/`, root is clean, and all server tests pass.</done>
</task>

</tasks>

<verification>
After all tasks, verify:
- [ ] `print-agent.js` and all installer/docker files are untouched at root
- [ ] `_archive/root-legacy/` contains all migrated files with verified hash parity
- [ ] `_archive/CONTEXT.md` exists
- [ ] Server tests pass with zero regressions
</verification>

<success_criteria>
- [ ] All tasks verified
- [ ] Must-haves confirmed
</success_criteria>
