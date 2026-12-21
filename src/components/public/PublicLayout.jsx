import { useLocation } from 'react-router-dom'
import FloatingConcierge from '../ai/FloatingConcierge.jsx'
import PublicHeader from './PublicHeader.jsx'
import { PublicOverviewProvider } from './PublicOverviewProvider.jsx'

export default function PublicLayout({ children }) {
  const location = useLocation()
  return <div className="theme-colors min-h-screen bg-mf-page text-mf-text"><PublicOverviewProvider><PublicHeader />{children}{location.pathname !== '/ai-concierge' && <FloatingConcierge />}</PublicOverviewProvider></div>
}
