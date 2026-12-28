# Fase 14 — Investigación: Instalación de impresoras en 2 pasos (UX no técnica)

## Problema
La Fase 13 resolvió la seguridad multitenant y el ruteo, pero el flujo con `.ps1` tiene demasiada fricción para dueños de restaurantes y cajeros no técnicos:
1. Hacer doble clic en un `.ps1` en Windows abre el Bloc de Notas (no se ejecuta).
2. Exige clic derecho → Ejecutar con PowerShell / Administrador.
3. Expone jerga técnica ("token", "modo transición warn", "enforce", "print-agent.config.json").
4. `MakalaAgentSetup.exe` (en `server/bin/Installer.cs`) aún tiene hardcodeada la URL de Makala (`makala.maksuites.com.pe`).

## Solución: Emparejamiento por código de 6 dígitos (tipo Smart TV / WhatsApp) + `.exe` universal

**Flujo resultante para el usuario (2 pasos, 0 PowerShell, 0 jerga):**
1. En la web (**Configuración → Impresoras**): clic en **"Conectar nueva PC"** → ve un código de 6 dígitos (ej. `482-917`, válido 10 min) y el botón **"Descargar instalador (.exe)"**.
2. En la PC del restaurante: doble clic en el `.exe`, escribe `482-917`, pulsa **"Conectar"** y acepta el aviso de Windows. Listo: la web muestra *"¡PC conectada!"* automáticamente.

## Decisiones de diseño
1. **Un solo `.exe` universal para los miles de tenants:** no se compila un `.exe` por restaurante ni se incrustan secretos en el binario. El código de 6 dígitos identifica tanto al `TenantId` como a la etiqueta (`PC Caja`).
2. **Seguridad del código de emparejamiento (`PrintAgentPairingCode`):**
   - 6 dígitos numéricos (`crypto.randomInt(0, 1000000)` con padding) — o 6 alfanuméricos sin ambiguos (`ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, ~1.07 × 10⁹ combinaciones, prácticamente imposible de adivinar en 10 min con rate limit). **Decisión: 6 caracteres alfanuméricos sin ambiguos (`A-Z` sin `I/O`, `2-9`), mostrados como `ABC-234`.**
   - Expira en **10 minutos** y es de **un solo uso** (`usedAt` atómico con `UPDATE ... WHERE usedAt IS NULL AND expiresAt > now`).
   - En BD se guarda solo `codeHash` (SHA-256), nunca el código en claro.
   - Rate limit estricto en `POST /api/agent/pair`: **5 fallos/min por IP** → `429`.
3. **Endpoint global sin subdominio:** `POST /api/agent/pair` se monta ANTES de `requireTenant` (por ejemplo en `https://makala.maksuites.com.pe/api/agent/pair` o `https://sistema.maksuites.com.pe/api/agent/pair`, cualquier dominio que resuelva al mismo contenedor). Al canjear el código, el servidor busca el `Tenant` por `code.TenantId`, crea el `PrintAgentToken` (vinculado ya al `agentId` de la PC) y devuelve `{ serverUrl, token, tenantName }`.
4. **Paso seguro del token al `.ps1` desde el `.exe`:** pasar el token por variable de entorno del proceso hijo (`PRINT_AGENT_INSTALL_TOKEN`), **nunca** en los argumentos de línea de comandos de `powershell.exe` (evita exposición en `Win32_Process`).
5. **UI sin jerga:** los botones técnicos ("Solo token", "Descargar .ps1") quedan en un desplegable colapsado *"Opciones avanzadas"*.
