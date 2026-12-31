import { FieldValue } from 'firebase-admin/firestore';
import { getAdminAuth, getAdminDb, getClientIp, isCallerAdmin } from '../_lib/firebaseAdmin.js';
import { evaluateSchedulePolicy } from '../_lib/policyEngine.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Token requerido', revoked: true });
    }
    const idToken = authHeader.slice(7).trim();
    const decoded = await getAdminAuth().verifyIdToken(idToken, true);
    const uid = decoded.uid;

    const { sessionId, deviceId, activeInteraction } = req.body || {};
    if (!sessionId) {
      return res.status(400).json({ error: 'sessionId requerido', revoked: true });
    }

    const db = getAdminDb();
    const ip = getClientIp(req);

    // 1. Verificar sesión en active_sessions
    const sesRef = db.collection('active_sessions').doc(sessionId);
    const sesSnap = await sesRef.get();
    if (!sesSnap.exists) {
      return res.status(401).json({ error: 'Sesión no encontrada', revoked: true, reason: 'SESSION_MISSING' });
    }

    const ses = sesSnap.data();
    if (ses.uid !== uid || ses.status !== 'ACTIVE') {
      return res.status(401).json({
        error: 'Sesión revocada por un administrador.',
        revoked: true,
        reason: ses.revokedReason || 'REVOKED'
      });
    }

    if (ses.expiresAtMs && Date.now() >= ses.expiresAtMs) {
      await sesRef.update({ status: 'EXPIRED' });
      return res.status(401).json({ error: 'Sesión máxima expirada.', revoked: true, reason: 'EXPIRED' });
    }

    if (deviceId && ses.deviceId && ses.deviceId !== deviceId) {
      await sesRef.update({ status: 'REVOKED', revokedReason: 'DEVICE_MISMATCH' });
      return res.status(401).json({ error: 'Dispositivo no coincide con la sesión.', revoked: true, reason: 'DEVICE_MISMATCH' });
    }

    // 2. Verificar que el usuario siga activo y dispositivo no bloqueado
    const userSnap = await db.collection('users').doc(uid).get();
    if (!userSnap.exists || userSnap.data()?.active === false) {
      await sesRef.update({ status: 'REVOKED', revokedReason: 'ACCOUNT_SUSPENDED' });
      return res.status(403).json({ error: 'Cuenta suspendida.', revoked: true, reason: 'ACCOUNT_SUSPENDED' });
    }

    if (ses.deviceId) {
      const devSnap = await db.collection('authorized_devices').doc(ses.deviceId).get();
      if (devSnap.exists) {
        const dStatus = devSnap.data().status;
        if (dStatus === 'BLOCKED' || (ses.role === 'COCINERO' && dStatus !== 'APPROVED')) {
          await sesRef.update({ status: 'REVOKED', revokedReason: 'DEVICE_UNAUTHORIZED' });
          return res.status(403).json({ error: 'Dispositivo desautorizado.', revoked: true, reason: 'DEVICE_UNAUTHORIZED' });
        }
      }
    }

    const uData = userSnap.data();
    const sched = await evaluateSchedulePolicy({
      uid,
      role: ses.role || uData.role,
      branchId: ses.branchId || uData.assignedBranchId || null,
      isAdmin: isCallerAdmin(uData, decoded)
    });
    if (!sched.allowed && sched.enforceAutoLogout) {
      await sesRef.update({ status: 'REVOKED', revokedReason: 'OUTSIDE_SCHEDULE' });
      return res.status(403).json({ error: `Fuera de horario: ${sched.reason}`, revoked: true, reason: 'OUTSIDE_SCHEDULE' });
    }

    const updates = {
      ip,
      lastHeartbeatAt: FieldValue.serverTimestamp()
    };
    if (activeInteraction) {
      updates.lastActivityAt = FieldValue.serverTimestamp();
    }

    await sesRef.update(updates);
    return res.status(200).json({ ok: true, status: 'ACTIVE' });
  } catch (err) {
    console.error('Error en /api/session/heartbeat:', err);
    if (err.code === 'auth/id-token-revoked') {
      return res.status(401).json({ error: 'Token revocado.', revoked: true, reason: 'TOKEN_REVOKED' });
    }
    return res.status(500).json({ error: err.message || 'Error en heartbeat' });
  }
}
