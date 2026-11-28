const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const { Sequelize } = require('sequelize');

async function createTestServer(options = {}) {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_m1';
    process.env.SAAS_API_KEY = process.env.SAAS_API_KEY || 'test_saas_key_m1';
    delete process.env.DB_HOST;

    const serverRoot = path.resolve(__dirname, '../..');
    const serverRootPrefix = serverRoot + path.sep;
    const nodeModulesPrefix = path.join(serverRoot, 'node_modules') + path.sep;
    const selfPath = path.resolve(__filename);

    for (const key of Object.keys(require.cache)) {
        const normalized = path.resolve(key);
        if (
            normalized !== selfPath &&
            normalized.startsWith(serverRootPrefix) &&
            !normalized.startsWith(nodeModulesPrefix)
        ) {
            delete require.cache[key];
        }
    }

    const tempDbPath = path.join(
        os.tmpdir(),
        `restaurante_m1_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2)}.sqlite`
    );

    const sequelize = new Sequelize({
        dialect: 'sqlite',
        storage: tempDbPath,
        logging: false,
        retry: {
            match: [/SQLITE_BUSY/],
            name: 'query',
            max: 5
        }
    });

    const dbModulePath = require.resolve('../../config/db');
    require.cache[dbModulePath] = {
        id: dbModulePath,
        filename: dbModulePath,
        loaded: true,
        exports: sequelize
    };

    const models = require('../../models');
    const syncDB = require('../../sync');
    const { tenantMiddleware, requireTenant } = require('../../middleware/tenant.middleware');
    const { authMiddleware, generateToken } = require('../../middleware/auth.middleware');
    const authRoutes = require('../../routes/auth.routes');
    const tenantRoutes = require('../../routes/tenant.routes');
    const userRoutes = require('../../routes/user.routes');
    const operationRoutes = require('../../routes/operation.routes');

    if (typeof options.beforeSync === 'function') {
        await options.beforeSync(sequelize, models);
    }

    await syncDB();

    const app = express();
    app.use(express.json());

    const emittedEvents = [];
    const ioSpy = {
        to(room) {
            return {
                emit(event, payload) {
                    emittedEvents.push({ room, event, payload });
                }
            };
        }
    };
    app.set('io', ioSpy);

    app.use(tenantMiddleware(models.Tenant));
    app.use('/api/tenants', tenantRoutes);
    app.use('/api', authRoutes);
    app.use('/api', requireTenant, authMiddleware, userRoutes);
    app.use('/api', requireTenant, authMiddleware, operationRoutes);

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    return {
        baseUrl,
        sequelize,
        models,
        syncDB,
        tempDbPath,
        emittedEvents,
        clearEvents() {
            emittedEvents.length = 0;
        },
        generateToken,
        async close() {
            await new Promise((resolve) => server.close(resolve));
            await new Promise((resolve) => setTimeout(resolve, 50));
            await sequelize.close();
            for (const suffix of ['', '-wal', '-shm']) {
                const target = tempDbPath + suffix;
                if (fs.existsSync(target)) {
                    try {
                        fs.unlinkSync(target);
                    } catch (_) {}
                }
            }
        }
    };
}

module.exports = { createTestServer };
