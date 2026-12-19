import PublicHeader from './PublicHeader.jsx'
import { PublicOverviewProvider } from './PublicOverviewProvider.jsx'

export default function PublicLayout({ children }) {
  return <div className="theme-colors min-h-screen bg-mf-page text-mf-text"><PublicOverviewProvider><PublicHeader />{children}</PublicOverviewProvider></div>
}
