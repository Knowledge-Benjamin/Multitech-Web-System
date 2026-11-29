import pool from '../config/database.js'
import { asyncHandler } from '../utils/helpers.js'

const normalizeFeeInput = (body, requireProgramme = false) => {
  const programme_id = Number(body.programme_id)
  const fee_name = String(body.fee_name || '').trim()
  const national_amount = Number(body.national_amount)
  const international_amount = Number(body.international_amount)
  const description = String(body.description || '').trim() || null
  const is_mandatory = body.is_mandatory

  if ((requireProgramme && (!Number.isSafeInteger(programme_id) || programme_id <= 0))
    || !fee_name || !Number.isFinite(national_amount) || national_amount < 0
    || !Number.isFinite(international_amount) || international_amount < 0
    || (is_mandatory !== undefined && typeof is_mandatory !== 'boolean')) {
    return { error: 'Enter a programme, fee name, non-negative national and international amounts, and a valid mandatory setting.' }
  }
  return { programme_id, fee_name, national_amount, international_amount, description, is_mandatory: is_mandatory ?? true }
}

// Get ALL programme fees (admin view, joined with programme name)
export const getAllProgrammeFees = asyncHandler(async (req, res) => {
  const result = await pool.query(
    `SELECT pf.*, p.name as programme_name 
     FROM programme_fees pf
     LEFT JOIN programmes p ON pf.programme_id = p.id
     ORDER BY p.name ASC, pf.fee_name ASC`
  )
  res.json({ success: true, data: result.rows })
})

// Get fees for a specific programme (public)
export const getProgrammeFees = asyncHandler(async (req, res) => {
  const { programme_id } = req.params
  const result = await pool.query(
    'SELECT * FROM programme_fees WHERE programme_id = $1 AND active = true ORDER BY fee_name ASC',
    [programme_id]
  )
  res.json({ success: true, data: result.rows })
})

// Create programme fee (admin) — accepts programme_id from body
export const createProgrammeFee = asyncHandler(async (req, res) => {
  const fee = normalizeFeeInput(req.body, true)
  if (fee.error) return res.status(400).json({ success: false, message: fee.error })

  const result = await pool.query(
    `INSERT INTO programme_fees (programme_id, fee_name, national_amount, international_amount, description, is_mandatory, active, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, true, NOW(), NOW()) RETURNING *`,
    [fee.programme_id, fee.fee_name, fee.national_amount, fee.international_amount, fee.description, fee.is_mandatory]
  )
  res.status(201).json({ success: true, data: result.rows[0] })
})

// Update programme fee (admin)
export const updateProgrammeFee = asyncHandler(async (req, res) => {
  const { id } = req.params
  if (Object.keys(req.body).length === 1 && typeof req.body.active === 'boolean') {
    const result = await pool.query(
      'UPDATE programme_fees SET active = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
      [req.body.active, id]
    )
    if (result.rows.length === 0) return res.status(404).json({ success: false, message: 'Fee not found' })
    return res.json({ success: true, data: result.rows[0] })
  }

  const fee = normalizeFeeInput(req.body, true)
  if (fee.error) return res.status(400).json({ success: false, message: fee.error })

  const result = await pool.query(
    `UPDATE programme_fees 
     SET programme_id = COALESCE($1, programme_id),
         fee_name = $2, national_amount = $3, international_amount = $4, description = $5, is_mandatory = $6,
         updated_at = NOW()
     WHERE id = $7 RETURNING *`,
    [fee.programme_id, fee.fee_name, fee.national_amount, fee.international_amount, fee.description,
     fee.is_mandatory,
     id]
  )

  if (result.rows.length === 0) return res.status(404).json({ success: false, message: 'Fee not found' })
  res.json({ success: true, data: result.rows[0] })
})

// Delete programme fee (admin)
export const deleteProgrammeFee = asyncHandler(async (req, res) => {
  const { id } = req.params
  const result = await pool.query('DELETE FROM programme_fees WHERE id = $1 RETURNING id', [id])
  
  if (result.rows.length === 0) return res.status(404).json({ success: false, message: 'Fee not found' })
  res.json({ success: true, message: 'Fee deleted' })
})
