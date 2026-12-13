const express = require('express');
const router = express.Router();
// Local require helper to avoid circular dependencies
const getModels = () => require('../models');
const {
  getHotelDayRange
} = require('../utils/dateUtils');
const {
  logAction
} = require('../utils/audit');
const {
  cleanString,
  cleanOptionalString
} = require('../utils/sanitize');
const {
  requireRole
} = require('../middleware/auth.middleware');

const isHappyHourActive = (startStr, endStr) => {
  if (!startStr || !endStr) return false;
  const now = new Date();
  const currentHours = String(now.getHours()).padStart(2, '0');
  const currentMinutes = String(now.getMinutes()).padStart(2, '0');
  const currentTimeStr = `${currentHours}:${currentMinutes}`;
  if (startStr <= endStr) {
    return currentTimeStr >= startStr && currentTimeStr <= endStr;
  } else {
    return currentTimeStr >= startStr || currentTimeStr <= endStr;
  }
};

// --- ACCOUNTS ---

// Open a new Account for a Table
router.post('/accounts/open', async (req, res) => {
  const {
    sequelize
  } = getModels();
  const t = await sequelize.transaction();
  try {
    const {
      Account,
      Table
    } = getModels();
    const {
      tableId,
      customerName,
      clientDni,
      clientAddress,
      userId,
      accountType
    } = req.body;

    // Check if table is occupied (within this tenant)
    const table = await Table.findOne({
      where: {
        id: tableId,
        TenantId: req.tenant.id
      },
      transaction: t
    });
    if (!table) {
      await t.rollback();
      return res.status(404).json({
        error: 'Mesa no encontrada'
      });
    }

    // Ensure there isn't already an open account for this table
    // Use lock:true to prevent race conditions when two waiters try to open the same table
    const existingAccount = await Account.findOne({
      where: {
        TableId: tableId,
        status: 'open',
        TenantId: req.tenant.id
      },
      transaction: t,
      lock: true
    });
    if (existingAccount) {
      // Self-heal table status if it was erroneously set to free
      if (table.status !== 'occupied') {
        table.status = 'occupied';
        await table.save({
          transaction: t
        });
        const io = req.app.get('io');
        if (io) io.to("tenant_" + req.tenant.id).emit('table_updated', {
          tableId: table.id,
          status: 'occupied'
        });
      }
      await t.rollback();
      return res.status(400).json({
        error: 'Ya existe una cuenta abierta para esta mesa'
      });
    }
    if (table.status === 'occupied') {
      await t.rollback();
      return res.status(400).json({
        error: 'Mesa ya ocupada'
      });
    }
    const account = await Account.create({
      TableId: tableId,
      customerName: customerName ? cleanString(customerName, 100) : (accountType === 'staff' ? 'Personal' : 'Cliente'),
      clientDni: cleanOptionalString(clientDni, 20),
      clientAddress: cleanOptionalString(clientAddress, 200),
      status: 'open',
      accountType: accountType || 'standard',
      total: accountType === 'staff' && req.body.staffTotal !== undefined ? parseFloat(req.body.staffTotal) : 0,
      TenantId: req.tenant.id
    }, {
      transaction: t
    });

    // Update Table Status
    table.status = 'occupied';
    await table.save({
      transaction: t
    });
    await t.commit();
    const io = req.app.get('io');
    if (io) {
      io.to("tenant_" + req.tenant.id).emit('table_updated', {
        tableId: table.id,
        status: 'occupied'
      });
    }

    // Audit log
    try {
      req.body.userId = userId || null;
      await logAction(req, 'OPEN_ACCOUNT', 'Account', account.id, {
        tableId,
        userId,
        accountType: accountType || 'standard',
        customerName: account.customerName
      });
    } catch (_) {}
    res.json(account);
  } catch (err) {
    await t.rollback();
    console.error("ERROR CREATING ACCOUNT:", err);
    res.status(500).json({
      error: err.message
    });
  }
});

// Update Account Info (Name / DNI)
router.put('/accounts/:id', async (req, res) => {
  try {
    const {
      Account
    } = getModels();
    const {
      customerName,
      clientDni,
      clientAddress,
      accountType,
      staffTotal
    } = req.body;
    const account = await Account.findOne({
      where: {
        id: req.params.id,
        TenantId: req.tenant.id
      }
    });
    if (!account) return res.status(404).json({
      error: 'Cuenta no encontrada'
    });
    if (customerName !== undefined) account.customerName = cleanString(customerName, 100);
    if (clientDni !== undefined) account.clientDni = cleanOptionalString(clientDni, 20);
    if (clientAddress !== undefined) account.clientAddress = cleanOptionalString(clientAddress, 200);
    if (accountType !== undefined && accountType !== account.accountType) {
      account.accountType = accountType;
      const {
        Order
      } = getModels();
      // If converting to staff, reset total (keep original prices on orders)
      if (accountType === 'staff') {
        account.total = staffTotal !== undefined ? parseFloat(staffTotal) : 0;
      } else if (accountType === 'standard') {
        // Restore priceAtOrder from priceAtOrderAtCreation
        const orders = await Order.findAll({
          where: {
            AccountId: account.id
          }
        });
        const {
          Product,
          ProductVariant
        } = getModels();
        let newTotal = 0;
        for (const order of orders) {
          let originalPrice = order.priceAtOrderAtCreation !== null && order.priceAtOrderAtCreation !== undefined ? parseFloat(order.priceAtOrderAtCreation) : parseFloat(order.priceAtOrder || 0);

          // Fallback recovery if originalPrice is 0 (likely a legacy staff order)
          if (originalPrice === 0 && order.ProductId) {
            try {
              const product = await Product.findOne({
                include: [ProductVariant],
                where: {
                  id: order.ProductId,
                  TenantId: req.tenant.id
                }
              });
              if (product) {
                if (order.presentation && product.ProductVariants && product.ProductVariants.length > 0) {
                  const variant = product.ProductVariants.find(v => v.name === order.presentation);
                  if (variant) originalPrice = parseFloat(variant.price);
                }
                if (originalPrice === 0 && order.presentation && product.presentations) {
                  const variants = JSON.parse(product.presentations);
                  const variant = variants.find(v => v.name === order.presentation);
                  if (variant) originalPrice = parseFloat(variant.price);
                }
                if (originalPrice === 0) {
                  originalPrice = parseFloat(product.price);
                }
              }
            } catch (fallbackErr) {
              console.error("[Fallback Price Recovery] Error:", fallbackErr);
            }
          }
          order.priceAtOrder = originalPrice;
          // Also save it back to priceAtOrderAtCreation to heal the database record permanently!
          if (order.priceAtOrderAtCreation === null || parseFloat(order.priceAtOrderAtCreation) === 0) {
            order.priceAtOrderAtCreation = originalPrice;
          }
          await order.save();
          if (order.status !== 'cancelled') {
            newTotal += originalPrice * order.quantity;
          }
        }
        account.total = newTotal;
      }
    } else if (staffTotal !== undefined && account.accountType === 'staff') {
      // Allow updating the total of an existing staff account
      account.total = parseFloat(staffTotal);
    }
    await account.save();
    const {
      Order,
      Product
    } = getModels();
    const updatedAccount = await Account.findOne({
      include: [{
        model: Order,
        include: [Product]
      }],
      where: {
        id: account.id,
        TenantId: req.tenant.id
      }
    });
    res.json(updatedAccount);
  } catch (error) {
    res.status(500).json({
      error: error.message
    });
  }
});

// Transfer Account to another Table
router.post('/accounts/transfer', async (req, res) => {
  const t = await getModels().sequelize.transaction();
  try {
    const {
      Account,
      Table
    } = getModels();
    const {
      currentTableId,
      newTableId
    } = req.body;

    // 1. Validate Target Table is Free
    const newTable = await Table.findOne({
      transaction: t,
      where: {
        id: newTableId,
        TenantId: req.tenant.id
      }
    });
    if (!newTable) {
      await t.rollback();
      return res.status(404).json({
        error: 'Mesa de destino no encontrada'
      });
    }

    // Safety check: ensure target table does not have an active account (within this tenant)
    const existingAccountTarget = await Account.findOne({
      where: {
        TableId: newTableId,
        status: 'open',
        TenantId: req.tenant.id
      },
      transaction: t
    });
    if (existingAccountTarget) {
      await t.rollback();
      // Optional: Auto-heal the destination table status if it was free
      if (newTable.status === 'free') {
        await Table.update({
          status: 'occupied'
        }, {
          where: {
            id: newTable.id
          }
        });
        const io = req.app.get('io');
        if (io) io.to("tenant_" + req.tenant.id).emit('table_updated', {
          tableId: newTable.id,
          status: 'occupied'
        });
      }
      return res.status(400).json({
        error: 'La mesa de destino ya tiene una cuenta abierta.'
      });
    }
    if (newTable.status !== 'free') {
      await t.rollback();
      return res.status(400).json({
        error: 'La mesa de destino ya está ocupada'
      });
    }

    // 2. Find Active Account on Current Table (scoped to tenant)
    const account = await Account.findOne({
      where: {
        TableId: currentTableId,
        status: 'open',
        TenantId: req.tenant.id
      },
      transaction: t
    });
    if (!account) {
      await t.rollback();
      return res.status(404).json({
        error: 'No hay cuenta activa en la mesa actual'
      });
    }

    // 3. Update Account TableId
    account.TableId = newTableId;
    await account.save({
      transaction: t
    });

    // 4. Update Tables Status
    // Occupy new table
    newTable.status = 'occupied';
    await newTable.save({
      transaction: t
    });

    // Free old table
    const oldTable = await Table.findOne({
      transaction: t,
      where: {
        id: currentTableId,
        TenantId: req.tenant.id
      }
    });
    if (oldTable) {
      oldTable.status = 'free';
      await oldTable.save({
        transaction: t
      });
    }
    await t.commit();

    // 5. Notify Frontend
    const io = req.app.get('io');
    io.to("tenant_" + req.tenant.id).emit('table_updated', {});
    res.json({
      success: true,
      message: 'Mesa cambiada con éxito',
      account
    });
  } catch (err) {
    await t.rollback();
    console.error("ERROR TRANSFERRING TABLE:", err);
    res.status(500).json({
      error: err.message
    });
  }
});

// Get Active Account for a Table
router.get('/accounts/table/:tableId', async (req, res) => {
  try {
    const {
      Account,
      Order,
      Product,
      Payment,
      Invoice
    } = getModels();
    const {
      tableId
    } = req.params;
    const account = await Account.findOne({
      where: {
        TableId: tableId,
        status: 'open',
        TenantId: req.tenant.id
      },
      include: [{
        model: Order,
        include: [Product]
      }, {
        model: Payment
      }, {
        model: Invoice
      }]
    });
    res.json(account);
  } catch (err) {
    console.error("ERROR GETTING ACCOUNT BY TABLE:", err);
    res.status(500).json({
      error: err.message
    });
  }
});

// Configure Multer for Evidence Uploads
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const uploadDir = path.join(__dirname, '../uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, {
    recursive: true
  });
}
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const tenantId = req.tenant ? req.tenant.id : 'global';
    const accountId = req.params.id || 'general';
    const now = new Date();
    const year = now.getFullYear().toString();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const targetDir = path.join(uploadDir, year, month, `tenant_${tenantId}`, `cuenta_${accountId}`);
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, {
        recursive: true
      });
    }
    cb(null, targetDir);
  },
  filename: function (req, file, cb) {
    cb(null, 'evidence-' + Date.now() + path.extname(file.originalname));
  }
});
const upload = multer({
  storage: storage
});

// Helper to restore stock for an order
const restoreOrderStock = async (order, tenantId, actionUserId = null) => {
  try {
    const effectiveUserId = actionUserId || order.UserId;
    // Models are used in sub-functions, but logic here calls them.
    console.log(`[Stock] restoreOrderStock called for Order ${order.id} | Product: ${order.ProductId} | Qty: ${order.quantity} | Pres: ${order.presentation}`);
    // 1. Restore Stock for Main Product
    await processStockChange(order.ProductId, order.quantity, false, order.presentation, null, effectiveUserId, order.AccountId, tenantId);

    // 2. Restore Stock for SubItems
    if (order.subItemsData) {
      const subItems = typeof order.subItemsData === 'string' ? JSON.parse(order.subItemsData) : order.subItemsData;
      if (Array.isArray(subItems)) {
        for (const sub of subItems) {
          const totalSubQty = (sub.quantity || 1) * order.quantity;

          // A. Restore Menu Config Stock (Virtual Limit)
          if (sub.menuItemId) {
            await updateDailyMenuStock(sub.menuItemId, totalSubQty, false, tenantId); // Fixed: was req.tenant.id
            console.log(`[Stock] Restored DailyMenu stock for item ${sub.menuItemId} by ${totalSubQty}`);
          }

          // B. Restore Physical Inventory (if linked via productId)
          if (sub.productId) {
            await processStockChange(sub.productId, totalSubQty, false, null, null, effectiveUserId, order.AccountId, tenantId);
            console.log(`[Stock] Restored physical stock for sub-product ${sub.productId} by ${totalSubQty}`);
          }

          // C. Restore Ingredient Stock for 2x1 'prepared' items via DrinkItemRecipe
          if (sub.drinkItemId) {
            try {
              const {
                DrinkPromotionItem,
                DrinkItemRecipe,
                Ingredient,
                IngredientMovement
              } = getModels();
              const drinkItem = await DrinkPromotionItem.findOne({
                include: [{
                  model: DrinkItemRecipe,
                  include: [Ingredient]
                }],
                where: {
                  id: sub.drinkItemId,
                  TenantId: tenantId
                }
              });
              if (drinkItem && drinkItem.DrinkItemRecipes && drinkItem.DrinkItemRecipes.length > 0) {
                for (const recipe of drinkItem.DrinkItemRecipes) {
                  if (recipe.Ingredient) {
                    const amount = parseFloat(recipe.quantity) * totalSubQty;
                    const previousStock = parseFloat(recipe.Ingredient.stock || 0);
                    await recipe.Ingredient.increment('stock', {
                      by: amount
                    });
                    await recipe.Ingredient.reload();
                    const newStockVal = parseFloat(recipe.Ingredient.stock);
                    console.log(`[Stock] 2x1 Ingredient restored: ${recipe.Ingredient.name} ${previousStock} -> ${newStockVal}`);
                    await IngredientMovement.create({
                      IngredientId: recipe.Ingredient.id,
                      type: 'add',
                      amount: amount,
                      reason: `Restauración 2x1: ${drinkItem.name} x${totalSubQty}`,
                      previousStock,
                      newStock: newStockVal,
                      UserId: effectiveUserId,
                      AccountId: order.AccountId || null,
                      TenantId: tenantId
                    });
                  }
                }
              }
            } catch (e) {
              console.error(`[Stock] Error restoring DrinkItemRecipe stock for drinkItemId ${sub.drinkItemId}:`, e);
            }
          }
        }
      }
    }
  } catch (e) {
    console.error(`[Stock] Error restoring stock for order ${order.id}:`, e);
  }
};

// Close Account (Modified for Multipart/Upload of multiple files)
router.post('/accounts/:id/close', upload.array('evidence', 10), async (req, res) => {
  const {
    sequelize
  } = getModels();
  const t = await sequelize.transaction();
  try {
    const {
      Account,
      Table,
      Payment,
      CashSession
    } = getModels();
    const {
      id
    } = req.params;
    const {
      paymentMethod,
      qr_id
    } = req.body;
    const activeSession = await CashSession.findOne({
      where: {
        status: 'open',
        TenantId: req.tenant.id
      },
      transaction: t
    });
    const CashSessionId = activeSession ? activeSession.id : null;
    const account = await Account.findOne({
      where: {
        id,
        TenantId: req.tenant.id
      },
      transaction: t,
      lock: true
    });
    if (!account) {
      await t.rollback();
      return res.status(404).json({
        error: 'Cuenta no encontrada'
      });
    }
    if (paymentMethod) {
      account.paymentMethod = paymentMethod;
    }
    const now = new Date();
    const year = now.getFullYear().toString();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    if (req.files && req.files.length > 0) {
      const filePaths = req.files.map(file => `/uploads/${year}/${month}/tenant_${req.tenant.id}/cuenta_${id}/${file.filename}`);
      account.paymentEvidence = JSON.stringify(filePaths);
    } else if (req.file) {
      // Keep backwards compatibility for old single upload just in case
      account.paymentEvidence = JSON.stringify([`/uploads/${year}/${month}/tenant_${req.tenant.id}/cuenta_${id}/${req.file.filename}`]);
    }

    // Calculate missing amount and generate payment
    const allPayments = await Payment.findAll({
      where: {
        AccountId: account.id
      },
      transaction: t
    });
    const totalPaid = allPayments.reduce((sum, p) => sum + Number(p.amount), 0);
    const remaining = Math.max(0, Math.round((Number(account.total) - totalPaid) * 100) / 100);
    if (remaining > 0 && paymentMethod !== 'consumo_interno') {
      await Payment.create({
        AccountId: account.id,
        amount: remaining,
        method: paymentMethod || 'efectivo',
        evidence: account.paymentEvidence,
        qr_id: qr_id || null,
        UserId: req.body.userId || null,
        CashSessionId,
        TenantId: req.tenant.id
      }, {
        transaction: t
      });
    }
    account.status = 'closed';
    account.closedAt = new Date();
    await account.save({
      transaction: t
    });

    // Free the table
    const table = await Table.findOne({
      transaction: t,
      where: {
        id: account.TableId,
        TenantId: req.tenant.id
      }
    });
    if (table) {
      table.status = 'free';
      await table.save({
        transaction: t
      });
    }
    await t.commit();
    const io = req.app.get('io');
    if (io && table) {
      io.to("tenant_" + req.tenant.id).emit('table_updated', {
        tableId: table.id,
        status: 'free'
      });
    }
    res.json(account);
  } catch (err) {
    await t.rollback();
    res.status(500).json({
      error: err.message
    });
  }
});

// Partial Payment (Abono a Cuenta)
router.post('/accounts/:id/pay', upload.array('evidence', 10), async (req, res) => {
  const {
    sequelize
  } = getModels();
  const {
    id
  } = req.params;
  const {
    amount,
    paymentMethod,
    userId,
    qr_id
  } = req.body;

  // Validate before opening tx
  if (!amount || isNaN(amount) || amount <= 0) {
    return res.status(400).json({
      error: 'Monto inválido'
    });
  }
  const t = await sequelize.transaction();
  try {
    const {
      Account,
      Table,
      Payment,
      CashSession
    } = getModels();
    const activeSession = await CashSession.findOne({
      where: {
        status: 'open',
        TenantId: req.tenant.id
      },
      transaction: t
    });
    const CashSessionId = activeSession ? activeSession.id : null;
    const account = await Account.findOne({
      where: {
        id,
        TenantId: req.tenant.id
      },
      include: [Payment],
      transaction: t,
      lock: true
    });
    if (!account) {
      await t.rollback();
      return res.status(404).json({
        error: 'Cuenta no encontrada'
      });
    }
    const totalPaidBefore = (account.Payments || []).reduce((sum, p) => sum + Number(p.amount), 0);
    const remaining = Math.max(0, Math.round((Number(account.total) - totalPaidBefore) * 100) / 100);
    if (account.status !== 'open') {
      if (account.status === 'cancelled') {
        await t.rollback();
        return res.status(400).json({
          error: 'La cuenta está anulada y no admite pagos.'
        });
      }
      if (account.status === 'closed' && remaining <= 0.01) {
        await t.rollback();
        return res.status(400).json({
          error: 'La cuenta ya está pagada por completo.'
        });
      }
    }
    const now = new Date();
    const year = now.getFullYear().toString();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    let evidencePath = null;
    if (req.files && req.files.length > 0) {
      const filePaths = req.files.map(file => `/uploads/${year}/${month}/tenant_${req.tenant.id}/cuenta_${id}/${file.filename}`);
      evidencePath = JSON.stringify(filePaths);
    } else if (req.file) {
      evidencePath = JSON.stringify([`/uploads/${year}/${month}/tenant_${req.tenant.id}/cuenta_${id}/${req.file.filename}`]);
    }

    // Create the Partial Payment record
    const payment = await Payment.create({
      AccountId: account.id,
      amount: parseFloat(amount),
      method: paymentMethod || 'efectivo',
      evidence: evidencePath,
      qr_id: qr_id || null,
      UserId: userId || null,
      CashSessionId,
      TenantId: req.tenant.id
    }, {
      transaction: t
    });

    // Re-calculate total paid
    const allPayments = await Payment.findAll({
      where: {
        AccountId: account.id
      },
      transaction: t
    });
    const totalPaid = allPayments.reduce((sum, p) => sum + Number(p.amount), 0);
    let closedTable = null;
    // Auto-close if fully paid
    if (Math.round(totalPaid * 100) >= Math.round(Number(account.total) * 100)) {
      if (account.status === 'open') {
        account.status = 'closed';
        account.closedAt = new Date();
        if (paymentMethod) account.paymentMethod = paymentMethod;
        if (evidencePath && !account.paymentEvidence) account.paymentEvidence = evidencePath; // fallback

        await account.save({
          transaction: t
        });
        const table = await Table.findOne({
          transaction: t,
          where: {
            id: account.TableId,
            TenantId: req.tenant.id
          }
        });
        if (table) {
          table.status = 'free';
          await table.save({
            transaction: t
          });
          closedTable = table;
        }
      } else {
        // If it was already closed, just update fallbacks
        if (paymentMethod) account.paymentMethod = paymentMethod;
        if (evidencePath && !account.paymentEvidence) account.paymentEvidence = evidencePath; // fallback
        await account.save({
          transaction: t
        });
      }
    }
    await t.commit();
    if (closedTable) {
      const io = req.app.get('io');
      if (io) {
        io.to("tenant_" + req.tenant.id).emit('table_updated', {
          tableId: closedTable.id,
          status: 'free'
        });
      }
    }
    res.json({
      success: true,
      payment,
      totalPaid,
      accountRawTotal: account.total,
      isClosed: account.status === 'closed'
    });
  } catch (err) {
    await t.rollback();
    console.error("Error saving partial payment:", err);
    res.status(500).json({
      error: err.message
    });
  }
});

// Cancel Account (Liberar Mesa w/o payment)
router.post('/accounts/:id/cancel', async (req, res) => {
  const {
    sequelize
  } = getModels();
  const t = await sequelize.transaction();
  try {
    const {
      Account,
      Order,
      Table
    } = getModels();
    const {
      id
    } = req.params;
    const {
      checkEmpty
    } = req.body;
    const account = await Account.findOne({
      where: {
        id,
        TenantId: req.tenant.id
      },
      include: [Order],
      transaction: t,
      lock: true
    });
    if (!account) {
      await t.rollback();
      return res.status(404).json({
        error: 'Cuenta no encontrada'
      });
    }

    // If requested to check for empty, ensure there are no active orders
    if (checkEmpty) {
      const activeOrders = account.Orders ? account.Orders.filter(o => o.status !== 'cancelled') : [];
      if (activeOrders.length > 0) {
        await t.rollback();
        return res.status(400).json({
          error: 'Auto-cancelación rechazada: La cuenta tiene pedidos activos en el servidor.'
        });
      }
    }

    // Restore stock for ALL orders in this account before cancelling
    if (account.Orders && account.Orders.length > 0) {
      console.log(`[Cancel] Restoring stock for ${account.Orders.length} orders in Account ${id}`);
      const actionUserId = req.body?.userId || req.query?.userId || null;
      for (const order of account.Orders) {
        if (order.status !== 'cancelled') {
          // background stock restoration
          setImmediate(() => restoreOrderStock(order, req.tenant.id, actionUserId).catch(err => console.error(err)));
          order.status = 'cancelled';
          await order.save({
            transaction: t
          });
        }
      }
    }
    account.status = 'cancelled';
    account.closedAt = new Date();
    await account.save({
      transaction: t
    });
    const table = await Table.findOne({
      transaction: t,
      where: {
        id: account.TableId,
        TenantId: req.tenant.id
      }
    });
    if (table) {
      table.status = 'free';
      await table.save({
        transaction: t
      });
    }
    await t.commit();

    // Notify Clients of Update (Stock Restored + Table Free)
    const io = req.app.get('io');
    if (io) {
      io.to("tenant_" + req.tenant.id).emit('new_order', {
        accountId: id,
        tableId: account.TableId,
        type: 'cancel'
      });
      io.to("tenant_" + req.tenant.id).emit('table_updated', {
        tableId: account.TableId,
        status: 'free'
      });
    }

    // Audit log
    try {
      const cancelUserId = req.body?.userId || req.query?.userId || null;
      await logAction(req, 'CANCEL_ACCOUNT', 'Account', id, {
        userId: cancelUserId,
        tableId: account.TableId,
        ordersCount: account.Orders ? account.Orders.length : 0
      });
    } catch (_) {}
    res.json({
      success: true,
      account
    });
  } catch (err) {
    await t.rollback();
    console.error("ERROR CANCELLING ACCOUNT:", err);
    res.status(500).json({
      error: err.message
    });
  }
});

// --- ORDERS ---

// Helper to update DailyMenu stock (Limit) - ID-BASED
// Helper to update DailyMenu stock (Limit) - ID-BASED
const updateDailyMenuStock = async (menuItemId, quantity, isDeduction, tenantId, transaction = null) => {
  try {
    const {
      DailyMenu
    } = getModels();
    if (!menuItemId) return; // Skip if no menu item ID provided

    // Fix: Use local date (Peru GMT-5) or allow tolerance
    // Ideally we get the "Working Date" from a config, but for now shift UTC-5
    const now = new Date();
    const peruNow = new Date(now.getTime() - (5 * 60 * 60 * 1000));
    const today = peruNow.toISOString().split('T')[0];

    // Find menu for today using the same transaction to see uncommitted changes
    const menu = await DailyMenu.findOne({
      where: {
        date: today,
        TenantId: tenantId
      },
      transaction
    });
    if (!menu) {
      console.log(`[MenuStock] No menu found for ${today}`);
      return;
    }
    let entries = JSON.parse(menu.entries || '[]');
    let mains = JSON.parse(menu.mains || '[]');
    let updated = false;

    // Helper to update list by ID
    const updateList = list => {
      const item = list.find(i => i.id === menuItemId);
      if (item) {
        let currentStock = parseInt(item.stock || 0);
        if (isDeduction) {
          currentStock = Math.max(0, currentStock - quantity);
        } else {
          currentStock += quantity;
        }
        item.stock = currentStock.toString();
        updated = true;
        console.log(`[MenuStock] Updated ${item.name} (ID: ${menuItemId}): ${isDeduction ? '-' : '+'}${quantity} -> ${currentStock}`);
      }
    };
    updateList(entries);
    updateList(mains);
    if (updated) {
      menu.entries = JSON.stringify(entries);
      menu.mains = JSON.stringify(mains);
      await menu.save({
        transaction
      });
    } else {
      console.log(`[MenuStock] Item with ID ${menuItemId} not found in today's menu`);
    }
  } catch (e) {
    console.error("Error updating DailyMenu stock:", e);
  }
};

// Helper function to check stock availability before processing an order
const checkStockAvailability = async (orderItems, tenantId) => {
  const {
    Product,
    Recipe,
    Ingredient,
    ProductVariant,
    DailyMenu
  } = getModels();
  const errors = [];
  const ingredientReqs = {}; // { id: { name, unit, qty } }
  const productReqs = {}; // { id: { name, qty } }
  const variantReqs = {}; // { id: { name, qty } }
  const menuLimitReqs = {}; // { id: { name, qty } }

  try {
    for (const item of orderItems) {
      if (!item.productId) {
        console.log("[StockCheck] Item has no productId (likely combo), skipping main product validation");
      } else {
        const product = await Product.findOne({
          include: [{
            model: Recipe,
            include: [Ingredient]
          }, {
            model: ProductVariant
          }],
          where: {
            id: item.productId,
            TenantId: tenantId
          }
        });
        if (product) {
          // validation pushed to accumulateRequirements
        }
      }
      const qty = item.quantity;

      // 1. Handle Menu Limits (if it's a Daily Menu subitem)
      if (item.subItems && Array.isArray(item.subItems)) {
        for (const sub of item.subItems) {
          if (sub.menuItemId) {
            const totalSubQty = (sub.quantity || 1) * qty;
            if (!menuLimitReqs[sub.menuItemId]) {
              menuLimitReqs[sub.menuItemId] = {
                name: sub.name,
                qty: 0
              };
            }
            menuLimitReqs[sub.menuItemId].qty += totalSubQty;
          }
          if (sub.productId) {
            // Recursive check for subitems if they have recipes or stock
            const totalSubQty = (sub.quantity || 1) * qty;
            await accumulateRequirements(sub.productId, totalSubQty, null, ingredientReqs, productReqs, variantReqs, tenantId);
          }
        }
      }

      // 2. Handle Main Product
      if (item.productId) {
        await accumulateRequirements(item.productId, qty, item.presentation, ingredientReqs, productReqs, variantReqs, tenantId);
      }
    }

    // --- VALIDATE ACCUMULATED REQUIREMENTS ---

    // A. Validate Ingredients
    for (const id in ingredientReqs) {
      const ing = await Ingredient.findOne({
        where: {
          id: id,
          TenantId: tenantId
        }
      });
      console.log(`[StockCheck] Validating Ingredient ${id} (${ing?.name}): Req ${ingredientReqs[id].qty}, Avail ${ing?.stock}`);
      if (!ing || Math.round(parseFloat(ing.stock || 0) * 10000) < Math.round(ingredientReqs[id].qty * 10000)) {
        errors.push(`Insumo insuficiente: ${ingredientReqs[id].name} (Req: ${ingredientReqs[id].qty}${ing?.unit || ''}, Disp: ${ing?.stock || 0}${ing?.unit || ''})`);
      }
    }

    // B. Validate Direct Products
    for (const id in productReqs) {
      const prod = await Product.findOne({
        where: {
          id: id,
          TenantId: tenantId
        }
      });
      if (!prod || parseInt(prod.stock) < productReqs[id].qty) {
        errors.push(`Stock insuficiente: ${productReqs[id].name} (Req: ${productReqs[id].qty}, Disp: ${prod?.stock || 0})`);
      }
    }

    // C. Validate Variants
    for (const id in variantReqs) {
      const variant = await ProductVariant.findOne({
        where: {
          id: id,
          TenantId: tenantId
        }
      });
      if (!variant || parseInt(variant.stock) < variantReqs[id].qty) {
        errors.push(`Stock insuficiente: ${variantReqs[id].name} (Req: ${variantReqs[id].qty}, Disp: ${variant?.stock || 0})`);
      }
    }

    // D. Validate Menu Limits (DailyMenu)
    if (Object.keys(menuLimitReqs).length > 0) {
      const now = new Date();
    const peruNow = new Date(now.getTime() - (5 * 60 * 60 * 1000));
    const today = peruNow.toISOString().split('T')[0];
      const menu = await DailyMenu.findOne({
        where: {
          date: today,
          TenantId: tenantId
        }
      });
      if (menu) {
        const entries = JSON.parse(menu.entries || '[]');
        const mains = JSON.parse(menu.mains || '[]');
        const allMenuItems = [...entries, ...mains];
        for (const id in menuLimitReqs) {
          const item = allMenuItems.find(i => i.id === id);
          console.log(`[StockCheck] Validating Menu Limit ${id} (${menuLimitReqs[id].name}): Req ${menuLimitReqs[id].qty}, Avail ${item?.stock}`);
          if (!item || parseInt(item.stock || 0) < menuLimitReqs[id].qty) {
            errors.push(`Límite de menú agotado: ${menuLimitReqs[id].name} (Req: ${menuLimitReqs[id].qty}, Disp: ${item?.stock || 0})`);
          }
        }
      }
    }
    return {
      ok: errors.length === 0,
      errors
    };
  } catch (err) {
    console.error("[StockCheck] Error:", err);
    return {
      ok: false,
      errors: [`Error interno al validar stock: ${err.message}`]
    };
  }
};

const createValidationError = (message) => {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
};

// Helper to accumulate requirements for a product/variant/ingredients
const accumulateRequirements = async (productId, quantity, presentation, ingredientReqs, productReqs, variantReqs, tenantId) => {
  if (!productId) {
    console.warn("[StockCheck] accumulateRequirements called with null productId. Skipping.");
    return;
  }
  const {
    Product,
    Recipe,
    Ingredient,
    ProductVariant
  } = getModels();
  const product = await Product.findOne({
    include: [{
      model: Recipe,
      include: [Ingredient]
    }],
    where: {
      id: productId,
      TenantId: tenantId
    }
  });
  if (!product) {
    console.warn(`[StockCheck] Product ID ${productId} not found in accumulateRequirements.`);
    return;
  }

  // NEW: Check linkedProductId for menu items
  if ((product.type === 'daily_entry' || product.type === 'daily_main') && product.linkedProductId) {
    return accumulateRequirements(product.linkedProductId, quantity, presentation, ingredientReqs, productReqs, variantReqs, tenantId);
  }

  // Only process recipes if the product actually requires preparation.
  // Guards against orphan recipes left from a Preparado→Libre/Terminado type change.
  if (product.Recipes && product.Recipes.length > 0 && product.requiresPreparation) {
    let targetRecipes = [];
    if (presentation) {
      targetRecipes = product.Recipes.filter(r => r.presentation === presentation);
    } else {
      targetRecipes = product.Recipes.filter(r => r.presentation === null);
    }
    if (targetRecipes.length === 0 && product.requiresPreparation && !product.isStockManaged && product.type !== 'menu') {
      throw createValidationError(`El producto "${product.name}"${presentation ? ` (Variedad: ${presentation})` : ''} requiere preparación pero no tiene una receta configurada.`);
    }
    for (const recipe of targetRecipes) {
      if (recipe.Ingredient) {
        const amount = parseFloat(recipe.quantity) * quantity;
        const id = recipe.Ingredient.id;
        if (!ingredientReqs[id]) {
          ingredientReqs[id] = {
            name: recipe.Ingredient.name,
            unit: recipe.Ingredient.unit,
            qty: 0
          };
        }
        ingredientReqs[id].qty += amount;
      }
    }
  } else if (product.requiresPreparation && !product.isStockManaged && product.type !== 'menu') {
    throw createValidationError(`El producto "${product.name}"${presentation ? ` (Variedad: ${presentation})` : ''} requiere preparación pero no tiene una receta configurada.`);
  } else if (product.isStockManaged) {
    if (presentation) {
      const variant = await ProductVariant.findOne({
        where: {
          ProductId: productId,
          name: presentation,
          TenantId: tenantId
        }
      });
      if (variant) {
        if (!variantReqs[variant.id]) {
          variantReqs[variant.id] = {
            name: `${product.name} [${variant.name}]`,
            qty: 0
          };
        }
        variantReqs[variant.id].qty += quantity;
      } else {
        if (!productReqs[productId]) {
          productReqs[productId] = {
            name: product.name,
            qty: 0
          };
        }
        productReqs[productId].qty += quantity;
      }
    } else {
      if (!productReqs[productId]) {
        productReqs[productId] = {
          name: product.name,
          qty: 0
        };
      }
      productReqs[productId].qty += quantity;
    }
  }
};

// Helper function to process stock change
const processStockChange = async (productId, quantity, isDeduction, presentation = null, transaction = null, userId = null, accountId = null, tenantId = null) => {
  try {
    const {
      Product,
      Recipe,
      Ingredient,
      ProductVariant,
      IngredientMovement,
      ProductMovement
    } = getModels();

    // 1. Update Daily Menu Stock (Limit) if applicable
    await updateDailyMenuStock(productId, quantity, isDeduction, tenantId, transaction);
    console.log(`[Stock] Processing ${productId} Qty:${quantity} Ded:${isDeduction} Pres:${presentation}`);
    const product = await Product.findOne({
      where: {
        id: productId,
        TenantId: tenantId
      },
      include: [{
        model: Recipe,
        include: [Ingredient]
      }],
      transaction
    });
    if (!product) {
      console.log(`[Stock] Product ${productId} not found.`);
      return;
    }

    // NEW: Check linkedProductId for menu items
    if ((product.type === 'daily_entry' || product.type === 'daily_main') && product.linkedProductId) {
      console.log(`[Stock] Product ${productId} is linked to ${product.linkedProductId}. Redirecting stock movement.`);
      // Deduct from the linked product
      return processStockChange(product.linkedProductId, quantity, isDeduction, presentation, transaction, userId, accountId, tenantId);
    }

    // Only process recipes if the product actually requires preparation.
    // Guards against orphan recipes left from a Preparado→Libre/Terminado type change.
    if (product.Recipes && product.Recipes.length > 0 && product.requiresPreparation) {
      console.log(`[Stock] Product ${product.name} has recipes.`);
      let targetRecipes = [];
      if (presentation) {
        targetRecipes = product.Recipes.filter(r => r.presentation === presentation);
      } else {
        targetRecipes = product.Recipes.filter(r => r.presentation === null);
      }
      if (targetRecipes.length === 0 && product.requiresPreparation && !product.isStockManaged && product.type !== 'menu') {
        throw createValidationError(`El producto "${product.name}"${presentation ? ` (Variedad: ${presentation})` : ''} requiere preparación pero no tiene una receta configurada.`);
      }

      // Handle Ingredients
      // const { IngredientMovement, ProductMovement } = require('../models'); // Already got from getModels
      console.log(`[Stock] Checkpoint: Found ${targetRecipes.length} recipes for ${product.name}`);
      for (const recipe of targetRecipes) {
        if (recipe.Ingredient) {
          const amount = parseFloat(recipe.quantity) * quantity;

          // ATOMIC UPDATE FOR INGREDIENT WITH PREVENTING NEGATIVE STOCK
          let previousStock;
          if (isDeduction) {
            await recipe.Ingredient.reload({
              transaction,
              lock: true
            });
            const currentStock = parseFloat(recipe.Ingredient.stock || 0);
            previousStock = currentStock;
            if (Math.round(currentStock * 10000) < Math.round(amount * 10000)) {
              throw createValidationError(`Stock insuficiente de ingrediente: ${recipe.Ingredient.name} (Req: ${amount}, Disp: ${currentStock})`);
            }
            const newStockVal = Math.round((currentStock - amount) * 10000) / 10000;
            recipe.Ingredient.stock = newStockVal;
            await recipe.Ingredient.save({
              transaction
            });
          } else {
            previousStock = parseFloat(recipe.Ingredient.stock || 0);
            await recipe.Ingredient.increment('stock', {
              by: amount,
              transaction
            });
          }

          // Refresh to get new value for logging
          await recipe.Ingredient.reload({
            transaction
          });
          const newStock = parseFloat(recipe.Ingredient.stock);
          console.log(`[Stock] Updating Ingredient ${recipe.Ingredient.name}: ${previousStock} -> ${newStock} (${isDeduction ? '-' : '+'}${amount})`);
          let ingredientReason = isDeduction ? `Venta: ${product.name} x${quantity}` : `Restauración: ${product.name} x${quantity}`;
          // Special case for Staff
          if (isDeduction) {
            const {
              Account
            } = getModels();
            if (accountId) {
              const acc = await Account.findOne({
                where: {
                  id: accountId,
                  TenantId: tenantId
                }
              });
              if (acc && acc.accountType === 'staff') {
                ingredientReason = `Consumo Personal: ${product.name} x${quantity}`;
              }
            }
          }
          await IngredientMovement.create({
            IngredientId: recipe.Ingredient.id,
            type: isDeduction ? 'sale' : 'add',
            amount: amount,
            reason: ingredientReason,
            previousStock: previousStock,
            newStock: newStock,
            UserId: userId,
            // System action or specific user
            AccountId: accountId || null,
            TenantId: tenantId
          }, {
            transaction
          });
        } else {
          console.log(`[Stock] Warning: Recipe matched but has no Ingredient linked? ID: ${recipe.id}`);
        }
      }

      // RECORD FINISHED PRODUCT MOVEMENT (Virtual Stock)
      // Even if we track ingredients, we want to know that "1 Hamburguesa" was sold.
      // We use standard 'stock' field of Product for reference or just 0 if not managed.
      // But ProductMovement requires previousStock/newStock. 
      // If isStockManaged is false, we can just log 0 -> 0 or current -> current.

      const currentStock = Number(product.stock || 0);

      // Note: We are NOT changing product.stock here because it's recipe based (infinite/virtual), 
      // UNLESS mixed mode is active? 
      // If mixed mode (Recipes + isStockManaged=true), we should have hit the other branch?
      // Actually, the current logic is: if (Recipes) { ... } else if (isStockManaged) { ... }
      // So if it has recipes, we are HERE.

      // We still record the movement of the "Title" product.
      let virtualReason = isDeduction ? `Venta: ${product.name} x${quantity}` : `Restauración: ${product.name} x${quantity}`;
      if (isDeduction && accountId) {
        const {
          Account
        } = getModels();
        const acc = await Account.findOne({
          where: {
            id: accountId,
            TenantId: tenantId
          }
        });
        if (acc && acc.accountType === 'staff') {
          virtualReason = `Consumo Personal: ${product.name} x${quantity}`;
        }
      }
      await ProductMovement.create({
        ProductId: productId,
        ProductVariantId: null,
        // Could try to infer from presentation if needed, but usually null for recipes unless mapped
        type: isDeduction ? 'sale' : 'correction',
        amount: quantity,
        reason: virtualReason,
        previousStock: currentStock,
        newStock: currentStock,
        // Virtual, no change
        UserId: userId,
        AccountId: accountId || null,
        TenantId: tenantId
      }, {
        transaction
      });
      console.log(`[Stock] Recorded ProductMovement for recipe item: ${product.name}`);
    } else if (product.requiresPreparation && !product.isStockManaged && product.type !== 'menu') {
      throw createValidationError(`El producto "${product.name}"${presentation ? ` (Variedad: ${presentation})` : ''} requiere preparación pero no tiene una receta configurada.`);
    } else if (product.isStockManaged) {
      console.log(`[Stock] Product ${product.name} is direct stock managed.`);
      // Handle Direct Stock (No Recipe, e.g. Soda Cans, Beer)

      let targetStockModel = product; // Default to main product
      let isVariant = false;
      if (presentation) {
        console.log(`[Stock] Looking for variant: ${presentation}`);
        // Try to find a matching Variant
        const {
          ProductVariant
        } = require('../models');
        const variant = await ProductVariant.findOne({
          where: {
            ProductId: productId,
            name: presentation,
            TenantId: tenantId
          }
        });
        if (variant) {
          console.log(`[Stock] Variant found: ${variant.name} ID:${variant.id}`);
          targetStockModel = variant;
          isVariant = true;
        } else {
          console.log(`[Stock] Variant ${presentation} NOT found. Using base product.`);
        }
      }

      // Capture previous stock mostly for logging (approximation) or perform read
      let previousStockCalc;
      // ATOMIC UPDATE WITH PREVENTING NEGATIVE STOCK
      if (isDeduction) {
        await targetStockModel.reload({
          transaction,
          lock: true
        });
        const currentStock = Number(targetStockModel.stock || 0);
        previousStockCalc = currentStock;
        if (Math.round(currentStock * 10000) < Math.round(quantity * 10000)) {
          throw createValidationError(`Stock insuficiente para ${targetStockModel.name || product.name} (Req: ${quantity}, Disp: ${currentStock})`);
        }
        const newStockValueVal = Math.round((currentStock - quantity) * 10000) / 10000;
        targetStockModel.stock = newStockValueVal;
        await targetStockModel.save({
          transaction
        });
      } else {
        previousStockCalc = Number(targetStockModel.stock || 0);
        await targetStockModel.increment('stock', {
          by: quantity,
          transaction
        });
      }

      // Reload to ensure we have fresh data for return/logging
      await targetStockModel.reload({
        transaction
      });
      const newStockValue = Number(targetStockModel.stock);
      console.log(`[Stock] Updated Stock for ${targetStockModel.name || 'Product'}: ${previousStockCalc} -> ${newStockValue}`);

      // Log Movement for Direct Product/Variant
      // const { ProductMovement } = require('../models');
      console.log(`[Stock] Creating ProductMovement for ${targetStockModel.name}`);
      let directReason = isDeduction ? `Venta: ${product.name} ${isVariant ? '[' + targetStockModel.name + ']' : ''} x${quantity}` : `Restauración: ${product.name} x${quantity}`;
      if (isDeduction && accountId) {
        const {
          Account
        } = getModels();
        const acc = await Account.findOne({
          where: {
            id: accountId,
            TenantId: tenantId
          }
        });
        if (acc && acc.accountType === 'staff') {
          directReason = `Consumo Personal: ${product.name} ${isVariant ? '[' + targetStockModel.name + ']' : ''} x${quantity}`;
        }
      }
      await ProductMovement.create({
        ProductId: productId,
        ProductVariantId: isVariant ? targetStockModel.id : null,
        type: isDeduction ? 'sale' : 'correction',
        amount: quantity,
        reason: directReason,
        previousStock: previousStockCalc,
        newStock: newStockValue,
        UserId: userId,
        // System action or specific user
        AccountId: accountId || null,
        TenantId: tenantId
      }, {
        transaction
      });

      // REMOVED: DOUBLE STOCK DEDUCTION BUG FIX
      // Previously, when a variant was sold, we deducted from BOTH the variant AND the parent product.
      // This caused the stock to appear to decrease by 2x (e.g., sell 1 water, stock drops by 2).
      // The frontend already sums (base stock + variant stocks) for display, so updating the parent is redundant.
      // Only the variant stock should be modified to reflect the actual sale.

      // if (isVariant) {
      //     console.log(`[Stock] Updating PARENT Stock for Variant deduction`);
      //     if (isDeduction) {
      //         await product.decrement('stock', { by: quantity });
      //     } else {
      //         await product.increment('stock', { by: quantity });
      //     }
      //     await product.reload();
      //     console.log(`[Stock] Parent Product ${product.name} updated to ${product.stock}`);
      // }

      // Better: Return the affected product IDs and let the Route emit.
      return {
        success: true,
        productId,
        newStock: newStockValue
      };
    } else if (product.type === 'menu') {
      // Handle Menu Movement Logging (Virtual Stock)
      console.log(`[Stock] Product ${product.name} is a MENU. creating log.`);
      // const { ProductMovement } = require('../models');

      // Create movement log for the Menu itself
      let menuReason = isDeduction ? `Venta: ${product.name} x${quantity}` : `Restauración: ${product.name} x${quantity}`;
      await ProductMovement.create({
        ProductId: productId,
        ProductVariantId: null,
        type: isDeduction ? 'sale' : 'correction',
        amount: quantity,
        reason: menuReason,
        previousStock: 0,
        // Virtual
        newStock: 0,
        // Virtual
        UserId: userId,
        AccountId: accountId || null,
        TenantId: tenantId
      }, {
        transaction
      });
      console.log(`[Stock] Created ProductMovement for Menu ${product.name}`);
    } else {
      console.log(`[Stock] Product ${product.name} (Type: ${product.type}) has NO Recipes and is NOT StockManaged. Recording virtual movement for Libre product.`);
      let freeReason = isDeduction ? `Venta: ${product.name} x${quantity}` : `Restauración: ${product.name} x${quantity}`;
      if (isDeduction && accountId) {
        const {
          Account
        } = getModels();
        const acc = await Account.findOne({
          where: {
            id: accountId,
            TenantId: tenantId
          }
        });
        if (acc && acc.accountType === 'staff') {
          freeReason = `Consumo Personal: ${product.name} x${quantity}`;
        }
      }
      await ProductMovement.create({
        ProductId: productId,
        ProductVariantId: null,
        type: isDeduction ? 'sale' : 'correction',
        amount: quantity,
        reason: freeReason,
        previousStock: 0,
        newStock: 0,
        UserId: userId,
        AccountId: accountId || null,
        TenantId: tenantId
      }, {
        transaction
      });
      console.log(`[Stock] Created virtual ProductMovement for Libre product ${product.name}`);
    }
  } catch (err) {
    console.error("[Stock] ERROR processing stock change:", err);
  }
};

// Add Order Items to Account
router.post('/orders', async (req, res) => {
  console.log("[Orders] Received order request", JSON.stringify(req.body));
  const {
    sequelize,
    Account,
    Product,
    Order,
    ProductVariant
  } = getModels();
  const t = await sequelize.transaction();
  try {
    const {
      accountId,
      products,
      authorPin,
      batchId
    } = req.body;
    let {
      userId
    } = req.body; // userId optional

    // Idempotency check: if batchId is provided, verify it hasn't been processed
    if (batchId) {
      const existingOrder = await Order.findOne({
        where: {
          batchId,
          TenantId: req.tenant.id
        },
        transaction: t
      });
      if (existingOrder) {
        console.log(`[Orders] Idempotency match for batchId ${batchId}. Ignoring duplicate submission.`);
        await t.rollback();
        return res.json({
          message: 'Pedido procesado correctamente',
          orders: []
        });
      }
    }

    // Sanitize userId: Ensure it's a valid integer or null
    if (userId !== null && userId !== undefined) {
      const parsedId = parseInt(userId);
      if (isNaN(parsedId) || parsedId <= 0) {
        console.warn(`[Orders] Invalid userId received: "${userId}". Setting to null.`);
        userId = null;
      } else {
        userId = parsedId;
      }
    } else {
      userId = null;
    }

    // Validate PIN if terminal requires it, or if authorPin is provided
    const {
      User
    } = getModels();
    if (userId) {
      const placingUser = await User.findOne({
        where: {
          id: userId,
          TenantId: req.tenant.id
        }
      });
      if (placingUser && placingUser.requirePinPrompt) {
        if (!authorPin) {
          await t.rollback();
          return res.status(400).json({
            error: 'Se requiere PIN de mozo para confirmar el pedido en esta terminal.'
          });
        }
      }
    }
    if (authorPin) {
      const pinUser = await User.findOne({
        where: {
          pin: authorPin,
          TenantId: req.tenant.id
        }
      });
      if (!pinUser || pinUser.active === false) {
        await t.rollback();
        return res.status(400).json({
          error: 'PIN incorrecto o usuario inactivo'
        });
      }
      userId = pinUser.id; // Override order creator with the actual mozo
      req.auditUserId = pinUser.id; // Set for the audit log
    }

    // 1. VALIDATE STOCK BEFORE PROCESSING
    const stockCheck = await checkStockAvailability(products, req.tenant.id);
    if (!stockCheck.ok) {
      console.warn("[Orders] Stock validation FAILED:", JSON.stringify(stockCheck.errors));
      await t.rollback();
      return res.status(400).json({
        error: 'Stock insuficiente para completar el pedido',
        details: stockCheck.errors
      });
    }
    const account = await Account.findOne({
      where: {
        id: accountId,
        TenantId: req.tenant.id
      },
      transaction: t
    });
    if (!account || account.status !== 'open') {
      await t.rollback();
      return res.status(400).json({
        error: 'Cuenta no activa'
      });
    }
    const isStaff = account.accountType === 'staff';
    const createdOrders = [];
    let totalAdd = 0;
    for (const item of products) {
      console.log(`[Orders] Processing item: ${JSON.stringify(item)}`);

      // COMBO ITEMS (2x1 drink promotions have no productId)
      if (item.isCombo || !item.productId) {
        item.productName = item.comboName || item.name || 'Promoción/Combo';
        const originalComboPrice = parseFloat(item.price) || 0;
        const finalComboPrice = originalComboPrice;
        const comboOrder = await Order.create({
          AccountId: accountId,
          ProductId: null,
          quantity: item.quantity || 1,
          notes: item.notes || item.name || 'Combo',
          presentation: item.presentation || item.comboName || null,
          status: 'pending',
          priceAtOrder: finalComboPrice,
          priceAtOrderAtCreation: originalComboPrice,
          subItemsData: item.subItems ? JSON.stringify(item.subItems) : null,
          UserId: userId,
          TenantId: req.tenant.id,
          batchId: batchId || null
        }, {
          transaction: t
        });

        // Deduct stock for sub-items (linked products)
        if (item.subItems && Array.isArray(item.subItems)) {
          for (const sub of item.subItems) {
            const subQty = (sub.quantity || 1) * (item.quantity || 1);

            // A. Finished/direct stock item via linkedProductId
            if (sub.productId) {
              await processStockChange(sub.productId, subQty, true, null, t, userId, accountId, req.tenant.id);
            }

            // B. Prepared item via DrinkItemRecipe (ingredient-based)
            if (sub.drinkItemId) {
              const {
                DrinkPromotionItem,
                DrinkItemRecipe,
                Ingredient,
                IngredientMovement
              } = getModels();
              const drinkItem = await DrinkPromotionItem.findOne({
                include: [{
                  model: DrinkItemRecipe,
                  include: [Ingredient]
                }],
                where: {
                  id: sub.drinkItemId,
                  TenantId: req.tenant.id
                }
              });
              if (drinkItem && drinkItem.DrinkItemRecipes && drinkItem.DrinkItemRecipes.length > 0) {
                console.log(`[Stock] Processing DrinkItemRecipes for 2x1 item: ${drinkItem.name} (ID: ${drinkItem.id})`);
                for (const recipe of drinkItem.DrinkItemRecipes) {
                  if (recipe.Ingredient) {
                    const amount = parseFloat(recipe.quantity) * subQty;
                    await recipe.Ingredient.reload({
                      transaction: t,
                      lock: true
                    });
                    const currentStock = parseFloat(recipe.Ingredient.stock || 0);
                    if (Math.round(currentStock * 10000) < Math.round(amount * 10000)) {
                      throw createValidationError(`Stock insuficiente de ingrediente: ${recipe.Ingredient.name} (Req: ${amount}, Disp: ${currentStock})`);
                    }
                    const previousStock = currentStock;
                    const newStockVal = Math.round((currentStock - amount) * 10000) / 10000;
                    recipe.Ingredient.stock = newStockVal;
                    await recipe.Ingredient.save({
                      transaction: t
                    });
                    await recipe.Ingredient.reload({
                      transaction: t
                    });
                    console.log(`[Stock] 2x1 Ingredient deducted: ${recipe.Ingredient.name} ${previousStock} -> ${newStockVal}`);
                    await IngredientMovement.create({
                      IngredientId: recipe.Ingredient.id,
                      type: 'sale',
                      amount: amount,
                      reason: `Venta 2x1: ${drinkItem.name} x${subQty}`,
                      previousStock,
                      newStock: newStockVal,
                      UserId: userId,
                      AccountId: accountId || null,
                      TenantId: req.tenant.id
                    }, {
                      transaction: t
                    });
                  }
                }
              }
            }
          }
        }
        totalAdd += finalComboPrice * (item.quantity || 1);
        createdOrders.push(comboOrder);
        continue;
      }
      const product = await Product.findOne({
        include: [ProductVariant],
        where: {
          id: item.productId,
          TenantId: req.tenant.id
        }
      }); // Just basic info for price/name

      if (!product) {
        console.warn(`[Orders] Product ID ${item.productId} NOT FOUND. Skipping.`);
        continue;
      }
      item.productName = product.name;
      console.log(`[Orders] Found Product: ${product.name} | Price: ${product.price} | Type: ${product.type}`);

      // Determine status: 'served' for 'other'/'otro' and finished products (isStockManaged), otherwise 'pending' for KDS
      const initialStatus = (product.type === 'other' || product.type === 'otro' || product.isStockManaged) ? 'served' : 'pending';

      // Determine standard resolved price
      let originalResolvedPrice = parseFloat(product.price);
      let appliedHappyHour = false;
      if (item.price !== undefined && item.price !== null && !isNaN(parseFloat(item.price))) {
        originalResolvedPrice = parseFloat(item.price); // Trust the custom price generated for split items or combos
      } else if (item.presentation && product.ProductVariants && product.ProductVariants.length > 0) {
        const variant = product.ProductVariants.find(v => v.name === item.presentation);
        if (variant) {
          // Check if variant has Happy Hour
          if (variant.happyHourPrice && isHappyHourActive(variant.happyHourStart, variant.happyHourEnd)) {
            originalResolvedPrice = parseFloat(variant.happyHourPrice);
            appliedHappyHour = true;
          } else {
            originalResolvedPrice = parseFloat(variant.price);
          }
        }
      } else if (item.presentation && product.presentations) {
        try {
          const variants = JSON.parse(product.presentations);
          const variant = variants.find(v => v.name === item.presentation);
          if (variant) {
            // Check if variant has Happy Hour
            if (variant.happyHourPrice && isHappyHourActive(variant.happyHourStart, variant.happyHourEnd)) {
              originalResolvedPrice = parseFloat(variant.happyHourPrice);
              appliedHappyHour = true;
            } else {
              originalResolvedPrice = parseFloat(variant.price);
            }
          }
        } catch (e) {
          console.error("Error parsing presentations", e);
        }
      } else {
        // Base Product Happy Hour Check
        if (product.happyHourPrice && isHappyHourActive(product.happyHourStart, product.happyHourEnd)) {
          originalResolvedPrice = parseFloat(product.happyHourPrice);
          appliedHappyHour = true;
        }
      }
      if (appliedHappyHour) {
        console.log(`[Orders] Happy Hour Applied! Product: ${product.name}, Original: ${product.price}, HH Price: ${originalResolvedPrice}`);
      }
      let finalPrice = originalResolvedPrice;
      const order = await Order.create({
        AccountId: accountId,
        ProductId: item.productId,
        quantity: item.quantity,
        notes: item.notes,
        presentation: item.presentation || null,
        status: initialStatus,
        priceAtOrder: finalPrice,
        priceAtOrderAtCreation: originalResolvedPrice,
        subItemsData: item.subItems ? JSON.stringify(item.subItems) : null,
        UserId: userId,
        TenantId: req.tenant.id,
        batchId: batchId || null
      }, {
        transaction: t
      });

      // 1. Deduct Stock for Main Product
      console.log(`[Orders] Deducting stock for main product: ${item.productId}, qty: ${item.quantity}, presentation: ${item.presentation}`);
      await processStockChange(item.productId, item.quantity, true, item.presentation, t, userId, accountId, req.tenant.id);

      // 2. Deduct Stock for SubItems (Menu Components)
      if (item.subItems && Array.isArray(item.subItems)) {
        console.log(`[Orders] Processing ${item.subItems.length} subItems:`, JSON.stringify(item.subItems));
        for (const sub of item.subItems) {
          // sub = { productId: 123, menuItemId: "item_xyz", quantity: 1, name: "Sopa" }

          // A. Update Menu Config Stock (Virtual Limit)
          if (sub.menuItemId) {
            const totalSubQty = (sub.quantity || 1) * item.quantity;
            console.log(`[Orders] Updating menu stock for menuItemId: ${sub.menuItemId}, qty: ${totalSubQty}`);
            await updateDailyMenuStock(sub.menuItemId, totalSubQty, true, req.tenant.id, t);
          } else {
            console.log(`[Orders] SubItem has no menuItemId: ${sub.name}`);
          }

          // B. Update Physical Inventory (if linked to a real product)
          if (sub.productId) {
            const totalSubQty = (sub.quantity || 1) * item.quantity;
            console.log(`[Orders] Deducting physical stock for productId: ${sub.productId}, qty: ${totalSubQty}`);
            await processStockChange(sub.productId, totalSubQty, true, null, t, userId, accountId, req.tenant.id);
          } else {
            console.log(`[Orders] SubItem has no productId (virtual): ${sub.name}`);
          }
        }
      } else {
        console.log(`[Orders] No subItems for this order`);
      }
      totalAdd += finalPrice * item.quantity;
      createdOrders.push(order);
    }

    // Update Account Total
    if (account.accountType !== 'staff') {
      account.total = parseFloat(account.total) + totalAdd;
    }
    await account.save({
      transaction: t
    });
    await t.commit();

    // Comanda print trigger in background (asynchronous)
    if (req.body.printComanda) {
      (async () => {
        try {
          const {
            Table,
            Product,
            User,
            Area
          } = getModels();
          const {
            Op
          } = require('sequelize');

          // Batch load: table + user + products in parallel (3 queries instead of N+3)
          const productIds = products.filter(i => i.productId).map(i => i.productId);
          const [tableObj, placingUser, productMap] = await Promise.all([Table.findOne({
            include: [{
              model: Area
            }],
            where: {
              id: account.TableId,
              TenantId: req.tenant.id
            }
          }), userId ? User.findOne({
            where: {
              id: userId,
              TenantId: req.tenant.id
            }
          }) : Promise.resolve(null), productIds.length > 0 ? Product.findAll({
            where: {
              id: {
                [Op.in]: productIds
              }
            }
          }).then(rows => rows.reduce((m, p) => {
            m[p.id] = p;
            return m;
          }, {})) : Promise.resolve({})]);
          const cocinaItems = [];
          const barraItems = [];
          for (const item of products) {
            let type = 'dish'; // default
            let name = item.productName || '';
            if (item.productId) {
              const p = productMap[item.productId];
              if (p) {
                // Terminado = isStockManaged=true → no comanda needed
                if (p.isStockManaged) {
                  continue;
                }
                type = p.type;
                name = p.name;
              }
            } else {
              // Combo/Promo (usually drink)
              type = 'drink';
              name = item.name || item.notes || 'Promo/Combo';
            }
            const printItem = {
              quantity: item.quantity,
              name: name,
              presentation: item.presentation || null,
              notes: item.notes || null,
              subItems: item.subItems || null
            };
            if (['dish', 'menu', 'daily_entry', 'daily_main'].includes(type)) {
              cocinaItems.push(printItem);
            } else {
              barraItems.push(printItem);
            }
          }
          const {
            triggerComandaPrint
          } = require('../utils/printer');

          // Run both prints in parallel (they queue independently to DB)
          await Promise.all([cocinaItems.length > 0 ? triggerComandaPrint(tableObj, cocinaItems, 'Cocina', placingUser) : Promise.resolve(), barraItems.length > 0 ? triggerComandaPrint(tableObj, barraItems, 'Barra', placingUser) : Promise.resolve()]);
        } catch (printErr) {
          console.error("Error printing comanda in background:", printErr);
        }
      })();
    }

    // Audit log – log after commit so entityId is valid
    try {
      const productSummary = products.map(p => `${p.productName || p.productId} x${p.quantity}`).join(', ');
      await logAction(req, 'CREATE_ORDER', 'Account', accountId, {
        userId,
        tableId: account.TableId,
        items: productSummary,
        ordersCreated: createdOrders.length
      });
    } catch (_) {/* Audit failure should not affect order response */}

    // Notify Kitchen (Socket.io)
    const io = req.app.get('io');
    io.to("tenant_" + req.tenant.id).emit('new_order', {
      accountId,
      tableId: account.TableId
    });

    // Force Global Product Refresh
    io.to("tenant_" + req.tenant.id).emit('product_updated', {});
    console.log("Socket events emitted (Atomic Update)");
    res.json({
      success: true,
      orders: createdOrders
    });
  } catch (err) {
    if (t) await t.rollback();
    if (err.statusCode === 400) {
      console.warn("[Orders] Order validation failed:", err.message);
      return res.status(400).json({
        error: err.message,
        details: [err.message]
      });
    }
    console.error("[Orders] Error processing order:", err);
    // Return more detail to help debugging 500 errors in production
    res.status(500).json({
      error: err.message,
      details: "Error interno en el servidor al procesar el pedido.",
      stack: process.env.NODE_ENV === 'debug' ? err.stack : undefined
    });
  }
});

// Delete Order (Admin Only)
router.delete('/orders/:id', async (req, res) => {
  const {
    id
  } = req.params;
  const cancelOrderUserId = req.body?.userId || req.query?.userId || null;
  const {
    Order,
    Product,
    Account,
    User,
    sequelize
  } = getModels();

  // Auth check before tx
  const user = await User.findOne({
    where: {
      id: cancelOrderUserId,
      TenantId: req.tenant.id
    }
  });
  if (!user || user.role !== 'admin') {
    return res.status(403).json({
      error: 'Solo los administradores pueden eliminar pedidos enviados.'
    });
  }
  const t = await sequelize.transaction();
  try {
    const order = await Order.findOne({
      where: {
        id,
        TenantId: req.tenant.id
      },
      include: [Product],
      transaction: t,
      lock: true
    });
    if (!order) {
      await t.rollback();
      return res.status(404).json({
        error: 'Pedido no encontrado'
      });
    }
    const account = await Account.findOne({
      where: {
        id: order.AccountId,
        TenantId: req.tenant.id
      },
      transaction: t,
      lock: true
    });

    // Calculate data first before deleting order to ensure consistency
    const orderPrice = parseFloat(order.priceAtOrder || 0);
    const orderQty = parseFloat(order.quantity || 1);
    const totalDeduction = orderPrice * orderQty;

    // 1. Delete Order logic first to ensure it's gone from UI immediately
    await order.destroy({
      transaction: t
    });

    // 2. Recalculate Account Total safely
    if (account && account.accountType !== 'staff') {
      account.total = Math.max(0, parseFloat(account.total) - totalDeduction);
      await account.save({
        transaction: t
      });
    }
    await t.commit();

    // 3. Audit log (post-commit)
    try {
      await logAction(req, 'CANCEL_ORDER', 'Order', id, {
        userId: cancelOrderUserId,
        productId: order.ProductId,
        productName: order.Product?.name,
        quantity: order.quantity,
        accountId: order.AccountId,
        tableId: account?.TableId
      });
    } catch (_) {}

    // 4. Respond FAST so UI stops loading
    res.json({
      success: true,
      message: 'Pedido eliminado. Restaurando stock en segundo plano...'
    });

    // 5. Background: Restore Stock & Notify
    setImmediate(async () => {
      try {
        await restoreOrderStock(order, req.tenant.id, cancelOrderUserId);
        const io = req.app.get('io');
        if (io && account) {
          io.to("tenant_" + req.tenant.id).emit('new_order', {
            accountId: account.id,
            tableId: account.TableId
          });
          io.to("tenant_" + req.tenant.id).emit('product_updated', {});
        }
      } catch (bgErr) {
        console.error("ERROR RESTORING STOCK IN BACKGROUND:", bgErr);
      }
    });
  } catch (err) {
    await t.rollback();
    console.error("ERROR DELETING ORDER:", err);
    res.status(500).json({
      error: err.message
    });
  }
});

// Decrement Order quantity by 1
router.put('/orders/:id/decrement', async (req, res) => {
  const {
    id
  } = req.params;
  const cancelOrderUserId = req.body?.userId || req.query?.userId || null;
  const {
    Order,
    Product,
    Account,
    User,
    sequelize
  } = getModels();

  // Auth check before tx
  const user = await User.findOne({
    where: {
      id: cancelOrderUserId,
      TenantId: req.tenant.id
    }
  });
  if (!user || user.role !== 'admin') {
    return res.status(403).json({
      error: 'Solo los administradores pueden reducir pedidos enviados.'
    });
  }
  const t = await sequelize.transaction();
  try {
    const order = await Order.findOne({
      where: {
        id,
        TenantId: req.tenant.id
      },
      include: [Product],
      transaction: t,
      lock: true
    });
    if (!order) {
      await t.rollback();
      return res.status(404).json({
        error: 'Pedido no encontrado'
      });
    }
    const account = await Account.findOne({
      where: {
        id: order.AccountId,
        TenantId: req.tenant.id
      },
      transaction: t,
      lock: true
    });
    if (!account) {
      await t.rollback();
      return res.status(404).json({
        error: 'Cuenta no encontrada'
      });
    }
    const orderPrice = parseFloat(order.priceAtOrder || 0);
    const isDeletion = order.quantity <= 1;
    if (isDeletion) {
      // 1. Delete Order logic
      await order.destroy({
        transaction: t
      });
    } else {
      // 1. Decrement quantity
      order.quantity = order.quantity - 1;
      await order.save({
        transaction: t
      });
    }

    // 2. Recalculate Account Total safely
    if (account.accountType !== 'staff') {
      account.total = Math.max(0, parseFloat(account.total) - orderPrice);
    }
    await account.save({
      transaction: t
    });
    await t.commit();

    // 3. Audit log (post-commit)
    try {
      await logAction(req, 'CANCEL_ORDER', 'Order', id, {
        userId: cancelOrderUserId,
        productId: order.ProductId,
        productName: order.Product?.name,
        quantity: 1,
        accountId: order.AccountId,
        tableId: account.TableId,
        comment: isDeletion ? "Eliminación por decremento a 0" : "Reducción de cantidad por 1"
      });
    } catch (_) {}

    // 4. Respond FAST
    res.json({
      success: true,
      message: isDeletion ? 'Pedido eliminado por decremento.' : 'Cantidad reducida. Restaurando stock en segundo plano...',
      quantity: isDeletion ? 0 : order.quantity
    });

    // 5. Background: Restore Stock & Notify
    (async () => {
      try {
        // Restore stock for 1 unit of main product
        await processStockChange(order.ProductId, 1, false, order.presentation, null, order.UserId, order.AccountId, req.tenant.id);

        // Restore stock for subItems with scale 1
        if (order.subItemsData) {
          const subItems = typeof order.subItemsData === 'string' ? JSON.parse(order.subItemsData) : order.subItemsData;
          if (Array.isArray(subItems)) {
            for (const sub of subItems) {
              const totalSubQty = (sub.quantity || 1) * 1; // exactly 1 order quantity reduced!

              // A. Restore Menu Config Stock (Virtual Limit)
              if (sub.menuItemId) {
                await updateDailyMenuStock(sub.menuItemId, totalSubQty, false, req.tenant.id);
              }

              // B. Restore Physical Inventory (if linked)
              if (sub.productId) {
                await processStockChange(sub.productId, totalSubQty, false, null, null, order.UserId, order.AccountId, req.tenant.id);
              }
            }
          }
        }
        const io = req.app.get('io');
        if (io && account) {
          io.to("tenant_" + req.tenant.id).emit('new_order', {
            accountId: account.id,
            tableId: account.TableId
          });
          io.to("tenant_" + req.tenant.id).emit('product_updated', {});
        }
      } catch (bgErr) {
        console.error("ERROR RESTORING STOCK IN BACKGROUND ON DECREMENT:", bgErr);
      }
    })();
  } catch (err) {
    await t.rollback();
    console.error("ERROR DECREMENTING ORDER:", err);
    res.status(500).json({
      error: err.message
    });
  }
});

// --- KITCHEN / OPERATIONS ---

// Get All Pending/Active KDS Orders (cocina & barra)
router.get('/orders/pending', requireRole('admin', 'cocina/barra'), async (req, res) => {
  try {
    const {
      Op
    } = require('sequelize');
    const {
      Account,
      Order,
      Product,
      Table,
      Area,
      User
    } = getModels();
    const orders = await Order.findAll({
      where: {
        TenantId: req.tenant.id,
        status: {
          [Op.in]: ['pending', 'preparing', 'ready']
        }
      },
      include: [{
        model: Account,
        required: true,
        where: {
          status: {
            [Op.ne]: 'cancelled'
          },
          TenantId: req.tenant.id
        },
        attributes: ['id', 'status', 'accountType', 'TableId'],
        include: [{
          model: Table,
          paranoid: false,
          attributes: ['id', 'number'],
          include: [{
            model: Area,
            attributes: ['id', 'name']
          }]
        }]
      }, {
        model: Product,
        required: false,
        paranoid: false,
        attributes: ['id', 'name', 'type', 'isStockManaged']
      }, {
        model: User,
        required: false,
        attributes: ['id', 'displayName', 'username']
      }],
      order: [['createdAt', 'ASC'], ['id', 'ASC']]
    });

    const items = [];
    for (const order of orders) {
      if (order.ProductId !== null && order.Product && (order.Product.type === 'other' || order.Product.type === 'otro' || order.Product.isStockManaged)) {
        continue;
      }

      let station = null;
      if (order.ProductId === null || !order.Product) {
        station = 'barra';
      } else if (['dish', 'menu', 'daily_entry', 'daily_main'].includes(order.Product.type)) {
        station = 'cocina';
      } else if (order.Product.type === 'drink') {
        station = 'barra';
      } else {
        continue;
      }

      let subItems = [];
      try {
        const parsed = order.subItemsData ? JSON.parse(order.subItemsData) : [];
        subItems = Array.isArray(parsed) ? parsed : [];
      } catch (_) {
        subItems = [];
      }

      const productName = order.Product
        ? order.Product.name
        : (order.notes || order.presentation || 'Promoción / Combo');
      const productType = order.Product ? order.Product.type : 'combo';
      const table = order.Account?.Table
        ? {
            id: order.Account.Table.id,
            number: order.Account.Table.number,
            area: order.Account.Table.Area
              ? {
                  id: order.Account.Table.Area.id,
                  name: order.Account.Table.Area.name
                }
              : null
          }
        : null;
      const waiterName = order.User
        ? (order.User.displayName || order.User.username)
        : null;

      items.push({
        id: order.id,
        accountId: order.AccountId,
        accountStatus: order.Account.status,
        accountType: order.Account.accountType,
        tableId: order.Account.TableId,
        table,
        productId: order.ProductId,
        productName,
        productType,
        station,
        quantity: order.quantity,
        presentation: order.presentation || null,
        notes: order.notes || null,
        subItems,
        status: order.status,
        waiterName,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt
      });
    }

    const cocina = items.filter(i => i.station === 'cocina').length;
    const barra = items.filter(i => i.station === 'barra').length;
    res.json({
      items,
      counts: {
        cocina,
        barra,
        total: items.length
      }
    });
  } catch (err) {
    res.status(500).json({
      error: err.message
    });
  }
});

// Update Order Status
router.put('/orders/:id/status', requireRole('admin', 'cocina/barra'), async (req, res) => {
  try {
    const ALLOWED_STATUSES = ['pending', 'preparing', 'ready', 'served'];
    const {
      status
    } = req.body || {};
    if (!status || typeof status !== 'string' || !ALLOWED_STATUSES.includes(status)) {
      return res.status(400).json({
        error: 'Estado inválido'
      });
    }

    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(404).json({
        error: 'Pedido no encontrado'
      });
    }

    const {
      Order,
      Account
    } = getModels();
    const order = await Order.findOne({
      where: {
        id: orderId,
        TenantId: req.tenant.id
      },
      include: [{
        model: Account,
        attributes: ['id', 'status']
      }]
    });
    if (!order) {
      return res.status(404).json({
        error: 'Pedido no encontrado'
      });
    }
    if (order.status === 'cancelled' || order.Account?.status === 'cancelled') {
      return res.status(400).json({
        error: 'No se puede actualizar un pedido o cuenta anulada'
      });
    }

    const prevStatus = order.status;
    order.status = status;
    await order.save();

    await logAction(req, 'UPDATE_ORDER_STATUS', 'Order', order.id, {
      from: prevStatus,
      to: status,
      accountId: order.AccountId
    });

    // Notify Socket
    const io = req.app.get('io');
    if (io) {
      io.to("tenant_" + req.tenant.id).emit('order_updated', {
        orderId: order.id,
        status: order.status,
        accountId: order.AccountId
      });
    }

    res.json({
      id: order.id,
      accountId: order.AccountId,
      status: order.status,
      updatedAt: order.updatedAt
    });
  } catch (err) {
    res.status(500).json({
      error: err.message
    });
  }
});

// --- REPORTS & CAJA ---

// Get Cashflow Report (Range Supported)
router.get('/reports/daily', async (req, res) => {
  try {
    const {
      Account,
      Order,
      Product,
      Expense,
      User
    } = getModels();
    const {
      Op
    } = require('sequelize');
    const {
      startDate,
      endDate
    } = req.query;

    // Use Hotel Day Logic (7 AM to 6:59:59 AM next day)
    const [start, end] = getHotelDayRange(startDate, endDate);
    const {
      Payment
    } = getModels();
    // 1. All Payments (Income)
    const payments = await Payment.findAll({
      where: {
        createdAt: {
          [Op.between]: [start, end]
        },
        TenantId: req.tenant.id,
        method: {
          [Op.ne]: 'qr_adjustment'
        }
      },
      include: [{
        model: getModels().User,
        attributes: ['username', 'displayName']
      }, {
        model: Account,
        attributes: ['id', 'status', 'total', 'customerName', 'TableId'],
        include: [{
          model: getModels().Table,
          paranoid: false,
          attributes: ['id', 'number'],
          include: [{
            model: getModels().Area,
            attributes: ['id', 'name']
          }]
        }]
      }],
      order: [['createdAt', 'DESC']]
    });

    // Some legacy accounts might not have individual payments logged in the new table (before migration). 
    // We might miss historical "closed" accounts that have no Payment rows. But for "now that we implemented partial payments", 
    // relying on Payments is the correct forward path.
    const totalSales = payments.reduce((sum, p) => sum + parseFloat(p.amount), 0);

    // To keep the 'closedCount' stat roughly correct, we can independently fetch closed accounts
    const closedCount = await Account.count({
      where: {
        status: 'closed',
        closedAt: {
          [Op.between]: [start, end]
        },
        TenantId: req.tenant.id
      }
    });

    // 2. Expenses (Outcome)
    // 2. Expenses (Outcome)
    const expenses = await Expense.findAll({
      where: {
        date: {
          [Op.between]: [start, end]
        },
        TenantId: req.tenant.id
      },
      include: [{
        model: User,
        attributes: ['username', 'displayName']
      }]
    });
    const totalExpenses = expenses.reduce((sum, exp) => sum + parseFloat(exp.amount), 0);

    // 3. Open Accounts (Pending) - Snapshot (not time bound usually, just current)
    // If viewing past dates, "Pending" doesn't make much sense, but we can keep current pending as reference.
    const openAccounts = await Account.findAll({
      where: {
        status: 'open',
        TenantId: req.tenant.id
      },
      include: [{
        model: Order,
        include: [Product]
      }, {
        model: getModels().Table,
        paranoid: false,
        include: [getModels().Area]
      }]
    });
    const totalPending = openAccounts.reduce((sum, acc) => sum + parseFloat(acc.total), 0);

    // 4. Global Cash (All time? Or just this period?)
    // User asked for "Efectivo en Caja (Real)". Usually implies Physical Cash.
    // We can approximate by Sum(All Cash Sales) - Sum(All Cash Expenses).
    // For now, let's return the range balance.

    const currentCashBalance = 0; // Removido por desuso (la gestión de efectivo se realiza a nivel de Turno)

    res.json({
      date: start.toISOString().split('T')[0],
      range: {
        start,
        end
      },
      totalSales: Math.round(totalSales * 100) / 100,
      totalExpenses: Math.round(totalExpenses * 100) / 100,
      balance: Math.round((totalSales - totalExpenses) * 100) / 100,
      currentCashBalance,
      // Global Cash (Deprecated)
      totalPending: Math.round(totalPending * 100) / 100,
      closedCount: closedCount,
      openCount: openAccounts.length,
      movements: payments,
      // Payments List
      expenses: expenses,
      // Expenses List
      active: openAccounts
    });
  } catch (err) {
    console.error("ERROR GENERATING REPORT:", err);
    console.error("Full Error details:", JSON.stringify(err, Object.getOwnPropertyNames(err)));
    res.status(500).json({
      error: err.message,
      stack: process.env.NODE_ENV === 'development' ? err.stack : undefined
    });
  }
});

// Get Sales/Orders for Products (Sales History)
router.get('/products/sales', async (req, res) => {
  try {
    const {
      type
    } = req.query; // e.g. 'dish' for prepared products
    const {
      Order,
      Product,
      Account,
      Table,
      User
    } = require('../models');
    const productWhere = {};
    if (type) {
      const types = type.split(',');
      productWhere.type = types;
    }

    // First, get orders with Product and Account (no nested Table)
    const orders = await Order.findAll({
      where: {
        TenantId: req.tenant.id
      },
      include: [{
        model: Product,
        attributes: ['name', 'type'],
        where: Object.keys(productWhere).length > 0 ? productWhere : undefined,
        required: true
      }, {
        model: Account,
        attributes: ['id', 'customerName', 'TableId'],
        required: false
      }, {
        model: User,
        attributes: ['username', 'displayName'],
        required: false
      }],
      order: [['createdAt', 'DESC']],
      limit: 100
    });

    // Manually fetch Table names WITH AREA for each account
    const tableIds = [...new Set(orders.map(o => o.Account?.TableId).filter(Boolean))];
    const {
      Area
    } = require('../models');
    const tables = await Table.findAll({
      where: {
        id: tableIds
      },
      paranoid: false,
      attributes: ['id', 'number', 'AreaId'],
      include: [{
        model: Area,
        attributes: ['name']
      }]
    });
    const tableMap = {};
    tables.forEach(t => {
      // Format as "AreaName + TableNumber" (e.g., "A2", "B1", "Vip3")
      const areaPrefix = t.Area?.name || '';
      tableMap[t.id] = `${areaPrefix}${t.number}`;
    });

    // Add table names to the response
    const ordersWithTables = orders.map(order => {
      const orderJSON = order.toJSON();
      if (orderJSON.Account && orderJSON.Account.TableId) {
        orderJSON.Account.Table = {
          name: tableMap[orderJSON.Account.TableId] || 'N/A'
        };
      }
      return orderJSON;
    });
    res.json(ordersWithTables);
  } catch (err) {
    console.error("Error loading product sales:", err);
    res.status(500).json({
      error: err.message
    });
  }
});

// DELETE Payment (Admin Only)
router.delete('/payments/:id', async (req, res) => {
  const {
    sequelize
  } = getModels();
  const t = await sequelize.transaction();
  try {
    const {
      id
    } = req.params;
    const {
      userId
    } = req.query; // Expecting admin userId
    const {
      Payment,
      User,
      Account,
      Table
    } = getModels();
    const user = await User.findOne({
      where: {
        id: userId,
        TenantId: req.tenant.id
      }
    });
    if (!user || user.role !== 'admin') {
      await t.rollback();
      return res.status(403).json({
        error: 'Solo los administradores pueden eliminar movimientos.'
      });
    }
    const payment = await Payment.findOne({
      where: {
        id,
        TenantId: req.tenant.id
      },
      transaction: t,
      lock: true
    });
    if (!payment) {
      await t.rollback();
      return res.status(404).json({
        error: 'Pago no encontrado'
      });
    }
    const accountId = payment.AccountId;

    // Delete associated evidence files from disk (can be done regardless of tx, or queued for after)
    if (payment.evidence) {
      try {
        let filePaths = [];
        try {
          filePaths = JSON.parse(payment.evidence);
        } catch (e) {
          filePaths = [payment.evidence];
        }
        if (Array.isArray(filePaths)) {
          filePaths.forEach(filePath => {
            if (typeof filePath === 'string' && filePath.startsWith('/uploads/')) {
              const relativePath = filePath.replace(/^\/uploads\//, '');
              const absPath = path.join(__dirname, '../uploads', relativePath);
              if (fs.existsSync(absPath)) {
                fs.unlinkSync(absPath);
                console.log(`[Payment] Deleted file from disk: ${absPath}`);
              }
            }
          });
        }
      } catch (err) {
        console.error("[Payment] Error deleting evidence files from disk:", err);
      }
    }
    await payment.destroy({
      transaction: t
    });

    // Sync Account status and paymentEvidence fallback
    if (accountId) {
      const account = await Account.findOne({
        transaction: t,
        lock: true,
        where: {
          id: accountId,
          TenantId: req.tenant.id
        }
      });
      if (account) {
        // If account's paymentEvidence equals the deleted payment's evidence, clear it
        if (account.paymentEvidence === payment.evidence) {
          account.paymentEvidence = null;
        }

        // Recalculate total paid
        const allPayments = await Payment.findAll({
          where: {
            AccountId: account.id
          },
          transaction: t
        });
        const totalPaid = allPayments.reduce((sum, p) => sum + Number(p.amount), 0);

        // If the account was closed but is no longer fully paid, reopen it
        if (Math.round(totalPaid * 100) < Math.round(Number(account.total) * 100) && account.status === 'closed') {
          account.status = 'open';
          account.closedAt = null;

          // Verificamos si la mesa ya tiene otra cuenta abierta actualmente
          if (account.TableId) {
            const {
              Op
            } = require('sequelize');
            const existingOpen = await Account.findOne({
              where: {
                TableId: account.TableId,
                status: 'open',
                TenantId: account.TenantId,
                id: {
                  [Op.ne]: account.id
                }
              },
              transaction: t
            });
            if (existingOpen) {
              console.log(`[Payment] Table ${account.TableId} already has an open account (${existingOpen.id}). Detaching account ${account.id} to avoid conflict.`);
              account.TableId = null; // Desvinculamos de la mesa física
            }
          }
          console.log(`[Payment] Account ${account.id} reopened because payment was deleted and totalPaid (${totalPaid}) < total (${account.total})`);
        }
        await account.save({
          transaction: t
        });

        // We only emit events AFTER commit
      }
    }
    await t.commit();

    // If the account is now open, emit an event so the frontend updates the table view
    // Needs a new read to avoid holding tx open, or we can assume state from before commit if safe.
    // It's safe since it's already committed.
    if (accountId) {
      const accountForEvent = await Account.findOne({
        where: {
          id: accountId,
          TenantId: req.tenant.id
        }
      });
      if (accountForEvent && accountForEvent.status === 'open') {
        const io = req.app.get('io');
        if (io) {
          if (accountForEvent.TableId) {
            io.to("tenant_" + req.tenant.id).emit('table_updated', {
              tableId: accountForEvent.TableId,
              status: 'occupied'
            });
          } else {
            // Trigger a generic refresh if it was detached
            io.to("tenant_" + req.tenant.id).emit('product_updated');
          }
        }
      }
    }
    res.json({
      success: true,
      message: 'Pago eliminado y estado de cuenta/mesa actualizado correctamente.'
    });
  } catch (error) {
    await t.rollback();
    console.error("[Payment] ERROR deleting payment:", error);
    res.status(500).json({
      error: error.message
    });
  }
});

// POST /api/accounts/:id/print-pre-cuenta
router.post('/accounts/:id/print-pre-cuenta', async (req, res) => {
  try {
    const {
      id
    } = req.params;
    const {
      userId
    } = req.body;
    const {
      Account,
      Table,
      Order,
      Product,
      Payment,
      User
    } = getModels();
    const account = await Account.findOne({
      where: {
        id,
        TenantId: req.tenant.id
      },
      include: [{
        model: Table,
        paranoid: false,
        include: [getModels().Area]
      }, {
        model: Order,
        where: {
          status: {
            [require('sequelize').Op.notIn]: ['cancelled']
          }
        },
        required: false,
        include: [Product]
      }, {
        model: Payment
      }]
    });
    if (!account) {
      return res.status(404).json({
        error: 'Cuenta no encontrada'
      });
    }
    const userObj = userId ? await User.findOne({
      where: {
        id: userId,
        TenantId: req.tenant.id
      }
    }) : null;
    const {
      triggerPreCuentaPrint
    } = require('../utils/printer');
    const printResult = await triggerPreCuentaPrint(account, account.Table, account.Orders || [], account.Payments || [], userObj);
    if (printResult.success) {
      res.json({
        success: true,
        message: 'Pre-cuenta enviada a la impresora.'
      });
    } else if (printResult.error === 'disabled') {
      res.status(400).json({
        error: 'La impresora de Caja esta deshabilitada.'
      });
    } else {
      res.status(500).json({
        error: 'Fallo el envio a la impresora.',
        details: printResult.error
      });
    }
  } catch (err) {
    console.error("Error printing pre-cuenta:", err);
    res.status(500).json({
      error: err.message
    });
  }
});
router.restoreOrderStock = restoreOrderStock;
module.exports = router;