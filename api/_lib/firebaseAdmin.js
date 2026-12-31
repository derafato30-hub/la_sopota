import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

function parseServiceAccount(raw) {
  let cleaned = String(raw || '').trim();
  if (
    (cleaned.startsWith("'") && cleaned.endsWith("'")) ||
    (cleaned.startsWith('"') && cleaned.endsWith('"') && !cleaned.startsWith('{"'))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }

  const attempts = [
    () => JSON.parse(cleaned),
    () => JSON.parse(cleaned.replace(/\r?\n/g, '\\n')),
    () => JSON.parse(Buffer.from(cleaned, 'base64').toString('utf8'))
  ];

  for (const attempt of attempts) {
    try {
      const parsed = attempt();
      if (parsed && typeof parsed === 'object' && parsed.private_key && parsed.client_email) {
        parsed.private_key = String(parsed.private_key).replace(/\\n/g, '\n');
        return parsed;
      }
    } catch {}
  }

  throw new Error(
    'FIREBASE_SERVICE_ACCOUNT en Vercel no es un JSON completo válido (revisa que hayas pegado todo el archivo .json desde "{" hasta "}", sin recortarlo).'
  );
}

export function getAdminApp() {
  if (getApps().length > 0) {
    return getApps()[0];
  }
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT no está configurado en Vercel.');
  }
  const sa = parseServiceAccount(raw);
  return initializeApp({ credential: cert(sa) });
}

export function getAdminAuth() {
  getAdminApp();
  return getAuth();
}

export function getAdminDb() {
  getAdminApp();
  return getFirestore();
}

export function isCallerAdmin(userDocData, decodedToken) {
  if (decodedToken?.isAdmin === true) return true;
  const roleUpper = (userDocData?.role || '').toString().trim().toUpperCase();
  const perms = userDocData?.permissions || {};
  return (
    roleUpper === 'ADMIN' ||
    roleUpper === 'SUPERADMIN' ||
    roleUpper === 'ADMINISTRADOR' ||
    roleUpper === 'OWNER' ||
    perms['*'] === true ||
    perms['SUPERUSUARIO'] === true
  );
}

export function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) {
    return xff.split(',')[0].trim();
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.length > 0) {
    return realIp.trim();
  }
  return req.socket?.remoteAddress || 'IP Desconocida';
}

export function getRoleSessionPolicy(roleUpper) {
  if (['ADMIN', 'SUPERADMIN', 'ADMINISTRADOR', 'OWNER'].includes(roleUpper)) {
    return {
      inactivityTimeoutMinutes: 15,
      sessionMaxHours: 12,
      requiresDeviceApproval: false,
      heartbeatIntervalSeconds: 60
    };
  }
  if (roleUpper === 'COCINERO') {
    return {
      inactivityTimeoutMinutes: 0, // KDS usa Heartbeat + Device Binding + Horario
      sessionMaxHours: 14,
      requiresDeviceApproval: true,
      heartbeatIntervalSeconds: 60
    };
  }
  return {
    inactivityTimeoutMinutes: 30,
    sessionMaxHours: 12,
    requiresDeviceApproval: false,
    heartbeatIntervalSeconds: 60
  };
}
