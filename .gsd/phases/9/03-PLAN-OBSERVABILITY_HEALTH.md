---
phase: 9
plan: 03
wave: 1
depends_on: []
files_modified:
  - server/index.js
  - server/package.json
  - server/package-lock.json
autonomous: true
user_setup: []
discovery_level: 1

must_haves:
  truths:
    - "El endpoint /api/health se registra antes de tenantMiddleware para que funcione en localhost y subdominios incluso cuando MySQL está caído."
    - "El endpoint /api/health ejecuta una sonda profunda vía sequelize.authenticate(), reporta métricas de memoria y uptime, y retorna 503 sin exponer detalles internos de error si la base de datos falla."
    - "playwright se retira de las dependencias de producción de server/package.json y server/package-lock.json queda sincronizado."
  artifacts:
    - "server/index.js implementa /api/health asíncrono antes de tenantMiddleware con chequeo de base de datos (200 OK / 503 Service Unavailable) y telemetría de memoria (rss, heapUsed)."
    - "server/package.json y server/package-lock.json reflejan playwright en devDependencies."
---

# Plan 9.3: Health Check Profundo de Producción e Higiene de Contenedor (Dynatrace Readiness)

<objective>
Transformar el endpoint `/api/health` en una sonda profunda de observabilidad lista para Dynatrace, Docker `HEALTHCHECK` o sistemas de monitoreo (desacoplada de `tenantMiddleware`), y mover dependencias pesadas de testing (`playwright`) fuera de las dependencias de producción en `server/package.json` sincronizando `server/package-lock.json`.

Purpose: Evitar falsos positivos en monitoreo (donde la app responde 200 o `tenantMiddleware` responde 500 por DB caída antes de llegar al health check) y reducir el peso del contenedor Docker y la memoria en la VPS.
Output: `server/index.js`, `server/package.json`, `server/package-lock.json`.
</objective>

<context>
Load for context:
- server/index.js
- server/package.json
- server/models/index.js
- Dockerfile
</context>

<tasks>

<task type="auto" effort="low">
  <name>Implementar Deep Health & Observability Probe en /api/health antes de tenantMiddleware</name>
  <files>server/index.js</files>
  <action>
    En `server/index.js`:
    1. Importar `sequelize` desde `./models`: `const { sequelize, Tenant } = require('./models');`.
    2. Eliminar la línea actual `app.get('/api/health', (req, res) => res.json({ status: 'ok', service: 'Gestion Restaurante SaaS' }));` (alrededor de la línea 348).
    3. Registrar la nueva sonda profunda **ANTES** de `app.use(tenantMiddleware(Tenant));` (justo después de `app.set('io', io);`):
       ```javascript
       app.get('/api/health', async (req, res) => {
           const memory = process.memoryUsage();
           const memMb = {
               rss: `${Math.round(memory.rss / 1024 / 1024)}MB`,
               heapUsed: `${Math.round(memory.heapUsed / 1024 / 1024)}MB`,
               heapTotal: `${Math.round(memory.heapTotal / 1024 / 1024)}MB`
           };

           try {
               await sequelize.authenticate();
               return res.status(200).json({
                   status: 'ok',
                   service: 'Gestion Restaurante SaaS',
                   uptime: `${Math.round(process.uptime())}s`,
                   database: 'connected',
                   memory: memMb,
                   timestamp: new Date().toISOString()
               });
           } catch (error) {
               console.error('[HealthCheck] Error de conexión a base de datos:', error.message);
               return res.status(503).json({
                   status: 'degraded',
                   service: 'Gestion Restaurante SaaS',
                   uptime: `${Math.round(process.uptime())}s`,
                   database: 'disconnected',
                   memory: memMb,
                   timestamp: new Date().toISOString()
               });
           }
       });
       ```
    AVOID: registrar `/api/health` después de `tenantMiddleware`, devolver `error.message` en la respuesta HTTP pública, o ejecutar consultas SQL pesadas en lugar de `sequelize.authenticate()`.
  </action>
  <verify>node -e "const c=require('fs').readFileSync('server/index.js','utf8'); const h=c.indexOf(\"'/api/health'\"); const t=c.indexOf('app.use(tenantMiddleware'); if(h===-1||t===-1||h>t||!c.includes('sequelize.authenticate()')||!c.includes('memoryUsage()')) process.exit(1); console.log('OK');"</verify>
  <done>`/api/health` se ejecuta antes de `tenantMiddleware`, valida MySQL y reporta telemetría de memoria sin filtrar errores internos.</done>
</task>

<task type="auto" effort="low">
  <name>Mover playwright a devDependencies y sincronizar package-lock.json</name>
  <files>server/package.json, server/package-lock.json</files>
  <action>
    1. En `server/package.json`:
       - Remover `"playwright": "^1.58.2"` del bloque `dependencies`.
       - Agregar `"playwright": "^1.58.2"` dentro del bloque `devDependencies`.
    2. Ejecutar `cd server && npm install --package-lock-only` para sincronizar `server/package-lock.json` con el nuevo árbol de dependencias de producción (compatible con `RUN npm install --production` en `Dockerfile`).
    AVOID: alterar el resto de las dependencias de producción (`express`, `sequelize`, `mysql2`, `socket.io`, etc.) o dejar `package-lock.json` desactualizado.
  </action>
  <verify>node -e "const pkg=require('./server/package.json'); const lock=require('./server/package-lock.json'); const rootPkg=lock.packages?.['']||{}; if(pkg.dependencies.playwright || !pkg.devDependencies.playwright || rootPkg.dependencies?.playwright || !rootPkg.devDependencies?.playwright) process.exit(1); console.log('OK');"</verify>
  <done>`playwright` está clasificado en `devDependencies` tanto en `server/package.json` como en `server/package-lock.json`.</done>
</task>

</tasks>

<verification>
After all tasks, verify:
- [ ] `node -c server/index.js` valida sintaxis correcta.
- [ ] `/api/health` precede a `tenantMiddleware` en `server/index.js`.
- [ ] `server/package.json` y `server/package-lock.json` están sincronizados sin `playwright` en `dependencies`.
</verification>

<success_criteria>
- [ ] Sonda `/api/health` resiliente ante caídas de MySQL y lista para Dynatrace / Docker `HEALTHCHECK`.
- [ ] Dependencias de producción saneadas y lockfile sincronizado.
</success_criteria>
