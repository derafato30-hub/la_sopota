import React, { useState, useEffect, useRef } from 'react';
import { 
  Users, Plus, Edit, Shield, Lock, Ban, CheckCircle, 
  Trash2, Mail, Save, X, KeyRound, Copy, Loader2
} from 'lucide-react';
import { collection, query, getDocs, doc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import { initializeApp } from 'firebase/app';
import { getAuth, createUserWithEmailAndPassword, sendPasswordResetEmail } from 'firebase/auth';
import { db, auth as primaryAuth } from '../firebase';

import { useAuth } from '../context/AuthContext';
import { logAuditAction } from '../utils/auditLogger';
import { toast } from 'sonner';

// Firebase config for secondary app
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID
};

const MODULES = [
  { id: 'dashboard', name: 'Dashboard Principal' },
  { id: 'pos', name: 'Punto de Venta (POS)' },
  { id: 'express', name: 'La Sopota Express' },
  { id: 'menu', name: 'Menú General' },
  { id: 'menu_dia', name: 'Men del Da' },
  { id: 'cocina', name: 'KDS (Cocina)' },
  { id: 'clientes', name: 'Cuentas por Cobrar' },
  { id: 'facturas', name: 'Historial de Facturas' },
  { id: 'gastos', name: 'Gastos y Cierre' },
  { id: 'finanzas', name: 'Finanzas' },
  { id: 'club', name: 'Club de Cadetes' },
  { id: 'colaboradores', name: 'Administrar Colaboradores' }
];

export default function Colaboradores({ embedded = false }) {
  const { currentUser } = useAuth();
  

  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  
  // Modals state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showPermsModal, setShowPermsModal] = useState(null); // stores the user object
  const [branches, setBranches] = useState([]);
  const [editBranchId, setEditBranchId] = useState('');
  
  // Create form
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newIdentity, setNewIdentity] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newRole, setNewRole] = useState('CAJERO');
  const [newPassword, setNewPassword] = useState('Sopota2026');
  const [isCreating, setIsCreating] = useState(false);

  // Edit Permissions form
  const [editPerms, setEditPerms] = useState({});

  // Temp password modal state
  const [resettingUid, setResettingUid] = useState(null);
  const resetLockRef = useRef(false);
  const [tempPasswordModal, setTempPasswordModal] = useState(null); // { user, tempPassword }

  useEffect(() => {
    fetchUsers();
    fetchBranches();
  }, []);

  const fetchBranches = async () => {
    try {
      const snap = await getDocs(collection(db, 'express_branches'));
      const list = [];
      snap.forEach(d => list.push({ id: d.id, ...d.data() }));
      setBranches(list);
    } catch(e) {
      console.error(e);
    }
  };

  const fetchUsers = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(collection(db, 'users'));
      const uList = [];
      snap.forEach(doc => uList.push({ uid: doc.id, ...doc.data() }));
      setUsers(uList);
    } catch (e) {
      console.error(e);
      toast.error('Error al cargar usuarios');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    setIsCreating(true);
    
    try {
      // 1. Initialize secondary app to create user without logging out admin
      let secondaryApp;
      let secondaryAuth;
      try {
        secondaryApp = initializeApp(firebaseConfig, 'SecondaryApp');
        secondaryAuth = getAuth(secondaryApp);
      } catch (err) {
        // App might already be initialized if they open modal twice
        secondaryApp = initializeApp(firebaseConfig, 'SecondaryApp' + Date.now());
        secondaryAuth = getAuth(secondaryApp);
      }

      // 2. Create Auth User
      const userCredential = await createUserWithEmailAndPassword(secondaryAuth, newEmail, newPassword);
      const newUid = userCredential.user.uid;

      // 3. Define default permissions based on role
      const defaultPerms = {};
      if (newRole === 'ADMIN') {
        defaultPerms['*'] = true;
      } else if (newRole === 'CAJERO') {
        defaultPerms['pos'] = true;
        defaultPerms['clientes'] = true;
      } else if (newRole === 'COCINERO') {
        defaultPerms['cocina'] = true;
      }

      // 4. Save to Firestore `users`
      await setDoc(doc(db, 'users', newUid), {
        email: newEmail,
        name: newName,
        role: newRole,
        phone: newPhone,
        identity: newIdentity,
        address: newAddress,
        permissions: defaultPerms,
        requirePasswordChange: true,
        active: true,
        createdAt: new Date()
      });

      await logAuditAction(
        'CREAR_COLABORADOR',
        'COLABORADORES',
        `Nuevo colaborador creado: ${newName} (${newRole})`,
        currentUser,
        { critical: true }
      );

      toast.success('Usuario creado. Se requerir cambio de contrasea al ingresar.');
      setShowCreateModal(false);
      
      // Reset form
      setNewEmail(''); setNewName(''); setNewPhone(''); setNewIdentity(''); setNewAddress(''); setNewPassword('Sopota2026');
      fetchUsers();
      
    } catch (error) {
      console.error(error);
      toast.error('Error creando usuario: ' + error.message);
    } finally {
      setIsCreating(false);
    }
  };

  const handleToggleActive = async (uid, currentStatus) => {
    try {
      const target = users.find(u => u.uid === uid);
      await updateDoc(doc(db, 'users', uid), { active: !currentStatus });
      await logAuditAction(
        currentStatus ? 'SUSPENDER_COLABORADOR' : 'REACTIVAR_COLABORADOR',
        'COLABORADORES',
        `${currentStatus ? 'Suspendió' : 'Reactivó'} la cuenta de ${target?.name || target?.email || uid}`,
        currentUser,
        { critical: true }
      );
      toast.success(currentStatus ? 'Usuario suspendido' : 'Usuario reactivado');
      fetchUsers();
    } catch (e) {
      toast.error('Error actualizando estado');
    }
  };

  const handleSendReset = async (email) => {
    try {
      await sendPasswordResetEmail(primaryAuth, email);
      toast.success(`Correo de recuperacin enviado a ${email}`);
    } catch (e) {
      toast.error('Error enviando correo: ' + e.message);
    }
  };

  const handleGenerateTempPassword = async (u) => {
    if (resetLockRef.current) return;
    if (!window.confirm(`¿Generar una contraseña temporal nueva para ${u.name || u.email}?\n\nSu contraseña actual dejará de funcionar y al iniciar sesión se le pedirá crear una nueva.`)) {
      return;
    }

    resetLockRef.current = true;
    setResettingUid(u.uid);
    try {
      const idToken = await currentUser.getIdToken();
      const resp = await fetch('/api/reset-user-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({ targetUid: u.uid })
      });

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'No se pudo generar la contraseña temporal');
      }

      setTempPasswordModal({ user: u, tempPassword: data.tempPassword });
      toast.success(`Contraseña temporal generada para ${u.name || u.email}`);
      fetchUsers();
    } catch (err) {
      console.error(err);
      toast.error(err.message || 'Error generando contraseña temporal');
    } finally {
      resetLockRef.current = false;
      setResettingUid(null);
    }
  };

  const openPermsModal = (u) => {
    setShowPermsModal(u);
    setEditPerms(u.permissions || {});
    setEditBranchId(u.assignedBranchId || '');
  };

  const togglePermission = (modId) => {
    setEditPerms(prev => ({
      ...prev,
      [modId]: !prev[modId]
    }));
  };

  const savePermissions = async () => {
    try {
      const targetBranch = branches.find(b => b.id === editBranchId);
      await updateDoc(doc(db, 'users', showPermsModal.uid), {
        permissions: editPerms,
        assignedBranchId: editBranchId || null,
        assignedBranchName: targetBranch ? targetBranch.name : null
      });
      await logAuditAction(
        'ACTUALIZAR_PERMISOS',
        'COLABORADORES',
        `Actualizó permisos/sucursal de ${showPermsModal.name || showPermsModal.email}${targetBranch ? ` (Sucursal: ${targetBranch.name})` : ''}`,
        currentUser,
        { critical: true }
      );
      try {
        const idToken = await currentUser.getIdToken();
        const roleUpper = (showPermsModal.role || '').toUpperCase();
        await fetch('/api/security/manage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
          body: JSON.stringify({
            action: 'SYNC_USER_CLAIMS',
            payload: {
              targetUid: showPermsModal.uid,
              role: roleUpper || 'CAJERO',
              isAdmin: roleUpper === 'ADMIN' || editPerms['*'] === true || editPerms['SUPERUSUARIO'] === true,
              branchId: editBranchId || null
            }
          })
        });
      } catch {}
      toast.success('Permisos y sucursal actualizados');
      setShowPermsModal(null);
      fetchUsers();
    } catch (e) {
      toast.error('Error guardando permisos');
    }
  };

  return (
    <div style={{ padding: embedded ? '0.25rem' : '2rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem' }}>
        <div>
          <h1 style={{ fontSize: '2rem', margin: 0, color: 'var(--text-color)' }}>Colaboradores</h1>
          <p style={{ color: 'var(--text-secondary)' }}>Gestiona los accesos y contraseas de tu equipo.</p>
        </div>
        <button className="btn-primary" onClick={() => setShowCreateModal(true)}>
          <Plus size={20} /> Nuevo Colaborador
        </button>
      </div>

      <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border-color)', backgroundColor: 'var(--bg-color)' }}>
              <th style={{ padding: '1rem' }}>Usuario</th>
              <th style={{ padding: '1rem' }}>Datos Personales</th>
              <th style={{ padding: '1rem' }}>Rol Asignado</th>
              <th style={{ padding: '1rem' }}>Estado</th>
              <th style={{ padding: '1rem' }}>Seguridad</th>
              <th style={{ padding: '1rem', textAlign: 'center' }}>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan="6" style={{ padding: '2rem', textAlign: 'center' }}>Cargando usuarios...</td></tr>
            ) : users.length === 0 ? (
              <tr><td colSpan="6" style={{ padding: '2rem', textAlign: 'center' }}>No hay usuarios registrados.</td></tr>
            ) : users.map(u => (
              <tr key={u.uid} style={{ borderBottom: '1px solid var(--border-color)' }}>
                <td style={{ padding: '1rem' }}>
                  <div style={{ fontWeight: 'bold' }}>{u.name || 'Sin Nombre'}</div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{u.email}</div>
                  {u.assignedBranchName && (
                    <div style={{ fontSize: '0.75rem', color: '#10b981', fontWeight: 700, marginTop: '3px' }}>
                      📍 {u.assignedBranchName}
                    </div>
                  )}
                </td>
                <td style={{ padding: '1rem', fontSize: '0.85rem' }}>
                  {u.identity && <div><strong>DNI:</strong> {u.identity}</div>}
                  {u.phone && <div><strong>Tel:</strong> {u.phone}</div>}
                  {u.address && <div style={{ color: 'var(--text-secondary)' }}>{u.address}</div>}
                  {(!u.identity && !u.phone) && <span style={{ color: 'var(--text-secondary)' }}>N/A</span>}
                </td>
                <td style={{ padding: '1rem' }}>
                  <span className="badge" style={{ backgroundColor: 'var(--primary-color)', color: 'white' }}>
                    {u.role || 'GUEST'}
                  </span>
                </td>
                <td style={{ padding: '1rem' }}>
                  {u.active !== false ? (
                    <span style={{ color: '#4CAF50', display: 'flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.9rem' }}><CheckCircle size={16}/> Activo</span>
                  ) : (
                    <span style={{ color: '#f44336', display: 'flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.9rem' }}><Ban size={16}/> Suspendido</span>
                  )}
                </td>
                <td style={{ padding: '1rem' }}>
                  {u.requirePasswordChange ? (
                    <div style={{ color: '#FF9800', fontSize: '0.85rem', marginBottom: '0.25rem' }}>⚠️ Clave Temporal</div>
                  ) : (
                    <div style={{ color: '#4CAF50', fontSize: '0.85rem', marginBottom: '0.25rem' }}>✓ Clave Privada</div>
                  )}
                  
                  
                </td>
                <td style={{ padding: '1rem', display: 'flex', gap: '0.5rem', justifyContent: 'center', flexWrap: 'wrap' }}>
                  <button className="icon-btn" title="Editar Permisos" onClick={() => openPermsModal(u)}>
                    <Shield size={20} color="#2196F3" />
                  </button>
                  {u.uid !== currentUser?.uid && (
                    <button
                      className="icon-btn"
                      title="Generar Contraseña Temporal"
                      disabled={resettingUid === u.uid}
                      onClick={() => handleGenerateTempPassword(u)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '0.3rem 0.6rem',
                        borderRadius: '8px',
                        background: 'rgba(249, 115, 22, 0.16)',
                        border: '1px solid rgba(251, 146, 60, 0.5)',
                        color: '#fb923c',
                        fontSize: '0.78rem',
                        fontWeight: 800
                      }}
                    >
                      {resettingUid === u.uid ? <Loader2 size={16} className="spin" /> : <KeyRound size={16} />}
                      <span>Clave Temporal</span>
                    </button>
                  )}
                  <button className="icon-btn" title="Enviar correo de recuperación" onClick={() => handleSendReset(u.email)}>
                    <Mail size={20} color="#FF9800" />
                  </button>
                  <button className="icon-btn" title={u.active !== false ? "Suspender" : "Reactivar"} onClick={() => handleToggleActive(u.uid, u.active !== false)}>
                    <Ban size={20} color={u.active !== false ? "#f44336" : "#4CAF50"} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* CREATE MODAL */}
      {showCreateModal && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '400px' }}>
            <div className="modal-header">
              <h2>Nuevo Colaborador</h2>
              <button className="icon-btn" onClick={() => setShowCreateModal(false)}><X size={24}/></button>
            </div>
            <form onSubmit={handleCreateUser} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div className="form-group">
                <label>Nombre Completo</label>
                <input type="text" required value={newName} onChange={e => setNewName(e.target.value)} />
              </div>
              <div className="form-group">
                <label>Correo Electrnico</label>
                <input type="email" required value={newEmail} onChange={e => setNewEmail(e.target.value)} />
              </div>
              
              <div className="form-group">
                <label>Nmero de Identidad</label>
                <input type="text" placeholder="Ej. 0801-1990-12345" value={newIdentity} onChange={e => setNewIdentity(e.target.value)} />
              </div>
              <div className="form-group">
                <label>Telfono</label>
                <input type="tel" placeholder="Ej. 9988-7766" value={newPhone} onChange={e => setNewPhone(e.target.value)} />
              </div>
              <div className="form-group">
                <label>Direccin Exacta</label>
                <textarea rows="2" placeholder="Direccin de residencia..." value={newAddress} onChange={e => setNewAddress(e.target.value)}></textarea>
              </div>

              <div className="form-group">
                <label>Rol Inicial (Plantilla de Permisos)</label>
                <select value={newRole} onChange={e => setNewRole(e.target.value)}>
                  <option value="CAJERO">Cajero</option>
                  <option value="COCINERO">Cocina / KDS</option>
                  <option value="ADMIN">Administrador (Acceso Total)</option>
                </select>
              </div>
              <div className="form-group">
                <label>Contrasea Temporal</label>
                <input type="text" required value={newPassword} onChange={e => setNewPassword(e.target.value)} />
                <small style={{ color: 'var(--text-secondary)' }}>El usuario deber cambiarla obligatoriamente al entrar.</small>
              </div>
              
              <button type="submit" className="btn-primary" disabled={isCreating}>
                {isCreating ? 'Creando...' : 'Crear Usuario'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* PERMISSIONS MODAL */}
      {showPermsModal && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '500px' }}>
            <div className="modal-header">
              <h2>Permisos de {showPermsModal.name}</h2>
              <button className="icon-btn" onClick={() => setShowPermsModal(null)}><X size={24}/></button>
            </div>
            
            {editPerms['*'] ? (
              <div style={{ padding: '1rem', backgroundColor: 'rgba(76, 175, 80, 0.1)', color: '#4CAF50', borderRadius: '8px', marginBottom: '1rem', textAlign: 'center' }}>
                <strong>Este usuario tiene LLAVE MAESTRA (Acceso a todo).</strong>
                <button className="btn-secondary" style={{ marginTop: '0.5rem' }} onClick={() => setEditPerms({})}>Quitar Llave Maestra</button>
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
                {MODULES.map(mod => (
                  <label key={mod.id} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                    <input 
                      type="checkbox" 
                      checked={!!editPerms[mod.id]} 
                      onChange={() => togglePermission(mod.id)} 
                      style={{ transform: 'scale(1.2)' }}
                    />
                    {mod.name}
                  </label>
                ))}
              </div>
            )}
            
            <div style={{ marginTop: '1rem', marginBottom: '1.25rem', background: 'var(--bg-color)', padding: '0.85rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
              <label style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', fontWeight: 700, display: 'block', marginBottom: '0.4rem' }}>
                📍 Sucursal Asignada para La Sopota Express:
              </label>
              <select
                className="input-field"
                value={editBranchId}
                onChange={e => setEditBranchId(e.target.value)}
                style={{ width: '100%', padding: '0.5rem', fontWeight: 600 }}
              >
                <option value="">-- Sin Sucursal Asignada (Usar Principal) --</option>
                {branches.map(b => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
              <small style={{ color: 'var(--text-secondary)', display: 'block', marginTop: '4px', fontSize: '0.78rem' }}>
                Los cajeros quedarán bloqueados a esta sucursal fija y no podrán cambiarla.
              </small>
            </div>

            <button className="btn-primary" style={{ width: '100%' }} onClick={savePermissions}>
              <Save size={20} /> Guardar Permisos y Sucursal
            </button>
          </div>
        </div>
      )}

      {/* MODAL CONTRASEÑA TEMPORAL GENERADA */}
      {tempPasswordModal && (
        <div className="modal-overlay" style={{ zIndex: 9999 }}>
          <div className="modal-content" style={{ maxWidth: '440px', textAlign: 'center', borderRadius: '22px', padding: '1.75rem' }}>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button className="icon-btn" onClick={() => setTempPasswordModal(null)}><X size={22} /></button>
            </div>

            <div style={{
              width: '64px', height: '64px', margin: '0 auto 1rem', borderRadius: '18px',
              background: 'rgba(249, 115, 22, 0.2)', border: '1.5px solid rgba(251, 146, 60, 0.6)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fb923c'
            }}>
              <KeyRound size={32} />
            </div>

            <h2 style={{ margin: '0 0 0.4rem 0' }}>Contraseña Temporal Lista</h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '1.25rem' }}>
              Entrégale esta clave temporal a <strong>{tempPasswordModal.user.name || tempPasswordModal.user.email}</strong>. Al ingresar, el sistema le pedirá cambiarla obligatoriamente.
            </p>

            <div style={{
              background: 'rgba(15, 23, 42, 0.85)', border: '1.5px solid rgba(251, 146, 60, 0.5)',
              borderRadius: '14px', padding: '1rem', marginBottom: '1.25rem'
            }}>
              <div style={{ fontSize: '0.78rem', color: '#94a3b8', marginBottom: '0.25rem' }}>
                Usuario: {tempPasswordModal.user.email}
              </div>
              <div style={{ fontSize: '1.8rem', fontWeight: 900, letterSpacing: '0.06em', color: '#fb923c', userSelect: 'all' }}>
                {tempPasswordModal.tempPassword}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              <button
                type="button"
                className="btn-primary"
                style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}
                onClick={() => {
                  navigator.clipboard.writeText(tempPasswordModal.tempPassword);
                  toast.success('Contraseña temporal copiada al portapapeles');
                }}
              >
                <Copy size={18} /> Copiar Solo Clave
              </button>
              <button
                type="button"
                className="btn-secondary"
                style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}
                onClick={() => {
                  const msg = `Hola ${tempPasswordModal.user.name || ''}, tu contraseña temporal para La Sopota es: ${tempPasswordModal.tempPassword}\nCorreo: ${tempPasswordModal.user.email}\nAl iniciar sesión el sistema te pedirá crear una contraseña nueva.`;
                  navigator.clipboard.writeText(msg);
                  toast.success('Mensaje para WhatsApp copiado');
                }}
              >
                <Copy size={18} /> Copiar Mensaje Completo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
