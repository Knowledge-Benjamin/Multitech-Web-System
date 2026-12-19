import { useState } from 'react'
import { Link } from 'react-router-dom'
import axios from 'axios'
import { ArrowRight } from 'lucide-react'
import './Footer.css'

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api'

const SOCIAL_LINKS = [
  {
    name: 'TikTok',
    href: 'https://www.tiktok.com/@multitechbusinessschool',
    icon: (
      <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true">
        <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1-.1z" />
      </svg>
    )
  },
  {
    name: 'YouTube',
    href: 'https://www.youtube.com/@MULTITECHBUSINESSSCHOOL',
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
        <path d="M23.5 6.19a3.02 3.02 0 0 0-2.12-2.14C19.5 3.55 12 3.55 12 3.55s-7.5 0-9.38.5A3.02 3.02 0 0 0 .5 6.19C0 8.07 0 12 0 12s0 3.93.5 5.81a3.02 3.02 0 0 0 2.12 2.14c1.88.5 9.38.5 9.38.5s7.5 0 9.38-.5a3.02 3.02 0 0 0 2.12-2.14C24 15.93 24 12 24 12s0-3.93-.5-5.81zM9.55 15.57V8.43L15.82 12l-6.27 3.57z" />
      </svg>
    )
  },
  {
    name: 'Facebook',
    href: 'https://www.facebook.com/share/1685CWr8rk/',
    icon: (
      <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true">
        <path d="M24 12.07C24 5.4 18.63 0 12 0S0 5.4 0 12.07c0 6.02 4.39 11.02 10.13 11.93v-8.44H7.08v-3.49h3.05V9.41c0-3.02 1.79-4.69 4.53-4.69 1.31 0 2.68.24 2.68.24v2.97h-1.51c-1.49 0-1.95.93-1.95 1.88v2.26h3.33l-.53 3.49h-2.8V24C19.61 23.09 24 18.09 24 12.07z" />
      </svg>
    )
  },
  {
    name: 'X',
    href: 'https://x.com/MULTITECHBS',
    icon: (
      <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
      </svg>
    )
  }
]

export default function Footer() {
  const currentYear = new Date().getFullYear()

  const [newsletterEmail, setNewsletterEmail] = useState('')
  const [newsletterStatus, setNewsletterStatus] = useState({ loading: false, success: null, message: '' })

  const handleSubscribe = async (e) => {
    e.preventDefault()
    const trimmed = newsletterEmail.trim()
    if (!trimmed) return

    setNewsletterStatus({ loading: true, success: null, message: '' })
    try {
      const res = await axios.post(`${API_BASE_URL}/emails/mailing-list/subscribe`, {
        email: trimmed,
        source: 'footer',
        listName: 'Multitech Insider'
      })
      setNewsletterStatus({
        loading: false,
        success: true,
        message: res.data.message || 'Subscribed to Multitech Insider.'
      })
      setNewsletterEmail('')
      setTimeout(() => {
        setNewsletterStatus({ loading: false, success: null, message: '' })
      }, 5000)
    } catch (err) {
      setNewsletterStatus({
        loading: false,
        success: false,
        message: err.response?.data?.message || 'Could not subscribe. Try again.'
      })
    }
  }

  return (
    <footer className="scope-footer footer">
      <div className="footer-inner">
        <div className="footer-grid">
          {/* Brand Column */}
          <div className="footer-brand">
            <Link to="/" className="footer-logo-badge" aria-label="Multitech Business School Home">
              <img src="/logo_asset.png" alt="Multitech Business School" />
            </Link>
            <p className="footer-tagline">
              Practical business, technology, and professional education in Uganda.
            </p>
            <div className="social-links" aria-label="Social media">
              {SOCIAL_LINKS.map(item => (
                <a
                  key={item.name}
                  href={item.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={item.name}
                  title={item.name}
                >
                  {item.icon}
                </a>
              ))}
            </div>
          </div>

          {/* Explore Links */}
          <div className="footer-col footer-col-explore">
            <h4>Explore</h4>
            <ul className="footer-links">
              <li><Link to="/programmes">Programmes</Link></li>
              <li><Link to="/campuses">Campuses</Link></li>
              <li><Link to="/about">About Us</Link></li>
              <li><Link to="/articles">Articles</Link></li>
              <li><Link to="/apply">Apply Now</Link></li>
            </ul>
          </div>

          {/* Contact Info */}
          <div className="footer-col footer-col-contact">
            <h4>Contact</h4>
            <address className="footer-address">
              <span>Kampala Campus</span>
              <span>Plot 345 Bukesa, off Sir Apollo Kaggwa Rd</span>
              <span>P.O Box 3211, Kampala</span>
            </address>
            <div className="footer-contact-items">
              <a href="tel:+256774461072">+256 774 461 072</a>
              <a href="tel:+256756779900">+256 756 779 900</a>
              <a href="mailto:inquiries@multitech.ac.ug">inquiries@multitech.ac.ug</a>
            </div>
            <Link to="/contact" className="footer-message-link">
              <span>Send a message</span>
              <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </div>

          {/* Newsletter */}
          <div className="footer-col footer-col-newsletter">
            <h4>Multitech Insider</h4>
            <p className="footer-newsletter-desc">
              Intake updates and campus news, straight to your inbox.
            </p>
            <form onSubmit={handleSubscribe} className="footer-newsletter-form">
              <div className="footer-input-group">
                <label htmlFor="footer-newsletter-email" className="sr-only">Email address</label>
                <input
                  id="footer-newsletter-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="Enter your email"
                  value={newsletterEmail}
                  onChange={(e) => setNewsletterEmail(e.target.value)}
                  required
                />
                <button type="submit" disabled={newsletterStatus.loading}>
                  {newsletterStatus.loading ? '...' : 'Join'}
                </button>
              </div>
              {newsletterStatus.message && (
                <div
                  role="status"
                  aria-live="polite"
                  className={`footer-newsletter-msg ${newsletterStatus.success ? 'success' : 'error'}`}
                >
                  {newsletterStatus.message}
                </div>
              )}
            </form>
          </div>
        </div>

        <div className="footer-bottom">
          <p>&copy; {currentYear} Multitech Business School. All Rights Reserved.</p>
          <div className="footer-bottom-links">
            <Link to="/portal/login">Portal Login</Link>
            <span aria-hidden="true">·</span>
            <Link to="/contact">Contact</Link>
          </div>
        </div>
      </div>
    </footer>
  )
}
