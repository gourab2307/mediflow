import PublicLayout from '../components/public/PublicLayout.jsx'
import PublicHero from '../components/public/PublicHero.jsx'
import PublicStats from '../components/public/PublicStats.jsx'
import PublicDepartments from '../components/public/PublicDepartments.jsx'
import PublicDoctors from '../components/public/PublicDoctors.jsx'
import PublicFeatures from '../components/public/PublicFeatures.jsx'
import PublicJourney from '../components/public/PublicJourney.jsx'
import PublicAbout from '../components/public/PublicAbout.jsx'
import PublicDeveloper from '../components/public/PublicDeveloper.jsx'
import PublicContact from '../components/public/PublicContact.jsx'
import PublicBookingCTA from '../components/public/PublicBookingCTA.jsx'
import PublicFooter from '../components/public/PublicFooter.jsx'

function LandingPage() {
  return (
    <PublicLayout>
      <main>
        <PublicHero />
        <PublicStats />

        <PublicFeatures />
        <PublicJourney />

        <PublicDepartments />
        <PublicDoctors />
        <PublicAbout />
        <PublicDeveloper />
        <PublicContact />
        <PublicBookingCTA />
      </main>
      <PublicFooter />
    </PublicLayout>
  )
}

export default LandingPage

