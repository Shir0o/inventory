import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { auth, db, onAuthStateChanged, User, signInWithPopup, googleProvider } from '../firebase';
import { terminate, clearIndexedDbPersistence } from 'firebase/firestore';
import {
  subscribeToInventory, 
  subscribeToEvents, 
  subscribeToSettings, 
  subscribeToPrivateSettings,
  migrateLegacySystemSettings,
  subscribeToUsers,
  subscribeToUserProfile,
  subscribeToAuthorizedEmails,
  subscribeToAuditLogs,
  subscribeToNotifications,
  subscribeToOrders,
  syncUserProfile 
} from '../services/firestoreService';
import type { DataCollection } from '../lib/collectionLoadPlan';
import { settingsForUser } from '../lib/settingsPrivacy';

interface FirebaseContextType {
  user: User | null;
  currentUserProfile: any | null;
  loading: boolean;
  isAuthReady: boolean;
  isLoggingIn: boolean;
  loginStage: 'idle' | 'opening' | 'authenticating' | 'syncing' | 'success' | 'error';
  loginStatusMessage: string;
  loginError: string | null;
  dismissLoginError: () => void;
  inventory: any[];
  inventoryLoaded: boolean;
  events: any[];
  orders: any[];
  users: any[];
  authorizedEmails: string[];
  auditLogs: any[];
  notifications: any[];
  settings: any;
  ensureLoaded: (collections: DataCollection[]) => void;
  login: () => Promise<void>;
  logout: () => Promise<void>;
  updateUserRole: (userId: string, role: 'admin' | 'user' | 'guest') => Promise<void>;
  isAuthorized: boolean;
  isAdmin: boolean;
}

const FirebaseContext = createContext<FirebaseContextType | undefined>(undefined);

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [loginStage, setLoginStage] = useState<'idle' | 'opening' | 'authenticating' | 'syncing' | 'success' | 'error'>('idle');
  const [loginStatusMessage, setLoginStatusMessage] = useState<string>('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [inventory, setInventory] = useState<any[]>([]);
  const [inventoryLoaded, setInventoryLoaded] = useState(false);
  const [events, setEvents] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [authorizedEmails, setAuthorizedEmails] = useState<string[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [systemSettings, setSystemSettings] = useState<any>({});
  const [privateSettings, setPrivateSettings] = useState<any>({});
  const [currentUserProfile, setCurrentUserProfile] = useState<any | null>(null);
  const [isAuthorized, setIsAuthorized] = useState(true);
  const [requestedVersion, setRequestedVersion] = useState(0);
  const subscriptionsRef = useRef<Partial<Record<DataCollection, () => void>>>({});
  const requestedRef = useRef<Set<DataCollection>>(new Set());

  const dismissLoginError = () => {
    setLoginError(null);
    setLoginStage('idle');
  };

  const releaseAll = useCallback(() => {
    Object.values(subscriptionsRef.current).forEach((unsubscribe) => unsubscribe?.());
    subscriptionsRef.current = {};
  }, []);

  const clearData = useCallback(() => {
    setInventory([]);
    setInventoryLoaded(false);
    setEvents([]);
    setOrders([]);
    setUsers([]);
    setAuthorizedEmails([]);
    setAuditLogs([]);
    setNotifications([]);
    setSystemSettings({});
    setPrivateSettings({});
  }, []);

  // Views declare the collections they render. Each listener opens on first
  // request and then stays live, so tab changes never force a re-download.
  const ensureLoaded = useCallback((collections: DataCollection[]) => {
    let changed = false;
    collections.forEach((collection) => {
      if (!requestedRef.current.has(collection)) {
        requestedRef.current.add(collection);
        changed = true;
      }
    });
    if (changed) setRequestedVersion((version) => version + 1);
  }, []);

  useEffect(() => {
    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      if (user) {
        setLoginStage('syncing');
        setLoginStatusMessage('Syncing inventory roles & records...');
        try {
          await syncUserProfile(user);
          setIsAuthorized(true);
        } catch (error: any) {
          if (error.message === "NOT_AUTHORIZED") {
            setIsAuthorized(false);
          } else {
            console.warn("User profile sync deferred (offline or reconnecting):", error?.message || error);
            setIsAuthorized(true);
          }
        }
        setLoginStage('success');
        setLoginStatusMessage(`Connected as ${user.displayName || user.email}!`);
        // Smoothly dismiss login transition mask
        setTimeout(() => {
          setIsLoggingIn(false);
          setLoginStage('idle');
          setLoginStatusMessage('');
        }, 900);
      } else {
        setIsLoggingIn(false);
        setLoginStage('idle');
        setLoginStatusMessage('');
      }
      setUser(user);
      setLoading(false);
      setIsAuthReady(true);
    });

    return () => unsubscribeAuth();
  }, []);

  const role = currentUserProfile?.role;
  const isAllowed = role === 'admin' || role === 'user';
  const isAdmin = role === 'admin';
  const settings = useMemo(
    () => settingsForUser(systemSettings, privateSettings, isAdmin),
    [systemSettings, privateSettings, isAdmin]
  );

  useEffect(() => {
    if (!isAuthReady || !user || !isAdmin) return;
    void migrateLegacySystemSettings().catch((error) => {
      console.warn('Legacy settings migration deferred:', error?.message || error);
    });
  }, [isAuthReady, user?.uid, isAdmin]);

  useEffect(() => {
    if (!isAuthReady || !user) {
      setCurrentUserProfile(null);
      return;
    }
    // The profile carries the role that unlocks the rest of the data.
    return subscribeToUserProfile(user.uid, (profile) => {
      setCurrentUserProfile(profile);
    });
  }, [isAuthReady, user?.uid]);

  useEffect(() => {
    const signedIn = isAuthReady && !!user;
    if (!signedIn || !isAllowed) {
      releaseAll();
      clearData();
      if (!signedIn) {
        requestedRef.current = new Set();
        setIsAuthorized(true);
      }
      return;
    }

    const subscriptions = subscriptionsRef.current;
    const requested = requestedRef.current;

    const ensure = (collection: DataCollection, subscribe: () => () => void) => {
      if (requested.has(collection) && !subscriptions[collection]) {
        subscriptions[collection] = subscribe();
      }
    };

    // Settings drive the navigation rail, so they load for every signed-in user.
    ensure('settings', () => subscribeToSettings(setSystemSettings));
    ensure('inventory', () => subscribeToInventory((items) => {
      setInventory(items);
      setInventoryLoaded(true);
    }));
    ensure('events', () => subscribeToEvents(setEvents));
    ensure('orders', () => subscribeToOrders(setOrders));
    ensure('notifications', () => subscribeToNotifications(setNotifications));

    if (isAdmin) {
      ensure('privateSettings', () => subscribeToPrivateSettings(setPrivateSettings));
      ensure('users', () => subscribeToUsers(setUsers));
      ensure('authorizedEmails', () => subscribeToAuthorizedEmails(setAuthorizedEmails));
      ensure('auditLogs', () => subscribeToAuditLogs(setAuditLogs));
    } else {
      (['privateSettings', 'users', 'authorizedEmails', 'auditLogs'] as DataCollection[]).forEach((collection) => {
        subscriptions[collection]?.();
        delete subscriptions[collection];
      });
      setPrivateSettings({});
      setUsers([]);
      setAuthorizedEmails([]);
      setAuditLogs([]);
    }
  }, [isAuthReady, user?.uid, isAllowed, isAdmin, requestedVersion, releaseAll, clearData]);

  useEffect(() => {
    return releaseAll;
  }, [releaseAll]);

  const login = async () => {
    setIsLoggingIn(true);
    setLoginError(null);
    setLoginStage('opening');
    setLoginStatusMessage('Opening Google secure sign-in window...');

    // Dynamic reassurance timers to mask popup & network delay
    const t1 = setTimeout(() => {
      setLoginStage('authenticating');
      setLoginStatusMessage('Connecting with Google authentication...');
    }, 1200);

    const t2 = setTimeout(() => {
      setLoginStatusMessage('Awaiting authorization in Google pop-up window...');
    }, 2800);

    try {
      const result = await signInWithPopup(auth, googleProvider);
      clearTimeout(t1);
      clearTimeout(t2);
      setLoginStage('syncing');
      setLoginStatusMessage(`Signed in as ${result.user.displayName || result.user.email || 'user'}. Synchronizing inventory permissions...`);
    } catch (error: any) {
      clearTimeout(t1);
      clearTimeout(t2);
      if (error?.code === 'auth/popup-closed-by-user' || error?.message?.includes('closed-by-user')) {
        console.info('Google sign-in popup was closed by user.');
        setLoginStage('idle');
        setLoginStatusMessage('');
        setIsLoggingIn(false);
      } else if (error?.code === 'auth/popup-blocked') {
        setLoginStage('error');
        setLoginError('The Google sign-in pop-up was blocked by your browser. Please allow popups for this site and try again.');
        setIsLoggingIn(false);
      } else if (error?.code === 'auth/cancelled-popup-request') {
        setLoginStage('idle');
        setIsLoggingIn(false);
      } else {
        console.error('Login failed:', error);
        setLoginStage('error');
        setLoginError(error?.message || 'Login was not completed. Please try again.');
        setIsLoggingIn(false);
      }
    }
  };

  const logout = async () => {
    releaseAll();
    clearData();
    try {
      localStorage.removeItem('lit_ledger_is_counting');
      localStorage.removeItem('lit_ledger_active_count_event');
      localStorage.removeItem('lit_ledger_consumables');
      for (let i = localStorage.length - 1; i >= 0; i -= 1) {
        const key = localStorage.key(i);
        if (key?.startsWith('lit_ledger_count_draft_')) {
          localStorage.removeItem(key);
        }
      }
    } catch (error) {
      console.warn("Failed to clear local operational storage", error);
    }
    try {
      await auth.signOut();
    } catch (error) {
      console.error("Logout failed", error);
    }
    let terminated = false;
    try {
      await terminate(db);
      terminated = true;
      await clearIndexedDbPersistence(db);
    } catch (error) {
      console.warn("Failed to clear local Firestore cache", error);
    }
    if (terminated && typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  const updateUserRoleHandler = async (userId: string, role: 'admin' | 'user' | 'guest') => {
    try {
      const { updateUserRole: updateRole } = await import('../services/firestoreService');
      await updateRole(userId, role);
    } catch (error) {
      console.error("Failed to update role", error);
    }
  };

  return (
    <FirebaseContext.Provider value={{ 
      user, 
      currentUserProfile,
      loading, 
      isAuthReady, 
      isLoggingIn,
      loginStage,
      loginStatusMessage,
      loginError,
      dismissLoginError,
      inventory, 
      inventoryLoaded,
      events, 
      orders,
      users,
      authorizedEmails,
      auditLogs,
      notifications,
      settings,
      ensureLoaded,
      login,
      logout,
      updateUserRole: updateUserRoleHandler,
      isAuthorized,
      isAdmin
    }}>
      {children}
    </FirebaseContext.Provider>
  );
};

export const useFirebase = () => {
  const context = useContext(FirebaseContext);
  if (context === undefined) {
    throw new Error('useFirebase must be used within a FirebaseProvider');
  }
  return context;
};
