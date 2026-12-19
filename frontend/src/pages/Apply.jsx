import { useState, useEffect, useRef, useCallback } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import axios from 'axios'
import {
  Check, UploadCloud, FileText, Trash2, Copy, Download, AlertCircle,
  CheckCircle2, Sparkles, ArrowRight, ArrowLeft, Edit3, Mail, Phone, CreditCard
} from 'lucide-react'
import { useApiQuery } from '../hooks/useApiQuery'
import FormSelect from '../components/FormSelect'
import DobPicker from '../components/DobPicker'
import './Apply.css'
import Seo from '../components/Seo'

const STEPS = [
  { id: 'intake', title: 'Choices' },
  { id: 'identity', title: 'Identity' },
  { id: 'background', title: 'Background' },
  { id: 'contact', title: 'Contact' },
  { id: 'kin', title: 'Next of Kin' },
  { id: 'academic', title: 'Academics' },
  { id: 'funding', title: 'Funding' },
  { id: 'documents', title: 'Documents' },
  { id: 'review', title: 'Review' }
]

const STEP_INDEX_BY_ID = Object.fromEntries(STEPS.map((s, i) => [s.id, i]))
const LEGACY_STEP_MAP = ['intake', 'identity', 'contact', 'kin', 'academic', 'documents', 'review']

const FUNDING_OPTIONS = [
  { value: 'Self', label: 'Self / Family' },
  { value: 'Government Scholarship', label: 'Government Loan / Scholarship' },
  { value: 'Private Scholarship', label: 'Private Scholarship' },
  { value: 'Corporate Sponsor', label: 'Employer / Corporate' },
  { value: 'Other', label: 'Other' }
]

const GENDER_OPTIONS = ['Male', 'Female', 'Other']
const MARITAL_OPTIONS = ['Single', 'Married', 'Divorced', 'Widowed']

const MAX_FILE_SIZE = 10 * 1024 * 1024
const MAX_NATIONAL_ID_FILES = 3
const MAX_ACADEMIC_FILES = 10
const EXIT_DURATION_MS = 160
const AUTO_ADVANCE_MS = 260

const DRAFT_KEY = 'mbs_applicant_draft_v2'

const EMPTY_FORM = {
  intake_id: '',
  choices: [{ programme_intake_id: '', campus_id: '' }],
  first_name: '',
  middle_name: '',
  last_name: '',
  gender: '',
  date_of_birth: '',
  marital_status: '',
  nationality: 'Ugandan',
  country_of_residence: 'Uganda',
  id_number: '',
  religion: '',
  disability_disclosed: false,
  disability_details: '',
  phone: '',
  email: '',
  address: '',
  town: '',
  county: '',
  kin_name: '',
  kin_relationship: '',
  kin_phone: '',
  kin_email: '',
  kin_address: '',
  academic_history: [
    { institution: '', qualification: '', year_completed: '', grade: '' }
  ],
  funding_source: ''
}

const getMaxDob = () => {
  const d = new Date()
  d.setFullYear(d.getFullYear() - 10)
  return d.toISOString().slice(0, 10)
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

const hasMeaningfulDraft = (data, stepIdx = 0) => {
  if (!data) return false
  if (stepIdx > 0) return true
  if (Array.isArray(data.choices) && data.choices.some(c => c?.programme_intake_id || c?.campus_id)) {
    return true
  }
  if (data.disability_disclosed) return true
  if (Array.isArray(data.academic_history) && data.academic_history.some(
    h => h?.institution?.trim() || h?.qualification?.trim() || h?.year_completed || h?.grade?.trim()
  )) {
    return true
  }
  const textKeys = [
    'first_name', 'middle_name', 'last_name', 'gender', 'date_of_birth', 'marital_status',
    'id_number', 'religion', 'disability_details', 'phone', 'email', 'address', 'town', 'county',
    'kin_name', 'kin_relationship', 'kin_phone', 'kin_email', 'kin_address', 'funding_source'
  ]
  if (textKeys.some(k => Boolean(String(data[k] || '').trim()))) return true
  if (data.nationality && data.nationality.trim() && data.nationality.trim() !== 'Ugandan') return true
  if (data.country_of_residence && data.country_of_residence.trim() && data.country_of_residence.trim() !== 'Uganda') return true
  return false
}

const resolveStepIndex = (idVal, numericLegacy) => {
  if (typeof idVal === 'string' && idVal in STEP_INDEX_BY_ID) {
    return STEP_INDEX_BY_ID[idVal]
  }
  if (typeof numericLegacy === 'number' && numericLegacy >= 0) {
    const mappedId = LEGACY_STEP_MAP[numericLegacy]
    if (mappedId && mappedId in STEP_INDEX_BY_ID) {
      return STEP_INDEX_BY_ID[mappedId]
    }
    return Math.min(numericLegacy, STEPS.length - 1)
  }
  return 0
}

export default function Apply() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()

  const initialProgrammeId = searchParams.get('programme') || ''
  const initialCampusId = searchParams.get('campus') || ''
  const initialIntakeId = searchParams.get('intake') || ''

  const [currentStep, setCurrentStep] = useState(0)
  const [maxStepReached, setMaxStepReached] = useState(0)
  const [returnToReview, setReturnToReview] = useState(false)
  const [transitionDir, setTransitionDir] = useState('forward')
  const [isExiting, setIsExiting] = useState(false)
  const [stepShake, setStepShake] = useState(false)
  const [draftRestored, setDraftRestored] = useState(false)
  const [copyFeedback, setCopyFeedback] = useState(false)
  const [downloadingSlip, setDownloadingSlip] = useState(false)
  const [slipError, setSlipError] = useState('')
  const [dragZone, setDragZone] = useState(null)

  const wizardRef = useRef(null)
  const headingRef = useRef(null)
  const isTransitioningRef = useRef(false)
  const hasNavigatedRef = useRef(false)
  const exitTimerRef = useRef(null)
  const autoAdvanceTimerRef = useRef(null)
  const shakeTimerRef = useRef(null)
  const passportPreviewRef = useRef(null)
  const programmeReqSeqRef = useRef(0)
  const searchDebounceRef = useRef(null)
  const lastFetchedIntakeRef = useRef('')

  const [errors, setErrors] = useState({})
  const [formData, setFormData] = useState(() => ({
    ...EMPTY_FORM,
    intake_id: initialIntakeId
  }))

  // Paginated, server-searched programmes for the active intake
  const [programmeResults, setProgrammeResults] = useState([])
  const [programmeMeta, setProgrammeMeta] = useState({ total: 0, hasMore: false, offset: 0 })
  const [programmeSearch, setProgrammeSearch] = useState('')
  const [loadingProgrammes, setLoadingProgrammes] = useState(false)
  const [loadingMoreProgrammes, setLoadingMoreProgrammes] = useState(false)
  const [programmesError, setProgrammesError] = useState(false)
  const [selectedProgrammes, setSelectedProgrammes] = useState({})
  const [hydratedUrlProgramme, setHydratedUrlProgramme] = useState(false)

  const [files, setFiles] = useState({
    passport_photo: null,
    national_id: [],
    academic_docs: []
  })
  const [passportPreview, setPassportPreview] = useState(null)

  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState(null)
  const [successData, setSuccessData] = useState(null)

  // Keep latest preview URL in ref for reliable unmount cleanup
  useEffect(() => {
    passportPreviewRef.current = passportPreview
  }, [passportPreview])

  // Cleanup timers and object URL on unmount
  useEffect(() => {
    return () => {
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current)
      if (autoAdvanceTimerRef.current) clearTimeout(autoAdvanceTimerRef.current)
      if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current)
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current)
      if (passportPreviewRef.current) URL.revokeObjectURL(passportPreviewRef.current)
    }
  }, [])

  // API Queries (small lists only — programmes are loaded via paginated server search)
  const {
    data: intakeRes,
    isLoading: loadingIntakes,
    isError: intakeError,
    refetch: refetchIntakes
  } = useApiQuery('/intakes/active', 'activeIntakes')
  const intakes = intakeRes?.data || []

  const {
    data: campRes,
    isLoading: loadingCampuses,
    isError: campusesError,
    refetch: refetchCampuses
  } = useApiQuery('/campuses', 'activeCampuses')
  const campuses = campRes?.data || []

  const fetchProgrammes = useCallback(async ({ intakeId, search = '', offset = 0, append = false }) => {
    if (!intakeId) return
    const reqId = ++programmeReqSeqRef.current
    if (append) {
      setLoadingMoreProgrammes(true)
    } else {
      setLoadingProgrammes(true)
      setProgrammesError(false)
    }

    try {
      const params = {
        intake_id: intakeId,
        summary: 1,
        limit: 20,
        offset
      }
      if (search.trim()) params.search = search.trim()

      const res = await axios.get(`${import.meta.env.VITE_API_URL}/programmes`, { params })
      if (reqId !== programmeReqSeqRef.current) return

      const rows = res.data?.data || []
      const meta = res.data?.meta || {
        total: rows.length,
        limit: 20,
        offset,
        hasMore: false
      }

      setProgrammeResults(prev => {
        if (!append) return rows
        const existingIds = new Set(prev.map(p => String(p.programme_intake_id)))
        return [...prev, ...rows.filter(p => !existingIds.has(String(p.programme_intake_id)))]
      })
      setProgrammeMeta({
        total: meta.total ?? rows.length,
        hasMore: Boolean(meta.hasMore),
        offset: offset + rows.length
      })
    } catch {
      if (reqId !== programmeReqSeqRef.current) return
      if (!append) setProgrammesError(true)
    } finally {
      if (reqId === programmeReqSeqRef.current) {
        setLoadingProgrammes(false)
        setLoadingMoreProgrammes(false)
      }
    }
  }, [])

  // Fetch initial page whenever intake_id changes
  useEffect(() => {
    if (!formData.intake_id) {
      lastFetchedIntakeRef.current = ''
      setProgrammeResults([])
      setProgrammeMeta({ total: 0, hasMore: false, offset: 0 })
      setProgrammesError(false)
      setLoadingProgrammes(false)
      return
    }
    if (lastFetchedIntakeRef.current !== String(formData.intake_id)) {
      lastFetchedIntakeRef.current = String(formData.intake_id)
      setProgrammeSearch('')
      fetchProgrammes({ intakeId: formData.intake_id, search: '', offset: 0, append: false })
    }
  }, [formData.intake_id, fetchProgrammes])

  const handleProgrammeSearchChange = useCallback((nextQuery) => {
    setProgrammeSearch(nextQuery)
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current)
    searchDebounceRef.current = setTimeout(() => {
      if (formData.intake_id) {
        fetchProgrammes({ intakeId: formData.intake_id, search: nextQuery, offset: 0, append: false })
      }
    }, 240)
  }, [formData.intake_id, fetchProgrammes])

  const handleLoadMoreProgrammes = useCallback(() => {
    if (!formData.intake_id || loadingMoreProgrammes || !programmeMeta.hasMore) return
    fetchProgrammes({
      intakeId: formData.intake_id,
      search: programmeSearch,
      offset: programmeMeta.offset,
      append: true
    })
  }, [formData.intake_id, loadingMoreProgrammes, programmeMeta, programmeSearch, fetchProgrammes])

  // 1. Restore draft on initial load (only if it has real user data)
  useEffect(() => {
    try {
      const saved = localStorage.getItem(DRAFT_KEY)
      if (!saved || initialProgrammeId) return
      const parsed = JSON.parse(saved)
      if (!parsed?.formData) return

      const restoredStep = resolveStepIndex(parsed.stepId, parsed.currentStep)
      if (!hasMeaningfulDraft(parsed.formData, restoredStep)) {
        localStorage.removeItem(DRAFT_KEY)
        return
      }

      const restoredChoices = Array.isArray(parsed.formData.choices) && parsed.formData.choices.length > 0
        ? parsed.formData.choices
        : [{ programme_intake_id: '', campus_id: '' }]
      const restoredAcademic = Array.isArray(parsed.formData.academic_history) && parsed.formData.academic_history.length > 0
        ? parsed.formData.academic_history
        : [{ institution: '', qualification: '', year_completed: '', grade: '' }]

      setFormData(prev => ({
        ...prev,
        ...parsed.formData,
        intake_id: initialIntakeId || parsed.formData.intake_id || '',
        choices: restoredChoices,
        academic_history: restoredAcademic
      }))

      const restoredMax = resolveStepIndex(parsed.maxStepId, parsed.maxStepReached)
      setCurrentStep(restoredStep)
      setMaxStepReached(Math.max(restoredStep, restoredMax))
      setDraftRestored(true)
    } catch (e) {
      console.warn('Could not restore draft:', e)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 2. Auto-save draft only once the user enters data (excluding files)
  useEffect(() => {
    if (successData) return
    if (!hasMeaningfulDraft(formData, currentStep)) return
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({
          version: 3,
          formData,
          currentStep,
          stepId: STEPS[currentStep]?.id,
          maxStepReached,
          maxStepId: STEPS[maxStepReached]?.id,
          updatedAt: new Date().toISOString()
        }))
      } catch {
        // ignore storage quota issues
      }
    }, 450)
    return () => clearTimeout(timer)
  }, [formData, currentStep, maxStepReached, successData])

  // Focus heading after user-initiated transitions (prevents keyboard pop on mobile)
  useEffect(() => {
    if (hasNavigatedRef.current && headingRef.current) {
      headingRef.current.focus({ preventScroll: true })
    }
  }, [currentStep])

  // 3. Auto-select intake & guard against closed/stale intake from restored drafts
  useEffect(() => {
    if (loadingIntakes || intakeError || intakes.length === 0) return

    if (formData.intake_id && !intakes.some(i => i.id.toString() === String(formData.intake_id))) {
      setFormData(p => ({
        ...p,
        intake_id: intakes.length === 1 ? intakes[0].id.toString() : '',
        choices: [{ programme_intake_id: '', campus_id: '' }]
      }))
      return
    }

    if (!formData.intake_id) {
      if (initialIntakeId && intakes.some(i => i.id.toString() === initialIntakeId)) {
        setFormData(p => ({ ...p, intake_id: initialIntakeId }))
      } else if (intakes.length === 1) {
        setFormData(p => ({ ...p, intake_id: intakes[0].id.toString() }))
      }
    }
  }, [intakes, loadingIntakes, intakeError, initialIntakeId, formData.intake_id])

  // 4. Pre-select single programme from URL parameter (?programme=...) via lightweight lookup
  useEffect(() => {
    if (!initialProgrammeId || !formData.intake_id || hydratedUrlProgramme) return
    let cancelled = false
    setHydratedUrlProgramme(true)

    axios.get(`${import.meta.env.VITE_API_URL}/programmes`, {
      params: {
        intake_id: formData.intake_id,
        summary: 1,
        programme_id: initialProgrammeId,
        limit: 1
      }
    }).then(res => {
      if (cancelled) return
      const matched = res.data?.data?.[0]
      if (!matched) return

      const piKey = String(matched.programme_intake_id)
      setSelectedProgrammes(prev => ({ ...prev, [piKey]: matched }))

      const availableCampuses = matched.campus_ids || []
      let selectedCampus = ''
      if (initialCampusId && availableCampuses.includes(parseInt(initialCampusId, 10))) {
        selectedCampus = initialCampusId
      } else if (availableCampuses.length === 1) {
        selectedCampus = availableCampuses[0].toString()
      }

      setFormData(prev => {
        const newChoices = [...prev.choices]
        newChoices[0] = {
          programme_intake_id: piKey,
          campus_id: selectedCampus
        }
        return { ...prev, choices: newChoices }
      })
    }).catch(() => {})

    return () => { cancelled = true }
  }, [formData.intake_id, initialProgrammeId, initialCampusId, hydratedUrlProgramme])

  // 5. Hydrate any restored draft choices missing from selectedProgrammes cache
  useEffect(() => {
    if (!formData.intake_id) return
    const missingIds = formData.choices
      .map(c => c.programme_intake_id)
      .filter(id => id && !selectedProgrammes[String(id)])
    if (missingIds.length === 0) return

    let cancelled = false
    const uniqueMissing = [...new Set(missingIds.map(String))]

    Promise.all(
      uniqueMissing.map(piId =>
        axios.get(`${import.meta.env.VITE_API_URL}/programmes`, {
          params: { intake_id: formData.intake_id, summary: 1, programme_intake_id: piId, limit: 1 }
        }).then(r => r.data?.data?.[0] || null).catch(() => null)
      )
    ).then(items => {
      if (cancelled) return
      const additions = {}
      items.forEach(item => {
        if (item?.programme_intake_id) {
          additions[String(item.programme_intake_id)] = item
        }
      })
      if (Object.keys(additions).length > 0) {
        setSelectedProgrammes(prev => ({ ...prev, ...additions }))
      }
    })

    return () => { cancelled = true }
  }, [formData.intake_id, formData.choices, selectedProgrammes])

  const cancelPendingTimers = useCallback(() => {
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current)
      autoAdvanceTimerRef.current = null
    }
  }, [])

  const scrollToWizardIfNeeded = useCallback(() => {
    const el = wizardRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.top < 0 || rect.top > 220) {
      const behavior = prefersReducedMotion() ? 'auto' : 'smooth'
      el.scrollIntoView({ behavior, block: 'start' })
    }
  }, [])

  const transitionToStep = useCallback((targetIndex, options = {}) => {
    const clamped = Math.max(0, Math.min(targetIndex, STEPS.length - 1))
    if (clamped === currentStep && !options.force) return
    if (isTransitioningRef.current) return

    cancelPendingTimers()
    hasNavigatedRef.current = true
    const dir = options.direction || (clamped >= currentStep ? 'forward' : 'backward')
    setTransitionDir(dir)

    const applyStepChange = () => {
      setCurrentStep(clamped)
      if (!options.preserveMax) {
        setMaxStepReached(prev => Math.max(prev, clamped))
      }
      if (options.returnToReview !== undefined) {
        setReturnToReview(options.returnToReview)
      }
      setIsExiting(false)
      isTransitioningRef.current = false
      scrollToWizardIfNeeded()
    }

    if (prefersReducedMotion()) {
      applyStepChange()
      return
    }

    isTransitioningRef.current = true
    setIsExiting(true)
    exitTimerRef.current = setTimeout(applyStepChange, EXIT_DURATION_MS)
  }, [currentStep, cancelPendingTimers, scrollToWizardIfNeeded])

  const triggerShake = useCallback(() => {
    if (prefersReducedMotion()) return
    setStepShake(false)
    if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current)
    requestAnimationFrame(() => {
      setStepShake(true)
      shakeTimerRef.current = setTimeout(() => setStepShake(false), 380)
    })
  }, [])

  // Clear draft
  const handleClearDraft = () => {
    cancelPendingTimers()
    localStorage.removeItem(DRAFT_KEY)
    setDraftRestored(false)
    setReturnToReview(false)
    setSubmitError(null)
    setErrors({})
    setFormData({
      ...EMPTY_FORM,
      intake_id: intakes.length === 1 ? intakes[0].id.toString() : ''
    })
    setSelectedProgrammes({})
    setProgrammeSearch('')
    setHydratedUrlProgramme(false)
    if (passportPreviewRef.current) {
      URL.revokeObjectURL(passportPreviewRef.current)
      passportPreviewRef.current = null
    }
    setPassportPreview(null)
    setFiles({ passport_photo: null, national_id: [], academic_docs: [] })
    transitionToStep(0, { direction: 'backward', returnToReview: false })
    setMaxStepReached(0)
  }

  // Handle Form Inputs
  const handleInputChange = (e) => {
    const { name, value, type, checked } = e.target
    const val = type === 'checkbox' ? checked : value
    setFormData(prev => ({ ...prev, [name]: val }))
    if (errors[name]) {
      setErrors(prev => ({ ...prev, [name]: null }))
    }
  }

  const handleFieldSelect = (name, value) => {
    setFormData(prev => ({ ...prev, [name]: value }))
    if (errors[name]) {
      setErrors(prev => ({ ...prev, [name]: null }))
    }
  }

  const getProgrammeByPiId = useCallback((piId) => {
    if (!piId) return null
    const key = String(piId)
    return selectedProgrammes[key] || programmeResults.find(p => String(p.programme_intake_id) === key) || null
  }, [selectedProgrammes, programmeResults])

  // Handle Programme Choices
  const handleChoiceChange = (index, field, value, selectedOpt) => {
    const newChoices = [...formData.choices]
    newChoices[index] = { ...newChoices[index], [field]: value }
    if (field === 'programme_intake_id') {
      newChoices[index].campus_id = ''
      const selectedProg = selectedOpt?.raw || getProgrammeByPiId(value)
      if (selectedProg) {
        setSelectedProgrammes(prev => ({ ...prev, [String(selectedProg.programme_intake_id)]: selectedProg }))
        if (selectedProg.campus_ids?.length === 1) {
          newChoices[index].campus_id = selectedProg.campus_ids[0].toString()
        }
      }
    }
    setFormData(prev => ({ ...prev, choices: newChoices }))
    setErrors(prev => ({
      ...prev,
      [`choice_${index}_${field}`]: null,
      [`choice_${index}_campus_id`]: field === 'programme_intake_id' ? null : prev[`choice_${index}_campus_id`]
    }))
  }

  const addChoice = () => {
    if (formData.choices.length < 3) {
      setFormData(prev => ({
        ...prev,
        choices: [...prev.choices, { programme_intake_id: '', campus_id: '' }]
      }))
    }
  }

  const removeChoice = (index) => {
    const newChoices = [...formData.choices]
    newChoices.splice(index, 1)
    setFormData(prev => ({ ...prev, choices: newChoices }))
    setErrors(prev => {
      const next = { ...prev }
      Object.keys(next).forEach(k => {
        if (k.startsWith('choice_')) delete next[k]
      })
      return next
    })
  }

  // File Handlers with Previews & Memory Cleanup
  const setPassportPhoto = (file) => {
    if (!file) return
    if (file.size > MAX_FILE_SIZE) {
      setErrors(prev => ({ ...prev, passport_photo: 'File must be 10MB or smaller.' }))
      return
    }
    if (passportPreviewRef.current) {
      URL.revokeObjectURL(passportPreviewRef.current)
    }
    const url = URL.createObjectURL(file)
    passportPreviewRef.current = url
    setFiles(prev => ({ ...prev, passport_photo: file }))
    setPassportPreview(url)
    setErrors(prev => ({ ...prev, passport_photo: null }))
  }

  const clearPassportPhoto = () => {
    if (passportPreviewRef.current) {
      URL.revokeObjectURL(passportPreviewRef.current)
      passportPreviewRef.current = null
    }
    setPassportPreview(null)
    setFiles(p => ({ ...p, passport_photo: null }))
  }

  const handlePassportPhotoChange = (e) => {
    setPassportPhoto(e.target.files?.[0])
    e.target.value = ''
  }

  const handlePassportPhotoDrop = (e) => {
    e.preventDefault()
    setDragZone(null)
    setPassportPhoto(e.dataTransfer.files?.[0])
  }

  const addMultipleFiles = (fileList, fieldName, maxCount) => {
    const selected = Array.from(fileList || [])
    if (selected.length === 0) return

    const existing = files[fieldName] || []
    const remainingSlots = Math.max(0, maxCount - existing.length)

    const validSize = selected.filter(f => f.size <= MAX_FILE_SIZE)
    const oversizedCount = selected.length - validSize.length
    const toAdd = validSize.slice(0, remainingSlots)
    const overflowCount = validSize.length - toAdd.length

    if (toAdd.length > 0) {
      setFiles(prev => ({
        ...prev,
        [fieldName]: [...prev[fieldName], ...toAdd]
      }))
    }

    const messages = []
    if (oversizedCount > 0) {
      messages.push(`${oversizedCount} file(s) skipped (max 10MB each).`)
    }
    if (overflowCount > 0) {
      messages.push(`Maximum ${maxCount} file(s) allowed here.`)
    }

    setErrors(prev => ({
      ...prev,
      [fieldName]: messages.length ? messages.join(' ') : null
    }))
  }

  const handleMultipleFiles = (e, fieldName, maxCount) => {
    addMultipleFiles(e.target.files, fieldName, maxCount)
    e.target.value = ''
  }

  const handleFileDrop = (e, fieldName, maxCount) => {
    e.preventDefault()
    setDragZone(null)
    addMultipleFiles(e.dataTransfer.files, fieldName, maxCount)
  }

  const removeFile = (fieldName, index) => {
    setFiles(prev => {
      const updated = [...prev[fieldName]]
      updated.splice(index, 1)
      return { ...prev, [fieldName]: updated }
    })
    if (errors[fieldName]) {
      setErrors(prev => ({ ...prev, [fieldName]: null }))
    }
  }

  // Academic History Rows
  const addAcademicRow = () => {
    setFormData(prev => ({
      ...prev,
      academic_history: [
        ...prev.academic_history,
        { institution: '', qualification: '', year_completed: '', grade: '' }
      ]
    }))
  }

  const updateAcademicRow = (index, field, value) => {
    setFormData(prev => {
      const newHistory = prev.academic_history.map((row, i) =>
        i === index ? { ...row, [field]: value } : row
      )
      return { ...prev, academic_history: newHistory }
    })
  }

  const removeAcademicRow = (index) => {
    setFormData(prev => {
      const newHistory = [...prev.academic_history]
      newHistory.splice(index, 1)
      return { ...prev, academic_history: newHistory }
    })
  }

  // Validation per step (returns error map)
  const getStepErrors = (stepIndex) => {
    const errs = {}
    const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

    if (stepIndex === 0) {
      if (!formData.intake_id) errs.intake_id = 'Select an intake.'
      if (!formData.choices[0]?.programme_intake_id) {
        errs.choice_0_programme_intake_id = 'Select your 1st choice programme.'
      }
      if (!formData.choices[0]?.campus_id) {
        errs.choice_0_campus_id = 'Select a campus.'
      }
      const seenPairs = new Set()
      formData.choices.forEach((choice, idx) => {
        if (idx > 0 && (choice.programme_intake_id || choice.campus_id)) {
          if (!choice.programme_intake_id) {
            errs[`choice_${idx}_programme_intake_id`] = 'Select a programme or remove this row.'
          }
          if (!choice.campus_id) {
            errs[`choice_${idx}_campus_id`] = 'Select a campus or remove this row.'
          }
        }
        if (choice.programme_intake_id && choice.campus_id) {
          const key = `${choice.programme_intake_id}-${choice.campus_id}`
          if (seenPairs.has(key)) {
            errs[`choice_${idx}_programme_intake_id`] = 'Duplicate choice — pick another programme or campus.'
          }
          seenPairs.add(key)
        }
      })
    } else if (stepIndex === 1) {
      if (!formData.first_name.trim()) errs.first_name = 'First name is required.'
      if (!formData.last_name.trim()) errs.last_name = 'Last name is required.'
      if (!formData.gender) errs.gender = 'Select your gender.'
      if (!formData.date_of_birth) {
        errs.date_of_birth = 'Date of birth is required.'
      } else if (formData.date_of_birth > getMaxDob()) {
        errs.date_of_birth = 'Enter a valid date of birth.'
      }
    } else if (stepIndex === 2) {
      if (!formData.nationality.trim()) errs.nationality = 'Nationality is required.'
      if (!formData.country_of_residence.trim()) errs.country_of_residence = 'Country of residence is required.'
    } else if (stepIndex === 3) {
      if (!formData.email.trim()) {
        errs.email = 'Email address is required.'
      } else if (!emailRe.test(formData.email.trim())) {
        errs.email = 'Enter a valid email address.'
      }
      if (!formData.phone.trim()) {
        errs.phone = 'Phone number is required.'
      } else if (formData.phone.replace(/[^0-9]/g, '').length < 9) {
        errs.phone = 'Enter at least 9 digits.'
      }
    } else if (stepIndex === 4) {
      if (!formData.kin_name.trim()) errs.kin_name = 'Name is required.'
      if (!formData.kin_relationship.trim()) errs.kin_relationship = 'Relationship is required.'
      if (!formData.kin_phone.trim()) {
        errs.kin_phone = 'Phone number is required.'
      } else if (formData.kin_phone.replace(/[^0-9]/g, '').length < 9) {
        errs.kin_phone = 'Enter at least 9 digits.'
      }
      if (formData.kin_email.trim() && !emailRe.test(formData.kin_email.trim())) {
        errs.kin_email = 'Enter a valid email address.'
      }
    } else if (stepIndex === 6) {
      if (!formData.funding_source) errs.funding_source = 'Select a funding source.'
    } else if (stepIndex === 7) {
      if (!files.passport_photo) errs.passport_photo = 'Passport photo is required.'
      if (files.academic_docs.length === 0) {
        errs.academic_docs = 'Upload at least one academic document.'
      }
    }
    return errs
  }

  const focusFirstError = (errs) => {
    const firstKey = Object.keys(errs)[0]
    if (!firstKey) return
    requestAnimationFrame(() => {
      const element =
        document.querySelector(`[name="${firstKey}"]`) ||
        document.querySelector('.step-content .has-error')
      if (element) {
        element.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' })
        if (element.getAttribute('role') === 'radiogroup') {
          const firstRadio = element.querySelector('button[role="radio"]')
          firstRadio?.focus({ preventScroll: true })
        } else if (element.getAttribute('role') === 'group') {
          const firstErrorTrigger = element.querySelector('button.has-error') || element.querySelector('button')
          firstErrorTrigger?.focus({ preventScroll: true })
        } else if (typeof element.focus === 'function' && element.tagName !== 'LABEL') {
          element.focus({ preventScroll: true })
        }
      }
    })
  }

  const validateStep = (stepIndex) => {
    const errs = getStepErrors(stepIndex)
    setErrors(errs)
    if (Object.keys(errs).length > 0) {
      triggerShake()
      focusFirstError(errs)
      return false
    }
    return true
  }

  const nextStep = () => {
    if (isTransitioningRef.current) return
    if (!validateStep(currentStep)) return
    setSubmitError(null)
    const reviewIdx = STEPS.length - 1
    if (returnToReview) {
      transitionToStep(reviewIdx, { direction: 'forward', returnToReview: false })
      return
    }
    transitionToStep(currentStep + 1, { direction: 'forward' })
  }

  const prevStep = () => {
    if (isTransitioningRef.current) return
    setErrors({})
    setSubmitError(null)
    transitionToStep(currentStep - 1, { direction: 'backward', returnToReview: false })
  }

  const jumpToStep = (index, fromReview = false) => {
    if (isTransitioningRef.current) return
    if (!fromReview && index > maxStepReached) return
    setErrors({})
    setSubmitError(null)
    transitionToStep(index, {
      direction: index >= currentStep ? 'forward' : 'backward',
      returnToReview: fromReview ? true : false
    })
  }

  // Funding single-choice card click with brief visual confirmation + auto-advance
  const handleFundingSelect = (value) => {
    cancelPendingTimers()
    handleFieldSelect('funding_source', value)
    autoAdvanceTimerRef.current = setTimeout(() => {
      autoAdvanceTimerRef.current = null
      const reviewIdx = STEPS.length - 1
      if (returnToReview) {
        transitionToStep(reviewIdx, { direction: 'forward', returnToReview: false })
      } else {
        transitionToStep(currentStep + 1, { direction: 'forward' })
      }
    }, AUTO_ADVANCE_MS)
  }

  // Press Enter in single-line text inputs to advance cleanly
  const handleStepKeyDown = (e) => {
    if (e.key !== 'Enter') return
    if (e.target.closest?.('.mbs-select-panel')) return
    const tag = e.target.tagName
    if (tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'A' || tag === 'SELECT') return
    if (e.target.type === 'file' || e.target.type === 'checkbox') return
    if (currentStep === STEPS.length - 1) return

    e.preventDefault()
    if (currentStep === 0 && isIntakeStepDisabled()) return
    nextStep()
  }

  const isIntakeStepDisabled = () => (
    loadingIntakes || intakeError || intakes.length === 0 ||
    (Boolean(formData.intake_id) && (
      programmesError || loadingCampuses || campusesError || campuses.length === 0 ||
      (!loadingProgrammes && programmeMeta.total === 0 && !programmeSearch.trim() && !formData.choices[0]?.programme_intake_id)
    ))
  )

  const missingDocuments = !files.passport_photo || files.academic_docs.length === 0

  // Submit Application
  const handleSubmit = async (e) => {
    e.preventDefault()
    if (submitting) return

    // Defensive check across all steps (e.g., after restoring a draft without files)
    for (let i = 0; i < STEPS.length - 1; i++) {
      const stepErrs = getStepErrors(i)
      if (Object.keys(stepErrs).length > 0) {
        setErrors(stepErrs)
        setSubmitError(
          i === STEP_INDEX_BY_ID.documents
            ? 'Please attach your required documents before submitting.'
            : `Please complete "${STEPS[i].title}" before submitting.`
        )
        transitionToStep(i, { direction: 'backward', returnToReview: true })
        return
      }
    }

    setSubmitting(true)
    setSubmitError(null)

    const form = new FormData()
    Object.keys(formData).forEach(key => {
      if (key === 'academic_history') {
        const cleaned = formData.academic_history.filter(h => h.institution || h.qualification)
        form.append(key, JSON.stringify(cleaned))
      } else if (key === 'choices') {
        const formattedChoices = formData.choices
          .filter(c => c.programme_intake_id && c.campus_id)
          .map((c, i) => ({
            programme_intake_id: parseInt(c.programme_intake_id, 10),
            campus_id: parseInt(c.campus_id, 10),
            preference_order: i + 1
          }))
        form.append(key, JSON.stringify(formattedChoices))
      } else {
        form.append(key, formData[key] ?? '')
      }
    })

    if (files.passport_photo) form.append('passport_photo', files.passport_photo)
    files.national_id.forEach(file => form.append('national_id', file))
    files.academic_docs.forEach(file => form.append('academic_docs', file))

    try {
      const res = await axios.post(`${import.meta.env.VITE_API_URL}/applications`, form, {
        headers: { 'Content-Type': 'multipart/form-data' }
      })

      if (res.data?.success && res.data.data) {
        setSuccessData(res.data.data)
        localStorage.removeItem(DRAFT_KEY)

        if (res.data.data.token) {
          localStorage.setItem('studentToken', res.data.data.token)
        }
        if (res.data.data.student) {
          localStorage.setItem('studentUser', JSON.stringify(res.data.data.student))
        }
      } else {
        setSubmitError(res.data?.message || 'Could not confirm submission. Please try again.')
      }
    } catch (err) {
      setSubmitError(err.response?.data?.message || 'Submission failed. Check your entries and try again.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleCopy = (text) => {
    if (!navigator.clipboard?.writeText) return
    navigator.clipboard.writeText(text)
      .then(() => {
        setCopyFeedback(true)
        setTimeout(() => setCopyFeedback(false), 2000)
      })
      .catch(() => {})
  }

  const handleDownloadApplicationSlip = async () => {
    if (!successData?.reference_number) return
    setDownloadingSlip(true)
    setSlipError('')
    try {
      const res = await axios.get(
        `${import.meta.env.VITE_API_URL}/applications/${successData.reference_number}/acknowledgement`,
        { responseType: 'blob' }
      )
      const blob = new Blob([res.data], { type: 'application/pdf' })
      const url = window.URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.setAttribute('download', `Application-Slip-${successData.reference_number}.pdf`)
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.URL.revokeObjectURL(url)
    } catch {
      setSlipError('Download failed. A copy was sent to your email.')
    } finally {
      setDownloadingSlip(false)
    }
  }

  // Shared step footer buttons
  const renderActions = ({ hideBack = false, nextLabel = 'Continue', disabled = false } = {}) => (
    <div className="step-actions">
      {hideBack ? <div /> : (
        <button type="button" className="button button-outline" onClick={prevStep}>
          <ArrowLeft size={16} /> Back
        </button>
      )}
      <button
        type="button"
        className="button button-primary"
        onClick={nextStep}
        disabled={disabled}
      >
        <span>{returnToReview ? 'Save & Return to Review' : nextLabel}</span>
        {returnToReview ? <Check size={16} /> : <ArrowRight size={16} />}
      </button>
    </div>
  )

  const renderRequired = () => <span className="req" aria-hidden="true">*</span>

  const renderStepHeading = (title, required = false) => (
    <div className="step-heading">
      <div className="step-heading-row">
        <h2 ref={headingRef} tabIndex={-1} className="step-title-focus">
          {title}{required && <> {renderRequired()}</>}
        </h2>
        {returnToReview && <span className="editing-review-pill">Editing</span>}
      </div>
    </div>
  )

  // -------------------------------------------------------------
  // SUCCESS SCREEN
  // -------------------------------------------------------------
  if (successData) {
    return (
      <div className="scope-apply apply-page success-container">
        <div className="success-card fade-in-item">
          <div className="success-icon-badge">
            <Check size={42} strokeWidth={3} />
          </div>

          <div className="success-celebration-pill">
            <Sparkles size={16} /> Submission Confirmed
          </div>

          <h1 className="success-title">Application Submitted!</h1>
          <p className="success-subtitle">
            Welcome, <strong>{successData.applicant_name}</strong>. Your application is now registered with the Academic Registrar.
          </p>

          <div className="ref-card">
            <div className="ref-label">Application Reference</div>
            <div className="ref-value-row">
              <span className="ref-code">{successData.reference_number}</span>
              <button
                type="button"
                onClick={() => handleCopy(successData.reference_number)}
                className="btn-copy"
                aria-label="Copy application reference number"
              >
                <Copy size={16} aria-hidden="true" />
                <span aria-live="polite">{copyFeedback ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <div className="ref-hint">Use this reference for payment and inquiries.</div>
          </div>

          <div className="success-action-buttons">
            <button
              type="button"
              onClick={() => navigate('/student/dashboard')}
              className="button button-primary button-lg"
            >
              <span>Open Applicant Portal</span>
              <ArrowRight size={18} aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={handleDownloadApplicationSlip}
              disabled={downloadingSlip}
              className="button button-outline button-lg"
            >
              <Download size={18} aria-hidden="true" />
              <span>{downloadingSlip ? 'Downloading...' : 'Download Slip (PDF)'}</span>
            </button>
          </div>
          {slipError && <p className="slip-download-error" role="status">{slipError}</p>}

          <div className="credentials-box">
            <h4>Portal Login</h4>
            <div className="credentials-grid">
              <div className="cred-item">
                <span className="cred-label">Email</span>
                <strong className="cred-val">{successData.credentials.email}</strong>
              </div>
              <div className="cred-item">
                <span className="cred-label">Initial Password</span>
                <strong className="cred-val cred-mono">{successData.credentials.password}</strong>
              </div>
            </div>
            <p className="cred-note">
              Acknowledgement sent to <strong>{successData.credentials.email}</strong>.
            </p>
          </div>

          <div className="next-steps-card">
            <h4>Next Steps</h4>
            <div className="steps-list">
              <div className="step-point">
                <span className="step-num">1</span>
                <span>Pay the application fee via MTN MoMo, Airtel Money, Stanbic, or Centenary Bank using <strong>{successData.reference_number}</strong>.</span>
              </div>
              <div className="step-point">
                <span className="step-num">2</span>
                <span>Admissions reviews your documents and programme choices.</span>
              </div>
              <div className="step-point">
                <span className="step-num">3</span>
                <span>Once approved, download your Admission Letter from the portal.</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }

  // -------------------------------------------------------------
  // STEP RENDERERS
  // -------------------------------------------------------------
  const renderStep = () => {
    switch (STEPS[currentStep].id) {
      case 'intake':
        return (
          <>
            {renderStepHeading('Intake & Programme Choices')}

            <div className="form-group">
              <label htmlFor="intake_id">Intake Session {renderRequired()}</label>
              {loadingIntakes ? (
                <div className="field-loading" role="status">Loading intakes...</div>
              ) : intakeError ? (
                <div className="field-message is-error" role="alert">
                  <span>Couldn’t load active intakes.</span>
                  <button type="button" onClick={() => refetchIntakes()}>Retry</button>
                </div>
              ) : intakes.length === 0 ? (
                <div className="field-message" role="status">
                  <span>No active intakes right now.</span>
                  <a href="/contact">Contact Admissions</a>
                </div>
              ) : (
                <FormSelect
                  id="intake_id"
                  name="intake_id"
                  value={formData.intake_id}
                  placeholder="Select an intake"
                  headerTitle="Intake Session"
                  hasError={Boolean(errors.intake_id)}
                  ariaInvalid={Boolean(errors.intake_id)}
                  ariaRequired="true"
                  options={intakes.map(i => {
                    const hasIntlFee = i.international_fee && Number(i.international_fee) > 0
                    return {
                      value: String(i.id),
                      label: i.name,
                      sublabel: `Local: UGX ${Number(i.application_fee).toLocaleString()}${hasIntlFee ? ` · Intl: $${Number(i.international_fee).toLocaleString()}` : ''}`
                    }
                  })}
                  onChange={(val) => {
                    if (val === String(formData.intake_id)) return
                    setFormData(p => ({
                      ...p,
                      intake_id: val,
                      choices: [{ programme_intake_id: '', campus_id: '' }]
                    }))
                    setSelectedProgrammes({})
                    setProgrammeSearch('')
                    setErrors(prev => {
                      const next = { ...prev }
                      delete next.intake_id
                      Object.keys(next).forEach(k => {
                        if (k.startsWith('choice_')) delete next[k]
                      })
                      return next
                    })
                  }}
                />
              )}
              {errors.intake_id && <span className="field-error" id="intake-error">{errors.intake_id}</span>}
            </div>

            {formData.intake_id && (() => {
              const hasAnySelectedProgramme = formData.choices.some(c => Boolean(c.programme_intake_id))
              const showNoProgrammes = (
                !loadingProgrammes &&
                !programmesError &&
                programmeMeta.total === 0 &&
                !programmeSearch.trim() &&
                !hasAnySelectedProgramme
              )
              const programmeOptions = programmeResults.map(p => ({
                value: String(p.programme_intake_id),
                label: p.name,
                badge: p.level || undefined,
                sublabel: p.duration || p.type || undefined,
                raw: p
              }))

              return (
                <div className="choices-section">
                  <div className="choices-header">
                    <h3>Programme Preferences</h3>
                    <span className="choices-badge">Up to 3</span>
                  </div>

                  {loadingCampuses ? (
                    <div className="field-loading" role="status">Loading campuses...</div>
                  ) : campusesError ? (
                    <div className="field-message is-error" role="alert">
                      <span>Couldn’t load campuses.</span>
                      <button type="button" onClick={() => refetchCampuses()}>Retry</button>
                    </div>
                  ) : campuses.length === 0 ? (
                    <div className="field-message" role="status">
                      <span>No active campuses available.</span>
                    </div>
                  ) : null}

                  {programmesError ? (
                    <div className="field-message is-error" role="alert">
                      <span>Couldn’t load programmes.</span>
                      <button
                        type="button"
                        onClick={() => fetchProgrammes({ intakeId: formData.intake_id, search: programmeSearch, offset: 0, append: false })}
                      >
                        Retry
                      </button>
                    </div>
                  ) : showNoProgrammes ? (
                    <div className="field-message" role="status">
                      <span>No programmes available for this intake.</span>
                    </div>
                  ) : formData.choices.map((choice, index) => {
                    const selectedProg = getProgrammeByPiId(choice.programme_intake_id)
                    const availableCampuses = selectedProg?.campus_ids || []
                    const campusOptions = campuses
                      .filter(c => availableCampuses.includes(c.id))
                      .map(c => ({ value: String(c.id), label: c.name }))

                    const selectedProgrammeOption = selectedProg
                      ? {
                          value: String(selectedProg.programme_intake_id),
                          label: selectedProg.name,
                          badge: selectedProg.level || undefined,
                          sublabel: selectedProg.duration || selectedProg.type || undefined,
                          raw: selectedProg
                        }
                      : undefined

                    return (
                      <div key={index} className="choice-card">
                        <div className="choice-header">
                          <span className="choice-rank-badge">
                            {index === 0 ? <>1st Choice {renderRequired()}</> : index === 1 ? '2nd Choice' : '3rd Choice'}
                          </span>
                          {index > 0 && (
                            <button
                              type="button"
                              onClick={() => removeChoice(index)}
                              className="btn-remove-choice"
                            >
                              <Trash2 size={14} /> Remove
                            </button>
                          )}
                        </div>

                        <div className="choice-inputs-grid">
                          <div className="form-group mb-0">
                            <label className="text-xs" htmlFor={`choice-${index}-programme`}>Programme</label>
                            <FormSelect
                              id={`choice-${index}-programme`}
                              name={`choice_${index}_programme_intake_id`}
                              value={choice.programme_intake_id}
                              options={programmeOptions}
                              selectedOption={selectedProgrammeOption}
                              placeholder="Search programmes..."
                              headerTitle={`Choice ${index + 1} · Programme`}
                              searchable
                              searchPlaceholder="Type programme name or level..."
                              onSearchChange={handleProgrammeSearchChange}
                              loading={loadingProgrammes}
                              hasMore={programmeMeta.hasMore}
                              loadingMore={loadingMoreProgrammes}
                              onLoadMore={handleLoadMoreProgrammes}
                              totalCount={programmeMeta.total}
                              emptyText={programmeSearch.trim() ? `No programmes matching "${programmeSearch.trim()}"` : 'No programmes available'}
                              hasError={Boolean(errors[`choice_${index}_programme_intake_id`])}
                              ariaInvalid={Boolean(errors[`choice_${index}_programme_intake_id`])}
                              onChange={(val, opt) => handleChoiceChange(index, 'programme_intake_id', val, opt)}
                            />
                            {errors[`choice_${index}_programme_intake_id`] && (
                              <span className="field-error">{errors[`choice_${index}_programme_intake_id`]}</span>
                            )}
                          </div>

                          <div className="form-group mb-0">
                            <label className="text-xs" htmlFor={`choice-${index}-campus`}>Campus</label>
                            <FormSelect
                              id={`choice-${index}-campus`}
                              name={`choice_${index}_campus_id`}
                              value={choice.campus_id}
                              options={campusOptions}
                              placeholder={choice.programme_intake_id ? 'Select campus' : 'Pick a programme first'}
                              headerTitle={`Choice ${index + 1} · Campus`}
                              disabled={!choice.programme_intake_id || campusOptions.length === 0}
                              hasError={Boolean(errors[`choice_${index}_campus_id`])}
                              ariaInvalid={Boolean(errors[`choice_${index}_campus_id`])}
                              onChange={(val) => handleChoiceChange(index, 'campus_id', val)}
                            />
                            {errors[`choice_${index}_campus_id`] && (
                              <span className="field-error">{errors[`choice_${index}_campus_id`]}</span>
                            )}
                          </div>
                        </div>

                        {choice.programme_intake_id && availableCampuses.length === 0 && (
                          <p className="choice-warning">
                            <AlertCircle size={14} /> No active campus assigned to this programme.
                          </p>
                        )}
                      </div>
                    )
                  })}

                  {!showNoProgrammes && !programmesError && formData.choices.length < 3 && (
                    <button
                      type="button"
                      onClick={addChoice}
                      className="button button-secondary button-sm mt-3"
                    >
                      + Add Choice
                    </button>
                  )}
                </div>
              )
            })()}

            {renderActions({
              hideBack: true,
              nextLabel: 'Continue',
              disabled: isIntakeStepDisabled()
            })}
          </>
        )

      case 'identity':
        return (
          <>
            {renderStepHeading('Your Identity')}

            <div className="form-row">
              <div className="form-group">
                <label htmlFor="first_name">First Name {renderRequired()}</label>
                <input
                  type="text"
                  id="first_name"
                  name="first_name"
                  value={formData.first_name}
                  onChange={handleInputChange}
                  autoComplete="given-name"
                  placeholder="John"
                  aria-required="true"
                  aria-invalid={Boolean(errors.first_name)}
                  className={`form-control ${errors.first_name ? 'has-error' : ''}`}
                />
                {errors.first_name && <span className="field-error">{errors.first_name}</span>}
              </div>

              <div className="form-group">
                <label htmlFor="middle_name">Middle Name</label>
                <input
                  type="text"
                  id="middle_name"
                  name="middle_name"
                  value={formData.middle_name}
                  onChange={handleInputChange}
                  autoComplete="additional-name"
                  placeholder="Optional"
                  className="form-control"
                />
              </div>

              <div className="form-group">
                <label htmlFor="last_name">Last Name {renderRequired()}</label>
                <input
                  type="text"
                  id="last_name"
                  name="last_name"
                  value={formData.last_name}
                  onChange={handleInputChange}
                  autoComplete="family-name"
                  placeholder="Okello"
                  aria-required="true"
                  aria-invalid={Boolean(errors.last_name)}
                  className={`form-control ${errors.last_name ? 'has-error' : ''}`}
                />
                {errors.last_name && <span className="field-error">{errors.last_name}</span>}
              </div>
            </div>

            <div className="form-group">
              <span className="field-group-label" id="gender-label">Gender {renderRequired()}</span>
              <div
                className={`pill-choice-group ${errors.gender ? 'has-error' : ''}`}
                role="radiogroup"
                aria-labelledby="gender-label"
                name="gender"
              >
                {GENDER_OPTIONS.map(option => {
                  const selected = formData.gender === option
                  return (
                    <button
                      key={option}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => handleFieldSelect('gender', option)}
                      className={`pill-choice ${selected ? 'selected' : ''}`}
                    >
                      {selected && <Check size={15} strokeWidth={2.5} aria-hidden="true" />}
                      <span>{option}</span>
                    </button>
                  )
                })}
              </div>
              {errors.gender && <span className="field-error">{errors.gender}</span>}
            </div>

            <div className="form-row">
              <div className="form-group">
                <label htmlFor="date_of_birth">Date of Birth {renderRequired()}</label>
                <DobPicker
                  id="date_of_birth"
                  name="date_of_birth"
                  value={formData.date_of_birth}
                  hasError={Boolean(errors.date_of_birth)}
                  onChange={(val) => handleFieldSelect('date_of_birth', val)}
                />
                {errors.date_of_birth && <span className="field-error">{errors.date_of_birth}</span>}
              </div>

              <div className="form-group">
                <label htmlFor="marital_status">Marital Status</label>
                <FormSelect
                  id="marital_status"
                  name="marital_status"
                  value={formData.marital_status}
                  placeholder="Optional"
                  headerTitle="Marital Status"
                  allowClear
                  options={MARITAL_OPTIONS.map(m => ({ value: m, label: m }))}
                  onChange={(val) => handleFieldSelect('marital_status', val)}
                />
              </div>
            </div>

            {renderActions()}
          </>
        )

      case 'background':
        return (
          <>
            {renderStepHeading('Background & ID')}

            <div className="form-row">
              <div className="form-group">
                <label htmlFor="nationality">Nationality {renderRequired()}</label>
                <input
                  type="text"
                  id="nationality"
                  name="nationality"
                  value={formData.nationality}
                  onChange={handleInputChange}
                  placeholder="Ugandan"
                  aria-required="true"
                  aria-invalid={Boolean(errors.nationality)}
                  className={`form-control ${errors.nationality ? 'has-error' : ''}`}
                />
                {errors.nationality && <span className="field-error">{errors.nationality}</span>}
              </div>

              <div className="form-group">
                <label htmlFor="country_of_residence">Country of Residence {renderRequired()}</label>
                <input
                  type="text"
                  id="country_of_residence"
                  name="country_of_residence"
                  value={formData.country_of_residence}
                  onChange={handleInputChange}
                  autoComplete="country-name"
                  placeholder="Uganda"
                  aria-required="true"
                  aria-invalid={Boolean(errors.country_of_residence)}
                  className={`form-control ${errors.country_of_residence ? 'has-error' : ''}`}
                />
                {errors.country_of_residence && <span className="field-error">{errors.country_of_residence}</span>}
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label htmlFor="id_number">National ID (NIN) / Passport No.</label>
                <input
                  type="text"
                  id="id_number"
                  name="id_number"
                  value={formData.id_number}
                  onChange={handleInputChange}
                  placeholder="Optional"
                  className="form-control"
                />
              </div>

              <div className="form-group">
                <label htmlFor="religion">Religion</label>
                <input
                  type="text"
                  id="religion"
                  name="religion"
                  value={formData.religion}
                  onChange={handleInputChange}
                  placeholder="Optional"
                  className="form-control"
                />
              </div>
            </div>

            <div className="disability-box">
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  name="disability_disclosed"
                  checked={formData.disability_disclosed}
                  onChange={handleInputChange}
                />
                <span>Need disability or special accommodation support?</span>
              </label>

              {formData.disability_disclosed && (
                <div className="disability-details-input fade-in-item">
                  <label className="text-xs" htmlFor="disability_details">Details</label>
                  <textarea
                    id="disability_details"
                    name="disability_details"
                    value={formData.disability_details}
                    onChange={handleInputChange}
                    placeholder="Specify accommodation needs"
                    className="form-control"
                    rows="3"
                  />
                </div>
              )}
            </div>

            {renderActions()}
          </>
        )

      case 'contact':
        return (
          <>
            {renderStepHeading('Contact & Location')}

            <div className="form-row">
              <div className="form-group">
                <label htmlFor="email">Email Address {renderRequired()}</label>
                <div className="input-icon-wrapper">
                  <Mail size={16} className="input-icon" />
                  <input
                    type="email"
                    id="email"
                    name="email"
                    value={formData.email}
                    onChange={handleInputChange}
                    placeholder="name@example.com"
                    autoComplete="email"
                    inputMode="email"
                    aria-required="true"
                    aria-invalid={Boolean(errors.email)}
                    className={`form-control has-icon ${errors.email ? 'has-error' : ''}`}
                  />
                </div>
                {errors.email && <span className="field-error">{errors.email}</span>}
              </div>

              <div className="form-group">
                <label htmlFor="phone">Phone Number {renderRequired()}</label>
                <div className="input-icon-wrapper">
                  <Phone size={16} className="input-icon" />
                  <input
                    type="tel"
                    id="phone"
                    name="phone"
                    value={formData.phone}
                    onChange={handleInputChange}
                    placeholder="+256 700 000 000"
                    autoComplete="tel"
                    inputMode="tel"
                    aria-required="true"
                    aria-invalid={Boolean(errors.phone)}
                    className={`form-control has-icon ${errors.phone ? 'has-error' : ''}`}
                  />
                </div>
                {errors.phone && <span className="field-error">{errors.phone}</span>}
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="address">Address</label>
              <input
                type="text"
                id="address"
                name="address"
                value={formData.address}
                onChange={handleInputChange}
                autoComplete="street-address"
                placeholder="Optional"
                className="form-control"
              />
            </div>

            <div className="form-row">
              <div className="form-group">
                <label htmlFor="town">Town / City</label>
                <input
                  type="text"
                  id="town"
                  name="town"
                  value={formData.town}
                  onChange={handleInputChange}
                  autoComplete="address-level2"
                  placeholder="Kampala"
                  className="form-control"
                />
              </div>

              <div className="form-group">
                <label htmlFor="county">District / County</label>
                <input
                  type="text"
                  id="county"
                  name="county"
                  value={formData.county}
                  onChange={handleInputChange}
                  placeholder="Wakiso"
                  className="form-control"
                />
              </div>
            </div>

            {renderActions()}
          </>
        )

      case 'kin':
        return (
          <>
            {renderStepHeading('Next of Kin')}

            <div className="form-row">
              <div className="form-group">
                <label htmlFor="kin_name">Full Name {renderRequired()}</label>
                <input
                  type="text"
                  id="kin_name"
                  name="kin_name"
                  value={formData.kin_name}
                  onChange={handleInputChange}
                  placeholder="Sarah Namubiru"
                  aria-required="true"
                  aria-invalid={Boolean(errors.kin_name)}
                  className={`form-control ${errors.kin_name ? 'has-error' : ''}`}
                />
                {errors.kin_name && <span className="field-error">{errors.kin_name}</span>}
              </div>

              <div className="form-group">
                <label htmlFor="kin_relationship">Relationship {renderRequired()}</label>
                <input
                  type="text"
                  id="kin_relationship"
                  name="kin_relationship"
                  value={formData.kin_relationship}
                  onChange={handleInputChange}
                  placeholder="Parent, Guardian, Spouse"
                  aria-required="true"
                  aria-invalid={Boolean(errors.kin_relationship)}
                  className={`form-control ${errors.kin_relationship ? 'has-error' : ''}`}
                />
                {errors.kin_relationship && <span className="field-error">{errors.kin_relationship}</span>}
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label htmlFor="kin_phone">Phone Number {renderRequired()}</label>
                <div className="input-icon-wrapper">
                  <Phone size={16} className="input-icon" />
                  <input
                    type="tel"
                    id="kin_phone"
                    name="kin_phone"
                    value={formData.kin_phone}
                    onChange={handleInputChange}
                    placeholder="+256 772 000 000"
                    inputMode="tel"
                    aria-required="true"
                    aria-invalid={Boolean(errors.kin_phone)}
                    className={`form-control has-icon ${errors.kin_phone ? 'has-error' : ''}`}
                  />
                </div>
                {errors.kin_phone && <span className="field-error">{errors.kin_phone}</span>}
              </div>

              <div className="form-group">
                <label htmlFor="kin_email">Email</label>
                <div className="input-icon-wrapper">
                  <Mail size={16} className="input-icon" />
                  <input
                    type="email"
                    id="kin_email"
                    name="kin_email"
                    value={formData.kin_email}
                    onChange={handleInputChange}
                    inputMode="email"
                    placeholder="Optional"
                    aria-invalid={Boolean(errors.kin_email)}
                    className={`form-control has-icon ${errors.kin_email ? 'has-error' : ''}`}
                  />
                </div>
                {errors.kin_email && <span className="field-error">{errors.kin_email}</span>}
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="kin_address">Address</label>
              <input
                type="text"
                id="kin_address"
                name="kin_address"
                value={formData.kin_address}
                onChange={handleInputChange}
                placeholder="Optional"
                className="form-control"
              />
            </div>

            {renderActions()}
          </>
        )

      case 'academic':
        return (
          <>
            {renderStepHeading('Academic History')}

            {formData.academic_history.map((edu, index) => (
              <div key={index} className="academic-row-card">
                <div className="academic-row-header">
                  <span className="academic-card-num">Qualification {index + 1}</span>
                  {formData.academic_history.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeAcademicRow(index)}
                      className="btn-remove-academic"
                    >
                      <Trash2 size={14} /> Remove
                    </button>
                  )}
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor={`academic-${index}-institution`}>School / Institution</label>
                    <input
                      type="text"
                      id={`academic-${index}-institution`}
                      value={edu.institution}
                      onChange={(e) => updateAcademicRow(index, 'institution', e.target.value)}
                      placeholder="Makerere College School"
                      className="form-control"
                    />
                  </div>

                  <div className="form-group">
                    <label htmlFor={`academic-${index}-qualification`}>Qualification</label>
                    <input
                      type="text"
                      id={`academic-${index}-qualification`}
                      value={edu.qualification}
                      onChange={(e) => updateAcademicRow(index, 'qualification', e.target.value)}
                      placeholder="UACE, UCE, Diploma, Degree"
                      className="form-control"
                    />
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-group">
                    <label htmlFor={`academic-${index}-year`}>Year</label>
                    <input
                      type="number"
                      id={`academic-${index}-year`}
                      inputMode="numeric"
                      value={edu.year_completed}
                      onChange={(e) => updateAcademicRow(index, 'year_completed', e.target.value)}
                      placeholder="2025"
                      className="form-control"
                    />
                  </div>

                  <div className="form-group">
                    <label htmlFor={`academic-${index}-grade`}>Grade / Division</label>
                    <input
                      type="text"
                      id={`academic-${index}-grade`}
                      value={edu.grade}
                      onChange={(e) => updateAcademicRow(index, 'grade', e.target.value)}
                      placeholder="18 Points / Div 1"
                      className="form-control"
                    />
                  </div>
                </div>
              </div>
            ))}

            <button
              type="button"
              onClick={addAcademicRow}
              className="button button-outline button-sm mb-4"
            >
              + Add Qualification
            </button>

            {renderActions()}
          </>
        )

      case 'funding':
        return (
          <>
            {renderStepHeading('Tuition Funding', true)}

            <div
              className={`option-card-grid ${errors.funding_source ? 'has-error' : ''}`}
              role="radiogroup"
              aria-label="Tuition funding source"
              name="funding_source"
            >
              {FUNDING_OPTIONS.map(option => {
                const selected = formData.funding_source === option.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => handleFundingSelect(option.value)}
                    className={`option-card ${selected ? 'selected' : ''}`}
                  >
                    <span className="option-card-label">{option.label}</span>
                    <span className="option-card-check" aria-hidden="true">
                      {selected && <Check size={15} strokeWidth={3} />}
                    </span>
                  </button>
                )
              })}
            </div>
            {errors.funding_source && <span className="field-error">{errors.funding_source}</span>}

            {renderActions()}
          </>
        )

      case 'documents':
        return (
          <>
            {renderStepHeading('Upload Documents')}

            <div className="documents-section">
              {/* Passport Photo */}
              <div className="upload-block">
                <label className="upload-label" htmlFor="passport-photo-upload">
                  <span>Passport Photo {renderRequired()}</span>
                </label>

                {passportPreview ? (
                  <div className="passport-preview-card">
                    <img src={passportPreview} alt="Passport preview" className="passport-img-preview" />
                    <div className="passport-preview-info">
                      <strong>{files.passport_photo?.name}</strong>
                      <span className="text-xs text-muted">
                        {(files.passport_photo?.size / 1024).toFixed(0)} KB
                      </span>
                      <button
                        type="button"
                        onClick={clearPassportPhoto}
                        className="btn-replace-photo"
                      >
                        Replace
                      </button>
                    </div>
                  </div>
                ) : (
                  <label
                    className={`upload-dropzone ${errors.passport_photo ? 'has-error' : ''} ${dragZone === 'passport' ? 'is-dragging' : ''}`}
                    onDragOver={(e) => { e.preventDefault(); setDragZone('passport') }}
                    onDragLeave={() => setDragZone(null)}
                    onDrop={handlePassportPhotoDrop}
                  >
                    <UploadCloud size={28} className="dropzone-icon" />
                    <span className="dropzone-text">Tap to upload passport photo</span>
                    <span className="dropzone-hint">JPG, PNG, WEBP · max 10MB</span>
                    <input
                      type="file"
                      id="passport-photo-upload"
                      accept="image/*"
                      onChange={handlePassportPhotoChange}
                      className="hidden-file-input"
                    />
                  </label>
                )}
                {errors.passport_photo && <span className="field-error">{errors.passport_photo}</span>}
              </div>

              {/* Academic Documents */}
              <div className="upload-block">
                <label className="upload-label" htmlFor="academic-docs-upload">
                  <span>Academic Certificates / Passlips {renderRequired()}</span>
                </label>
                <label
                  className={`upload-dropzone dropzone-compact ${errors.academic_docs ? 'has-error' : ''} ${dragZone === 'academic' ? 'is-dragging' : ''}`}
                  onDragOver={(e) => { e.preventDefault(); setDragZone('academic') }}
                  onDragLeave={() => setDragZone(null)}
                  onDrop={(e) => handleFileDrop(e, 'academic_docs', MAX_ACADEMIC_FILES)}
                >
                  <UploadCloud size={22} className="dropzone-icon" />
                  <span className="dropzone-text">Tap to add certificates or transcripts</span>
                  <span className="dropzone-hint">PDF or image · max 10 files, 10MB each</span>
                  <input
                    type="file"
                    id="academic-docs-upload"
                    multiple
                    accept="image/*,.pdf"
                    onChange={(e) => handleMultipleFiles(e, 'academic_docs', MAX_ACADEMIC_FILES)}
                    className="hidden-file-input"
                  />
                </label>
                {errors.academic_docs && <span className="field-error">{errors.academic_docs}</span>}

                {files.academic_docs.length > 0 && (
                  <div className="file-chips-list">
                    {files.academic_docs.map((f, i) => (
                      <div key={`${f.name}-${i}`} className="file-chip">
                        <FileText size={14} />
                        <span className="file-chip-name">{f.name}</span>
                        <span className="file-chip-size">{(f.size / 1024 / 1024).toFixed(1)} MB</span>
                        <button type="button" onClick={() => removeFile('academic_docs', i)} className="btn-chip-remove" aria-label={`Remove ${f.name}`}>
                          &times;
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* National ID / Passport */}
              <div className="upload-block">
                <label className="upload-label" htmlFor="national-id-upload">
                  <span>National ID / Passport (Optional)</span>
                </label>
                <label
                  className={`upload-dropzone dropzone-compact ${dragZone === 'national_id' ? 'is-dragging' : ''}`}
                  onDragOver={(e) => { e.preventDefault(); setDragZone('national_id') }}
                  onDragLeave={() => setDragZone(null)}
                  onDrop={(e) => handleFileDrop(e, 'national_id', MAX_NATIONAL_ID_FILES)}
                >
                  <UploadCloud size={22} className="dropzone-icon" />
                  <span className="dropzone-text">Tap to add ID (front &amp; back)</span>
                  <span className="dropzone-hint">PDF or image · max 3 files, 10MB each</span>
                  <input
                    type="file"
                    id="national-id-upload"
                    multiple
                    accept="image/*,.pdf"
                    onChange={(e) => handleMultipleFiles(e, 'national_id', MAX_NATIONAL_ID_FILES)}
                    className="hidden-file-input"
                  />
                </label>

                {errors.national_id && <span className="field-error" role="alert">{errors.national_id}</span>}
                {files.national_id.length > 0 && (
                  <div className="file-chips-list">
                    {files.national_id.map((f, i) => (
                      <div key={`${f.name}-${i}`} className="file-chip">
                        <FileText size={14} />
                        <span className="file-chip-name">{f.name}</span>
                        <span className="file-chip-size">{(f.size / 1024 / 1024).toFixed(1)} MB</span>
                        <button type="button" onClick={() => removeFile('national_id', i)} className="btn-chip-remove" aria-label={`Remove ${f.name}`}>
                          &times;
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {renderActions({ nextLabel: 'Review Application' })}
          </>
        )

      case 'review': {
        const selectedIntake = intakes.find(i => i.id.toString() === formData.intake_id)
        const isUgandan = formData.nationality?.toLowerCase().includes('ugand')
        const hasIntlFee = selectedIntake?.international_fee && Number(selectedIntake.international_fee) > 0
        const applicableFee = (!isUgandan && hasIntlFee)
          ? { amount: Number(selectedIntake.international_fee), currency: 'USD', label: 'International Applicant Fee' }
          : { amount: Number(selectedIntake?.application_fee || 50000), currency: 'UGX', label: 'Local Applicant Fee' }
        const academicRows = formData.academic_history.filter(h => h.institution || h.qualification)
        const fundingLabel = FUNDING_OPTIONS.find(o => o.value === formData.funding_source)?.label || formData.funding_source || '—'

        return (
          <>
            {renderStepHeading('Review & Submit')}

            {missingDocuments && (
              <div className="missing-docs-alert" role="alert">
                <div className="missing-docs-text">
                  <AlertCircle size={18} />
                  <span>Attach your passport photo and academic document(s) to submit.</span>
                </div>
                <button
                  type="button"
                  onClick={() => jumpToStep(STEP_INDEX_BY_ID.documents, true)}
                  className="button button-secondary button-sm"
                >
                  Upload Documents
                </button>
              </div>
            )}

            {/* Choices */}
            <div className="review-card">
              <div className="review-card-header">
                <h3>Choices</h3>
                <button type="button" onClick={() => jumpToStep(STEP_INDEX_BY_ID.intake, true)} className="btn-review-edit">
                  <Edit3 size={14} /> Edit
                </button>
              </div>
              <div className="review-body">
                <p><strong>Intake:</strong> {selectedIntake?.name || '—'}</p>
                {formData.choices.filter(c => c.programme_intake_id).map((c, i) => {
                  const prog = getProgrammeByPiId(c.programme_intake_id)
                  const campus = campuses.find(cp => cp.id.toString() === c.campus_id)
                  return (
                    <div key={i} className="review-choice-item">
                      <span className="badge-choice">#{i + 1}</span>
                      <span><strong>{prog?.name || '—'}</strong>{prog?.level ? ` (${prog.level})` : ''} · {campus?.name || '—'}</span>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Identity & Background */}
            <div className="review-card">
              <div className="review-card-header">
                <h3>Identity</h3>
                <button type="button" onClick={() => jumpToStep(STEP_INDEX_BY_ID.identity, true)} className="btn-review-edit">
                  <Edit3 size={14} /> Edit
                </button>
              </div>
              <div className="review-grid">
                <div>
                  <span className="review-label">Name</span>
                  <div>{[formData.first_name, formData.middle_name, formData.last_name].filter(Boolean).join(' ') || '—'}</div>
                </div>
                <div>
                  <span className="review-label">Gender · DOB</span>
                  <div>{formData.gender || '—'} · {formData.date_of_birth || '—'}</div>
                </div>
                {formData.marital_status && (
                  <div>
                    <span className="review-label">Marital Status</span>
                    <div>{formData.marital_status}</div>
                  </div>
                )}
              </div>
            </div>

            {/* Background */}
            <div className="review-card">
              <div className="review-card-header">
                <h3>Background</h3>
                <button type="button" onClick={() => jumpToStep(STEP_INDEX_BY_ID.background, true)} className="btn-review-edit">
                  <Edit3 size={14} /> Edit
                </button>
              </div>
              <div className="review-grid">
                <div>
                  <span className="review-label">Nationality</span>
                  <div>{formData.nationality || '—'}</div>
                </div>
                <div>
                  <span className="review-label">Residence</span>
                  <div>{formData.country_of_residence || '—'}</div>
                </div>
                {formData.id_number && (
                  <div>
                    <span className="review-label">ID / Passport</span>
                    <div>{formData.id_number}</div>
                  </div>
                )}
                {formData.disability_disclosed && (
                  <div>
                    <span className="review-label">Accommodation</span>
                    <div>{formData.disability_details || 'Requested'}</div>
                  </div>
                )}
              </div>
            </div>

            {/* Contact */}
            <div className="review-card">
              <div className="review-card-header">
                <h3>Contact</h3>
                <button type="button" onClick={() => jumpToStep(STEP_INDEX_BY_ID.contact, true)} className="btn-review-edit">
                  <Edit3 size={14} /> Edit
                </button>
              </div>
              <div className="review-grid">
                <div>
                  <span className="review-label">Email</span>
                  <div>{formData.email || '—'}</div>
                </div>
                <div>
                  <span className="review-label">Phone</span>
                  <div>{formData.phone || '—'}</div>
                </div>
                {(formData.address || formData.town || formData.county) && (
                  <div>
                    <span className="review-label">Location</span>
                    <div>{[formData.address, formData.town, formData.county].filter(Boolean).join(', ')}</div>
                  </div>
                )}
              </div>
            </div>

            {/* Next of Kin */}
            <div className="review-card">
              <div className="review-card-header">
                <h3>Next of Kin</h3>
                <button type="button" onClick={() => jumpToStep(STEP_INDEX_BY_ID.kin, true)} className="btn-review-edit">
                  <Edit3 size={14} /> Edit
                </button>
              </div>
              <div className="review-grid">
                <div>
                  <span className="review-label">Name</span>
                  <div>{formData.kin_name} ({formData.kin_relationship})</div>
                </div>
                <div>
                  <span className="review-label">Phone</span>
                  <div>{formData.kin_phone}</div>
                </div>
                {formData.kin_email && (
                  <div>
                    <span className="review-label">Email</span>
                    <div>{formData.kin_email}</div>
                  </div>
                )}
              </div>
            </div>

            {/* Academics */}
            {academicRows.length > 0 && (
              <div className="review-card">
                <div className="review-card-header">
                  <h3>Academics</h3>
                  <button type="button" onClick={() => jumpToStep(STEP_INDEX_BY_ID.academic, true)} className="btn-review-edit">
                    <Edit3 size={14} /> Edit
                  </button>
                </div>
                <div className="review-body">
                  {academicRows.map((row, idx) => (
                    <div key={idx} className="review-choice-item">
                      <span>
                        <strong>{row.qualification || row.institution}</strong>
                        {row.institution && row.qualification ? ` · ${row.institution}` : ''}
                        {row.year_completed ? ` (${row.year_completed})` : ''}
                        {row.grade ? ` — ${row.grade}` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Funding */}
            <div className="review-card">
              <div className="review-card-header">
                <h3>Funding</h3>
                <button type="button" onClick={() => jumpToStep(STEP_INDEX_BY_ID.funding, true)} className="btn-review-edit">
                  <Edit3 size={14} /> Edit
                </button>
              </div>
              <div className="review-body">{fundingLabel}</div>
            </div>

            {/* Documents */}
            <div className="review-card">
              <div className="review-card-header">
                <h3>Documents</h3>
                <button type="button" onClick={() => jumpToStep(STEP_INDEX_BY_ID.documents, true)} className="btn-review-edit">
                  <Edit3 size={14} /> Edit
                </button>
              </div>
              <div className="review-body">
                <div className={`doc-check-row ${!files.passport_photo ? 'is-missing' : ''}`}>
                  {files.passport_photo ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
                  <span><strong>Passport Photo:</strong> {files.passport_photo?.name || 'Missing'}</span>
                </div>
                <div className={`doc-check-row ${files.academic_docs.length === 0 ? 'is-missing' : ''}`}>
                  {files.academic_docs.length > 0 ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
                  <span><strong>Academic Docs:</strong> {files.academic_docs.length > 0 ? `${files.academic_docs.length} file(s)` : 'Missing'}</span>
                </div>
                {files.national_id.length > 0 && (
                  <div className="doc-check-row">
                    <CheckCircle2 size={16} />
                    <span><strong>National ID:</strong> {files.national_id.length} file(s)</span>
                  </div>
                )}
              </div>
            </div>

            {/* Fee Schedule */}
            <div className="fee-summary-box">
              <div className="fee-header">
                <CreditCard size={20} className="text-primary" />
                <div>
                  <h4 className="fee-title">Application Fee</h4>
                  <span className="fee-label">{applicableFee.label}</span>
                </div>
              </div>
              <div className="fee-amount">
                {applicableFee.currency === 'USD' ? '$' : 'UGX '}
                {applicableFee.amount.toLocaleString()}
                <span className="fee-currency">{applicableFee.currency}</span>
              </div>
              <p className="fee-note">
                Pay via Mobile Money or bank deposit after submitting.
              </p>
            </div>

            {submitError && (
              <div className="submit-error-box fade-in-item" role="alert">
                <AlertCircle size={18} />
                <span>{submitError}</span>
              </div>
            )}

            <div className="step-actions">
              <button type="button" className="button button-outline" onClick={prevStep} disabled={submitting}>
                <ArrowLeft size={16} /> Back
              </button>
              <button
                type="button"
                className="button button-accent button-lg"
                onClick={handleSubmit}
                disabled={submitting || missingDocuments}
              >
                {submitting ? 'Submitting...' : 'Submit Application'}
              </button>
            </div>
          </>
        )
      }

      default:
        return null
    }
  }

  const progressPercent = Math.round(((currentStep + 1) / STEPS.length) * 100)
  const slideClass = isExiting
    ? `is-exiting-${transitionDir}`
    : hasNavigatedRef.current
      ? `is-entering-${transitionDir}`
      : 'fade-in-item'

  return (
    <div className="scope-apply apply-page">
      <Seo
        title="Apply to Multitech Business School"
        description="Start your Multitech Business School application. Choose a programme, provide your details, and submit your documents online."
        path="/apply"
        keywords={['apply to multitech', 'university application Uganda', 'Multitech admissions']}
      />

      {draftRestored && (
        <div className="draft-banner" role="status">
          <div className="container draft-banner-inner">
            <div className="draft-banner-text">
              <Sparkles size={16} aria-hidden="true" />
              <span>Saved draft restored.</span>
            </div>
            <button
              type="button"
              onClick={handleClearDraft}
              className="btn-clear-draft"
              aria-label="Discard saved application and start fresh"
            >
              Start Fresh
            </button>
          </div>
        </div>
      )}

      <header className="apply-header">
        <div className="container">
          <span className="apply-pill">Admissions Portal</span>
          <h1>Apply to <em>Multitech.</em></h1>
          <p>Quick step-by-step application. Progress saves automatically.</p>
        </div>
      </header>

      <div className="container apply-container" ref={wizardRef}>
        <div className="wizard-progress-card">
          <div className="progress-header-row">
            <span className="progress-step-counter">
              Step <strong>{currentStep + 1}</strong> of {STEPS.length}
              <span className="progress-sep" aria-hidden="true">·</span>
              <span className="progress-step-name">{STEPS[currentStep].title}</span>
            </span>
            <span className="progress-percent">{progressPercent}%</span>
          </div>

          <nav
            className="segmented-progress"
            aria-label="Application steps"
          >
            {STEPS.map((step, idx) => {
              const isPassed = idx < currentStep
              const isActive = idx === currentStep
              const isReached = idx <= maxStepReached

              return (
                <button
                  key={step.id}
                  type="button"
                  onClick={() => isReached && jumpToStep(idx)}
                  disabled={!isReached}
                  className={`progress-segment ${isActive ? 'active' : ''} ${isPassed ? 'completed' : ''} ${isReached ? 'clickable' : ''}`}
                  aria-current={isActive ? 'step' : undefined}
                  aria-label={`Step ${idx + 1} of ${STEPS.length}: ${step.title}${isActive ? ', current step' : ''}`}
                  data-tooltip={`${idx + 1}. ${step.title}`}
                >
                  <span className="segment-track" aria-hidden="true" />
                </button>
              )
            })}
          </nav>
        </div>

        <div className="wizard-body">
          <div className="step-viewport" onKeyDown={handleStepKeyDown}>
            <div
              key={STEPS[currentStep].id}
              className={`step-content step-panel ${slideClass} ${stepShake ? 'is-shaking' : ''}`}
            >
              {renderStep()}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
