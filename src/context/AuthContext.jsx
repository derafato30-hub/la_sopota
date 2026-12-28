import { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { logAuditAction, setAuditUserName, getDeviceSummary } from '../utils/auditLogger';

const AuthContext = createContext();

export function useAuth() {
  return useContext(AuthContext);
}

const DEFAULT_INACTIVITY_MINUTES = 15;
const WARNING_SECONDS = 60;
const LAST_ACTIVITY_KEY = 'lasopota_last_activity';

export function AuthProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(null);
  const [userName, setUserName] = useState('');
  const [userRole, setUserRole] = useState(null);
  const [userPermissions, setUserPermissions] = useState(null);
  const [assignedBranchId, setAssignedBranchId] = useState(null);
  const [assignedBranchName, setAssignedBranchName] = useState(null);
  const [requirePasswordChange, setRequirePasswordChange] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [loading, setLoading] = useState(true);

  // Configuración de tiempo de inactividad (en minutos; 0 = desactivado)
  const [inactivityMinutes, setInactivityMinutes] = useState(DEFAULT_INACTIVITY_MINUTES);
  const [showInactivityWarning, setShowInactivityWarning] = useState(false);
  const [secondsRemaining, setSecondsRemaining] = useState(WARNING_SECONDS);

  const getInitialLastActivity = () => {
    try {
      const saved = Number(localStorage.getItem(LAST_ACTIVITY_KEY));
      if (saved && !isNaN(saved)) return saved;
    } catch {}
    return Date.now();
  };

  const lastActivityRef = useRef(getInitialLastActivity());
  const warningOpenRef = useRef(false);
  const loggingOutRef = useRef(false);

  const persistLastActivity = useCallback((ts = Date.now()) => {
    lastActivityRef.current = ts;
    try {
      localStorage.setItem(LAST_ACTIVITY_KEY, String(ts));
    } catch {}
  }, []);

  // Escuchar configuración global de seguridad (inactivityTimeoutMinutes)
  useEffect(() => {
    const unsubConfig = onSnapshot(
      doc(db, 'app_config', 'security'),
      (snap) => {
        if (snap.exists() && snap.data().inactivityTimeoutMinutes !== undefined) {
          setInactivityMinutes(Number(snap.data().inactivityTimeoutMinutes));
        } else {
          setInactivityMinutes(DEFAULT_INACTIVITY_MINUTES);
        }
      },
      () => {
        setInactivityMinutes(DEFAULT_INACTIVITY_MINUTES);
      }
    );
    return () => unsubConfig();
  }, []);

  useEffect(() => {
    let unsubscribeDoc = null;

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      if (user) {
        setCurrentUser(user);
        loggingOutRef.current = false;
        const saved = getInitialLastActivity();
        lastActivityRef.current = saved;

        // Use onSnapshot to listen for live permission changes!
        unsubscribeDoc = onSnapshot(
          doc(db, 'users', user.uid),
          (userDoc) => {
            if (userDoc.exists()) {
              const data = userDoc.data();
              const resolvedName = (data.name || user.displayName || user.email?.split('@')[0] || 'Usuario').trim();
              setUserName(resolvedName);
              setAuditUserName(resolvedName);
              setUserRole(data.role || 'GUEST');
              setUserPermissions(data.permissions || {});
              setAssignedBranchId(data.assignedBranchId || null);
              setAssignedBranchName(data.assignedBranchName || null);
              setRequirePasswordChange(!!data.requirePasswordChange);
              setIsActive(data.active !== false);
            } else {
              const fallbackName = (user.displayName || user.email?.split('@')[0] || 'Admin').trim();
              setUserName(fallbackName);
              setAuditUserName(fallbackName);
              setUserRole('ADMIN');
              setUserPermissions({ '*': true });
              setAssignedBranchId(null);
              setAssignedBranchName(null);
              setRequirePasswordChange(false);
              setIsActive(true);
            }
            setLoading(false);
          },
          (error) => {
            console.error('Error obteniendo datos del usuario:', error);
            setLoading(false);
          }
        );
      } else {
        setCurrentUser(null);
        setUserName('');
        setAuditUserName('');
        setUserRole(null);
        setUserPermissions(null);
        setAssignedBranchId(null);
        setAssignedBranchName(null);
        setRequirePasswordChange(false);
        setIsActive(true);
        setShowInactivityWarning(false);
        warningOpenRef.current = false;
        setLoading(false);
        if (unsubscribeDoc) unsubscribeDoc();
      }
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeDoc) unsubscribeDoc();
    };
  }, []);

  const resetActivityTimer = useCallback(() => {
    persistLastActivity(Date.now());
    if (warningOpenRef.current) {
      warningOpenRef.current = false;
      setShowInactivityWarning(false);
      setSecondsRemaining(WARNING_SECONDS);
    }
  }, [persistLastActivity]);

  const forceInactivityLogout = useCallback(async () => {
    if (!currentUser || loggingOutRef.current) return;
    loggingOutRef.current = true;
    warningOpenRef.current = false;
    setShowInactivityWarning(false);
    try {
      localStorage.removeItem(LAST_ACTIVITY_KEY);
    } catch {}
    try {
      await logAuditAction(
        'CIERRE_SESION_INACTIVIDAD',
        'AUTH',
        `Sesión cerrada automáticamente tras ${inactivityMinutes} min de inactividad en ${getDeviceSummary()}`,
        { uid: currentUser.uid, email: currentUser.email, name: userName }
      );
    } catch (err) {
      console.error(err);
    }
    await signOut(auth);
    if (typeof window !== 'undefined') {
      window.location.href = '/login?reason=inactivity';
    }
  }, [currentUser, inactivityMinutes, userName]);

  // Control de sesión por inactividad (con persistencia en localStorage y verificación al despertar)
  useEffect(() => {
    if (!currentUser || inactivityMinutes <= 0) {
      setShowInactivityWarning(false);
      warningOpenRef.current = false;
      return;
    }

    const timeoutMs = inactivityMinutes * 60 * 1000;
    const effectiveWarningMs = Math.min(WARNING_SECONDS * 1000, Math.floor(timeoutMs * 0.35));
    const warningThresholdMs = Math.max(0, timeoutMs - effectiveWarningMs);

    const checkInactivity = () => {
      if (!currentUser || loggingOutRef.current) return true;
      let storedLast = lastActivityRef.current;
      try {
        const lsVal = Number(localStorage.getItem(LAST_ACTIVITY_KEY));
        if (lsVal && !isNaN(lsVal)) {
          storedLast = Math.max(storedLast, lsVal);
        }
      } catch {}

      const elapsed = Date.now() - storedLast;
      if (elapsed >= timeoutMs) {
        forceInactivityLogout();
        return true;
      }
      if (elapsed >= warningThresholdMs) {
        const secsLeft = Math.max(1, Math.ceil((timeoutMs - elapsed) / 1000));
        if (!warningOpenRef.current) {
          warningOpenRef.current = true;
          setShowInactivityWarning(true);
        }
        setSecondsRemaining(secsLeft);
      }
      return false;
    };

    // Verificar inmediatamente al montar / cambiar configuración
    if (checkInactivity()) return;

    const events = ['pointerdown', 'keydown', 'touchstart', 'click'];
    let lastWrite = 0;
    const handleUserActivity = () => {
      // Primero verificar si el tiempo ya expiró antes de reiniciar el contador
      if (checkInactivity()) return;
      if (!warningOpenRef.current) {
        const now = Date.now();
        lastActivityRef.current = now;
        if (now - lastWrite > 3000) {
          lastWrite = now;
          persistLastActivity(now);
        }
      }
    };

    const handleVisibilityOrFocus = () => {
      if (!document.hidden) {
        checkInactivity();
      }
    };

    events.forEach(ev => window.addEventListener(ev, handleUserActivity, { passive: true }));
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    const interval = setInterval(checkInactivity, 1000);

    return () => {
      events.forEach(ev => window.removeEventListener(ev, handleUserActivity));
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      clearInterval(interval);
    };
  }, [currentUser, inactivityMinutes, forceInactivityLogout, persistLastActivity]);

  const roleUpper = (userRole || '').toString().trim().toUpperCase();
  const emailLower = (currentUser?.email || '').toLowerCase().trim();
  const isAdmin =
    roleUpper === 'ADMIN' ||
    roleUpper === 'SUPERADMIN' ||
    roleUpper === 'ADMINISTRADOR' ||
    roleUpper === 'OWNER' ||
    userPermissions?.['*'] === true ||
    userPermissions?.['SUPERUSUARIO'] === true ||
    userPermissions?.['colaboradores'] === true ||
    emailLower.includes('admin') ||
    emailLower.includes('sopota') ||
    emailLower === 'elmermerino04@gmail.com';

  // Helper function to check permissions
  const hasPermission = (moduleName) => {
    if (isAdmin) return true;
    if (!userPermissions) return false;
    if (userPermissions['*'] === true) return true;
    return userPermissions[moduleName] === true;
  };

  const value = {
    currentUser,
    userName,
    userRole,
    userPermissions,
    assignedBranchId,
    assignedBranchName,
    isAdmin,
    requirePasswordChange,
    isActive,
    inactivityMinutes,
    hasPermission
  };

  return (
    <AuthContext.Provider value={value}>
      {!loading && children}

      {showInactivityWarning && currentUser && (
        <div
          className="modal-overlay"
          style={{
            zIndex: 99999,
            background: 'rgba(2, 6, 23, 0.78)',
            backdropFilter: 'blur(12px)'
          }}
        >
          <div
            className="modal-card card"
            style={{
              maxWidth: '420px',
              width: '92%',
              textAlign: 'center',
              borderRadius: '24px',
              padding: '1.75rem',
              background: 'rgba(15, 23, 42, 0.92)',
              border: '1.5px solid rgba(251, 146, 60, 0.55)',
              boxShadow: '0 24px 60px rgba(0, 0, 0, 0.65)'
            }}
          >
            <div style={{ fontSize: '2.5rem', marginBottom: '0.5rem' }}>⏳</div>
            <h2 style={{ margin: '0 0 0.5rem 0', color: '#f8fafc' }}>Sesión por expirar</h2>
            <p style={{ color: '#94a3b8', fontSize: '0.94rem', marginBottom: '1.25rem' }}>
              No se ha detectado actividad reciente. Por seguridad, tu sesión se cerrará en{' '}
              <strong style={{ color: '#fb923c', fontSize: '1.15rem' }}>{secondsRemaining}s</strong>.
            </p>
            <button
              type="button"
              className="btn-primary"
              style={{
                width: '100%',
                minHeight: '48px',
                borderRadius: '14px',
                fontWeight: 800,
                background: 'linear-gradient(135deg, #f97316, #ea580c)'
              }}
              onClick={resetActivityTimer}
            >
              Seguir Conectado
            </button>
          </div>
        </div>
      )}
    </AuthContext.Provider>
  );
}
