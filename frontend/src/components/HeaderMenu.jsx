import { createPortal } from 'react-dom'
import { NavLink, useLocation } from 'react-router-dom'
import { X, ChevronRight, ArrowRight, Phone, Mail } from 'lucide-react'

const PRIMARY_LINKS = [
  { to: '/', label: 'Home', end: true },
  { to: '/programmes', label: 'Programmes' },
  { to: '/about', label: 'About' },
  { to: '/articles', label: 'Articles' }
]

const DRAWER_EXTRA_LINKS = [
  { to: '/campuses', label: 'Campuses' },
  { to: '/contact', label: 'Contact' }
]

export default function HeaderMenu({ isMenuOpen, onLinkClick }) {
  const location = useLocation()
  const isPortalRoute = ['/portal/login', '/login', '/student/login', '/lecturer/login'].includes(location.pathname)

  const navCls = ({ isActive }) => `nav-link${isActive ? ' active' : ''}`
  const btnOutlineCls = ({ isActive }) => `nav-link button button-outline${isActive || isPortalRoute ? ' active' : ''}`

  const mobileDrawer = createPortal(
    <div
      className={`mbs-drawer-layer ${isMenuOpen ? 'is-open' : ''}`}
      aria-hidden={!isMenuOpen}
    >
      <div
        className="mbs-drawer-backdrop"
        onClick={onLinkClick}
        aria-hidden="true"
      />
      <aside
        id="mobile-nav-drawer"
        className="mbs-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Site navigation"
      >
        <div className="mbs-drawer-header">
          <img
            src="/logo_asset.png"
            alt="Multitech Business School"
            className="mbs-drawer-logo"
          />
          <button
            type="button"
            className="mbs-drawer-close"
            onClick={onLinkClick}
            aria-label="Close navigation menu"
            tabIndex={isMenuOpen ? 0 : -1}
          >
            <X size={20} strokeWidth={2.2} />
          </button>
        </div>

        <nav className="mbs-drawer-nav" aria-label="Mobile menu">
          {[...PRIMARY_LINKS, ...DRAWER_EXTRA_LINKS].map(item => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `mbs-drawer-link${isActive ? ' active' : ''}`}
              onClick={onLinkClick}
              tabIndex={isMenuOpen ? 0 : -1}
            >
              <span>{item.label}</span>
              <ChevronRight size={17} aria-hidden="true" className="mbs-drawer-chevron" />
            </NavLink>
          ))}
        </nav>

        <div className="mbs-drawer-footer">
          <div className="mbs-drawer-actions">
            <NavLink
              to="/apply"
              className="mbs-drawer-cta"
              onClick={onLinkClick}
              tabIndex={isMenuOpen ? 0 : -1}
            >
              <span>Apply Now</span>
              <ArrowRight size={17} aria-hidden="true" />
            </NavLink>
            <NavLink
              to="/portal/login"
              className={`mbs-drawer-secondary${isPortalRoute ? ' active' : ''}`}
              onClick={onLinkClick}
              tabIndex={isMenuOpen ? 0 : -1}
            >
              Portal Login
            </NavLink>
          </div>

          <div className="mbs-drawer-contact">
            <a href="tel:+256774461072" tabIndex={isMenuOpen ? 0 : -1}>
              <Phone size={14} aria-hidden="true" />
              <span>+256 774 461 072</span>
            </a>
            <a href="mailto:inquiries@multitech.ac.ug" tabIndex={isMenuOpen ? 0 : -1}>
              <Mail size={14} aria-hidden="true" />
              <span>inquiries@multitech.ac.ug</span>
            </a>
          </div>
        </div>
      </aside>
    </div>,
    document.body
  )

  return (
    <>
      {/* Desktop navigation */}
      <nav className="header-nav" aria-label="Main navigation">
        {PRIMARY_LINKS.map(item => (
          <NavLink key={item.to} to={item.to} end={item.end} className={navCls}>
            {item.label}
          </NavLink>
        ))}
        <NavLink to="/portal/login" className={btnOutlineCls}>
          Portal Login
        </NavLink>
        <NavLink to="/apply" className="nav-link button button-accent">
          Apply Now
        </NavLink>
      </nav>

      {/* Mobile slide-in navigation drawer */}
      {mobileDrawer}
    </>
  )
}
