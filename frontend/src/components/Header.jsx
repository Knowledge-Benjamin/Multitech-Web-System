import { useState, useEffect, useRef } from 'react'
import { Link, useLocation } from 'react-router-dom'
import HeaderMenu from './HeaderMenu'
import './Header.css'

export default function Header() {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const headerRef = useRef(null)
  const location = useLocation()

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 40)
    }
    handleScroll()
    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  // Close mobile drawer on route change
  useEffect(() => {
    setIsMenuOpen(false)
  }, [location.pathname])

  // Close mobile drawer when resizing up to desktop
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 901px)')
    const onResize = (e) => {
      if (e.matches) setIsMenuOpen(false)
    }
    mq.addEventListener('change', onResize)
    return () => mq.removeEventListener('change', onResize)
  }, [])

  // Lock body scroll and close on Escape while drawer is open
  useEffect(() => {
    if (!isMenuOpen) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setIsMenuOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = prevOverflow
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [isMenuOpen])

  useEffect(() => {
    const setHeaderHeight = () => {
      const el = headerRef.current
      const h = el ? el.offsetHeight : 88
      document.documentElement.style.setProperty('--header-height', `${h}px`)
    }

    setHeaderHeight()
    window.addEventListener('resize', setHeaderHeight)
    return () => window.removeEventListener('resize', setHeaderHeight)
  }, [])

  return (
    <>
      <header ref={headerRef} className={`scope-header header ${scrolled ? 'scrolled' : ''}`}>
        <div className="header-container">
          <div className="header-logo">
            <Link to="/" className="logo-link" onClick={() => setIsMenuOpen(false)}>
              <img
                src="/logo_asset.png"
                alt="Multitech Business School"
                className="logo-image"
                loading="eager"
                decoding="async"
                fetchpriority="high"
              />
            </Link>
          </div>

          <button
            type="button"
            className={`hamburger ${isMenuOpen ? 'active' : ''}`}
            onClick={() => setIsMenuOpen(prev => !prev)}
            aria-label={isMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={isMenuOpen}
            aria-controls="mobile-nav-drawer"
          >
            <span />
            <span />
            <span />
          </button>

          <HeaderMenu
            isMenuOpen={isMenuOpen}
            onLinkClick={() => setIsMenuOpen(false)}
          />
        </div>
      </header>
    </>
  )
}
