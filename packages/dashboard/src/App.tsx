import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { JobList } from './pages/JobList';
import { JobDetail } from './pages/JobDetail';

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<JobList />} />
        <Route path="/jobs/:id" element={<JobDetail />} />
      </Routes>
    </BrowserRouter>
  );
}
