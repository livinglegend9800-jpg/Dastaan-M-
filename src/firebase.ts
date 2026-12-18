import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
  type Auth,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import type { UserPreferences, WatchHistoryItem, WatchlistItem } from './types';

interface FirebaseAppletConfig {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
  firestoreDatabaseId?: string;
}

const configModules = import.meta.glob('../firebase-applet-config.json', {
  eager: true,
}) as Record<string, { default?: FirebaseAppletConfig } & FirebaseAppletConfig>;

const rawConfigModule = Object.values(configModules)[0];
const firebaseConfig: FirebaseAppletConfig | null = rawConfigModule
  ? (rawConfigModule.default ?? rawConfigModule)
  : null;

export const isFirebaseConfigured = Boolean(
  firebaseConfig?.apiKey && firebaseConfig?.projectId
);

let app: FirebaseApp | null = null;
export let db: Firestore | null = null;
export let auth: Auth | null = null;

if (isFirebaseConfigured && firebaseConfig) {
  app = initializeApp(firebaseConfig);
  db = firebaseConfig.firestoreDatabaseId
    ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
    : getFirestore(app);
  auth = getAuth(app);
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  if (!db) return false;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
    return false;
  }
}

export async function signInWithGoogleFirebase() {
  if (!auth) {
    throw new Error(
      'Firebase Authentication is not configured yet. Connect a Firebase project in AI Studio or sign in with Email & Password.'
    );
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(auth, provider);
}

export async function signOutFirebase() {
  if (!auth) return;
  return firebaseSignOut(auth);
}

export async function getFreshFirebaseIdToken(forceRefresh = false): Promise<string | null> {
  if (!auth?.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export async function syncFirebaseUserProfile(
  uid: string,
  displayName: string,
  email: string,
  emailVerified: boolean,
  preferences: UserPreferences
) {
  if (!db) return;
  const userPath = `users/${uid}`;
  try {
    await setDoc(
      doc(db, 'users', uid),
      {
        uid,
        displayName: displayName.slice(0, 80) || 'Member',
        language: preferences.language,
        preferredQuality: preferences.preferredQuality,
        preferredAudio: preferences.preferredAudio,
        preferredSubtitle: preferences.preferredSubtitle,
        autoPlayNext: preferences.autoPlayNext,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  const privateRef = doc(db, 'users', uid, 'private', 'info');
  const privatePath = `users/${uid}/private/info`;
  try {
    const existingPrivate = await getDoc(privateRef);
    if (!existingPrivate.exists()) {
      await setDoc(privateRef, {
        uid,
        email,
        emailVerified,
        notifyNewEpisodes: preferences.notifyNewEpisodes,
        notifyNewReleases: preferences.notifyNewReleases,
        notifyPromos: preferences.notifyPromos,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(privateRef, {
        notifyNewEpisodes: preferences.notifyNewEpisodes,
        notifyNewReleases: preferences.notifyNewReleases,
        notifyPromos: preferences.notifyPromos,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, privatePath);
  }
}

export async function fetchFirebaseWatchlist(uid: string): Promise<WatchlistItem[]> {
  if (!db) return [];
  const path = `users/${uid}/watchlist`;
  try {
    const q = query(collection(db, 'users', uid, 'watchlist'), where('userId', '==', uid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: data.id,
        contentId: data.contentId,
        episodeId: data.episodeId,
        contentType: data.contentType,
        addedAt: data.addedAt?.toDate?.()?.toISOString() || new Date().toISOString(),
      } as WatchlistItem;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function syncOwnerAdminRecord(uid: string, email: string) {
  if (!db || !email) return;
  if (email.trim().toLowerCase() !== 'livinglegend9800@gmail.com') return;
  const adminRef = doc(db, 'admins', uid);
  try {
    const snap = await getDoc(adminRef);
    if (!snap.exists()) {
      await setDoc(adminRef, {
        uid,
        email: email.trim().toLowerCase(),
        role: 'super_admin',
        createdAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-blocking if security rules or offline state prevent write
  }
}

export async function upsertFirebaseWatchlistItem(uid: string, item: WatchlistItem) {
  if (!db) return;
  const path = `users/${uid}/watchlist/${item.id}`;
  const ref = doc(db, 'users', uid, 'watchlist', item.id);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) return;
    await setDoc(ref, {
      id: item.id,
      userId: uid,
      contentId: item.contentId,
      ...(item.episodeId ? { episodeId: item.episodeId } : {}),
      contentType: item.contentType,
      addedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function removeFirebaseWatchlistItem(uid: string, itemId: string) {
  if (!db) return;
  const path = `users/${uid}/watchlist/${itemId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'watchlist', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchFirebaseHistory(uid: string): Promise<WatchHistoryItem[]> {
  if (!db) return [];
  const path = `users/${uid}/history`;
  try {
    const q = query(collection(db, 'users', uid, 'history'), where('userId', '==', uid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: data.id,
        contentId: data.contentId,
        episodeId: data.episodeId,
        progressSeconds: Number(data.progressSeconds || 0),
        durationSeconds: Number(data.durationSeconds || 0),
        completed: Boolean(data.completed),
        updatedAt: data.updatedAt?.toDate?.()?.toISOString() || new Date().toISOString(),
      } as WatchHistoryItem;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function upsertFirebaseHistoryItem(uid: string, item: WatchHistoryItem) {
  if (!db) return;
  const path = `users/${uid}/history/${item.id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'history', item.id), {
      id: item.id,
      userId: uid,
      contentId: item.contentId,
      ...(item.episodeId ? { episodeId: item.episodeId } : {}),
      progressSeconds: item.progressSeconds,
      durationSeconds: item.durationSeconds,
      completed: item.completed,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function removeFirebaseHistoryItem(uid: string, historyId: string) {
  if (!db) return;
  const path = `users/${uid}/history/${historyId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'history', historyId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
