import { APP_CHECK_JWKS_URL, createJwksSource } from '@coffee-db/auth';
import { createContentWorker } from './handler.ts';

export default createContentWorker({ appCheckKeys: createJwksSource(APP_CHECK_JWKS_URL) });
