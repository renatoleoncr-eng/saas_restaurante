---
phase: 14
plan: 2
wave: 1
depends_on: []
files_modified:
  - server/bin/Installer.cs
  - server/bin/app.manifest
  - server/bin/MakalaAgentSetup.exe
  - instalar_servicio_impresion.ps1
autonomous: false

must_haves:
  truths:
    - "Un solo instalador .exe universal sirve para todos los restaurantes (sin URL fija de Makala)"
    - "El usuario solo escribe el código de 6 caracteres y pulsa 'Conectar esta PC'"
    - "El instalador pide elevación de Administrador automáticamente y pasa el token al .ps1 por variable de entorno (nunca en argumentos CLI)"
    - "El binario MakalaAgentSetup.exe queda recompilado con csc.exe"
  artifacts:
    - "server/bin/Installer.cs actualizado + server/bin/MakalaAgentSetup.exe compilado"
    - "instalar_servicio_impresion.ps1 lee PRINT_AGENT_INSTALL_URL y PRINT_AGENT_INSTALL_TOKEN si existen"
---

# Plan 14.2: Instalador gráfico universal (.exe) con código de 6 caracteres

<objective>
Eliminar PowerShell y los archivos `.ps1` de la experiencia del usuario final: doble clic en el `.exe`, escribir 6 caracteres, pulsar "Conectar".

Purpose: UX de 2 pasos apta para cajeros y dueños no técnicos.
Output: `Installer.cs` actualizado, `.ps1` compatible con env vars, y `.exe` recompilado.
</objective>

<context>
Load for context:
- .gsd/phases/14/RESEARCH.md
- server/bin/Installer.cs (123 líneas)
- instalar_servicio_impresion.ps1 líneas 25-40
</context>

<tasks>

<task type="auto">
  <name>Soporte de variables de entorno en instalar_servicio_impresion.ps1</name>
  <files>instalar_servicio_impresion.ps1</files>
  <action>
    Al inicio de `instalar_servicio_impresion.ps1`, si `$env:PRINT_AGENT_INSTALL_URL` está definida y no vacía, usarla como `$ServerUrl`; si `$env:PRINT_AGENT_INSTALL_TOKEN` está definida y no vacía, usarla como `$AgentToken` (manteniendo compatibilidad total con los placeholders `__SERVER_URL__` y `__AGENT_TOKEN__` para el flujo avanzado).
    AVOID: aceptar el token como parámetro `param([string]$Token)` en línea de comandos (visible en `Win32_Process`).
  </action>
  <verify>if (-not (Select-String -Path "c:\Antigravity\Gestion Restaurante\instalar_servicio_impresion.ps1" -Pattern "PRINT_AGENT_INSTALL_TOKEN")) { exit 1 }</verify>
  <done>El `.ps1` lee `PRINT_AGENT_INSTALL_URL` y `PRINT_AGENT_INSTALL_TOKEN` con prioridad segura.</done>
</task>

<task type="auto">
  <name>Actualizar Installer.cs + app.manifest con código de 6 caracteres y compilar .exe</name>
  <files>server/bin/Installer.cs, server/bin/app.manifest, server/bin/MakalaAgentSetup.exe</files>
  <action>
    Crear `server/bin/app.manifest` con `requestedExecutionLevel level="requireAdministrator"` y actualizar `server/bin/Installer.cs` (WinForms .NET Framework 4.x, compilable con `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /win32manifest:...`):
    - Título genérico multi-tenant: `"Instalador de Impresión"`.
    - Campo de texto grande y centrado para el código de 6 caracteres (`MaxLength = 7`, auto-mayúsculas, etiqueta `"Código de conexión (ej. ABC-234)"`).
    - Botón `"Conectar esta PC"`:
      1. Llama `POST https://sistema.maksuites.com.pe/api/agent/pair` (subdominio reservado sin tenant — desacoplado de Makala, B2; verificar alcance con `curl -sI https://sistema.maksuites.com.pe/api/health`) con `{ code, agentId: Environment.MachineName }` y `ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12`.
      2. Si `401`/`410`/`429`, muestra mensaje claro en español ("Código inválido o vencido. Genera uno nuevo en la web.").
      3. Si `200`, extrae `serverUrl`, `token`, `tenantName`, descarga `GET ${serverUrl}/api/agent/installer-ps1` enviando la cabecera `Authorization: Bearer <token>` (B1: funciona también en modo `enforce`) a `%TEMP%`, y ejecuta `powershell.exe -WindowStyle Hidden -NoProfile -ExecutionPolicy Bypass -File <tempPs1>` con `UseShellExecute = false` pasando `PRINT_AGENT_INSTALL_URL` y `PRINT_AGENT_INSTALL_TOKEN` vía `psi.EnvironmentVariables` (el proceso ya corre elevado por `app.manifest`, cero exposición de token en disco o CLI). Elimina el `.ps1` temporal en `finally`.
    - Compilar con `csc.exe /target:winexe /win32manifest:server\bin\app.manifest /out:server\bin\MakalaAgentSetup.exe /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll server\bin\Installer.cs`.
    AVOID: pasar el token en `psi.Arguments`; AVOID acoplar la URL de canje a `makala.maksuites.com.pe`.
  </action>
  <verify>Test-Path "c:\Antigravity\Gestion Restaurante\server\bin\MakalaAgentSetup.exe"</verify>
  <done>`MakalaAgentSetup.exe` compila sin errores y pide código de 6 caracteres.</done>
</task>

<task type="checkpoint:human-verify">
  <name>Probar el .exe en Windows con un código real</name>
  <files>(ninguno)</files>
  <action>Ejecutar `MakalaAgentSetup.exe`, ingresar un código de 6 caracteres generado en la web y confirmar que instala y conecta la PC en 1 paso.</action>
  <verify>El usuario confirma la instalación exitosa desde el `.exe`.</verify>
  <done>Instalación de 2 pasos verificada en Windows.</done>
</task>

</tasks>

<verification>
- [ ] `MakalaAgentSetup.exe` compilado
- [ ] Prueba manual del flujo de 2 pasos confirmada
</verification>

<success_criteria>
- [ ] Cero PowerShell manual para el usuario final
</success_criteria>
