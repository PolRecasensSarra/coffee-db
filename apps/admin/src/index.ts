import { accessJwksUrl, createJwksSource, type KeySource } from '@coffee-db/auth';
import { createAdminWorker } from './handler.ts';

// One key source per team domain, kept for the isolate's lifetime.
const sources = new Map<string, KeySource>();

export default createAdminWorker({
  accessKeys(teamDomain) {
    let source = sources.get(teamDomain);
    if (source === undefined) {
      source = createJwksSource(accessJwksUrl(teamDomain));
      sources.set(teamDomain, source);
    }
    return source;
  },
});
