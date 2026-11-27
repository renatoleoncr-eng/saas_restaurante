---
phase: 9
plan: 01
wave: 1
depends_on: []
files_modified:
  - client/index.html
  - client/src/contexts/ThemeContext.jsx
  - client/src/views/Login.jsx
  - client/src/views/Register.jsx
  - client/src/components/PasswordChangeModal.jsx
autonomous: true
user_setup: []
discovery_level: 1

must_haves:
  truths:
    - "El modo oscuro sincroniza la propiedad CSS color-scheme en documentElement y la metaetiqueta para adaptar controles nativos del navegador."
    - "Los formularios de credenciales utilizan tokens autoComplete estándar requeridos por gestores de contraseñas."
  artifacts:
    - "client/index.html declara <meta name='color-scheme' content='light dark' />."
    - "client/src/contexts/ThemeContext.jsx actualiza document.documentElement.style.colorScheme con el tema activo."
    - "client/src/views/Login.jsx define autoComplete='username' y autoComplete='current-password'."
    - "client/src/views/Register.jsx define autoComplete='new-password'."
    - "client/src/components/PasswordChangeModal.jsx define autoComplete='current-password' y autoComplete='new-password'."
---

# Plan 9.1: Sincronización de Color-Scheme y Autofill de Credenciales (Modern Web Guidance)

<objective>
Implementar las recomendaciones de **Modern Web Guidance** en la capa base de interfaz: sincronizar `color-scheme` para que los controles nativos del navegador se adapten al modo oscuro, e incorporar tokens `autoComplete` estándar en todos los formularios de autenticación y credenciales.

Purpose: Evitar el contraste indeseado de scrollbars y selects blancos en modo oscuro, y permitir el funcionamiento fluido de gestores de contraseñas (Chrome Passwords, Bitwarden, 1Password) sin advertencias de formularios inseguros.
Output: `client/index.html`, `client/src/contexts/ThemeContext.jsx`, `client/src/views/Login.jsx`, `client/src/views/Register.jsx`, `client/src/components/PasswordChangeModal.jsx`.
</objective>

<context>
Load for context:
- client/index.html
- client/src/contexts/ThemeContext.jsx
- client/src/views/Login.jsx
- client/src/views/Register.jsx
- client/src/components/PasswordChangeModal.jsx
</context>

<tasks>

<task type="auto" effort="low">
  <name>Sincronizar color-scheme nativo en index.html y ThemeContext</name>
  <files>client/index.html, client/src/contexts/ThemeContext.jsx</files>
  <action>
    1. En `client/index.html`: agregar dentro del bloque `<head>` la metaetiqueta `<meta name="color-scheme" content="light dark" />`.
    2. En `client/src/contexts/ThemeContext.jsx`: dentro del `useEffect` que gestiona `theme`:
       - Cuando `theme === 'dark'`: `document.documentElement.classList.add('dark'); document.documentElement.style.colorScheme = 'dark';`
       - Cuando `theme !== 'dark'`: `document.documentElement.classList.remove('dark'); document.documentElement.style.colorScheme = 'light';`
    AVOID: modificar los listeners o la lectura segura de `useRestaurant()` y `tenantInfo` existente en `ThemeContext.jsx`.
  </action>
  <verify>node -e "const html=require('fs').readFileSync('client/index.html','utf8'); const ctx=require('fs').readFileSync('client/src/contexts/ThemeContext.jsx','utf8'); if(!html.includes('name=\"color-scheme\"')||!ctx.includes('style.colorScheme')) process.exit(1); console.log('OK');"</verify>
  <done>`client/index.html` contiene la metaetiqueta `color-scheme` y `ThemeContext.jsx` actualiza `document.documentElement.style.colorScheme` de forma reactiva.</done>
</task>

<task type="auto" effort="low">
  <name>Agregar atributos autoComplete estándar en formularios de autenticación</name>
  <files>client/src/views/Login.jsx, client/src/views/Register.jsx, client/src/components/PasswordChangeModal.jsx</files>
  <action>
    1. En `client/src/views/Login.jsx`:
       - Al input de usuario (`name` o `type="text"`): agregar `autoComplete="username"`.
       - Al input de contraseña (`type="password"`): agregar `autoComplete="current-password"`.
    2. En `client/src/views/Register.jsx`:
       - Al input de nombre completo (`ownerName`): agregar `autoComplete="name"`.
       - Al input de usuario (`username`): agregar `autoComplete="username"`.
       - Al input de contraseña (`password`): agregar `autoComplete="new-password"`.
       - Al input de email (`email`): agregar `autoComplete="email"`.
       - Al input de celular (`phone`): agregar `autoComplete="tel"`.
    3. En `client/src/components/PasswordChangeModal.jsx`:
       - Al inicio del `<form>`, agregar `<input type="text" autoComplete="username" value={targetUser?.username || ''} readOnly hidden aria-hidden="true" tabIndex={-1} />` para que los gestores de contraseñas asocien la clave con `targetUser` incluso cuando un administrador cambia la clave de otro usuario (`!isSelf`).
       - Al input de contraseña actual: agregar `autoComplete="current-password"`.
       - Al input de nueva contraseña: agregar `autoComplete="new-password"`.
       - Al input de confirmación de contraseña: agregar `autoComplete="new-password"`.
    AVOID: alterar las clases de Tailwind, los límites `maxLength={...}` ni los componentes de conteo de caracteres existentes.
  </action>
  <verify>node -e "const fs=require('fs'); const l=fs.readFileSync('client/src/views/Login.jsx','utf8'); const r=fs.readFileSync('client/src/views/Register.jsx','utf8'); const p=fs.readFileSync('client/src/components/PasswordChangeModal.jsx','utf8'); if(!l.includes('username')||!l.includes('current-password')||!r.includes('autoComplete=\"username\"')||!r.includes('new-password')||!p.includes('autoComplete=\"username\"')||!p.includes('current-password')||!p.includes('new-password')) process.exit(1); console.log('OK');"</verify>
  <done>Todos los inputs de contraseñas y usuarios en Login, Register y PasswordChangeModal cuentan con tokens `autoComplete` válidos según la especificación HTML5.</done>
</task>

</tasks>

<verification>
After all tasks, verify:
- [ ] `cd client && npm run build` compila con éxito.
- [ ] `npx -y modern-web-guidance@latest legacy-scan client/src --json` confirma la resolución de los hallazgos en `autofill-sign-in-form`, `autofill-sign-up-form` y `dark-mode-toggle`.
</verification>

<success_criteria>
- [ ] Metaetiqueta y estilo dinámico de `color-scheme` activos.
- [ ] Atributos `autoComplete` presentes en las 3 vistas de credenciales.
- [ ] Build limpio del cliente sin errores de sintaxis.
</success_criteria>
