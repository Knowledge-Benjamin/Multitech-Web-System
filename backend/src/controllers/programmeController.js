import pool from '../config/database.js'
import { asyncHandler } from '../utils/helpers.js'
import { uploadToDrive, deleteFromDrive } from '../utils/googleDriveService.js'

const normalizeOptionalInteger = (value, fallback = null) => {
  if (value === null || value === undefined || value === '') return fallback
  const parsed = Number.parseInt(value, 10)
  return Number.isNaN(parsed) ? fallback : parsed
}

const normalizeOptionalNumeric = (value, fallback = null) => {
  if (value === null || value === undefined || value === '') return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

const slugify = (value) => String(value || '')
  .toLowerCase()
  .trim()
  .normalize('NFKD')
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/(^-|-$)/g, '')

// Get all programmes with optional filtering, lightweight summary projection, and server-side search/pagination
export const getProgrammes = asyncHandler(async (req, res) => {
  const {
    type,
    level,
    intake_id,
    campus_id,
    search,
    summary,
    programme_intake_id,
    programme_id,
    limit,
    offset
  } = req.query

  const useSummary = summary === '1' || summary === 'true'
  const selectFields = useSummary
    ? 'p.id, p.name, p.slug, p.type, p.level, p.duration'
    : 'p.*'

  const conditions = ['p.active = true']
  const params = []
  let fromClause

  if (intake_id) {
    // Fetching programmes for a specific intake (Apply page)
    params.push(intake_id)
    fromClause = `FROM programmes p JOIN programme_intakes pi ON pi.programme_id = p.id`
    conditions.push(`pi.intake_id = $${params.length}`, `pi.intake_status = 'open'`)

    const parsedPiId = normalizeOptionalInteger(programme_intake_id, null)
    if (parsedPiId) {
      params.push(parsedPiId)
      conditions.push(`pi.id = $${params.length}`)
    }
  } else {
    fromClause = `FROM programmes p LEFT JOIN departments d ON d.id = p.department_id`
  }

  if (type) {
    params.push(type)
    conditions.push(`p.type = $${params.length}`)
  }

  if (level) {
    params.push(level)
    conditions.push(`p.level = $${params.length}`)
  }

  const parsedCampusId = normalizeOptionalInteger(campus_id, null)
  if (parsedCampusId) {
    params.push(parsedCampusId)
    conditions.push(`EXISTS (SELECT 1 FROM campus_programmes cp WHERE cp.programme_id = p.id AND cp.campus_id = $${params.length})`)
  }

  if (programme_id) {
    const rawId = String(programme_id).trim()
    if (/^\d+$/.test(rawId)) {
      params.push(Number.parseInt(rawId, 10))
      conditions.push(`p.id = $${params.length}`)
    } else if (rawId) {
      params.push(rawId)
      conditions.push(`p.slug = $${params.length}`)
    }
  }

  const trimmedSearch = typeof search === 'string' ? search.trim() : ''
  if (trimmedSearch) {
    params.push(`%${trimmedSearch}%`)
    const idx = params.length
    conditions.push(`(p.name ILIKE $${idx} OR COALESCE(p.level, '') ILIKE $${idx} OR COALESCE(p.type, '') ILIKE $${idx} OR COALESCE(p.slug, '') ILIKE $${idx})`)
  }

  const whereClause = `WHERE ${conditions.join(' AND ')}`
  const extraSelect = intake_id
    ? `, pi.id as programme_intake_id, pi.intake_status as live_intake_status,
      COALESCE((SELECT json_agg(cp.campus_id) FROM campus_programmes cp WHERE cp.programme_id = p.id), '[]'::json) AS campus_ids`
    : `, d.faculty_id,
      COALESCE((SELECT json_agg(cp.campus_id) FROM campus_programmes cp WHERE cp.programme_id = p.id), '[]'::json) AS campus_ids,
      COALESCE(
        (
          SELECT pi.intake_status
          FROM programme_intakes pi
          JOIN intakes i ON i.id = pi.intake_id
          WHERE pi.programme_id = p.id
            AND i.status != 'closed'
          ORDER BY i.created_at DESC
          LIMIT 1
        ),
        'closed'
      ) AS live_intake_status`

  const parsedLimit = normalizeOptionalInteger(limit, null)
  const parsedOffset = Math.max(0, normalizeOptionalInteger(offset, 0) || 0)

  if (parsedLimit && parsedLimit > 0) {
    const safeLimit = Math.min(parsedLimit, 100)
    const countQuery = `SELECT COUNT(*)::int AS total ${fromClause} ${whereClause}`
    const dataParams = [...params, safeLimit, parsedOffset]
    const dataQuery = `SELECT ${selectFields}${extraSelect} ${fromClause} ${whereClause} ORDER BY p.name ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`

    const [countResult, dataResult] = await Promise.all([
      pool.query(countQuery, params),
      pool.query(dataQuery, dataParams)
    ])

    const total = countResult.rows[0]?.total || 0
    return res.json({
      success: true,
      data: dataResult.rows,
      meta: {
        total,
        limit: safeLimit,
        offset: parsedOffset,
        hasMore: parsedOffset + dataResult.rows.length < total
      }
    })
  }

  const query = `SELECT ${selectFields}${extraSelect} ${fromClause} ${whereClause} ORDER BY p.name ASC`
  const result = await pool.query(query, params)
  res.json({ success: true, data: result.rows })
})

export const getAdminProgrammes = asyncHandler(async (req, res) => {
  const result = await pool.query('SELECT * FROM programmes ORDER BY name ASC')
  res.json({ success: true, data: result.rows })
})

// Get single programme
export const getProgrammeById = asyncHandler(async (req, res) => {
  const { id } = req.params
  const isNumericId = /^\d+$/.test(id)

  // Derive live intake_status from the most recent non-closed intake linked to this programme
  const liveStatusSubquery = `
    COALESCE(
      (
        SELECT pi.intake_status
        FROM programme_intakes pi
        JOIN intakes i ON i.id = pi.intake_id
        WHERE pi.programme_id = p.id
          AND i.status != 'closed'
        ORDER BY i.created_at DESC
        LIMIT 1
      ),
      'closed'
    ) AS live_intake_status
  `

  const campusesSubquery = `
    COALESCE(
      (
        SELECT json_agg(json_build_object('id', c.id, 'name', c.name, 'slug', c.slug))
        FROM campus_programmes cp
        JOIN campuses c ON c.id = cp.campus_id
        WHERE cp.programme_id = p.id
      ), '[]'::json
    ) AS campuses
  `

  const result = await pool.query(
    isNumericId
      ? `SELECT p.*, ${liveStatusSubquery}, ${campusesSubquery} FROM programmes p WHERE p.id = $1`
      : `SELECT p.*, ${liveStatusSubquery}, ${campusesSubquery} FROM programmes p WHERE p.active = true AND p.slug = $1`,
    [id]
  )

  if (result.rows.length === 0) {
    return res.status(404).json({ success: false, message: 'Programme not found' })
  }

  res.json({ success: true, data: result.rows[0] })
})

// Create programme (admin only)
export const createProgramme = asyncHandler(async (req, res) => {
  const { 
    name, type, level, description, duration, capacity, tuition_fee,
    requirements, curriculum, career_prospects, intake_status, 
    application_start_date, application_end_date, is_supplementary,
    national_tuition_fee, international_tuition_fee
  } = req.body

  let image_url = null
  let gdrive_file_id = null

  if (req.file) {
    const uploadResult = await uploadToDrive(req.file, 'Programmes')
    image_url = uploadResult.url
    gdrive_file_id = uploadResult.fileId
  }

  const normalizedCapacity = normalizeOptionalInteger(capacity, 50)
  const normalizedTuitionFee = normalizeOptionalNumeric(tuition_fee, null)
  const normalizedNationalTuitionFee = normalizeOptionalNumeric(national_tuition_fee, null)
  const normalizedInternationalTuitionFee = normalizeOptionalNumeric(international_tuition_fee, null)

  const slug = slugify(name)

  const result = await pool.query(
    `INSERT INTO programmes (
       name, type, level, description, duration, capacity, tuition_fee, active, image_url, gdrive_file_id, 
       requirements, curriculum, career_prospects, intake_status, application_start_date, application_end_date,
       is_supplementary, national_tuition_fee, international_tuition_fee, slug, created_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, NOW())
     RETURNING *`,
    [
      name, type, level, description, duration, normalizedCapacity, normalizedTuitionFee ?? normalizedNationalTuitionFee ?? 0, image_url, gdrive_file_id,
      requirements, 
      typeof curriculum === 'string' ? curriculum : JSON.stringify(curriculum || []), 
      career_prospects, intake_status || 'closed', 
      application_start_date || null, application_end_date || null, 
      is_supplementary === 'true' || is_supplementary === true,
      normalizedNationalTuitionFee, normalizedInternationalTuitionFee,
      slug
    ]
  )

  res.status(201).json({ success: true, data: result.rows[0] })
})

// Update programme
export const updateProgramme = asyncHandler(async (req, res) => {
  const { id } = req.params
  const { 
    name, level, description, duration, capacity, tuition_fee, active,
    requirements, curriculum, career_prospects, intake_status, 
    application_start_date, application_end_date, is_supplementary,
    national_tuition_fee, international_tuition_fee
  } = req.body

  // Check existing programme first
  const existing = await pool.query('SELECT * FROM programmes WHERE id = $1', [id])
  if (existing.rows.length === 0) {
    return res.status(404).json({ success: false, message: 'Programme not found' })
  }

  let image_url = existing.rows[0].image_url
  let gdrive_file_id = existing.rows[0].gdrive_file_id

  if (req.file) {
    // Delete old image if exists
    if (gdrive_file_id) {
      await deleteFromDrive(gdrive_file_id).catch(err => console.error('Failed to delete old image:', err))
    }
    
    // Upload new image
    const uploadResult = await uploadToDrive(req.file, 'Programmes')
    image_url = uploadResult.url
    gdrive_file_id = uploadResult.fileId
  }

  const existing_row = existing.rows[0]
  const normalizedCapacity = normalizeOptionalInteger(capacity, existing_row.capacity ?? 50)
  const slug = slugify(name || existing_row.name)
  const normalizedTuitionFee = normalizeOptionalNumeric(tuition_fee, null)
  const normalizedNationalTuitionFee = normalizeOptionalNumeric(national_tuition_fee, null)
  const normalizedInternationalTuitionFee = normalizeOptionalNumeric(international_tuition_fee, null)

  // Resolve active: JS-level fallback ensures it is never undefined/null/string "undefined"
  const resolvedActive = (active !== undefined && active !== null && active !== 'undefined')
    ? (active === 'true' || active === true)
    : (existing_row.active ?? true)

  const result = await pool.query(
    `UPDATE programmes
     SET name = COALESCE($1, name),
         level = COALESCE($2, level),
         description = $3,
         duration = $4,
         capacity = $5,
         tuition_fee = $6,
         active = COALESCE($7, active, true),
         image_url = $8,
         gdrive_file_id = $9,
         requirements = $10,
         curriculum = $11,
         career_prospects = $12,
         intake_status = $13,
         application_start_date = $14,
         application_end_date = $15,
         is_supplementary = $16,
         national_tuition_fee = $17,
         international_tuition_fee = $18,
         slug = $19,
         updated_at = NOW()
     WHERE id = $20
     RETURNING *`,
    [
      name || existing_row.name,
      level ?? existing_row.level,
      description,
      duration,
      normalizedCapacity,
      normalizedTuitionFee ?? normalizedNationalTuitionFee ?? existing_row.tuition_fee ?? 0,
      resolvedActive,
      image_url, gdrive_file_id,
      requirements,
      typeof curriculum === 'string' ? curriculum : JSON.stringify(curriculum || []),
      career_prospects,
      intake_status || existing_row.intake_status || 'closed',
      application_start_date || null,
      application_end_date || null,
      is_supplementary === 'true' || is_supplementary === true,
      normalizedNationalTuitionFee ?? existing_row.national_tuition_fee ?? null,
      normalizedInternationalTuitionFee ?? existing_row.international_tuition_fee ?? null,
      slug,
      id
    ]
  )

  res.json({ success: true, data: result.rows[0] })
})

// Delete programme
export const deleteProgramme = asyncHandler(async (req, res) => {
  const { id } = req.params

  const existing = await pool.query('SELECT * FROM programmes WHERE id = $1', [id])
  if (existing.rows.length === 0) {
    return res.status(404).json({ success: false, message: 'Programme not found' })
  }

  if (existing.rows[0].gdrive_file_id) {
    await deleteFromDrive(existing.rows[0].gdrive_file_id).catch(err => console.error('Failed to delete image:', err))
  }

  await pool.query('DELETE FROM programmes WHERE id = $1', [id])

  res.json({ success: true, message: 'Programme deleted successfully' })
})

// Update just the programme image
export const updateProgrammeImage = asyncHandler(async (req, res) => {
  const { id } = req.params

  if (!req.file) {
    return res.status(400).json({ success: false, message: 'No image provided' })
  }

  const existing = await pool.query('SELECT * FROM programmes WHERE id = $1', [id])
  if (existing.rows.length === 0) {
    return res.status(404).json({ success: false, message: 'Programme not found' })
  }

  // Delete old image
  if (existing.rows[0].gdrive_file_id) {
    await deleteFromDrive(existing.rows[0].gdrive_file_id).catch(err => console.error('Failed to delete old image:', err))
  }

  // Upload new image
  const uploadResult = await uploadToDrive(req.file, 'Programmes')
  
  const result = await pool.query(
    `UPDATE programmes SET image_url = $1, gdrive_file_id = $2, updated_at = NOW() WHERE id = $3 RETURNING *`,
    [uploadResult.url, uploadResult.fileId, id]
  )

  res.json({ success: true, data: result.rows[0] })
})
