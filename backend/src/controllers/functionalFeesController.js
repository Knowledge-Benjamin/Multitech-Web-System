import pool from '../config/database.js'
import { asyncHandler } from '../utils/helpers.js'

const normalizeFeeInput = (body) => {
  const fee_name = String(body.fee_name || '').trim()
  const national_amount = Number(body.national_amount)
  const international_amount = Number(body.international_amount)
  const description = String(body.description || '').trim() || null
  const is_mandatory = body.is_mandatory

  if (!fee_name || !Number.isFinite(national_amount) || national_amount < 0
    || !Number.isFinite(international_amount) || international_amount < 0
    || (is_mandatory !== undefined && typeof is_mandatory !== 'boolean')) {
    return { error: 'Enter a fee name, non-negative national and international amounts, and a valid mandatory setting.' }
  }
  return { fee_name, national_amount, international_amount, description, is_mandatory: is_mandatory ?? true }
}

// Get all functional fees
export const getFunctionalFees = asyncHandler(async (req, res) => {
  const result = await pool.query('SELECT * FROM functional_fees ORDER BY fee_name ASC')
  res.json({ success: true, data: result.rows })
})

// Create functional fee (admin)
export const createFunctionalFee = asyncHandler(async (req, res) => {
  const fee = normalizeFeeInput(req.body)
  if (fee.error) return res.status(400).json({ success: false, message: fee.error })

  const result = await pool.query(
    `INSERT INTO functional_fees (fee_name, national_amount, international_amount, description, is_mandatory, active, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, true, NOW(), NOW()) RETURNING *`,
    [fee.fee_name, fee.national_amount, fee.international_amount, fee.description, fee.is_mandatory]
  )
  res.status(201).json({ success: true, data: result.rows[0] })
})

// Update functional fee (admin)
export const updateFunctionalFee = asyncHandler(async (req, res) => {
  const { id } = req.params
  if (Object.keys(req.body).length === 1 && typeof req.body.active === 'boolean') {
    const result = await pool.query(
      'UPDATE functional_fees SET active = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
      [req.body.active, id]
    )
    if (result.rows.length === 0) return res.status(404).json({ success: false, message: 'Fee not found' })
    return res.json({ success: true, data: result.rows[0] })
  }

  const fee = normalizeFeeInput(req.body)
  if (fee.error) return res.status(400).json({ success: false, message: fee.error })
  const result = await pool.query(
    `UPDATE functional_fees SET fee_name = $1, national_amount = $2, international_amount = $3, description = $4, is_mandatory = $5, updated_at = NOW()
     WHERE id = $6 RETURNING *`,
    [
      fee.fee_name,
      fee.national_amount,
      fee.international_amount,
      fee.description,
      fee.is_mandatory,
      id
    ]
  )
  if (result.rows.length === 0) return res.status(404).json({ success: false, message: 'Fee not found' })
  res.json({ success: true, data: result.rows[0] })
})

// Delete functional fee (admin)
export const deleteFunctionalFee = asyncHandler(async (req, res) => {
  const { id } = req.params
  const result = await pool.query('DELETE FROM functional_fees WHERE id = $1 RETURNING id', [id])
  if (result.rows.length === 0) return res.status(404).json({ success: false, message: 'Fee not found' })
  res.json({ success: true, message: 'Fee deleted' })
})
