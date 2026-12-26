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
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import type {
  Episode,
  LiveChannel,
  MediaContent,
  UpcomingPromo,
  UserPreferences,
  WatchHistoryItem,
  WatchlistItem,
} from './types';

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

export function toUsernameSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_.\-]/g, '')
    .slice(0, 40);
}

export function isValidCustomUsername(raw: string): { ok: boolean; error?: string; cleaned: string } {
  const cleaned = raw.trim();
  if (!cleaned) {
    return { ok: false, error: 'Please enter a username.', cleaned };
  }
  if (cleaned.length > 10) {
    return { ok: false, error: 'Username must be 10 characters or fewer.', cleaned };
  }
  if (cleaned.includes('@')) {
    return { ok: false, error: 'Please choose a nickname, not an email address.', cleaned };
  }
  if (!/^[A-Za-z0-9._\- ]+$/.test(cleaned)) {
    return {
      ok: false,
      error: 'Use only letters, numbers, spaces, dots, hyphens, or underscores.',
      cleaned,
    };
  }
  return { ok: true, cleaned };
}

const USERNAME_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

export async function fetchFirebaseUserProfile(uid: string): Promise<{
  displayName?: string;
  customUsernameSet?: boolean;
  lastUsernameChangedAt?: string;
} | null> {
  if (!db) return null;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    const rawLast = data.lastUsernameChangedAt;
    const lastIso =
      typeof rawLast?.toDate === 'function'
        ? rawLast.toDate().toISOString()
        : typeof rawLast === 'string'
          ? rawLast
          : undefined;
    const dn = typeof data.displayName === 'string' ? data.displayName.trim() : '';
    const hasValidExistingName = Boolean(
      dn && !dn.includes('@') && dn.length >= 1 && dn.length <= 10 && dn !== 'Member'
    );
    const completed = Boolean(
      data.customUsernameSet === true || (hasValidExistingName && Boolean(lastIso))
    );
    return {
      displayName: typeof data.displayName === 'string' ? data.displayName : undefined,
      customUsernameSet: completed,
      lastUsernameChangedAt: lastIso,
    };
  } catch {
    return null;
  }
}

export async function reserveAndSyncUsernameInFirestore(
  uid: string,
  username: string,
  previousDisplayName?: string,
  preferences?: UserPreferences
): Promise<{
  ok: boolean;
  error?: string;
  nextUsernameChangeAt?: string;
  lastUsernameChangedAt?: string;
}> {
  if (!db) return { ok: true };
  const check = isValidCustomUsername(username);
  if (!check.ok) return { ok: false, error: check.error };
  const newSlug = toUsernameSlug(check.cleaned);
  if (!newSlug) return { ok: false, error: 'Invalid username characters.' };
  const oldSlug = previousDisplayName ? toUsernameSlug(previousDisplayName) : '';
  const firestore = db;

  try {
    let cooldownNextIso: string | undefined;
    await runTransaction(firestore, async (tx) => {
      const userRef = doc(firestore, 'users', uid);
      const userSnap = await tx.get(userRef);
      const userData = userSnap.exists() ? userSnap.data() : null;
      const existingName =
        typeof userData?.displayName === 'string' ? userData.displayName.trim() : '';
      const rawLast = userData?.lastUsernameChangedAt;
      const lastMs =
        typeof rawLast?.toDate === 'function'
          ? rawLast.toDate().getTime()
          : typeof rawLast === 'string'
            ? Date.parse(rawLast)
            : NaN;
      const existingCompleted = Boolean(
        userData?.customUsernameSet === true ||
          (existingName &&
            !existingName.includes('@') &&
            existingName.length <= 10 &&
            existingName !== 'Member' &&
            Number.isFinite(lastMs))
      );
      const isNameUnchanged = existingName === check.cleaned;
      const isChangingExisting = existingCompleted && !isNameUnchanged;

      // 7-day cooldown applies strictly to OPTIONAL changes AFTER initial setup is completed.
      if (isChangingExisting) {
        if (Number.isFinite(lastMs) && Date.now() < lastMs + USERNAME_COOLDOWN_MS) {
          cooldownNextIso = new Date(lastMs + USERNAME_COOLDOWN_MS).toISOString();
          throw new Error(`USERNAME_COOLDOWN:${cooldownNextIso}`);
        }
      }

      const targetRef = doc(firestore, 'usernames', newSlug);
      const targetSnap = await tx.get(targetRef);
      if (targetSnap.exists() && targetSnap.data()?.uid !== uid) {
        throw new Error('USERNAME_TAKEN');
      }
      if (oldSlug && oldSlug !== newSlug) {
        const oldRef = doc(firestore, 'usernames', oldSlug);
        const oldSnap = await tx.get(oldRef);
        if (oldSnap.exists() && oldSnap.data()?.uid === uid) {
          tx.delete(oldRef);
        }
      }
      tx.set(targetRef, {
        slug: newSlug,
        uid,
        displayName: check.cleaned,
        updatedAt: serverTimestamp(),
      });
      // Match firestore.rules canUpdateUserDisplayName(): when displayName is unchanged, preserve existing lastUsernameChangedAt
      const preserveExistingTimestamp =
        userSnap.exists() && isNameUnchanged && userData?.lastUsernameChangedAt !== undefined;
      if (userSnap.exists()) {
        tx.update(userRef, {
          displayName: check.cleaned,
          customUsernameSet: true,
          lastUsernameChangedAt: preserveExistingTimestamp
            ? userData.lastUsernameChangedAt
            : serverTimestamp(),
          ...(preferences
            ? {
                language: preferences.language,
                preferredQuality: preferences.preferredQuality,
                preferredAudio: preferences.preferredAudio,
                preferredSubtitle: preferences.preferredSubtitle,
                autoPlayNext: preferences.autoPlayNext,
              }
            : {}),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(userRef, {
          uid,
          displayName: check.cleaned,
          customUsernameSet: true,
          lastUsernameChangedAt: serverTimestamp(),
          language: preferences?.language || 'en',
          preferredQuality: preferences?.preferredQuality || 'auto',
          preferredAudio: preferences?.preferredAudio || 'Urdu',
          preferredSubtitle: preferences?.preferredSubtitle || 'English',
          autoPlayNext: preferences?.autoPlayNext ?? true,
          updatedAt: serverTimestamp(),
        });
      }
    });
    void cooldownNextIso;
    return { ok: true, lastUsernameChangedAt: new Date().toISOString() };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('USERNAME_COOLDOWN:')) {
      const nextIso =
        error.message.slice('USERNAME_COOLDOWN:'.length) ||
        new Date(Date.now() + USERNAME_COOLDOWN_MS).toISOString();
      const nextLabel = new Date(nextIso).toLocaleString();
      return {
        ok: false,
        error: `You can change your username once every 7 days. Next eligible change: ${nextLabel}.`,
        nextUsernameChangeAt: nextIso,
      };
    }
    if (error instanceof Error && error.message === 'USERNAME_TAKEN') {
      return { ok: false, error: 'That username is already taken. Try another one.' };
    }
    // Check permission error due to server-side cooldown rule
    if (error && typeof error === 'object' && 'code' in error && error.code === 'permission-denied') {
      return {
        ok: false,
        error: 'Username change blocked: you can only change your username once every 7 days.',
      };
    }
    return { ok: false, error: 'Unable to save username to cloud right now. Please try again.' };
  }
}

export async function syncFirebaseUserProfile(
  uid: string,
  displayName: string,
  email: string,
  emailVerified: boolean,
  preferences: UserPreferences,
  customUsernameSet?: boolean
) {
  if (!db) return;
  const userPath = `users/${uid}`;
  try {
    const userRef = doc(db, 'users', uid);
    const existingSnap = await getDoc(userRef).catch(() => null);
    const existingData = existingSnap?.exists() ? existingSnap.data() : null;
    const preserveCustom = Boolean(existingData?.customUsernameSet === true);
    const finalName = preserveCustom
      ? String(existingData?.displayName || displayName).slice(0, 80)
      : (displayName.slice(0, 80) || 'Member');
    const finalCustomFlag = preserveCustom ? true : Boolean(customUsernameSet);

    await setDoc(
      userRef,
      {
        uid,
        displayName: finalName,
        customUsernameSet: finalCustomFlag,
        ...(existingData?.lastUsernameChangedAt
          ? { lastUsernameChangedAt: existingData.lastUsernameChangedAt }
          : {}),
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

export async function fetchAllUsersForOwnerFromFirestore(): Promise<
  {
    uid: string;
    displayName: string;
    email: string;
    emailVerified: boolean;
    isOwner: boolean;
    authProvider: 'custom' | 'firebase_google';
    watchlistCount: number;
    historyCount: number;
    createdAt: string;
  }[]
> {
  if (!db || !auth?.currentUser) return [];
  const firestore = db;
  try {
    const snap = await getDocs(query(collection(firestore, 'users'), limit(500)));
    const rows = await Promise.all(
      snap.docs.map(async (d) => {
        const data = d.data();
        const uid = String(data.uid || d.id);
        let email = '';
        let emailVerified = true;
        let createdAt =
          data.updatedAt?.toDate?.()?.toISOString?.() || new Date().toISOString();
        try {
          const pSnap = await getDoc(doc(firestore, 'users', uid, 'private', 'info'));
          if (pSnap.exists()) {
            const p = pSnap.data();
            email = typeof p.email === 'string' ? p.email : '';
            emailVerified = Boolean(p.emailVerified);
            if (p.createdAt?.toDate) {
              createdAt = p.createdAt.toDate().toISOString();
            }
          }
        } catch {
          // Non-fatal if private doc doesn't exist
        }
        return {
          uid,
          displayName: typeof data.displayName === 'string' ? data.displayName : 'Member',
          email,
          emailVerified,
          isOwner: email.trim().toLowerCase() === 'livinglegend9800@gmail.com',
          authProvider: 'firebase_google' as const,
          watchlistCount: 0,
          historyCount: 0,
          createdAt,
        };
      })
    );
    return rows;
  } catch {
    return [];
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

// --- Live Cross-Environment Content Publishing Overlay (Preview <-> Production) ---
const VALID_DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
function sanitizeDocId(id: string): string | null {
  return VALID_DOC_ID_RE.test(id) ? id : null;
}

interface DeletedIdsBucket {
  content: string[];
  episodes: string[];
  promos: string[];
  channels: string[];
}

function parseDeletedBucket(raw?: string): DeletedIdsBucket {
  try {
    const parsed = raw ? (JSON.parse(raw) as Partial<DeletedIdsBucket>) : {};
    return {
      content: Array.isArray(parsed.content) ? parsed.content.slice(-100) : [],
      episodes: Array.isArray(parsed.episodes) ? parsed.episodes.slice(-100) : [],
      promos: Array.isArray(parsed.promos) ? parsed.promos.slice(-100) : [],
      channels: Array.isArray(parsed.channels) ? parsed.channels.slice(-100) : [],
    };
  } catch {
    return { content: [], episodes: [], promos: [], channels: [] };
  }
}

export async function bumpFirestoreCatalogLiveMeta(
  reason: string,
  options?: {
    bannerDramaIds?: string[];
    deleteId?: { bucket: keyof DeletedIdsBucket; id: string };
    unDeleteId?: { bucket: keyof DeletedIdsBucket; id: string };
  }
): Promise<boolean> {
  if (!db || !auth?.currentUser) return false;
  try {
    const ref = doc(db, 'catalog_meta', 'live');
    const snap = await getDoc(ref).catch(() => null);
    const existing = snap?.exists() ? snap.data() : null;
    const prevVersion = typeof existing?.version === 'number' ? existing.version : 0;
    const deleted = parseDeletedBucket(
      typeof existing?.deletedIdsJson === 'string' ? existing.deletedIdsJson : undefined
    );
    if (options?.deleteId) {
      const list = deleted[options.deleteId.bucket].filter((x) => x !== options.deleteId!.id);
      list.push(options.deleteId.id);
      deleted[options.deleteId.bucket] = list.slice(-100);
    }
    if (options?.unDeleteId) {
      deleted[options.unDeleteId.bucket] = deleted[options.unDeleteId.bucket].filter(
        (x) => x !== options.unDeleteId!.id
      );
    }
    const nextBanners = options?.bannerDramaIds
      ? options.bannerDramaIds.filter((id) => Boolean(sanitizeDocId(id))).slice(0, 30)
      : Array.isArray(existing?.bannerDramaIds)
        ? existing.bannerDramaIds.slice(0, 30)
        : undefined;

    await setDoc(ref, {
      id: 'live',
      version: Math.max(prevVersion + 1, Math.floor(Date.now() / 1000)),
      reason: reason.slice(0, 120),
      ...(nextBanners ? { bannerDramaIds: nextBanners } : {}),
      deletedIdsJson: JSON.stringify(deleted).slice(0, 32768),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function publishContentToFirestore(item: MediaContent): Promise<boolean> {
  if (!db || !auth?.currentUser) return false;
  const id = sanitizeDocId(item.id);
  if (!id) return false;
  try {
    let serialized = JSON.stringify(item);
    if (serialized.length > 58000) {
      const compacted: MediaContent = {
        ...item,
        description: (item.description || '').slice(0, 3000),
        cast: (item.cast || []).slice(0, 20).map((m) => ({
          name: (m.name || '').slice(0, 60),
          role: m.role ? m.role.slice(0, 60) : undefined,
          imageUrl: m.imageUrl && m.imageUrl.length <= 500 ? m.imageUrl : undefined,
        })),
      };
      serialized = JSON.stringify(compacted);
    }
    const payloadJson = serialized.length <= 60000 ? serialized : undefined;
    const safeGenres = Array.isArray(item.genres)
      ? item.genres.filter((g): g is string => typeof g === 'string').map((g) => g.slice(0, 40)).slice(0, 15)
      : [];
    await setDoc(doc(db, 'content', id), {
      id,
      type: item.type,
      title: (item.title || 'Untitled').slice(0, 200),
      titleConfirmed: Boolean(item.titleConfirmed),
      description: (item.description || '').slice(0, 3000),
      channelOrStudio: (item.channelOrStudio || '').slice(0, 120),
      posterUrl: (item.posterUrl || '').slice(0, 1000),
      backdropUrl: (item.backdropUrl || '').slice(0, 1000),
      releaseStatus: item.releaseStatus,
      statusLockedByAdmin: Boolean(item.statusLockedByAdmin),
      ...(item.releaseDate ? { releaseDate: item.releaseDate.slice(0, 40) } : {}),
      releaseDateConfirmed: Boolean(item.releaseDateConfirmed),
      ...(item.broadcastSchedule ? { broadcastSchedule: item.broadcastSchedule.slice(0, 120) } : {}),
      verificationStatus: item.verificationStatus === 'rejected' ? 'rejected' : 'approved',
      isPublished: Boolean(item.isPublished),
      sourceReference: (item.sourceReference || 'owner_panel').slice(0, 1000),
      genres: safeGenres,
      ...(payloadJson ? { payloadJson } : {}),
      updatedAt: serverTimestamp(),
    });
    await bumpFirestoreCatalogLiveMeta('content_published', {
      unDeleteId: { bucket: 'content', id },
    });
    return true;
  } catch {
    return false;
  }
}

export async function deleteContentFromFirestore(contentId: string): Promise<boolean> {
  if (!db || !auth?.currentUser) return false;
  const id = sanitizeDocId(contentId);
  if (!id) return false;
  try {
    await deleteDoc(doc(db, 'content', id)).catch(() => {});
    await bumpFirestoreCatalogLiveMeta('content_deleted', {
      deleteId: { bucket: 'content', id },
    });
    return true;
  } catch {
    return false;
  }
}

export async function publishEpisodeToFirestore(ep: Episode): Promise<boolean> {
  if (!db || !auth?.currentUser) return false;
  const id = sanitizeDocId(ep.id);
  const contentId = sanitizeDocId(ep.contentId);
  if (!id || !contentId) return false;
  try {
    const serialized = JSON.stringify(ep);
    const payloadJson = serialized.length <= 20000 ? serialized : undefined;
    await setDoc(doc(db, 'live_episodes', id), {
      id,
      contentId,
      seasonNumber: Math.min(100, Math.max(1, Number(ep.seasonNumber || 1))),
      episodeNumber: Math.min(2000, Math.max(1, Number(ep.episodeNumber || 1))),
      title: (ep.title || 'Episode').slice(0, 200),
      verificationStatus: ep.verificationStatus === 'rejected' ? 'rejected' : 'approved',
      isPublished: Boolean(ep.isPublished),
      sourceReference: (ep.sourceReference || 'owner_panel').slice(0, 1000),
      ...(payloadJson ? { payloadJson } : {}),
      updatedAt: serverTimestamp(),
    });
    await bumpFirestoreCatalogLiveMeta('episode_published', {
      unDeleteId: { bucket: 'episodes', id },
    });
    return true;
  } catch {
    return false;
  }
}

export async function deleteEpisodeFromFirestore(episodeId: string): Promise<boolean> {
  if (!db || !auth?.currentUser) return false;
  const id = sanitizeDocId(episodeId);
  if (!id) return false;
  try {
    await deleteDoc(doc(db, 'live_episodes', id)).catch(() => {});
    await bumpFirestoreCatalogLiveMeta('episode_deleted', {
      deleteId: { bucket: 'episodes', id },
    });
    return true;
  } catch {
    return false;
  }
}

export async function publishPromoToFirestore(promo: UpcomingPromo): Promise<boolean> {
  if (!db || !auth?.currentUser) return false;
  const id = sanitizeDocId(promo.id);
  if (!id) return false;
  try {
    const serialized = JSON.stringify(promo);
    const payloadJson = serialized.length <= 20000 ? serialized : undefined;
    await setDoc(doc(db, 'promos', id), {
      id,
      contentId: (promo.contentId || '').slice(0, 128),
      title: (promo.title || 'Promo').slice(0, 200),
      dramaTitle: (promo.dramaTitle || promo.title || '').slice(0, 200),
      verificationStatus: promo.verificationStatus === 'rejected' ? 'rejected' : 'approved',
      isPublished: Boolean(promo.isPublished),
      sourceReference: (promo.sourceReference || 'owner_panel').slice(0, 1000),
      ...(payloadJson ? { payloadJson } : {}),
      updatedAt: serverTimestamp(),
    });
    await bumpFirestoreCatalogLiveMeta('promo_published', {
      unDeleteId: { bucket: 'promos', id },
    });
    return true;
  } catch {
    return false;
  }
}

export async function deletePromoFromFirestore(promoId: string): Promise<boolean> {
  if (!db || !auth?.currentUser) return false;
  const id = sanitizeDocId(promoId);
  if (!id) return false;
  try {
    await deleteDoc(doc(db, 'promos', id)).catch(() => {});
    await bumpFirestoreCatalogLiveMeta('promo_deleted', {
      deleteId: { bucket: 'promos', id },
    });
    return true;
  } catch {
    return false;
  }
}

export async function publishChannelToFirestore(channel: LiveChannel): Promise<boolean> {
  if (!db || !auth?.currentUser) return false;
  const id = sanitizeDocId(channel.id);
  if (!id) return false;
  try {
    const serialized = JSON.stringify(channel);
    const payloadJson = serialized.length <= 20000 ? serialized : undefined;
    await setDoc(doc(db, 'channels', id), {
      id,
      name: (channel.name || 'Channel').slice(0, 120),
      logoUrl: (channel.logoUrl || '').slice(0, 1000),
      streamUrl: (channel.streamSource?.url || '').slice(0, 1000),
      isLive: Boolean(channel.isLive),
      verificationStatus: channel.verificationStatus === 'rejected' ? 'rejected' : 'approved',
      isPublished: Boolean(channel.isPublished),
      sourceReference: (channel.sourceReference || 'owner_panel').slice(0, 1000),
      ...(payloadJson ? { payloadJson } : {}),
      updatedAt: serverTimestamp(),
    });
    await bumpFirestoreCatalogLiveMeta('channel_published', {
      unDeleteId: { bucket: 'channels', id },
    });
    return true;
  } catch {
    return false;
  }
}

export async function deleteChannelFromFirestore(channelId: string): Promise<boolean> {
  if (!db || !auth?.currentUser) return false;
  const id = sanitizeDocId(channelId);
  if (!id) return false;
  try {
    await deleteDoc(doc(db, 'channels', id)).catch(() => {});
    await bumpFirestoreCatalogLiveMeta('channel_deleted', {
      deleteId: { bucket: 'channels', id },
    });
    return true;
  } catch {
    return false;
  }
}

export interface FirestoreCatalogOverlay {
  unchanged?: boolean;
  content: MediaContent[];
  episodes: Episode[];
  promos: UpcomingPromo[];
  channels: LiveChannel[];
  bannerDramaIds?: string[];
  deleted: DeletedIdsBucket;
  version: number;
}

let lastOverlayFetchAt = 0;
let lastOverlayKnownVersion = -1;
const OVERLAY_COOLDOWN_MS = 60_000;

export async function fetchPublishedCatalogOverlayFromFirestore(
  knownVersion = 0
): Promise<FirestoreCatalogOverlay | null> {
  if (!db) return null;
  const now = Date.now();
  // Avoid hammering Firestore with repeated overlay checks during rapid refreshes/focus events
  if (lastOverlayFetchAt > 0 && now - lastOverlayFetchAt < OVERLAY_COOLDOWN_MS && knownVersion === lastOverlayKnownVersion) {
    return null;
  }
  const firestore = db;
  try {
    lastOverlayFetchAt = now;
    lastOverlayKnownVersion = knownVersion;
    // Check single metadata doc FIRST so unchanged/empty overlays cost at most 1 read
    const metaSnap = await getDoc(doc(firestore, 'catalog_meta', 'live')).catch(() => null);
    const metaData = metaSnap?.exists() ? metaSnap.data() : null;
    const version = metaData && typeof metaData.version === 'number' ? metaData.version : 0;
    // Never scan 4 collections (up to 800 reads!) when catalog_meta/live doesn't exist yet
    if (version <= 0) {
      return null;
    }
    if (knownVersion > 0 && version === knownVersion) {
      return {
        unchanged: true,
        content: [],
        episodes: [],
        promos: [],
        channels: [],
        deleted: parseDeletedBucket(
          metaData && typeof metaData.deletedIdsJson === 'string'
            ? metaData.deletedIdsJson
            : undefined
        ),
        version,
      };
    }

    const [contentSnap, epSnap, promoSnap, chSnap] = await Promise.all([
      getDocs(
        query(
          collection(firestore, 'content'),
          where('isPublished', '==', true),
          where('verificationStatus', '==', 'approved'),
          limit(250)
        )
      ).catch(() => null),
      getDocs(
        query(
          collection(firestore, 'live_episodes'),
          where('isPublished', '==', true),
          where('verificationStatus', '==', 'approved'),
          limit(300)
        )
      ).catch(() => null),
      getDocs(
        query(
          collection(firestore, 'promos'),
          where('isPublished', '==', true),
          where('verificationStatus', '==', 'approved'),
          limit(150)
        )
      ).catch(() => null),
      getDocs(
        query(
          collection(firestore, 'channels'),
          where('isPublished', '==', true),
          where('verificationStatus', '==', 'approved'),
          limit(100)
        )
      ).catch(() => null),
    ]);

    const content: MediaContent[] = [];
    if (contentSnap) {
      for (const d of contentSnap.docs) {
        const data = d.data();
        if (typeof data.payloadJson === 'string') {
          try {
            const parsed = JSON.parse(data.payloadJson) as MediaContent;
            if (parsed?.id) {
              content.push(parsed);
              continue;
            }
          } catch {
            // fallback to scalar doc fields
          }
        }
        // Only emit scalar fallback when full doc metadata (title + poster) is present; avoid partial title-only stubs
        if (!data.title || typeof data.title !== 'string') continue;
        const ts = data.updatedAt?.toDate?.()?.toISOString?.() || '';
        content.push({
          id: data.id || d.id,
          type: data.type || 'drama',
          title: data.title,
          titleConfirmed: Boolean(data.titleConfirmed ?? true),
          description: data.description || '',
          channelOrStudio: data.channelOrStudio || '',
          genres: Array.isArray(data.genres) ? data.genres : [],
          cast: Array.isArray(data.cast) ? data.cast : [],
          posterUrl: data.posterUrl || '',
          backdropUrl: data.backdropUrl || '',
          releaseStatus: data.releaseStatus || 'finished',
          releaseDate: data.releaseDate,
          releaseDateConfirmed: Boolean(data.releaseDateConfirmed),
          broadcastSchedule: data.broadcastSchedule,
          audioLanguages: [],
          subtitleLanguages: [],
          verificationStatus: 'approved',
          isPublished: true,
          sourceReference: data.sourceReference || 'firestore_live',
          viewCount: typeof data.viewCount === 'number' ? data.viewCount : 0,
          createdAt: ts,
          updatedAt: ts,
        });
      }
    }

    const episodes: Episode[] = [];
    if (epSnap) {
      for (const d of epSnap.docs) {
        const data = d.data();
        if (typeof data.payloadJson === 'string') {
          try {
            const parsed = JSON.parse(data.payloadJson) as Episode;
            if (parsed?.id && parsed?.contentId) {
              episodes.push(parsed);
              continue;
            }
          } catch {
            // skip malformed payloadJson
          }
        }
      }
    }

    const promos: UpcomingPromo[] = [];
    if (promoSnap) {
      for (const d of promoSnap.docs) {
        const data = d.data();
        if (typeof data.payloadJson === 'string') {
          try {
            const parsed = JSON.parse(data.payloadJson) as UpcomingPromo;
            if (parsed?.id) {
              promos.push(parsed);
              continue;
            }
          } catch {
            // skip malformed payloadJson
          }
        }
      }
    }

    const channels: LiveChannel[] = [];
    if (chSnap) {
      for (const d of chSnap.docs) {
        const data = d.data();
        if (typeof data.payloadJson === 'string') {
          try {
            const parsed = JSON.parse(data.payloadJson) as LiveChannel;
            if (parsed?.id) {
              channels.push(parsed);
              continue;
            }
          } catch {
            // skip malformed payloadJson
          }
        }
      }
    }

    const bannerDramaIds =
      metaData && Array.isArray(metaData.bannerDramaIds)
        ? metaData.bannerDramaIds.filter((id: unknown): id is string => typeof id === 'string')
        : undefined;
    const deleted = parseDeletedBucket(
      metaData && typeof metaData.deletedIdsJson === 'string' ? metaData.deletedIdsJson : undefined
    );

    return { content, episodes, promos, channels, bannerDramaIds, deleted, version };
  } catch {
    return null;
  }
}

export function subscribeToCatalogChangesFromFirestore(
  onUpdate: (version: number) => void
): () => void {
  if (!db) return () => {};
  try {
    let first = true;
    return onSnapshot(
      doc(db, 'catalog_meta', 'live'),
      (snap) => {
        if (!snap.exists()) return;
        const ver = typeof snap.data()?.version === 'number' ? snap.data()!.version : 0;
        if (first) {
          first = false;
          // Do NOT trigger a second catalog fetch immediately on initial mount snapshot
          return;
        }
        if (ver > 0) onUpdate(ver);
      },
      () => {
        // Non-blocking: SSE and manual refresh continue working seamlessly
      }
    );
  } catch {
    return () => {};
  }
}
