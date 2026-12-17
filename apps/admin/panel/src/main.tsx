import { createAdminClient, createAuth, loadConfig } from '@coffee-db/data';
import { createRoot } from 'react-dom/client';
import { z } from 'zod';
import { App } from './app.tsx';
import './styles.css';

// Without this Zod probes `new Function`, which the CSP refuses (and reports).
z.config({ jitless: true });

const root = createRoot(document.getElementById('root') as HTMLElement);

async function start(): Promise<void> {
  const config = await loadConfig();
  const auth = await createAuth(config);
  const client = createAdminClient({ getToken: (force) => auth.getIdToken(force) });
  root.render(<App auth={auth} client={client} projectId={config.projectId} googleClientId={config.googleClientId} />);
}

start().catch(() => root.render('Could not load the panel. Reload the page.'));
