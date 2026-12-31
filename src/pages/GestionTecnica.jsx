import { useState, useEffect, useRef } from 'react';
import { collection, query, where, onSnapshot, getDocs } from 'firebase/firestore';
import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { logAuditAction } from '../utils/auditLogger';
import { toast } from 'sonner';
import {
  Shield, Monitor, Smartphone, Clock, Ban, CheckCircle2, XCircle,
  Power, RefreshCw, Loader2, Server, Lock, Unlock, Eye, EyeOff, Plus, Trash2, Edit3, Users, FileText
} from 'lucide-react';
import Colaboradores from './Colaboradores';
import AdminLogs from './AdminLogs';
import './GestionTecnica.css';

const DAYS = [
  { id: 1, label: 'L' },
  { id: 2, label: 'M' },
  { id: 3, label: 'X' },
  { id: 4, label: 'J' },
  { id: 5, label: 'V' },
  { id: 6, label: 'S' },
  { id: 0, label: 'D' }
];

export default function GestionTecnica() {
  const { currentUser, userName, isAdmin, sessionId: mySessionId, sessionError, retryRegisterSession } = useAuth();

  const [isUnlocked, setIsUnlocked] = useState(false);
  const [fsError, setFsError] = useState(null);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const verifyLockRef = useRef(false);

  const [activeTab, setActiveTab] = useState('SESSIONS'); // 'SESSIONS' | 'DEVICES' | 'USERS' | 'LOGS' | 'SCHEDULES' | 'GPO'
  const [sessions, setSessions] = useState([]);
  const [devices, setDevices] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [blockedList, setBlockedList] = useState([]);
  const [usersList, setUsersList] = useState([]);
  const [branchesList, setBranchesList] = useState([]);

  const [busyKey, setBusyKey] = useState(null);
  const lockRef = useRef(false);

  // Schedule form
  const [schedTargetType, setSchedTargetType] = useState('ROLE');
  const [schedTargetId, setSchedTargetId] = useState('CAJERO');
  const [schedStart, setSchedStart] = useState('07:00');
  const [schedEnd, setSchedEnd] = useState('22:00');
  const [schedDays, setSchedDays] = useState([0, 1, 2, 3, 4, 5, 6]);
  const [schedAutoLogout, setSchedAutoLogout] = useState(true);

  const handleUnlock = async (e) => {
    e.preventDefault();
    if (verifyLockRef.current) return;
    if (!password) {
      toast.error('Ingresa tu contraseña de administrador');
      return;
    }
    if (!currentUser?.email) {
      toast.error('No hay una sesión de usuario válida');
      return;
    }
    verifyLockRef.current = true;
    setVerifying(true);
    try {
      const credential = EmailAuthProvider.credential(currentUser.email, password);
      await reauthenticateWithCredential(currentUser, credential);
      setIsUnlocked(true);
      setPassword('');
      logAuditAction(
        'ACCESO_GESTION_TECNICA',
        'SEGURIDAD',
        'Desbloqueo autorizado del módulo Gestión Técnica y Seguridad',
        { uid: currentUser.uid, email: currentUser.email, name: userName }
      ).catch(() => {});
      toast.success('Acceso autorizado a Gestión Técnica');
    } catch (err) {
      console.error('Error verificando contraseña:', err);
      toast.error('Contraseña incorrecta. Acceso denegado.');
    } finally {
      verifyLockRef.current = false;
      setVerifying(false);
    }
  };

  useEffect(() => {
    if (!isAdmin || !isUnlocked) return;

    const unsubSes = onSnapshot(
      query(collection(db, 'active_sessions'), where('status', '==', 'ACTIVE')),
      (snap) => {
        setFsError(null);
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        list.sort((a, b) => (b.lastHeartbeatAt?.toMillis?.() || 0) - (a.lastHeartbeatAt?.toMillis?.() || 0));
        setSessions(list);
      },
      (err) => {
        console.error('Error leyendo active_sessions:', err);
        setFsError(`Firestore active_sessions: ${err.message}`);
      }
    );

    const unsubDev = onSnapshot(
      collection(db, 'authorized_devices'),
      (snap) => {
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        const orderMap = { PENDING: 0, BLOCKED: 1, APPROVED: 2, REGISTERED: 3 };
        list.sort((a, b) => (orderMap[a.status] ?? 9) - (orderMap[b.status] ?? 9));
        setDevices(list);
      },
      (err) => {
        console.error('Error leyendo authorized_devices:', err);
        setFsError(prev => prev || `Firestore authorized_devices: ${err.message}`);
      }
    );

    const unsubSched = onSnapshot(collection(db, 'security_schedules'), (snap) => {
      setSchedules(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    });

    const unsubBlocks = onSnapshot(collection(db, 'blocked_entities'), (snap) => {
      setBlockedList(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    });

    getDocs(collection(db, 'users')).then(s => {
      setUsersList(s.docs.map(d => ({ uid: d.id, ...d.data() })));
    }).catch(() => {});

    getDocs(collection(db, 'express_branches')).then(s => {
      setBranchesList(s.docs.map(d => ({ id: d.id, ...d.data() })));
    }).catch(() => {});

    return () => {
      unsubSes();
      unsubDev();
      unsubSched();
      unsubBlocks();
    };
  }, [isAdmin, isUnlocked]);

  const callApi = async (url, body, lockKey) => {
    if (lockRef.current) return null;
    lockRef.current = true;
    setBusyKey(lockKey);
    try {
      const idToken = await currentUser.getIdToken();
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify(body)
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Error ejecutando acción');
      return data;
    } catch (err) {
      toast.error(err.message || 'Error en servidor');
      return null;
    } finally {
      lockRef.current = false;
      setBusyKey(null);
    }
  };

  const handleRevokeSession = async (ses, mode = 'SINGLE') => {
    const msg =
      mode === 'ALL_USER'
        ? `¿Cerrar TODAS las sesiones activas de ${ses.userName}?`
        : `¿Cerrar remotamente la sesión de ${ses.userName} en ${ses.deviceLabel || ses.deviceId}?`;
    if (!window.confirm(msg)) return;

    const res = await callApi(
      '/api/session/revoke',
      { mode, sessionId: ses.id, targetUid: ses.uid },
      `rev-${ses.id}-${mode}`
    );
    if (res?.success) {
      toast.success(mode === 'ALL_USER' ? 'Todas las sesiones fueron revocadas' : 'Sesión revocada remotamente');
    }
  };

  const handleDeviceAction = async (dev, action) => {
    let label = dev.label;
    if (action === 'RENAME_DEVICE') {
      const next = window.prompt('Nombre o etiqueta para este dispositivo (ej: Tablet Cocina Parrilla):', dev.label || '');
      if (!next || !next.trim()) return;
      label = next.trim();
    }
    const res = await callApi(
      '/api/security/manage',
      { action, payload: { deviceId: dev.id, label } },
      `dev-${dev.id}-${action}`
    );
    if (res?.success) {
      toast.success('Dispositivo actualizado');
    }
  };

  const handleBlockEntity = async (type, value, label) => {
    const reason = window.prompt(`Motivo del bloqueo para ${label || value}:`, 'Bloqueado desde Gestión Técnica');
    if (reason === null) return;
    const res = await callApi(
      '/api/security/manage',
      { action: 'BLOCK_ENTITY', payload: { type, value, reason } },
      `blk-${type}-${value}`
    );
    if (res?.success) {
      toast.success(`${type} bloqueado y sesiones cerradas`);
    }
  };

  const handleUnblockEntity = async (blockId) => {
    const res = await callApi(
      '/api/security/manage',
      { action: 'UNBLOCK_ENTITY', payload: { blockId } },
      `unblk-${blockId}`
    );
    if (res?.success) toast.success('Bloqueo eliminado');
  };

  const handleSaveSchedule = async (e) => {
    e.preventDefault();
    if (!schedTargetId) return toast.error('Selecciona un objetivo');
    let label = `${schedTargetType}: ${schedTargetId}`;
    if (schedTargetType === 'USER') {
      const u = usersList.find(x => x.uid === schedTargetId);
      label = `Usuario: ${u?.name || u?.email || schedTargetId}`;
    } else if (schedTargetType === 'BRANCH') {
      const b = branchesList.find(x => x.id === schedTargetId);
      label = `Sucursal: ${b?.name || schedTargetId}`;
    } else {
      label = `Rol: ${schedTargetId}`;
    }

    const res = await callApi(
      '/api/security/manage',
      {
        action: 'SAVE_SCHEDULE',
        payload: {
          label,
          targetType: schedTargetType,
          targetId: schedTargetId,
          startTime: schedStart,
          endTime: schedEnd,
          allowedDays: schedDays,
          timezone: 'America/Tegucigalpa',
          active: true,
          enforceAutoLogout: schedAutoLogout
        }
      },
      'save-sched'
    );
    if (res?.success) toast.success('Regla de horario guardada');
  };

  const handleSeedDefaultSchedules = async () => {
    const res = await callApi('/api/security/manage', { action: 'SEED_DEFAULT_SCHEDULES' }, 'seed-sched');
    if (res?.success) toast.success('Plantilla estándar 07:00 - 22:00 (Cajeros y Cocina) aplicada');
  };

  const handleDeleteSchedule = async (id) => {
    const res = await callApi('/api/security/manage', { action: 'DELETE_SCHEDULE', payload: { id } }, `del-sched-${id}`);
    if (res?.success) toast.success('Horario eliminado');
  };

  const formatTs = (ts) => {
    if (!ts?.toDate) return '—';
    return ts.toDate().toLocaleString('es-HN', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    });
  };

  if (!isAdmin) {
    return (
      <div style={{ padding: '3rem', textAlign: 'center', color: '#f8fafc' }}>
        <h2>Acceso Restringido</h2>
        <p style={{ color: '#94a3b8' }}>Módulo exclusivo para Administradores.</p>
      </div>
    );
  }

  if (!isUnlocked) {
    return (
      <div className="admin-logs-lock-screen">
        <div className="admin-logs-lock-card">
          <div className="admin-logs-lock-icon">
            <Lock size={34} />
          </div>
          <h2>Gestión Técnica y Seguridad</h2>
          <p className="admin-logs-lock-subtitle">
            Por seguridad, ingresa tu contraseña de administrador (<strong>{currentUser?.email}</strong>) para acceder a sesiones, dispositivos, colaboradores, horarios y bitácora.
          </p>

          <form onSubmit={handleUnlock} className="admin-logs-lock-form">
            <div className="admin-logs-pwd-wrap">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Ingresa tu contraseña..."
                autoFocus
                required
                disabled={verifying}
              />
              <button
                type="button"
                className="admin-logs-eye-btn"
                onClick={() => setShowPassword(prev => !prev)}
                tabIndex={-1}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>

            <button
              type="submit"
              className="admin-logs-unlock-btn"
              disabled={verifying}
            >
              {verifying ? (
                <><Loader2 size={18} className="spin" /> Verificando...</>
              ) : (
                <><Unlock size={18} /> Desbloquear Gestión Técnica</>
              )}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const pendingDevicesCount = devices.filter(d => d.status === 'PENDING').length;

  return (
    <div className="gt-container">
      {/* HEADER */}
      <div className="gt-header">
        <div className="gt-title-wrap">
          <div className="gt-header-icon">
            <Shield size={26} />
          </div>
          <div>
            <h1>Gestión Técnica y Seguridad</h1>
            <p>Sesiones en tiempo real, dispositivos KDS, colaboradores, bitácora, horarios y políticas</p>
          </div>
        </div>

        <button type="button" className="gt-logs-link-btn" onClick={() => setIsUnlocked(false)}>
          <Lock size={16} /> Bloquear Módulo
        </button>
      </div>

      {/* KPIs */}
      <div className="gt-kpi-grid">
        <div className="gt-kpi-card tone-green">
          <span>Sesiones Activas</span>
          <strong>{sessions.length}</strong>
        </div>
        <div className="gt-kpi-card tone-amber">
          <span>Dispositivos Pendientes</span>
          <strong>{pendingDevicesCount}</strong>
        </div>
        <div className="gt-kpi-card tone-blue">
          <span>Reglas de Horario</span>
          <strong>{schedules.length}</strong>
        </div>
        <div className="gt-kpi-card tone-rose">
          <span>Bloqueos Activos</span>
          <strong>{blockedList.length}</strong>
        </div>
      </div>

      {/* TABS */}
      <div className="gt-tabs">
        <button
          type="button"
          className={`gt-tab-btn ${activeTab === 'SESSIONS' ? 'active' : ''}`}
          onClick={() => setActiveTab('SESSIONS')}
        >
          <Monitor size={16} /> Sesiones Activas ({sessions.length})
        </button>
        <button
          type="button"
          className={`gt-tab-btn ${activeTab === 'DEVICES' ? 'active' : ''}`}
          onClick={() => setActiveTab('DEVICES')}
        >
          <Smartphone size={16} /> Dispositivos ({devices.length})
          {pendingDevicesCount > 0 && <span className="gt-tab-alert">{pendingDevicesCount}</span>}
        </button>
        <button
          type="button"
          className={`gt-tab-btn ${activeTab === 'USERS' ? 'active' : ''}`}
          onClick={() => setActiveTab('USERS')}
        >
          <Users size={16} /> Colaboradores ({usersList.length})
        </button>
        <button
          type="button"
          className={`gt-tab-btn ${activeTab === 'LOGS' ? 'active' : ''}`}
          onClick={() => setActiveTab('LOGS')}
        >
          <FileText size={16} /> Bitácora (Logs)
        </button>
        <button
          type="button"
          className={`gt-tab-btn ${activeTab === 'SCHEDULES' ? 'active' : ''}`}
          onClick={() => setActiveTab('SCHEDULES')}
        >
          <Clock size={16} /> Horarios y Bloqueos
        </button>
        <button
          type="button"
          className={`gt-tab-btn ${activeTab === 'GPO' ? 'active' : ''}`}
          onClick={() => setActiveTab('GPO')}
        >
          <Server size={16} /> Base GPO / AD
        </button>
      </div>

      {/* TAB 1: SESIONES ACTIVAS */}
      {activeTab === 'SESSIONS' && (
        <div className="gt-panel">
          {(fsError || sessionError || !mySessionId) && (
            <div
              style={{
                marginBottom: '1rem',
                padding: '0.9rem 1rem',
                borderRadius: '14px',
                background: 'rgba(245, 158, 11, 0.14)',
                border: '1px solid rgba(245, 158, 11, 0.4)',
                color: '#fde68a',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.75rem',
                flexWrap: 'wrap'
              }}
            >
              <div style={{ fontSize: '0.88rem', lineHeight: 1.45 }}>
                {fsError && <div><strong>⚠️ Permisos Firestore:</strong> {fsError}</div>}
                {sessionError && <div><strong>⚠️ Backend /api/session/start:</strong> {sessionError}</div>}
                {!fsError && !sessionError && !mySessionId && (
                  <div><strong>ℹ️ Tu sesión actual aún no está registrada</strong> en <code>active_sessions</code> (posiblemente abriste la pestaña antes del despliegue o falta <code>FIREBASE_SERVICE_ACCOUNT</code> en Vercel).</div>
                )}
              </div>
              {!mySessionId && (
                <button
                  type="button"
                  className="gt-btn btn-ok"
                  onClick={async () => {
                    await retryRegisterSession();
                    toast.info('Verificando registro de sesión...');
                  }}
                >
                  <RefreshCw size={14} /> Registrar mi sesión ahora
                </button>
              )}
            </div>
          )}

          {sessions.length === 0 ? (
            <div className="gt-empty">No hay sesiones activas registradas en este momento.</div>
          ) : (
            <div className="gt-cards-list">
              {sessions.map(s => {
                const isMine = s.id === mySessionId;
                return (
                  <div key={s.id} className={`gt-item-card ${isMine ? 'is-mine' : ''}`}>
                    <div className="gt-item-main">
                      <div className="gt-item-top">
                        <strong>{s.userName || s.email}</strong>
                        <span className="gt-role-pill">{s.role}</span>
                        {s.branchName && <span className="gt-branch-pill">📍 {s.branchName}</span>}
                        {isMine && <span className="gt-mine-pill">Tu Sesión</span>}
                      </div>
                      <div className="gt-item-meta">
                        <span>📱 {s.deviceLabel} (<code>{s.deviceId}</code>)</span>
                        <span>🌐 IP: <strong>{s.ip || '—'}</strong></span>
                      </div>
                      <div className="gt-item-meta">
                        <span>Inicio: {formatTs(s.createdAt)}</span>
                        <span>Último Heartbeat: {formatTs(s.lastHeartbeatAt)}</span>
                      </div>
                    </div>

                    <div className="gt-item-actions">
                      <button
                        type="button"
                        className="gt-btn btn-warn"
                        disabled={!!busyKey}
                        onClick={() => handleRevokeSession(s, 'SINGLE')}
                      >
                        {busyKey === `rev-${s.id}-SINGLE` ? <Loader2 size={15} className="spin" /> : <Power size={15} />}
                        Revocar
                      </button>
                      <button
                        type="button"
                        className="gt-btn btn-danger"
                        disabled={!!busyKey}
                        onClick={() => handleRevokeSession(s, 'ALL_USER')}
                      >
                        Cerrar Todas
                      </button>
                      {s.ip && s.ip !== 'IP Desconocida' && (
                        <button
                          type="button"
                          className="gt-btn btn-outline"
                          disabled={!!busyKey}
                          onClick={() => handleBlockEntity('IP', s.ip, `IP ${s.ip}`)}
                        >
                          <Ban size={14} /> Bloquear IP
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: DISPOSITIVOS AUTORIZADOS */}
      {activeTab === 'DEVICES' && (
        <div className="gt-panel">
          {devices.length === 0 ? (
            <div className="gt-empty">Aún no se han registrado dispositivos.</div>
          ) : (
            <div className="gt-cards-list">
              {devices.map(d => (
                <div key={d.id} className={`gt-item-card status-${(d.status || '').toLowerCase()}`}>
                  <div className="gt-item-main">
                    <div className="gt-item-top">
                      <strong>{d.label || 'Dispositivo'}</strong>
                      <span className={`gt-status-pill st-${(d.status || '').toLowerCase()}`}>{d.status}</span>
                      <span className="gt-role-pill">{d.role || '—'}</span>
                    </div>
                    <div className="gt-item-meta">
                      <span>ID: <code>{d.id}</code></span>
                      <span>Usuario: <strong>{d.lastUserName || d.userName || '—'}</strong></span>
                      <span>IP: {d.lastIp || '—'}</span>
                    </div>
                  </div>

                  <div className="gt-item-actions">
                    {d.status !== 'APPROVED' && (
                      <button
                        type="button"
                        className="gt-btn btn-ok"
                        disabled={!!busyKey}
                        onClick={() => handleDeviceAction(d, 'APPROVE_DEVICE')}
                      >
                        <CheckCircle2 size={15} /> Aprobar
                      </button>
                    )}
                    {d.status !== 'BLOCKED' && (
                      <button
                        type="button"
                        className="gt-btn btn-danger"
                        disabled={!!busyKey}
                        onClick={() => handleDeviceAction(d, 'BLOCK_DEVICE')}
                      >
                        <XCircle size={15} /> Bloquear
                      </button>
                    )}
                    <button
                      type="button"
                      className="gt-btn btn-outline"
                      disabled={!!busyKey}
                      onClick={() => handleDeviceAction(d, 'RENAME_DEVICE')}
                    >
                      <Edit3 size={14} /> Renombrar
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: HORARIOS Y BLOQUEOS */}
      {activeTab === 'SCHEDULES' && (
        <div className="gt-two-cols">
          <div className="gt-panel">
            <div className="gt-panel-head">
              <h3>⏰ Horarios Autorizados (America/Tegucigalpa)</h3>
              <button
                type="button"
                className="gt-btn btn-ok"
                disabled={!!busyKey}
                onClick={handleSeedDefaultSchedules}
              >
                ⚡ Plantilla 07:00 - 22:00
              </button>
            </div>

            <form onSubmit={handleSaveSchedule} className="gt-sched-form">
              <div className="gt-form-row">
                <select
                  value={schedTargetType}
                  onChange={e => {
                    const t = e.target.value;
                    setSchedTargetType(t);
                    if (t === 'ROLE') setSchedTargetId('CAJERO');
                    else if (t === 'USER') setSchedTargetId(usersList[0]?.uid || '');
                    else setSchedTargetId(branchesList[0]?.id || '');
                  }}
                >
                  <option value="ROLE">Por Rol</option>
                  <option value="USER">Por Usuario</option>
                  <option value="BRANCH">Por Sucursal</option>
                </select>

                {schedTargetType === 'ROLE' ? (
                  <select value={schedTargetId} onChange={e => setSchedTargetId(e.target.value)}>
                    <option value="CAJERO">CAJERO</option>
                    <option value="COCINERO">COCINERO (KDS)</option>
                    <option value="ADMIN">ADMIN</option>
                  </select>
                ) : schedTargetType === 'USER' ? (
                  <select value={schedTargetId} onChange={e => setSchedTargetId(e.target.value)}>
                    {usersList.map(u => (
                      <option key={u.uid} value={u.uid}>{u.name || u.email}</option>
                    ))}
                  </select>
                ) : (
                  <select value={schedTargetId} onChange={e => setSchedTargetId(e.target.value)}>
                    {branchesList.map(b => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                )}
              </div>

              <div className="gt-form-row">
                <label>
                  Inicio:
                  <input type="time" value={schedStart} onChange={e => setSchedStart(e.target.value)} required />
                </label>
                <label>
                  Fin:
                  <input type="time" value={schedEnd} onChange={e => setSchedEnd(e.target.value)} required />
                </label>
              </div>

              <div className="gt-days-row">
                {DAYS.map(d => {
                  const active = schedDays.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      className={`gt-day-chip ${active ? 'active' : ''}`}
                      onClick={() =>
                        setSchedDays(prev =>
                          prev.includes(d.id) ? prev.filter(x => x !== d.id) : [...prev, d.id]
                        )
                      }
                    >
                      {d.label}
                    </button>
                  );
                })}
              </div>

              <label className="gt-check-row">
                <input
                  type="checkbox"
                  checked={schedAutoLogout}
                  onChange={e => setSchedAutoLogout(e.target.checked)}
                />
                <span>Forzar cierre automático de sesión al salir del horario</span>
              </label>

              <button type="submit" className="gt-btn btn-primary-full" disabled={!!busyKey}>
                <Plus size={16} /> Guardar Regla de Horario
              </button>
            </form>

            <div className="gt-cards-list" style={{ marginTop: '1rem' }}>
              {schedules.map(sc => (
                <div key={sc.id} className="gt-item-card">
                  <div className="gt-item-main">
                    <strong>{sc.label || sc.id}</strong>
                    <div className="gt-item-meta">
                      <span>🕒 {sc.startTime} — {sc.endTime} ({sc.timezone})</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="gt-btn btn-danger"
                    disabled={!!busyKey}
                    onClick={() => handleDeleteSchedule(sc.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="gt-panel">
            <div className="gt-panel-head">
              <h3>🚫 Cuentas, Dispositivos e IPs Bloqueadas</h3>
            </div>
            {blockedList.length === 0 ? (
              <div className="gt-empty">No hay bloqueos activos.</div>
            ) : (
              <div className="gt-cards-list">
                {blockedList.map(b => (
                  <div key={b.id} className="gt-item-card">
                    <div className="gt-item-main">
                      <strong>{b.type}: <code>{b.value}</code></strong>
                      <div className="gt-item-meta">
                        <span>Motivo: {b.reason}</span>
                        <span>Por: {b.blockedBy}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="gt-btn btn-ok"
                      disabled={!!busyKey}
                      onClick={() => handleUnblockEntity(b.id)}
                    >
                      Desbloquear
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: COLABORADORES */}
      {activeTab === 'USERS' && (
        <div className="gt-panel">
          <Colaboradores embedded />
        </div>
      )}

      {/* TAB: BITÁCORA (LOGS) */}
      {activeTab === 'LOGS' && (
        <div className="gt-panel">
          <AdminLogs embedded unlockedByParent />
        </div>
      )}

      {/* TAB 4: BASES GPO / DIRECTORIO ACTIVO */}
      {activeTab === 'GPO' && (
        <div className="gt-panel">
          <h3>🏛️ Arquitectura Desacoplada para Directorio Activo (AD) y GPO</h3>
          <p style={{ color: '#94a3b8', lineHeight: 1.55 }}>
            La capa de identidad (<code>api/_lib/identityProvider.js</code>) y el motor de políticas (<code>api/_lib/policyEngine.js</code>) están desacoplados para conectar en el futuro un servidor interno con <strong>LDAP / Kerberos / OIDC</strong> y políticas tipo <strong>GPO</strong> sin reescribir la UI ni los endpoints.
          </p>
          <div className="gt-gpo-grid">
            <div className="gt-gpo-card">
              <strong>ADMIN</strong>
              <code>CN=LaSopota-Admins,OU=SecurityGroups,DC=lasopota,DC=local</code>
              <span>Timeout: 15 min · Acceso total</span>
            </div>
            <div className="gt-gpo-card">
              <strong>CAJERO</strong>
              <code>CN=LaSopota-Cajeros,OU=SecurityGroups,DC=lasopota,DC=local</code>
              <span>Timeout: 30 min · Aislado por sucursal</span>
            </div>
            <div className="gt-gpo-card">
              <strong>COCINERO (KDS)</strong>
              <code>CN=LaSopota-Cocina,OU=SecurityGroups,DC=lasopota,DC=local</code>
              <span>Heartbeat + Device Binding obligatorio · PoLP</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
