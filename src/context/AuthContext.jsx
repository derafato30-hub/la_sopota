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

  const lastActivityRef = useRef(Date.now());
  const warningOpenRef = useRef(false);
  const loggingOutRef = useRef(false);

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
        lastActivityRef.current = Date.now();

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
    lastActivityRef.current = Date.now();
    if (warningOpenRef.current) {
      warningOpenRef.current = false;
      setShowInactivityWarning(false);
      setSecondsRemaining(WARNING_SECONDS);
    }
  }, []);

  // Control de sesión por inactividad
  useEffect(() => {
    if (!currentUser || inactivityMinutes <= 0) {
      setShowInactivityWarning(false);
      warningOpenRef.current = false;
      return;
    }

    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'click'];
    const handleUserActivity = () => {
      // Si ya está abierto el aviso de advertencia, solo el botón "Seguir Conectado" lo resetea
      if (!warningOpenRef.current) {
        lastActivityRef.current = Date.now();
      }
    };

    events.forEach(ev => window.addEventListener(ev, handleUserActivity, { passive: true }));

    const interval = setInterval(async () => {
      if (!currentUser || loggingOutRef.current) return;

      const timeoutMs = inactivityMinutes * 60 * 1000;
      const warningMs = Math.max(0, timeoutMs - WARNING_SECONDS * 1000);
      const elapsed = Date.now() - lastActivityRef.current;

      if (elapsed >= timeoutMs) {
        loggingOutRef.current = true;
        warningOpenRef.current = false;
        setShowInactivityWarning(false);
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
      } else if (elapsed >= warningMs) {
        const secsLeft = Math.max(1, Math.ceil((timeoutMs - elapsed) / 1000));
        if (!warningOpenRef.current) {
          warningOpenRef.current = true;
          setShowInactivityWarning(true);
        }
        setSecondsRemaining(secsLeft);
      }
    }, 1000);

    return () => {
      events.forEach(ev => window.removeEventListener(ev, handleUserActivity));
      clearInterval(interval);
    };
  }, [currentUser, inactivityMinutes, userName]);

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
