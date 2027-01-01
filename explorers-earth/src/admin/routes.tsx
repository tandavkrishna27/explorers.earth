import { BrowserRouter, Link, Route, Routes, useParams } from 'react-router-dom';
import { Access } from './Access';
import { Account } from './accounts/Account';
import { Directory } from './accounts/Directory';
import { User } from './accounts/User';
import { Audit } from './Audit';
import { Notice } from './Common';
import { Content } from './Content';
import { TodayPage, OperationsPage, AnalyticsPage } from './metrics';
import { SeedRunDetail, Seeding } from './Seeding';
import { SeedPilot } from './SeedPilot';
import { canSeed, canUseSeedPilot, seedPilotPath, useAdmin } from './session';
import { Inbox } from './support/Inbox';
import { Settings } from './Settings';
import { AdminShell } from './Shell';

function AccountRoute() {
  const { id } = useParams();
  return <Account key={id} />;
}

function Workspace() {
  const { session } = useAdmin();
  const enabled = (key: string) => session.capabilities.includes(key);
  const unavailable = <Notice title="Unavailable">This section is disabled in this workspace.</Notice>;
  return <AdminShell>
    <Routes>
      <Route path="/" element={<TodayPage />} />
      <Route path="/operations/*" element={enabled('operations') ? <OperationsPage /> : unavailable} />
      <Route path="/analytics/*" element={enabled('analytics') ? <AnalyticsPage /> : unavailable} />
      <Route path="/inbox/*" element={<Inbox />} />
      <Route path="/accounts" element={enabled('records') ? <Directory /> : unavailable} />
      <Route path="/users" element={enabled('records') ? <Directory /> : unavailable} />
      <Route path="/accounts/:id/*" element={enabled('records') ? <AccountRoute /> : unavailable} />
      <Route path="/users/:id/*" element={enabled('records') ? <User /> : unavailable} />
      <Route path="/content" element={enabled('records') ? <Content /> : unavailable} />
      <Route path="/audit/*" element={enabled('audit') ? <Audit /> : unavailable} />
      <Route path={seedPilotPath} element={canUseSeedPilot(session) ? <SeedPilot /> : unavailable} />
      <Route path="/seeding/runs/:clientId/:runId"
        element={canSeed(session) && enabled('audit') ? <SeedRunDetail /> : unavailable} />
      <Route path="/seeding/*" element={canSeed(session) ? <Seeding /> : unavailable} />
      <Route path="/settings/*" element={<Settings />} />
      <Route path="*" element={<Notice title="Page unavailable"><Link to="/">Return to Today</Link></Notice>} />
    </Routes>
  </AdminShell>;
}

export function AdminApp() {
  return <Access><BrowserRouter basename="/super-admin"><Workspace /></BrowserRouter></Access>;
}
