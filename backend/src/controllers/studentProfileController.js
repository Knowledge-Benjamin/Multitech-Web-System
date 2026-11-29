import jwt from 'jsonwebtoken'
import { finalizeAdmission } from './applicationController.js'
import { generateAdmissionLetterPdf } from '../utils/pdfService.js'
import pool from '../config/database.js'
import { asyncHandler } from '../utils/helpers.js'
import crypto from 'crypto'

export const getMyProfile = asyncHandler(async (req, res) => {
  const { studentId, applicationId } = req.student

  // 1. Fetch Application Info & Choices
  let applicationInfo = null
  let applicationChoices = []
  
  if (applicationId) {
    const appRes = await pool.query(`
      SELECT a.*, i.name as intake_name
      FROM applications a
      JOIN intakes i ON a.intake_id = i.id
      WHERE a.id = $1
    `, [applicationId])
    applicationInfo = appRes.rows[0]

    if (applicationInfo) {
      const choicesRes = await pool.query(`
        SELECT ac.*, p.name as programme_name, c.name as campus_name
        FROM application_choices ac
        JOIN programme_intakes pi ON ac.programme_intake_id = pi.id
        JOIN programmes p ON pi.programme_id = p.id
        LEFT JOIN campuses c ON ac.campus_id = c.id
        WHERE ac.application_id = $1
        ORDER BY ac.preference_order ASC
      `, [applicationId])
      applicationChoices = choicesRes.rows
    }
  }

  // If no studentId, they are just an applicant
  if (!studentId) {
    return res.json({
      success: true,
      data: {
        isApplicantOnly: true,
        applicationInfo,
        applicationChoices
      }
    })
  }

  // 1. Basic Student Info
  const studentRes = await pool.query(`
    SELECT s.*, p.name AS programme_name, a.first_name, a.last_name, a.gender,
           a.date_of_birth, a.passport_photo_url, sa.email, a.phone
    FROM students s
    JOIN programmes p ON s.programme_id = p.id
    JOIN student_accounts sa ON s.student_account_id = sa.id
    JOIN applications a ON sa.application_id = a.id
    WHERE s.id = $1
  `, [studentId])

  const profile = studentRes.rows[0]

  // 2. Current Enrollment
  const currentEnrollmentRes = await pool.query(`
    SELECT ste.*, t.name AS term_name, y.name AS year_name 
    FROM student_term_enrollments ste
    JOIN academic_terms t ON ste.academic_term_id = t.id
    JOIN academic_years y ON t.academic_year_id = y.id
    WHERE ste.student_id = $1
    ORDER BY t.start_date DESC LIMIT 1
  `, [studentId])

  const currentEnrollment = currentEnrollmentRes.rows[0]

  const financialsRes = await pool.query(`
    WITH applied AS (
      SELECT ip.invoice_id, p.currency, SUM(ip.amount_applied) AS amount_paid
      FROM invoice_payments ip
      JOIN payments p ON p.id = ip.payment_id
      GROUP BY ip.invoice_id, p.currency
    ),
    ledger AS (
      SELECT i.currency, i.amount, i.status,
        GREATEST(COALESCE(applied.amount_paid, 0),
          CASE WHEN i.status = 'paid' THEN i.amount ELSE 0 END) AS amount_paid,
        CASE
          WHEN i.status IN ('paid', 'void') THEN 0
          ELSE GREATEST(i.amount - COALESCE(applied.amount_paid, 0), 0)
        END AS balance
      FROM invoices i
      LEFT JOIN applied ON applied.invoice_id = i.id AND applied.currency = i.currency
      WHERE i.student_id = $1
    )
    SELECT currency,
      COALESCE(SUM(amount) FILTER (WHERE status <> 'void'), 0) AS total_billed,
      COALESCE(SUM(amount_paid) FILTER (WHERE status <> 'void'), 0) AS total_paid,
      COALESCE(SUM(balance), 0) AS outstanding_balance
    FROM ledger
    GROUP BY currency
    ORDER BY currency
  `, [studentId])
  const balances = financialsRes.rows.map(row => ({
    currency: row.currency,
    totalBilled: Number(row.total_billed),
    totalPaid: Number(row.total_paid),
    outstandingBalance: Number(row.outstanding_balance)
  }))
  const primaryBalance = balances.find(balance => balance.outstandingBalance > 0) || balances[0]

  res.json({
    success: true,
    data: {
      profile,
      currentEnrollment,
      applicationInfo,
      applicationChoices,
      financials: {
        currency: primaryBalance?.currency || 'UGX',
        totalDue: primaryBalance?.outstandingBalance || 0,
        balances,
        isClearedForExams: balances.every(balance => balance.outstandingBalance <= 0)
      }
    }
  })
})

export const getMyInvoices = asyncHandler(async (req, res) => {
  const { studentId } = req.student
  
  if (!studentId) {
    return res.status(404).json({ success: false, message: 'Student record not found.' })
  }

  const invoicesResult = await pool.query(`
    SELECT i.*, t.name AS term_name,
      GREATEST(COALESCE(applied.amount_paid, 0),
        CASE WHEN i.status = 'paid' THEN i.amount ELSE 0 END) AS amount_paid,
      CASE
        WHEN i.status IN ('paid', 'void') THEN 0
        ELSE GREATEST(i.amount - COALESCE(applied.amount_paid, 0), 0)
      END AS balance,
      CASE
        WHEN i.status = 'void' THEN 'void'
        WHEN i.status = 'paid' OR COALESCE(applied.amount_paid, 0) >= i.amount THEN 'paid'
        WHEN COALESCE(applied.amount_paid, 0) > 0 THEN 'partial'
        ELSE 'unpaid'
      END AS ledger_status
    FROM invoices i
    LEFT JOIN academic_terms t ON t.id = i.academic_term_id
    LEFT JOIN (
      SELECT ip.invoice_id, p.currency, SUM(ip.amount_applied) AS amount_paid
      FROM invoice_payments ip
      JOIN payments p ON p.id = ip.payment_id
      GROUP BY ip.invoice_id, p.currency
    ) applied ON applied.invoice_id = i.id AND applied.currency = i.currency
    WHERE i.student_id = $1
    ORDER BY i.created_at DESC
  `, [studentId])
  const invoices = invoicesResult.rows
  const currencyTotals = new Map()
  invoices.forEach(invoice => {
    if (invoice.status === 'void') return
    const total = currencyTotals.get(invoice.currency) || {
      currency: invoice.currency,
      totalBilled: 0,
      totalPaid: 0,
      outstandingBalance: 0,
      invoiceCount: 0
    }
    total.totalBilled += Number(invoice.amount)
    total.totalPaid += Number(invoice.amount_paid)
    total.outstandingBalance += Number(invoice.balance)
    total.invoiceCount += 1
    currencyTotals.set(invoice.currency, total)
  })
  const currencies = [...currencyTotals.values()]
  const isClearedForExams = currencies.every(total => total.outstandingBalance <= 0)

  res.json({
    success: true,
    data: {
      invoices,
      summary: {
        currencies,
        isClearedForExams
      }
    }
  })
})

export const generateExamPin = asyncHandler(async (req, res) => {
  const { studentId } = req.student
  if (!studentId) return res.status(404).json({ success: false, message: 'Student record not found.' })

  // Ensure one active PIN per student
  const pin = crypto.randomInt(100000, 999999).toString() // 6 digits
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000) // 1 hour validity

  // Clear existing PINs for the student
  await pool.query('DELETE FROM student_exam_pins WHERE student_id = $1', [studentId])

  // Insert new PIN
  await pool.query(
    'INSERT INTO student_exam_pins (student_id, pin, expires_at) VALUES ($1, $2, $3)',
    [studentId, pin, expiresAt]
  )

  res.json({ success: true, pin, expiresAt })
})

// === NEW: Get Attendance Stats ===
export const getAttendanceStats = asyncHandler(async (req, res) => {
  const { studentId } = req.student
  if (!studentId) return res.status(404).json({ success: false, message: 'Student record not found.' })
  
  // Get all completed sessions for courses the student is registered for
  const query = `
    SELECT 
      c.course_code, 
      c.name as course_name,
      COUNT(DISTINCT cs.id) as total_sessions,
      COUNT(DISTINCT ar.session_id) as attended_sessions
    FROM course_registrations cr
    JOIN student_term_enrollments ste ON cr.student_term_enrollment_id = ste.id
    JOIN class_schedules sch ON cr.course_id = sch.course_id
    JOIN class_sessions cs ON sch.id = cs.schedule_id
    JOIN courses c ON cr.course_id = c.id
    LEFT JOIN attendance_records ar ON cs.id = ar.session_id AND ar.student_id = $1 AND ar.status = 'Present'
    WHERE ste.student_id = $1 AND (cs.status = 'ended' OR cs.end_time IS NOT NULL)
    GROUP BY c.course_code, c.name
  `
  const { rows } = await pool.query(query, [studentId])
  
  // Calculate percentage
  const stats = rows.map(r => ({
    courseCode: r.course_code,
    courseName: r.course_name,
    total: parseInt(r.total_sessions),
    attended: parseInt(r.attended_sessions),
    percentage: parseInt(r.total_sessions) > 0 ? Math.round((parseInt(r.attended_sessions) / parseInt(r.total_sessions)) * 100) : 0
  }))

  res.json({ success: true, data: { stats } })
})

export const getAttendanceDrilldown = asyncHandler(async (req, res) => {
  const { studentId } = req.student
  const { courseCode } = req.params

  if (!studentId) return res.status(404).json({ success: false, message: 'Student record not found.' })
  
  const query = `
    SELECT 
      cs.id as session_id,
      COALESCE(cs.date, cs.start_time::date, cs.created_at::date) as session_date,
      COALESCE(TO_CHAR(cs.start_time, 'HH24:MI'), TO_CHAR(sch.start_time, 'HH24:MI')) as start_time,
      COALESCE(TO_CHAR(cs.end_time, 'HH24:MI'), TO_CHAR(sch.end_time, 'HH24:MI')) as end_time,
      r.name as room_name,
      COALESCE(l.first_name || ' ' || l.last_name, 'Assigned Faculty') as lecturer_name,
      COALESCE(ar.verification_type, 'N/A') as verification_method,
      COALESCE(ar.status, 'Absent') as status,
      c.course_code,
      c.name as course_name,
      sch.day_of_week
    FROM class_schedules sch
    JOIN class_sessions cs ON sch.id = cs.schedule_id
    JOIN courses c ON sch.course_id = c.id
    JOIN rooms r ON sch.room_id = r.id
    LEFT JOIN lecturers l ON sch.lecturer_table_id = l.id
    JOIN course_registrations cr ON cr.course_id = c.id
    JOIN student_term_enrollments ste ON cr.student_term_enrollment_id = ste.id
    LEFT JOIN attendance_records ar ON cs.id = ar.session_id AND ar.student_id = $1
    WHERE ste.student_id = $1 AND c.course_code = $2 AND (cs.status = 'ended' OR cs.end_time IS NOT NULL)
    ORDER BY session_date DESC, cs.id DESC
  `
  
  const { rows } = await pool.query(query, [studentId, courseCode])
  res.json({ success: true, data: { sessions: rows }, sessions: rows })
})

export const getMyCoursesMaterials = asyncHandler(async (req, res) => {
  const { studentId } = req.student

  if (!studentId) {
    return res.status(404).json({ success: false, message: 'Student record not found' })
  }

  const activeTermsRes = await pool.query(
    'SELECT id, name FROM academic_terms WHERE CURRENT_DATE BETWEEN start_date AND end_date LIMIT 1'
  )
  if (activeTermsRes.rows.length === 0) {
    return res.json({ success: true, data: [] })
  }
  const currentTermId = activeTermsRes.rows[0].id

  const { rows } = await pool.query(`
    SELECT 
      c.id as course_id,
      c.course_code,
      c.name as course_name,
      cm.id as material_id,
      cm.title,
      cm.description,
      cm.drive_file_url,
      cm.file_type,
      cm.created_at as uploaded_at,
      l.first_name || ' ' || l.last_name as lecturer_name
    FROM course_registrations cr
    JOIN student_term_enrollments ste ON cr.student_term_enrollment_id = ste.id
    JOIN courses c ON cr.course_id = c.id
    JOIN course_materials cm ON cm.course_id = c.id AND cm.academic_term_id = ste.academic_term_id
    JOIN lecturers l ON cm.lecturer_id = l.id
    WHERE ste.student_id = $1 AND ste.academic_term_id = $2
    ORDER BY c.course_code, cm.created_at DESC
  `, [studentId, currentTermId])

  // Group by course
  const grouped = rows.reduce((acc, row) => {
    const key = row.course_id
    if (!acc[key]) {
      acc[key] = {
        course_id: row.course_id,
        course_code: row.course_code,
        course_name: row.course_name,
        materials: []
      }
    }
    acc[key].materials.push({
      id: row.material_id,
      title: row.title,
      description: row.description,
      url: row.drive_file_url,
      file_type: row.file_type,
      uploaded_at: row.uploaded_at,
      lecturer_name: row.lecturer_name
    })
    return acc
  }, {})

  res.json({ success: true, data: Object.values(grouped) })
})

// ---------------------------------------------------------
// My Timetable
// ---------------------------------------------------------

export const getMyTimetable = asyncHandler(async (req, res) => {
  const { studentId } = req.student
  if (!studentId) return res.status(404).json({ success: false, message: 'Student not found' })

  // 1. Get active term for the student
  const activeTermRes = await pool.query(
    `SELECT academic_term_id FROM student_term_enrollments WHERE student_id = $1 AND progression_status = 'normal'`,
    [studentId]
  )
  if (activeTermRes.rows.length === 0) {
    return res.json({ success: true, data: [] })
  }
  const termId = activeTermRes.rows[0].academic_term_id

  // 2. Get registered course IDs
  const courseRes = await pool.query(
    `SELECT cr.course_id
     FROM course_registrations cr
     JOIN student_term_enrollments ste ON cr.student_term_enrollment_id = ste.id
     WHERE ste.student_id = $1 AND cr.status = 'registered'`,
    [studentId]
  )
  const courseIds = courseRes.rows.map(r => r.course_id)

  if (courseIds.length === 0) {
    return res.json({ success: true, data: [] })
  }

  // 3. Get class schedules
  const placeholders = courseIds.map((_, i) => `$${i + 2}`).join(', ')
  const schedulesRes = await pool.query(
    `SELECT 
      cs.id,
      cs.day_of_week,
      cs.start_time,
      cs.end_time,
      c.course_code,
      c.name as course_name,
      r.name as room_name,
      r.building,
      l.first_name || ' ' || l.last_name as lecturer_name_new,
      au.username as lecturer_name_old
     FROM class_schedules cs
     JOIN courses c ON cs.course_id = c.id
     JOIN rooms r ON cs.room_id = r.id
     LEFT JOIN lecturers l ON cs.lecturer_table_id = l.id
     LEFT JOIN admin_users au ON cs.lecturer_id = au.id
     WHERE cs.academic_term_id = $1 AND cs.course_id IN (${placeholders})
     ORDER BY cs.day_of_week, cs.start_time ASC`,
    [termId, ...courseIds]
  )

  const formattedSchedules = schedulesRes.rows.map(s => ({
    ...s,
    lecturer_name: s.lecturer_name_new || s.lecturer_name_old || 'TBA'
  }))

  res.json({ success: true, data: formattedSchedules })
})

// ---------------------------------------------------------
// My Enrollments
// ---------------------------------------------------------

export const getMyEnrollments = asyncHandler(async (req, res) => {
  const { studentId } = req.student
  if (!studentId) return res.status(404).json({ success: false, message: 'Student not found' })

  const { rows } = await pool.query(`
    SELECT 
      cr.id as registration_id,
      cr.status as registration_status,
      cr.type as registration_type,
      c.course_code,
      c.name as course_name,
      c.credits,
      c.target_year,
      c.target_semester,
      c.modules,
      t.name as term_name
    FROM course_registrations cr
    JOIN student_term_enrollments ste ON cr.student_term_enrollment_id = ste.id
    JOIN courses c ON cr.course_id = c.id
    JOIN academic_terms t ON ste.academic_term_id = t.id
    WHERE ste.student_id = $1
    ORDER BY t.start_date DESC, c.course_code ASC
  `, [studentId])

  res.json({ success: true, data: rows })
})

// ---------------------------------------------------------
// My Announcements
// ---------------------------------------------------------

export const getMyAnnouncements = asyncHandler(async (req, res) => {
  const { studentId } = req.student
  if (!studentId) return res.status(404).json({ success: false, message: 'Student not found' })

  const { rows } = await pool.query(`
    SELECT 
      ca.id,
      ca.title,
      ca.body,
      ca.created_at,
      c.course_code,
      c.name as course_name,
      l.first_name || ' ' || l.last_name as lecturer_name
    FROM course_announcements ca
    JOIN courses c ON ca.course_id = c.id
    LEFT JOIN lecturers l ON ca.lecturer_id = l.id
    JOIN course_registrations cr ON cr.course_id = c.id
    JOIN student_term_enrollments ste ON cr.student_term_enrollment_id = ste.id
    WHERE ste.student_id = $1 AND cr.status = 'registered'
    ORDER BY ca.created_at DESC
  `, [studentId])

  res.json({ success: true, data: rows })
})


// ---------------------------------------------------------
// Accept Admission Offer & Complete Enrollment
// ---------------------------------------------------------
export const acceptAdmissionOffer = asyncHandler(async (req, res) => {
  const { applicationId, id: accountId } = req.student
  if (!applicationId) {
    return res.status(400).json({ success: false, message: 'No linked application found for this account.' })
  }

  const result = await finalizeAdmission(applicationId)

  // Issue refreshed token with the newly created studentId
  const token = jwt.sign(
    {
      id: accountId,
      email: req.student.email,
      studentId: result.studentId,
      applicationId: applicationId,
      role: 'student'
    },
    process.env.JWT_SECRET,
    { expiresIn: '7d' }
  )

  res.json({
    success: true,
    message: 'Congratulations! You have accepted your offer and your enrollment is complete.',
    token,
    student: {
      id: accountId,
      email: req.student.email,
      name: `${result.programmeName} Student`,
      must_change_password: false,
      application_status: 'admitted',
      student_id_db: result.studentId,
      student_number: result.studentNumber
    },
    data: result
  })
})

// ---------------------------------------------------------
// Download My Official Admission Letter PDF
// ---------------------------------------------------------
export const getMyAdmissionLetter = asyncHandler(async (req, res) => {
  const { applicationId } = req.student
  if (!applicationId) {
    return res.status(400).json({ success: false, message: 'No application record found.' })
  }

  const appRes = await pool.query(`
    SELECT a.*, i.name as intake_name, i.academic_year,
           s.student_number,
           (SELECT json_agg(json_build_object(
              'id', ac.id,
              'status', ac.status,
              'programme_name', p.name,
              'campus_name', ca.name,
              'national_tuition_fee', p.national_tuition_fee,
              'international_tuition_fee', p.international_tuition_fee,
              'tuition_fee', p.tuition_fee
            ) ORDER BY ac.preference_order)
            FROM application_choices ac
            JOIN programme_intakes pi ON ac.programme_intake_id = pi.id
            JOIN programmes p ON pi.programme_id = p.id
            LEFT JOIN campuses ca ON ac.campus_id = ca.id
            WHERE ac.application_id = a.id
           ) AS choices
    FROM applications a
    LEFT JOIN intakes i ON a.intake_id = i.id
    LEFT JOIN students s ON s.application_id = a.id
    WHERE a.id = $1
  `, [applicationId])

  if (appRes.rows.length === 0) {
    return res.status(404).json({ success: false, message: 'Application not found' })
  }

  const app = appRes.rows[0]
  const offeredChoice = (app.choices || []).find(c => ['offered', 'enrolled'].includes(c.status))
    || (app.choices || [])[0]

  if (!offeredChoice) {
    return res.status(400).json({ success: false, message: 'No offered programme choice found for this application.' })
  }

  const isInternational = app.country_of_residence && app.country_of_residence.toLowerCase() !== 'uganda'
  const tuitionFee = isInternational
    ? (offeredChoice.international_tuition_fee ?? offeredChoice.tuition_fee)
    : (offeredChoice.national_tuition_fee ?? offeredChoice.tuition_fee)
  const currency = isInternational ? 'USD' : 'UGX'

  const pdfBuffer = await generateAdmissionLetterPdf({
    studentNumber: app.student_number,
    referenceNumber: app.reference_number,
    fullName: `${app.first_name} ${app.last_name}`,
    programmeName: offeredChoice.programme_name,
    campusName: offeredChoice.campus_name,
    intakeName: app.intake_name,
    academicYear: app.academic_year,
    admissionDate: new Date().toLocaleDateString('en-UG', { dateStyle: 'long' }),
    tuitionFee,
    currency
  })

  res.setHeader('Content-Type', 'application/pdf')
  res.setHeader('Content-Disposition', `inline; filename="Admission-Letter-${app.reference_number}.pdf"`)
  res.send(pdfBuffer)
})
