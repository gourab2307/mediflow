
import { BrowserRouter, Routes, Route } from 'react-router-dom';

import LandingPage from './pages/LandingPage.jsx';
import PublicDoctorsPage from './pages/PublicDoctorsPage.jsx';
import PublicDepartmentsPage from './pages/PublicDepartmentsPage.jsx';
import AuthPage from './pages/AuthPage.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import AdminDashboard from './pages/AdminDashboard.jsx';
import DoctorDashboard from './pages/DoctorDashboard.jsx';
import PatientDashboard from './pages/PatientDashboard.jsx';
import AIConciergePage from './pages/AIConciergePage.jsx';
import { ConciergeProvider } from './components/ai/ConciergeContext.jsx';

function App() {
  return (
    <BrowserRouter>
      <ConciergeProvider>
      <Routes>
        {/* Public routes */}
        <Route path="/" element={<LandingPage />} />
        <Route path="/doctors" element={<PublicDoctorsPage />} />
        <Route path="/departments" element={<PublicDepartmentsPage />} />
        <Route path="/auth" element={<AuthPage />} />
        <Route path="/ai-concierge" element={<AIConciergePage />} />

        {/* Patient routes */}
        <Route element={<ProtectedRoute allowedRoles={['patient']} />}>
          <Route
            path="/patient/dashboard"
            element={<PatientDashboard />}
          />
        </Route>

        {/* Doctor routes */}
        <Route element={<ProtectedRoute allowedRoles={['doctor']} />}>
          <Route
            path="/doctor/dashboard"
            element={<DoctorDashboard />}
          />
        </Route>

        {/* Admin routes */}
        <Route element={<ProtectedRoute allowedRoles={['admin']} />}>
          <Route
            path="/admin/dashboard"
            element={<AdminDashboard />}
          />
        </Route>
      </Routes>
      </ConciergeProvider>
    </BrowserRouter>
  );
}

export default App;
