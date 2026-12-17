/** Firebase Auth for the webs: Google (popup) or email and password, kept per tab. */
import { initializeApp } from 'firebase/app';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  browserSessionPersistence,
  getAuth,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth';

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  /** Panel only: the OAuth client for reading users' emails; empty without one. */
  googleClientId?: string;
}

export interface SignedInUser {
  uid: string;
  email: string | null;
  /** Re-authentication needs the password (otherwise it is a Google popup). */
  usesPassword: boolean;
}

export interface AdminAuth {
  onUser(listener: (user: SignedInUser | null) => void): () => void;
  signInWithGoogle(): Promise<void>;
  signInWithPassword(email: string, password: string): Promise<void>;
  /** Refreshes `auth_time` for destructive actions. */
  reauthenticate(password?: string): Promise<void>;
  signOut(): Promise<void>;
  getIdToken(force?: boolean): Promise<string>;
}

function usesPassword(providers: readonly { providerId: string }[]): boolean {
  const ids = providers.map((provider) => provider.providerId);
  return !ids.includes('google.com') && ids.includes('password');
}

export async function createAuth(config: FirebaseWebConfig): Promise<AdminAuth> {
  const auth = getAuth(initializeApp(config));
  // Per tab: closing the tab signs out.
  await setPersistence(auth, browserSessionPersistence);
  const google = new GoogleAuthProvider();
  google.setCustomParameters({ prompt: 'select_account' });

  const current = () => {
    if (auth.currentUser === null) throw new Error('Not signed in');
    return auth.currentUser;
  };

  return {
    onUser: (listener) =>
      onAuthStateChanged(auth, (user) =>
        listener(user === null ? null : { uid: user.uid, email: user.email, usesPassword: usesPassword(user.providerData) }),
      ),
    signInWithGoogle: async () => {
      await signInWithPopup(auth, google);
    },
    signInWithPassword: async (email, password) => {
      await signInWithEmailAndPassword(auth, email, password);
    },
    reauthenticate: async (password) => {
      const user = current();
      if (usesPassword(user.providerData)) {
        await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email ?? '', password ?? ''));
      } else {
        await reauthenticateWithPopup(user, google);
      }
      await user.getIdToken(true);
    },
    signOut: () => signOut(auth),
    getIdToken: async (force) => current().getIdToken(force),
  };
}

/** The public Firebase web config the Worker serves next to the panel. */
export async function loadConfig(): Promise<FirebaseWebConfig> {
  const response = await fetch('/config.json');
  if (!response.ok) throw new Error(`config.json: ${response.status}`);
  return (await response.json()) as FirebaseWebConfig;
}
