import crypto from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminAuth, getAdminDb, isCallerAdmin } from './_lib/firebaseAdmin.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Token de autorización requerido' });
    }

    const idToken = authHeader.slice(7).trim();
    const auth = getAdminAuth();
    const decodedToken = await auth.verifyIdToken(idToken, true);
    const callerUid = decodedToken.uid;
    const callerEmail = decodedToken.email || '';

    const db = getAdminDb();
    const callerSnap = await db.collection('users').doc(callerUid).get();
    const callerData = callerSnap.exists ? callerSnap.data() : {};

    if (!isCallerAdmin(callerData, decodedToken)) {
      return res.status(403).json({ error: 'No tienes permisos de administrador para cambiar contraseñas.' });
    }

    const { targetUid } = req.body || {};
    if (!targetUid || typeof targetUid !== 'string') {
      return res.status(400).json({ error: 'UID de usuario objetivo inválido.' });
    }
    if (targetUid === callerUid) {
      return res.status(400).json({ error: 'No puedes generar una clave temporal para tu propia cuenta activa.' });
    }

    const targetUserSnap = await db.collection('users').doc(targetUid).get();
    const targetUserData = targetUserSnap.exists ? targetUserSnap.data() : {};

    const tempPassword = `Sopota-${crypto.randomBytes(4).toString('hex')}!`;

    await auth.updateUser(targetUid, {
      password: tempPassword
    });
    await auth.revokeRefreshTokens(targetUid);

    const sesSnap = await db
      .collection('active_sessions')
      .where('uid', '==', targetUid)
      .where('status', '==', 'ACTIVE')
      .get();
    if (!sesSnap.empty) {
      const batch = db.batch();
      sesSnap.forEach((d) =>
        batch.update(d.ref, {
          status: 'REVOKED',
          revokedAt: FieldValue.serverTimestamp(),
          revokedBy: callerData?.name || callerEmail || callerUid,
          revokedReason: 'PASSWORD_RESET_BY_ADMIN'
        })
      );
      await batch.commit();
    }

    await db.collection('users').doc(targetUid).set(
      {
        requirePasswordChange: true,
        tempPasswordSetAt: FieldValue.serverTimestamp(),
        tempPasswordSetBy: callerEmail || callerUid
      },
      { merge: true }
    );

    await db.collection('auditLogs').add({
      action: 'RESET_PASSWORD_TEMP',
      module: 'COLABORADORES',
      details: `Se generó contraseña temporal y se revocaron sesiones activas para ${targetUserData?.name || targetUserData?.email || targetUid}`,
      critical: true,
      user: {
        uid: callerUid,
        email: callerEmail,
        name: callerData?.name || callerEmail
      },
      timestamp: FieldValue.serverTimestamp()
    });

    return res.status(200).json({
      success: true,
      tempPassword
    });
  } catch (err) {
    console.error('Error en reset-user-password:', err);
    return res.status(500).json({
      error: err.message || 'Error interno al restablecer la contraseña'
    });
  }
}
