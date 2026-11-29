import express from 'express'
import {
  createFinanceInvoice,
  getFinanceInvoice,
  getFinanceInvoices,
  getFinanceOverview,
  getTuitionRates,
  recordInvoicePayment,
  searchFinanceStudents,
  updateTuitionRates
} from '../controllers/adminFinanceController.js'
import { authMiddleware, adminOnly } from '../middleware/authMiddleware.js'

const router = express.Router()

router.use(authMiddleware, adminOnly)

router.get('/overview', getFinanceOverview)
router.get('/invoices', getFinanceInvoices)
router.get('/invoices/:invoiceId', getFinanceInvoice)
router.post('/invoices', createFinanceInvoice)
router.post('/invoices/:invoiceId/payments', recordInvoicePayment)
router.get('/students', searchFinanceStudents)
router.get('/tuition-rates', getTuitionRates)
router.put('/tuition-rates/:id', updateTuitionRates)

export default router
