import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';

let activeAuditUserName = '';

export const setAuditUserName = (name) => {
  activeAuditUserName = (name || '').trim();
};

export const getDeviceSummary = () => {
  if (typeof navigator === 'undefined') return 'Dispositivo Desconocido';
  const ua = navigator.userAgent || '';

  let os = 'PC';
  if (/android/i.test(ua)) os = 'Android';
  else if (/ipad|tablet/i.test(ua)) os = 'iPad/Tablet';
  else if (/iphone|ipod/i.test(ua)) os = 'iPhone';
  else if (/windows/i.test(ua)) os = 'Windows';
  else if (/macintosh|mac os x/i.test(ua)) os = 'Mac';
  else if (/linux/i.test(ua)) os = 'Linux';

  let browser = 'Navegador';
  if (/edg/i.test(ua)) browser = 'Edge';
  else if (/chrome|crios/i.test(ua) && !/edg/i.test(ua)) browser = 'Chrome';
  else if (/safari/i.test(ua) && !/chrome|crios/i.test(ua)) browser = 'Safari';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';

  const isMobile = /mobi|android|iphone/i.test(ua) || (typeof window !== 'undefined' && window.innerWidth <= 900);
  const formFactor = os === 'Android' ? (typeof window !== 'undefined' && window.innerWidth >= 768 ? 'Tablet' : 'Móvil') : (isMobile ? 'Móvil' : 'Escritorio');

  return `${os} (${formFactor}) · ${browser}`;
};

/**
 * Registra una acción en la bitácora de auditoría.
 * @param {string} action - El tipo de acción (Ej: 'NUEVA_VENTA', 'MODIFICACION_MENU', 'CIERRE_CAJA')
 * @param {string} module - El módulo donde ocurrió (Ej: 'POS', 'INVENTARIO')
 * @param {string} details - Descripción detallada (Ej: 'Pedido #123 cobrado en efectivo')
 * @param {object} user - Objeto del usuario actual (del AuthContext)
 */
export const logAuditAction = async (action, module, details, user) => {
  if (!user || !user.uid) {
    console.warn("Intento de auditoría sin usuario activo:", action);
    return;
  }

  const fallbackFromEmail = user.email ? user.email.split('@')[0] : 'Usuario';
  const resolvedName = user.name || activeAuditUserName || user.displayName || fallbackFromEmail;

  try {
    await addDoc(collection(db, 'auditLogs'), {
      action,
      module,
      details,
      user: {
        uid: user.uid,
        name: resolvedName,
        email: user.email || ''
      },
      timestamp: serverTimestamp()
    });
  } catch (error) {
    console.error("Error al registrar en la bitácora de auditoría:", error);
  }
};
