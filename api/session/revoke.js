import { FieldValue } from 'firebase-admin/firestore';
import { getAdminAuth, getAdminDb, isCallerAdmin } from '../_lib/firebaseAdmin.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Token requerido' });
    }
    const idToken = authHeader.slice(7).trim();
    const decoded = await getAdminAuth().verifyIdToken(idToken, true);
    const callerUid = decoded.uid;

    const db = getAdminDb();
    const callerSnap = await db.collection('users').doc(callerUid).get();
    const callerData = callerSnap.exists ? callerSnap.data() : {};

    if (!isCallerAdmin(callerData, decoded)) {
      return res.status(403).json({ error: 'Solo administradores pueden revocar sesiones.' });
    }

    const { mode = 'SINGLE', sessionId, targetUid, reason = 'Revocada por Administrador' } = req.body || {};
    const callerName = callerData?.name || decoded.email || callerUid;

    if (mode === 'ALL_USER' && targetUid) {
      const snap = await db
        .collection('active_sessions')
        .where('uid', '==', targetUid)
        .where('status', '==', 'ACTIVE')
        .get();

      const batch = db.batch();
      snap.forEach(d => {
        batch.update(d.ref, {
          status: 'REVOKED',
          revokedAt: FieldValue.serverTimestamp(),
          revokedBy: callerName,
          revokedReason: reason
        });
      });
      await batch.commit();
      await getAdminAuth().revokeRefreshTokens(targetUid);

      await db.collection('auditLogs').add({
        action: 'SESION_REVOCADA_TODAS',
        module: 'SEGURIDAD',
        details: `${callerName} revocó TODAS las sesiones (${snap.size}) de UID ${targetUid}. Motivo: ${reason}`,
        critical: true,
        user: { uid: callerUid, name: callerName, email: decoded.email || '' },
        timestamp: FieldValue.serverTimestamp()
      });

      return res.status(200).json({ success: true, revokedCount: snap.size });
    }

    if (!sessionId) {
      return res.status(400).json({ error: 'sessionId requerido para revocación individual.' });
    }

    const sesRef = db.collection('active_sessions').doc(sessionId);
    const sesSnap = await sesRef.get();
    if (!sesSnap.exists) {
      return res.status(404).json({ error: 'Sesión no encontrada.' });
    }
    const sesData = sesSnap.data();

    await sesRef.update({
      status: 'REVOKED',
      revokedAt: FieldValue.serverTimestamp(),
      revokedBy: callerName,
      revokedReason: reason
    });

    await db.collection('auditLogs').add({
      action: 'SESION_REVOCADA',
      module: 'SEGURIDAD',
      details: `${callerName} cerró remotamente la sesión de ${sesData.userName} (${sesData.deviceLabel || sesData.deviceId})`,
      critical: true,
      user: { uid: callerUid, name: callerName, email: decoded.email || '' },
      timestamp: FieldValue.serverTimestamp()
    });

    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('Error en /api/session/revoke:', err);
    return res.status(500).json({ error: err.message || 'Error revocando sesión' });
  }
}
