import { useState, useEffect, useMemo, useRef } from 'react'
import FormSelect from './FormSelect'

const MONTHS = [
  { value: '01', label: 'January' },
  { value: '02', label: 'February' },
  { value: '03', label: 'March' },
  { value: '04', label: 'April' },
  { value: '05', label: 'May' },
  { value: '06', label: 'June' },
  { value: '07', label: 'July' },
  { value: '08', label: 'August' },
  { value: '09', label: 'September' },
  { value: '10', label: 'October' },
  { value: '11', label: 'November' },
  { value: '12', label: 'December' }
]

const getDaysInMonth = (year, month) => {
  if (!month) return 31
  const m = Number.parseInt(month, 10)
  const y = year ? Number.parseInt(year, 10) : 2000 // leap-year default until year is chosen
  return new Date(y, m, 0).getDate()
}

export default function DobPicker({
  id = 'date_of_birth',
  name = 'date_of_birth',
  value = '',
  onChange,
  maxYear,
  minYear = 1940,
  hasError = false
}) {
  const defaultMaxYear = useMemo(() => maxYear || new Date().getFullYear() - 10, [maxYear])

  const parseValue = (val) => {
    if (!val || !/^\d{4}-\d{2}-\d{2}$/.test(val)) return { year: '', month: '', day: '' }
    const [year, month, day] = val.split('-')
    return { year, month, day }
  }

  const [parts, setParts] = useState(() => parseValue(value))
  const prevValueRef = useRef(value)

  useEffect(() => {
    const prev = prevValueRef.current
    prevValueRef.current = value
    if (!value && prev) {
      // External reset (e.g. Clear & Start Fresh)
      setParts({ year: '', month: '', day: '' })
      return
    }
    if (!value) return
    const parsed = parseValue(value)
    setParts(curr => (
      curr.year === parsed.year && curr.month === parsed.month && curr.day === parsed.day
        ? curr
        : parsed
    ))
  }, [value])

  const yearOptions = useMemo(() => {
    const arr = []
    for (let y = defaultMaxYear; y >= minYear; y--) {
      arr.push({ value: String(y), label: String(y) })
    }
    return arr
  }, [defaultMaxYear, minYear])

  const maxDays = useMemo(() => getDaysInMonth(parts.year, parts.month), [parts.year, parts.month])

  const dayOptions = useMemo(() => {
    const arr = []
    for (let d = 1; d <= maxDays; d++) {
      const padded = String(d).padStart(2, '0')
      arr.push({ value: padded, label: String(d) })
    }
    return arr
  }, [maxDays])

  const updatePart = (field, nextVal) => {
    const next = { ...parts, [field]: nextVal }

    // Clamp day if switching to a shorter month or non-leap year
    if (next.day) {
      const allowed = getDaysInMonth(next.year, next.month)
      if (Number.parseInt(next.day, 10) > allowed) {
        next.day = String(allowed).padStart(2, '0')
      }
    }

    setParts(next)

    if (next.year && next.month && next.day) {
      onChange?.(`${next.year}-${next.month}-${next.day}`)
    } else if (value) {
      onChange?.('')
    }
  }

  return (
    <div className="mbs-dob-grid" role="group" aria-label="Date of birth" name={name}>
      <FormSelect
        id={id}
        value={parts.day}
        onChange={(v) => updatePart('day', v)}
        options={dayOptions}
        placeholder="Day"
        headerTitle="Day"
        ariaLabel="Birth day"
        searchable={false}
        hasError={hasError && !parts.day}
        ariaRequired="true"
      />
      <FormSelect
        id={`${id}-month`}
        value={parts.month}
        onChange={(v) => updatePart('month', v)}
        options={MONTHS}
        placeholder="Month"
        headerTitle="Month"
        ariaLabel="Birth month"
        searchable={false}
        hasError={hasError && !parts.month}
        ariaRequired="true"
      />
      <FormSelect
        id={`${id}-year`}
        value={parts.year}
        onChange={(v) => updatePart('year', v)}
        options={yearOptions}
        placeholder="Year"
        headerTitle="Year"
        ariaLabel="Birth year"
        searchable
        searchPlaceholder="Type year (e.g. 2003)"
        hasError={hasError && !parts.year}
        ariaRequired="true"
      />
    </div>
  )
}
