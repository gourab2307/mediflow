
import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';

import ProtectedRoute from './components/ProtectedRoute.jsx';
import { ConciergeProvider } from './components/ai/ConciergeContext.jsx';

const LandingPage = lazy(() => import('./pages/LandingPage.jsx'));
const PublicDoctorsPage = lazy(() => import('./pages/PublicDoctorsPage.jsx'));
const PublicDepartmentsPage = lazy(() => import('./pages/PublicDepartmentsPage.jsx'));
const AuthPage = lazy(() => import('./pages/AuthPage.jsx'));
const AIConciergePage = lazy(() => import('./pages/AIConciergePage.jsx'));
const PatientDashboard = lazy(() => import('./pages/PatientDashboard.jsx'));
const DoctorDashboard = lazy(() => import('./pages/DoctorDashboard.jsx'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard.jsx'));

function App() {
  return (
    <BrowserRouter>
      <ConciergeProvider>
      <Suspense fallback={<div role="status" className="theme-colors flex min-h-screen items-center justify-center bg-mf-page px-4 text-sm text-mf-muted">Loading MediFlow…</div>}>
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
      </Suspense>
      </ConciergeProvider>
    </BrowserRouter>
  );
}

export default App;
