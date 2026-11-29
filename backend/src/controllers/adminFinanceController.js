import pool from '../config/database.js'
import { asyncHandler } from '../utils/helpers.js'

const CURRENCIES = new Set(['UGX', 'USD'])
const PAYMENT_METHODS = new Set(['bank_transfer', 'mobile_money', 'cash', 'card', 'other'])
const INVOICE_TYPES = new Set(['tuition', 'functional', 'programme', 'late_registration', 'other'])

const parsePositiveAmount = (value) => {
  const amount = Number(value)
  return Number.isFinite(amount) && amount > 0 ? amount : null
}

const invoiceLedgerCte = `
  WITH payment_totals AS (
    SELECT ip.invoice_id, SUM(ip.amount_applied) AS amount_paid
    FROM invoice_payments ip
    JOIN payments p ON p.id = ip.payment_id
    JOIN invoices i ON i.id = ip.invoice_id AND i.currency = p.currency
    GROUP BY ip.invoice_id
  ),
  invoice_ledger AS (
    SELECT i.*,
      t.name AS term_name,
      s.student_number,
      s.current_status AS student_status,
      p.name AS programme_name,
      a.first_name,
      a.last_name,
      sa.email,
      GREATEST(
        COALESCE(pt.amount_paid, 0),
        CASE WHEN i.status = 'paid' THEN i.amount ELSE 0 END
      ) AS amount_paid,
      CASE
        WHEN i.status = 'void' THEN 0
        WHEN i.status = 'paid' THEN 0
        ELSE GREATEST(i.amount - COALESCE(pt.amount_paid, 0), 0)
      END AS balance,
      CASE
        WHEN i.status = 'void' THEN 'void'
        WHEN i.status = 'paid' OR COALESCE(pt.amount_paid, 0) >= i.amount THEN 'paid'
        WHEN COALESCE(pt.amount_paid, 0) > 0 THEN 'partial'
        ELSE 'unpaid'
      END AS ledger_status
    FROM invoices i
    JOIN students s ON s.id = i.student_id
    JOIN programmes p ON p.id = s.programme_id
    JOIN student_accounts sa ON sa.id = s.student_account_id
    JOIN applications a ON a.id = sa.application_id
    LEFT JOIN academic_terms t ON t.id = i.academic_term_id
    LEFT JOIN payment_totals pt ON pt.invoice_id = i.id
  )
`

export const getFinanceOverview = asyncHandler(async (_req, res) => {
  const { rows: currencyRows } = await pool.query(`
    ${invoiceLedgerCte}
    SELECT currency,
      COUNT(*) FILTER (WHERE ledger_status <> 'void')::int AS invoice_count,
      COALESCE(SUM(amount) FILTER (WHERE ledger_status <> 'void'), 0) AS billed,
      COALESCE(SUM(amount_paid) FILTER (WHERE ledger_status <> 'void'), 0) AS applied,
      COALESCE(SUM(balance), 0) AS outstanding,
      COUNT(*) FILTER (WHERE ledger_status IN ('unpaid', 'partial'))::int AS open_invoice_count
    FROM invoice_ledger
    GROUP BY currency
    ORDER BY currency
  `)

  const { rows: paymentRows } = await pool.query(`
    SELECT currency, COUNT(*)::int AS receipt_count,
      COALESCE(SUM(amount), 0) AS received,
      COALESCE(SUM(amount) FILTER (WHERE payment_date >= NOW() - INTERVAL '30 days'), 0) AS received_last_30_days
    FROM payments
    GROUP BY currency
    ORDER BY currency
  `)

  const { rows: recentPayments } = await pool.query(`
    SELECT py.id, py.amount, py.currency, py.payment_method, py.reference_code, py.payment_date,
      s.student_number, a.first_name, a.last_name, p.name AS programme_name
    FROM payments py
    JOIN students s ON s.id = py.student_id
    JOIN student_accounts sa ON sa.id = s.student_account_id
    JOIN applications a ON a.id = sa.application_id
    JOIN programmes p ON p.id = s.programme_id
    ORDER BY py.payment_date DESC, py.id DESC
    LIMIT 8
  `)

  res.json({
    success: true,
    data: {
      currencies: currencyRows,
      payments: paymentRows,
      recentPayments
    }
  })
})

export const getFinanceInvoices = asyncHandler(async (req, res) => {
  const requestedPage = Number.parseInt(req.query.page, 10)
  const requestedLimit = Number.parseInt(req.query.limit, 10)
  const page = Number.isFinite(requestedPage) && requestedPage > 0 ? requestedPage : 1
  const limit = Number.isFinite(requestedLimit) && requestedLimit > 0 ? Math.min(requestedLimit, 100) : 10
  const filters = []
  const params = []

  if (req.query.search) {
    params.push(`%${String(req.query.search).trim()}%`)
    filters.push(`CONCAT_WS(' ', student_number, first_name, last_name, email, programme_name) ILIKE $${params.length}`)
  }
  if (req.query.status && ['unpaid', 'partial', 'paid', 'void'].includes(req.query.status)) {
    params.push(req.query.status)
    filters.push(`ledger_status = $${params.length}`)
  }
  if (req.query.currency && CURRENCIES.has(req.query.currency)) {
    params.push(req.query.currency)
    filters.push(`currency = $${params.length}`)
  }
  if (req.query.academic_term_id && /^\d+$/.test(String(req.query.academic_term_id))) {
    params.push(Number(req.query.academic_term_id))
    filters.push(`academic_term_id = $${params.length}`)
  }

  const whereClause = filters.length ? `WHERE ${filters.join(' AND ')}` : ''
  params.push(limit, (page - 1) * limit)
  const { rows } = await pool.query(`
    ${invoiceLedgerCte}
    SELECT *, COUNT(*) OVER()::int AS total_count
    FROM invoice_ledger
    ${whereClause}
    ORDER BY created_at DESC, id DESC
    LIMIT $${params.length - 1} OFFSET $${params.length}
  `, params)
  const total = rows.length ? rows[0].total_count : 0

  res.json({
    success: true,
    data: rows.map(({ total_count, ...invoice }) => invoice),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNextPage: page < Math.ceil(total / limit),
      hasPreviousPage: page > 1
    }
  })
})

export const getFinanceInvoice = asyncHandler(async (req, res) => {
  const { rows } = await pool.query(`
    ${invoiceLedgerCte}
    SELECT * FROM invoice_ledger WHERE id = $1
  `, [req.params.invoiceId])
  if (!rows.length) return res.status(404).json({ success: false, message: 'Invoice not found' })

  const { rows: payments } = await pool.query(`
    SELECT py.id, py.amount, py.currency, py.payment_method, py.reference_code, py.payment_date,
      ip.amount_applied
    FROM invoice_payments ip
    JOIN payments py ON py.id = ip.payment_id
    WHERE ip.invoice_id = $1
    ORDER BY py.payment_date DESC, py.id DESC
  `, [req.params.invoiceId])
  res.json({ success: true, data: { invoice: rows[0], payments } })
})

export const searchFinanceStudents = asyncHandler(async (req, res) => {
  const search = String(req.query.search || '').trim()
  if (search.length < 2) return res.json({ success: true, data: [] })

  const { rows } = await pool.query(`
    SELECT s.id, s.student_number, s.current_status,
      a.first_name, a.last_name, a.country_of_residence,
      sa.email, p.name AS programme_name
    FROM students s
    JOIN programmes p ON p.id = s.programme_id
    JOIN student_accounts sa ON sa.id = s.student_account_id
    JOIN applications a ON a.id = sa.application_id
    WHERE CONCAT_WS(' ', s.student_number, a.first_name, a.last_name, sa.email) ILIKE $1
    ORDER BY a.last_name, a.first_name
    LIMIT 20
  `, [`%${search}%`])
  res.json({ success: true, data: rows })
})

export const createFinanceInvoice = asyncHandler(async (req, res) => {
  const studentId = Number(req.body.student_id)
  const termId = Number(req.body.academic_term_id)
  const amount = parsePositiveAmount(req.body.amount)
  const currency = String(req.body.currency || '').toUpperCase()
  const feeType = String(req.body.fee_type || '')
  const description = String(req.body.description || '').trim()
  const dueDate = req.body.due_date || null

  if (!Number.isSafeInteger(studentId) || studentId <= 0
    || !Number.isSafeInteger(termId) || termId <= 0
    || !amount || !CURRENCIES.has(currency)
    || !INVOICE_TYPES.has(feeType) || !description) {
    return res.status(400).json({ success: false, message: 'Enter a student, term, valid fee type, description, amount, and currency.' })
  }
  if (dueDate && Number.isNaN(Date.parse(dueDate))) {
    return res.status(400).json({ success: false, message: 'Enter a valid invoice due date.' })
  }

  const { rows } = await pool.query(`
    INSERT INTO invoices (student_id, academic_term_id, amount, currency, fee_type, description, due_date)
    SELECT s.id, t.id, $3, $4, $5, $6, $7
    FROM students s
    JOIN academic_terms t ON t.id = $2
    WHERE s.id = $1
    RETURNING *
  `, [studentId, termId, amount, currency, feeType, description, dueDate])
  if (!rows.length) return res.status(404).json({ success: false, message: 'Student or academic term not found.' })
  res.status(201).json({ success: true, data: rows[0], message: 'Invoice issued.' })
})

export const recordInvoicePayment = asyncHandler(async (req, res) => {
  const invoiceId = Number(req.params.invoiceId)
  const amount = parsePositiveAmount(req.body.amount)
  const method = String(req.body.payment_method || '')
  const referenceCode = String(req.body.reference_code || '').trim()

  if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0 || !amount
    || !PAYMENT_METHODS.has(method) || !referenceCode) {
    return res.status(400).json({ success: false, message: 'Enter a positive amount, payment method, and unique receipt reference.' })
  }

  const client = await pool.connect()
  let transactionStarted = false
  try {
    await client.query('BEGIN')
    transactionStarted = true
    const { rows: invoiceRows } = await client.query(
      'SELECT id, student_id, amount, currency, status FROM invoices WHERE id = $1 FOR UPDATE',
      [invoiceId]
    )
    if (!invoiceRows.length) {
      await client.query('ROLLBACK')
      transactionStarted = false
      return res.status(404).json({ success: false, message: 'Invoice not found.' })
    }
    const invoice = invoiceRows[0]
    if (invoice.status === 'void') {
      await client.query('ROLLBACK')
      transactionStarted = false
      return res.status(409).json({ success: false, message: 'A void invoice cannot receive a payment.' })
    }

    const { rows: appliedRows } = await client.query(`
      SELECT COALESCE(SUM(ip.amount_applied), 0) AS amount_paid
      FROM invoice_payments ip
      JOIN payments p ON p.id = ip.payment_id AND p.currency = $2
      WHERE ip.invoice_id = $1
    `, [invoiceId, invoice.currency])
    const amountPaid = Math.max(Number(appliedRows[0].amount_paid), invoice.status === 'paid' ? Number(invoice.amount) : 0)
    const balance = Math.max(Number(invoice.amount) - amountPaid, 0)
    if (amount > balance) {
      await client.query('ROLLBACK')
      transactionStarted = false
      return res.status(400).json({ success: false, message: 'Payment amount cannot exceed the invoice balance.' })
    }

    const { rows: paymentRows } = await client.query(`
      INSERT INTO payments (student_id, amount, currency, payment_method, reference_code)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *
    `, [invoice.student_id, amount, invoice.currency, method, referenceCode])
    const payment = paymentRows[0]
    await client.query(
      'INSERT INTO invoice_payments (invoice_id, payment_id, amount_applied) VALUES ($1, $2, $3)',
      [invoiceId, payment.id, amount]
    )

    const newAmountPaid = amountPaid + amount
    const status = newAmountPaid >= Number(invoice.amount) ? 'paid' : 'partial'
    await client.query(
      'UPDATE invoices SET status = $1, updated_at = NOW() WHERE id = $2',
      [status, invoiceId]
    )
    await client.query('COMMIT')
    transactionStarted = false
    res.status(201).json({ success: true, data: payment, message: 'Payment recorded and applied to the invoice.' })
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK')
      } catch (rollbackError) {
        console.error('Finance payment rollback failed:', rollbackError)
      }
    }
    if (error.code === '23505') {
      return res.status(409).json({ success: false, message: 'That receipt reference has already been recorded.' })
    }
    throw error
  } finally {
    client.release()
  }
})

export const getTuitionRates = asyncHandler(async (_req, res) => {
  const { rows } = await pool.query(`
    SELECT id, name, type, level, active, tuition_fee, national_tuition_fee, international_tuition_fee
    FROM programmes
    ORDER BY active DESC, name ASC
  `)
  res.json({ success: true, data: rows })
})

export const updateTuitionRates = asyncHandler(async (req, res) => {
  const { id } = req.params
  const hasNational = Object.prototype.hasOwnProperty.call(req.body, 'national_tuition_fee')
  const hasInternational = Object.prototype.hasOwnProperty.call(req.body, 'international_tuition_fee')
  if (!hasNational && !hasInternational) {
    return res.status(400).json({ success: false, message: 'Provide at least one tuition rate to update.' })
  }

  const parseRate = (value) => {
    if (value === null || value === '') return null
    const rate = Number(value)
    return Number.isFinite(rate) && rate >= 0 ? rate : undefined
  }
  const national = hasNational ? parseRate(req.body.national_tuition_fee) : null
  const international = hasInternational ? parseRate(req.body.international_tuition_fee) : null
  if (national === undefined || international === undefined) {
    return res.status(400).json({ success: false, message: 'Tuition rates must be valid non-negative amounts.' })
  }

  const { rows } = await pool.query(`
    UPDATE programmes
    SET national_tuition_fee = CASE WHEN $1 THEN $2::numeric ELSE national_tuition_fee END,
        tuition_fee = CASE WHEN $1 THEN COALESCE($2::numeric, 0) ELSE tuition_fee END,
        international_tuition_fee = CASE WHEN $3 THEN $4::numeric ELSE international_tuition_fee END,
        updated_at = NOW()
    WHERE id = $5
    RETURNING id, name, type, level, active, tuition_fee, national_tuition_fee, international_tuition_fee
  `, [hasNational, national, hasInternational, international, id])
  if (!rows.length) return res.status(404).json({ success: false, message: 'Programme not found.' })
  res.json({ success: true, data: rows[0], message: 'Tuition rates updated. Existing invoices were not changed.' })
})
