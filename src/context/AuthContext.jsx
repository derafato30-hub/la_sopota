import { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { logAuditAction, setAuditUserName, getDeviceSummary } from '../utils/auditLogger';
import { getOrCreateDeviceId } from '../utils/deviceFingerprint';

const AuthContext = createContext();

export function useAuth() {
  return useContext(AuthContext);
}

const DEFAULT_INACTIVITY_MINUTES = 15;
const WARNING_SECONDS = 60;
const LAST_ACTIVITY_KEY = 'lasopota_last_activity';
const SESSION_ID_KEY = 'lasopota_session_id';

export function purgeSensitiveClientStorage() {
  try {
    const devId = localStorage.getItem('lasopota_device_id');
    localStorage.clear();
    sessionStorage.clear();
    if (devId) localStorage.setItem('lasopota_device_id', devId);
  } catch {}
}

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

  // Fase 2: Sesiones por rol, Heartbeat & Device Binding
  const [deviceId] = useState(() => getOrCreateDeviceId());
  const [sessionId, setSessionId] = useState(() => {
    try { return sessionStorage.getItem(SESSION_ID_KEY) || null; } catch { return null; }
  });
  const [deviceStatus, setDeviceStatus] = useState('APPROVED'); // 'APPROVED' | 'PENDING' | 'BLOCKED'
  const [sessionPolicy, setSessionPolicy] = useState(null);
  const [sessionError, setSessionError] = useState(null);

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
  const activeInteractionRef = useRef(false);

  const persistLastActivity = useCallback((ts = Date.now()) => {
    lastActivityRef.current = ts;
    try {
      localStorage.setItem(LAST_ACTIVITY_KEY, String(ts));
    } catch {}
  }, []);

  const handleForcedSignOut = useCallback(async (reason = 'revoked') => {
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    warningOpenRef.current = false;
    setShowInactivityWarning(false);
    purgeSensitiveClientStorage();
    try {
      await signOut(auth);
    } catch {}
    if (typeof window !== 'undefined') {
      window.location.href = `/login?reason=${reason}`;
    }
  }, []);

  const registerSecureSession = useCallback(async (user) => {
    if (!user) return;
    try {
      const idToken = await user.getIdToken();
      const existingSes = sessionStorage.getItem(SESSION_ID_KEY);
      const resp = await fetch('/api/session/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({
          deviceId,
          deviceLabel: getDeviceSummary(),
          existingSessionId: existingSes
        })
      });

      const rawText = await resp.text();
      let data = {};
      try { data = rawText ? JSON.parse(rawText) : {}; } catch {}
      if (!resp.ok) {
        const detail = data.error || (rawText ? rawText.replace(/<[^>]*>/g, ' ').trim().slice(0, 220) : '');
        setSessionError(detail || `Error HTTP ${resp.status} en /api/session/start`);
        if (data.code === 'OUTSIDE_SCHEDULE') {
          await handleForcedSignOut('schedule');
          return;
        }
        if (data.code === 'DEVICE_BLOCKED') {
          await handleForcedSignOut('blocked');
          return;
        }
        if (data.code === 'ENTITY_BLOCKED' || data.code === 'ACCOUNT_SUSPENDED' || data.revoked) {
          await handleForcedSignOut('revoked');
          return;
        }
        return;
      }

      setSessionError(null);
      if (data.policy) setSessionPolicy(data.policy);
      if (data.deviceStatus) setDeviceStatus(data.deviceStatus);
      if (data.sessionId) {
        setSessionId(data.sessionId);
        try { sessionStorage.setItem(SESSION_ID_KEY, data.sessionId); } catch {}
      }
    } catch (err) {
      console.warn('Error registrando sesión segura:', err);
      setSessionError(err?.message || 'Error conectando con /api/session/start');
    }
  }, [deviceId, handleForcedSignOut]);

  // Escuchar configuración global de seguridad (inactivityTimeoutMinutes)
  useEffect(() => {
    const unsubConfig = onSnapshot(
      doc(db, 'app_config', 'security'),
      (snap) => {
        if (snap.exists() && snap.data().inactivityTimeoutMinutes !== undefined) {
          const mins = Number(snap.data().inactivityTimeoutMinutes);
          setInactivityMinutes(mins);
          setSessionPolicy(prev => (prev ? { ...prev, inactivityTimeoutMinutes: mins } : prev));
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

        // Iniciar / validar sesión segura con el backend
        registerSecureSession(user);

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
              const fallbackName = (user.displayName || user.email?.split('@')[0] || 'Invitado').trim();
              setUserName(fallbackName);
              setAuditUserName(fallbackName);
              setUserRole('GUEST');
              setUserPermissions({});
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
        setSessionId(null);
        setSessionPolicy(null);
        setDeviceStatus('APPROVED');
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
  }, [registerSecureSession]);

  // Listener en tiempo real para revocación remota instantánea de la sesión
  useEffect(() => {
    if (!currentUser || !sessionId) return;
    const unsubSession = onSnapshot(
      doc(db, 'active_sessions', sessionId),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          if (data.status === 'REVOKED' || data.status === 'EXPIRED') {
            handleForcedSignOut('revoked');
          }
        }
      },
      () => {}
    );
    return () => unsubSession();
  }, [currentUser, sessionId, handleForcedSignOut]);

  // Listener en tiempo real cuando un dispositivo PENDING de Cocina es aprobado o bloqueado
  useEffect(() => {
    if (!currentUser || !deviceId) return;
    const unsubDevice = onSnapshot(
      doc(db, 'authorized_devices', deviceId),
      (snap) => {
        if (snap.exists()) {
          const st = snap.data().status;
          if (st) setDeviceStatus(st);
          if (st === 'BLOCKED') {
            handleForcedSignOut('blocked');
          } else if (st === 'APPROVED' && !sessionId) {
            registerSecureSession(currentUser);
          }
        }
      },
      () => {}
    );
    return () => unsubDevice();
  }, [currentUser, deviceId, sessionId, handleForcedSignOut, registerSecureSession]);

  // Heartbeat periódico (cada 60s) hacia el servidor
  useEffect(() => {
    if (!currentUser || !sessionId) return;

    const sendHeartbeat = async () => {
      if (loggingOutRef.current) return;
      try {
        const idToken = await currentUser.getIdToken();
        const hadInteraction = activeInteractionRef.current;
        activeInteractionRef.current = false;

        const resp = await fetch('/api/session/heartbeat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`
          },
          body: JSON.stringify({
            sessionId,
            deviceId,
            activeInteraction: hadInteraction
          })
        });
        if (resp.status === 401 || resp.status === 403) {
          const data = await resp.json().catch(() => ({}));
          if (data.revoked) {
            handleForcedSignOut(data.reason === 'DEVICE_UNAUTHORIZED' ? 'blocked' : 'revoked');
          }
        }
      } catch (err) {
        console.warn('Heartbeat fallido (red):', err);
      }
    };

    const hbTimer = setInterval(sendHeartbeat, 60000);
    return () => clearInterval(hbTimer);
  }, [currentUser, sessionId, deviceId, handleForcedSignOut]);

  const roleUpper = (userRole || '').toString().trim().toUpperCase();
  const isAdmin =
    roleUpper === 'ADMIN' ||
    roleUpper === 'SUPERADMIN' ||
    roleUpper === 'ADMINISTRADOR' ||
    roleUpper === 'OWNER' ||
    userPermissions?.['*'] === true ||
    userPermissions?.['SUPERUSUARIO'] === true;

  // Política efectiva diferenciada por rol:
  // COCINERO (KDS) -> usa Heartbeat + Device Binding (sin cierre por inactividad)
  // Otros roles -> usan política de rol / app_config
  const effectiveInactivityMinutes =
    roleUpper === 'COCINERO'
      ? 0
      : (sessionPolicy?.inactivityTimeoutMinutes !== undefined
          ? sessionPolicy.inactivityTimeoutMinutes
          : inactivityMinutes);

  const resetActivityTimer = useCallback(() => {
    persistLastActivity(Date.now());
    activeInteractionRef.current = true;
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
      await logAuditAction(
        'CIERRE_SESION_INACTIVIDAD',
        'AUTH',
        `Sesión cerrada automáticamente tras ${effectiveInactivityMinutes} min de inactividad en ${getDeviceSummary()}`,
        { uid: currentUser.uid, email: currentUser.email, name: userName }
      );
    } catch (err) {
      console.error(err);
    }
    purgeSensitiveClientStorage();
    await signOut(auth);
    if (typeof window !== 'undefined') {
      window.location.href = '/login?reason=inactivity';
    }
  }, [currentUser, effectiveInactivityMinutes, userName]);

  // Control de sesión por inactividad (diferenciado por rol)
  useEffect(() => {
    if (!currentUser || effectiveInactivityMinutes <= 0) {
      setShowInactivityWarning(false);
      warningOpenRef.current = false;
      return;
    }

    const timeoutMs = effectiveInactivityMinutes * 60 * 1000;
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

    if (checkInactivity()) return;

    const events = ['pointerdown', 'keydown', 'touchstart', 'click'];
    let lastWrite = 0;
    const handleUserActivity = () => {
      if (checkInactivity()) return;
      activeInteractionRef.current = true;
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
  }, [currentUser, effectiveInactivityMinutes, forceInactivityLogout, persistLastActivity]);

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
    inactivityMinutes: effectiveInactivityMinutes,
    globalInactivityMinutes: inactivityMinutes,
    deviceId,
    deviceStatus,
    sessionId,
    sessionError,
    retryRegisterSession: () => currentUser && registerSecureSession(currentUser),
    hasPermission
  };

  const isKitchenPendingDevice = currentUser && roleUpper === 'COCINERO' && deviceStatus === 'PENDING';

  return (
    <AuthContext.Provider value={value}>
      {!loading && (
        isKitchenPendingDevice ? (
          <div
            style={{
              minHeight: '100vh',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '1.5rem',
              background:
                'radial-gradient(circle at 20% 20%, rgba(249, 115, 22, 0.16), transparent 45%), radial-gradient(circle at 80% 80%, rgba(59, 130, 246, 0.16), transparent 45%), #020617'
            }}
          >
            <div
              style={{
                maxWidth: '460px',
                width: '100%',
                padding: '2rem',
                borderRadius: '26px',
                background: 'rgba(15, 23, 42, 0.85)',
                backdropFilter: 'blur(20px)',
                border: '1.5px solid rgba(251, 146, 60, 0.45)',
                textAlign: 'center',
                color: '#f8fafc',
                boxShadow: '0 24px 60px rgba(0, 0, 0, 0.6)'
              }}
            >
              <div style={{ fontSize: '2.8rem', marginBottom: '0.75rem' }}>🛡️</div>
              <h2 style={{ margin: '0 0 0.5rem 0', fontWeight: 900 }}>Dispositivo Pendiente de Aprobación</h2>
              <p style={{ color: '#94a3b8', fontSize: '0.94rem', lineHeight: 1.5, marginBottom: '1.25rem' }}>
                Por seguridad, las pantallas de <strong>Cocina (KDS)</strong> requieren autorización previa de un Administrador antes de mostrar pedidos.
              </p>
              <div
                style={{
                  background: 'rgba(2, 6, 23, 0.65)',
                  border: '1.5px solid rgba(56, 189, 248, 0.45)',
                  borderRadius: '14px',
                  padding: '0.9rem',
                  marginBottom: '1.25rem'
                }}
              >
                <div style={{ fontSize: '0.76rem', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  ID de este Dispositivo
                </div>
                <div style={{ fontSize: '1.55rem', fontWeight: 900, color: '#38bdf8', letterSpacing: '0.06em', marginTop: '4px', userSelect: 'all' }}>
                  {deviceId}
                </div>
              </div>
              <div style={{ display: 'flex', gap: '0.65rem' }}>
                <button
                  type="button"
                  className="btn-primary"
                  style={{ flex: 1, minHeight: '46px', borderRadius: '14px', fontWeight: 800 }}
                  onClick={() => registerSecureSession(currentUser)}
                >
                  🔄 Verificar Aprobación
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ minHeight: '46px', borderRadius: '14px', padding: '0 1rem' }}
                  onClick={() => handleForcedSignOut('manual')}
                >
                  Salir
                </button>
              </div>
            </div>
          </div>
        ) : (
          children
        )
      )}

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
