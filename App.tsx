import React, { lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import { Loader } from 'lucide-react';
import SchedulerPage from './pages/SchedulerPage';

// Most visitors only use the planner, so the other pages are downloaded when opened.
const AdminPage = lazy(() => import('./pages/AdminPage'));
const FriendSchedulerPage = lazy(() => import('./pages/FriendSchedulerPage'));

const App: React.FC = () => {
  return (
    <Router>
      <Suspense fallback={<div className="flex h-screen items-center justify-center"><Loader className="animate-spin" size={28} /></div>}>
        <Routes>
          <Route path="/" element={<SchedulerPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/friends" element={<FriendSchedulerPage />} />
        </Routes>
      </Suspense>
    </Router>
  );
};

export default App;
