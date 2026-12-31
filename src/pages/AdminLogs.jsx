import { useState, useEffect, useMemo, useRef } from 'react';
import { collection, query, orderBy, limit, onSnapshot, getDocs, doc, setDoc, serverTimestamp, where, Timestamp } from 'firebase/firestore';
import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { logAuditAction, isCriticalAuditAction } from '../utils/auditLogger';
import { toast } from 'sonner';
import {
  ShieldCheck, Lock, Unlock, Search, RefreshCw, Download,
  Calendar, User, Layers, Activity, Eye, EyeOff, Loader2, ShieldAlert, Clock, Smartphone, MapPin
} from 'lucide-react';
import './AdminLogs.css';

export default function AdminLogs({ embedded = false, unlockedByParent = false }) {
  const { currentUser, userName, isAdmin, inactivityMinutes } = useAuth();
  const [isUnlocked, setIsUnlocked] = useState(Boolean(unlockedByParent));
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const verifyLockRef = useRef(false);

  // Logs state
  const [logs, setLogs] = useState([]);
  const [userNamesMap, setUserNamesMap] = useState({}); // uid/email -> real name
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [fetchLimit, setFetchLimit] = useState(300);
  const [savingTimeout, setSavingTimeout] = useState(false);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [moduleFilter, setModuleFilter] = useState('ALL');
  const [actionFilter, setActionFilter] = useState('ALL');
  const [userFilter, setUserFilter] = useState('ALL');
  const [dateFilter, setDateFilter] = useState('ALL'); // 'ALL' | 'TODAY' | '7DAYS' | 'CUSTOM'
  const [customDate, setCustomDate] = useState('');
  const [onlyCritical, setOnlyCritical] = useState(false);

  const handleUnlock = async (e) => {
    e.preventDefault();
    if (verifyLockRef.current) return;
    if (!password) {
      toast.error('Ingresa tu contraseña para acceder a los logs');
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
      toast.success('Acceso autorizado a Bitácora de Auditoría');
    } catch (err) {
      console.error('Error verificando contraseña:', err);
      toast.error('Contraseña incorrecta. Acceso denegado.');
    } finally {
      verifyLockRef.current = false;
      setVerifying(false);
    }
  };

  useEffect(() => {
    if (!isUnlocked || !isAdmin) return;
    setLoadingLogs(true);

    // Cargar directorio de usuarios para mapear siempre nombres reales en lugar de correos
    getDocs(collection(db, 'users'))
      .then((snap) => {
        const map = {};
        snap.forEach((d) => {
          const data = d.data();
          if (data?.name) {
            map[d.id] = data.name.trim();
            if (data.email) map[data.email.toLowerCase().trim()] = data.name.trim();
          }
        });
        setUserNamesMap(map);
      })
      .catch((err) => console.warn('Error cargando nombres de usuarios:', err));

    const constraints = [];
    const now = new Date();
    if (dateFilter === 'TODAY') {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
      constraints.push(where('timestamp', '>=', Timestamp.fromDate(start)));
    } else if (dateFilter === '7DAYS') {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0);
      constraints.push(where('timestamp', '>=', Timestamp.fromDate(start)));
    } else if (dateFilter === 'CUSTOM' && customDate) {
      const [yy, mm, dd] = customDate.split('-').map(Number);
      const start = new Date(yy, mm - 1, dd, 0, 0, 0, 0);
      const end = new Date(yy, mm - 1, dd, 23, 59, 59, 999);
      constraints.push(where('timestamp', '>=', Timestamp.fromDate(start)));
      constraints.push(where('timestamp', '<=', Timestamp.fromDate(end)));
    }

    const q = query(
      collection(db, 'auditLogs'),
      ...constraints,
      orderBy('timestamp', 'desc'),
      limit(fetchLimit)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map(d => {
          const data = d.data();
          const tsDate = data.timestamp?.toDate ? data.timestamp.toDate() : null;
          return {
            id: d.id,
            ...data,
            tsDate
          };
        });
        setLogs(list);
        setLoadingLogs(false);
      },
      (err) => {
        console.error('Error cargando auditLogs:', err);
        toast.error('Error al cargar los logs de auditoría');
        setLoadingLogs(false);
      }
    );

    return () => unsub();
  }, [isUnlocked, isAdmin, fetchLimit, dateFilter, customDate]);

  const resolveUserName = (log) => {
    const uid = log?.user?.uid;
    const email = (log?.user?.email || '').toLowerCase().trim();
    const rawName = (log?.user?.name || '').trim();
    if (uid && userNamesMap[uid]) return userNamesMap[uid];
    if (email && userNamesMap[email]) return userNamesMap[email];
    if (rawName && !rawName.includes('@')) return rawName;
    if (email) return email.split('@')[0];
    return 'Usuario';
  };

  const uniqueModules = useMemo(() => {
    const set = new Set(logs.map(l => l.module).filter(Boolean));
    return Array.from(set).sort();
  }, [logs]);

  const uniqueActions = useMemo(() => {
    const set = new Set(logs.map(l => l.action).filter(Boolean));
    return Array.from(set).sort();
  }, [logs]);

  const uniqueUsers = useMemo(() => {
    const set = new Set();
    logs.forEach(l => {
      set.add(resolveUserName(l));
    });
    return Array.from(set).sort();
  }, [logs, userNamesMap]);

  const filteredLogs = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const sevenDaysAgo = todayStart - 6 * 24 * 60 * 60 * 1000;
    const term = searchTerm.trim().toLowerCase();

    return logs.filter(l => {
      if (moduleFilter !== 'ALL' && l.module !== moduleFilter) return false;
      if (actionFilter !== 'ALL' && l.action !== actionFilter) return false;
      if (userFilter !== 'ALL' && resolveUserName(l) !== userFilter) return false;
      if (onlyCritical && !(l.critical || isCriticalAuditAction(l.action))) return false;

      if (dateFilter !== 'ALL' && l.tsDate) {
        const ms = l.tsDate.getTime();
        if (dateFilter === 'TODAY' && ms < todayStart) return false;
        if (dateFilter === '7DAYS' && ms < sevenDaysAgo) return false;
        if (dateFilter === 'CUSTOM' && customDate) {
          const logDay = l.tsDate.toISOString().split('T')[0];
          if (logDay !== customDate) return false;
        }
      }

      if (term) {
        const haystack = [
          l.action,
          l.module,
          l.details,
          resolveUserName(l)
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(term)) return false;
      }

      return true;
    });
  }, [logs, moduleFilter, actionFilter, userFilter, dateFilter, customDate, searchTerm, userNamesMap, onlyCritical]);

  const todayCount = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return logs.filter(l => l.tsDate && l.tsDate.getTime() >= todayStart).length;
  }, [logs]);

  const getActionTone = (action = '') => {
    const upper = action.toUpperCase();
    if (upper.includes('CANCEL') || upper.includes('ELIMINAR') || upper.includes('BORRAR') || upper.includes('LIMPIAR')) {
      return 'tone-danger';
    }
    if (upper.includes('COBRO') || upper.includes('PAG') || upper.includes('LISTO') || upper.includes('CIERRE') || upper.includes('INICIO_SESION')) {
      return 'tone-success';
    }
    if (upper.includes('REABRIR') || upper.includes('ACTUALIZAR') || upper.includes('EDIT') || upper.includes('INACTIVIDAD')) {
      return 'tone-warning';
    }
    return 'tone-info';
  };

  const handleUpdateInactivityTimeout = async (minutes) => {
    if (savingTimeout) return;
    setSavingTimeout(true);
    try {
      await setDoc(
        doc(db, 'app_config', 'security'),
        {
          inactivityTimeoutMinutes: Number(minutes),
          updatedAt: serverTimestamp(),
          updatedBy: userName || currentUser?.email || 'Admin'
        },
        { merge: true }
      );
      await logAuditAction(
        'CONFIG_INACTIVIDAD',
        'SEGURIDAD',
        Number(minutes) === 0
          ? 'Se desactivó el cierre automático por inactividad'
          : `Tiempo de cierre por inactividad ajustado a ${minutes} minutos`,
        { uid: currentUser?.uid, email: currentUser?.email, name: userName }
      );
      toast.success(
        Number(minutes) === 0
          ? 'Cierre por inactividad desactivado'
          : `Tiempo de inactividad actualizado a ${minutes} minutos`
      );
    } catch (err) {
      console.error('Error guardando tiempo de inactividad:', err);
      toast.error('No se pudo actualizar el tiempo de inactividad');
    } finally {
      setSavingTimeout(false);
    }
  };

  const handleExportCSV = () => {
    if (filteredLogs.length === 0) return toast.error('No hay registros para exportar');
    const headers = ['Fecha y Hora', 'Módulo', 'Acción', 'Usuario', 'Detalles'];
    const rows = filteredLogs.map(l => [
      l.tsDate ? l.tsDate.toLocaleString('es-HN') : 'Pendiente',
      l.module || '',
      l.action || '',
      resolveUserName(l),
      `"${(l.details || '').replace(/"/g, '""')}"`
    ]);
    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `bitacora_sopota_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success(`Exportados ${filteredLogs.length} registros a CSV`);
  };

  if (!isAdmin) {
    return (
      <div className="admin-logs-denied">
        <ShieldAlert size={56} color="#ef4444" />
        <h2>Acceso Restringido</h2>
        <p>Este módulo es exclusivo para Administradores del sistema.</p>
      </div>
    );
  }

  // PANTALLA DE BLOQUEO POR CONTRASEÑA
  if (!isUnlocked) {
    return (
      <div className="admin-logs-lock-screen">
        <div className="admin-logs-lock-card">
          <div className="admin-logs-lock-icon">
            <Lock size={34} />
          </div>
          <h2>Módulo de Auditoría y Logs</h2>
          <p className="admin-logs-lock-subtitle">
            Por seguridad, ingresa tu contraseña de administrador (<strong>{currentUser?.email}</strong>) para ver el historial completo del sistema.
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
                <><Unlock size={18} /> Desbloquear Bitácora</>
              )}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className={embedded ? 'admin-logs-container is-embedded' : 'admin-logs-container'} style={embedded ? { padding: 0, maxWidth: '100%' } : undefined}>
      {/* HEADER */}
      <div className="admin-logs-header">
        <div className="admin-logs-title-wrap">
          <div className="admin-logs-badge-icon">
            <ShieldCheck size={26} />
          </div>
          <div>
            <h1>Bitácora de Auditoría (Logs)</h1>
            <p>Monitoreo en tiempo real de acciones realizadas por todos los usuarios</p>
          </div>
        </div>

        <div className="admin-logs-header-actions">
          <div className="logs-filter-group" title="Tiempo de espera antes de cerrar sesión por inactividad">
            <Clock size={15} color="#fb923c" />
            <select
              value={inactivityMinutes}
              disabled={savingTimeout}
              onChange={e => handleUpdateInactivityTimeout(e.target.value)}
            >
              <option value={1}>Inactividad: 1 min (Prueba)</option>
              <option value={5}>Inactividad: 5 min</option>
              <option value={10}>Inactividad: 10 min</option>
              <option value={15}>Inactividad: 15 min</option>
              <option value={30}>Inactividad: 30 min</option>
              <option value={60}>Inactividad: 60 min</option>
              <option value={0}>Inactividad: Desactivada</option>
            </select>
          </div>
          <button type="button" className="logs-btn logs-btn-export" onClick={handleExportCSV}>
            <Download size={16} /> Exportar CSV
          </button>
          <button
            type="button"
            className="logs-btn logs-btn-lock"
            onClick={() => {
              setIsUnlocked(false);
              setLogs([]);
              setPassword('');
            }}
          >
            <Lock size={16} /> Bloquear Vista
          </button>
        </div>
      </div>

      {/* KPI SUMMARY */}
      <div className="admin-logs-kpis">
        <div className="logs-kpi-card">
          <span className="kpi-label">Registros Visibles</span>
          <strong className="kpi-val">{filteredLogs.length}</strong>
        </div>
        <div className="logs-kpi-card">
          <span className="kpi-label">Eventos Hoy</span>
          <strong className="kpi-val kpi-orange">{todayCount}</strong>
        </div>
        <div className="logs-kpi-card">
          <span className="kpi-label">Módulos Activos</span>
          <strong className="kpi-val kpi-blue">{uniqueModules.length}</strong>
        </div>
        <div className="logs-kpi-card">
          <span className="kpi-label">Usuarios Registrados</span>
          <strong className="kpi-val kpi-green">{uniqueUsers.length}</strong>
        </div>
      </div>

      {/* FILTER BAR */}
      <div className="admin-logs-filters">
        <div className="logs-search-box">
          <Search size={17} />
          <input
            type="text"
            placeholder="Buscar por detalle, cliente, usuario, acción o factura..."
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
          />
        </div>

        <div className="logs-filter-group">
          <Layers size={15} />
          <select value={moduleFilter} onChange={e => setModuleFilter(e.target.value)}>
            <option value="ALL">Todos los Módulos</option>
            {uniqueModules.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>

        <div className="logs-filter-group">
          <Activity size={15} />
          <select value={actionFilter} onChange={e => setActionFilter(e.target.value)}>
            <option value="ALL">Todas las Acciones</option>
            {uniqueActions.map(a => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>

        <div className="logs-filter-group">
          <User size={15} />
          <select value={userFilter} onChange={e => setUserFilter(e.target.value)}>
            <option value="ALL">Todos los Usuarios</option>
            {uniqueUsers.map(name => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>

        <div className="logs-filter-group">
          <Calendar size={15} />
          <select value={dateFilter} onChange={e => setDateFilter(e.target.value)}>
            <option value="ALL">Cualquier Fecha</option>
            <option value="TODAY">Solo Hoy</option>
            <option value="7DAYS">Últimos 7 Días</option>
            <option value="CUSTOM">Fecha Específica</option>
          </select>
        </div>

        {dateFilter === 'CUSTOM' && (
          <input
            type="date"
            className="logs-date-input"
            value={customDate}
            onChange={e => setCustomDate(e.target.value)}
          />
        )}

        <div className="logs-filter-group">
          <RefreshCw size={15} />
          <select value={fetchLimit} onChange={e => setFetchLimit(Number(e.target.value))}>
            <option value={200}>Últimos 200</option>
            <option value={500}>Últimos 500</option>
            <option value={1000}>Últimos 1000</option>
          </select>
        </div>

        <button
          type="button"
          className={`logs-critical-toggle ${onlyCritical ? 'active' : ''}`}
          onClick={() => setOnlyCritical(prev => !prev)}
          title="Filtrar solo cancelaciones, edición de pagos, limpiezas, seguridad y cierres"
        >
          <ShieldAlert size={15} />
          <span>{onlyCritical ? 'Solo Críticos (Activo)' : 'Solo Críticos'}</span>
        </button>
      </div>

      {/* LOGS LIST */}
      <div className="admin-logs-table-wrap">
        {loadingLogs ? (
          <div className="admin-logs-loading">
            <Loader2 size={28} className="spin" />
            <span>Cargando bitácora...</span>
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="admin-logs-empty">
            No se encontraron registros con los filtros actuales.
          </div>
        ) : (
          <div className="admin-logs-list">
            {filteredLogs.map(log => {
              const isCrit = log.critical || isCriticalAuditAction(log.action);
              return (
              <div key={log.id} className={`admin-log-row ${isCrit ? 'is-critical-row' : ''}`}>
                <div className="log-row-top">
                  <div className="log-row-badges">
                    {isCrit && (
                      <span className="log-critical-pill">🚨 CRÍTICO</span>
                    )}
                    <span className="log-module-pill">{log.module || 'SISTEMA'}</span>
                    <span className={`log-action-pill ${getActionTone(log.action)}`}>
                      {log.action || 'EVENTO'}
                    </span>
                    {log.branchName && (
                      <span className="log-branch-pill">
                        <MapPin size={11} /> {log.branchName}
                      </span>
                    )}
                  </div>
                  <span className="log-timestamp">
                    {log.tsDate
                      ? log.tsDate.toLocaleString('es-HN', {
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                          hour12: true
                        })
                      : 'Sincronizando...'}
                  </span>
                </div>

                <div className="log-details">{log.details || 'Sin descripción'}</div>

                <div className="log-user-line">
                  <User size={13} />
                  <span>
                    <strong>{resolveUserName(log)}</strong>
                  </span>
                  {log.device && (
                    <span className="log-device-pill">
                      <Smartphone size={11} /> {log.device}
                    </span>
                  )}
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
