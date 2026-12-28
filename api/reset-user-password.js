import admin from 'firebase-admin';
import crypto from 'crypto';

function getFirebaseAdmin() {
  if (admin.apps.length > 0) {
    return admin.app();
  }

  const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!rawServiceAccount) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT no está configurado en las variables de entorno.');
  }

  const serviceAccount = JSON.parse(rawServiceAccount);
  if (serviceAccount.private_key) {
    serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
  }

  return admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
  });
}

function isCallerAdmin(userDocData, email = '') {
  const roleUpper = (userDocData?.role || '').toString().trim().toUpperCase();
  const perms = userDocData?.permissions || {};
  const emailLower = (email || '').toLowerCase().trim();

  return (
    roleUpper === 'ADMIN' ||
    roleUpper === 'SUPERADMIN' ||
    roleUpper === 'ADMINISTRADOR' ||
    roleUpper === 'OWNER' ||
    perms['*'] === true ||
    perms['SUPERUSUARIO'] === true ||
    perms['colaboradores'] === true ||
    emailLower.includes('admin') ||
    emailLower.includes('sopota') ||
    emailLower === 'elmermerino04@gmail.com'
  );
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  try {
    getFirebaseAdmin();

    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Token de autorización requerido' });
    }

    const idToken = authHeader.slice(7).trim();
    const decodedToken = await admin.auth().verifyIdToken(idToken);
    const callerUid = decodedToken.uid;
    const callerEmail = decodedToken.email || '';

    const db = admin.firestore();
    const callerSnap = await db.collection('users').doc(callerUid).get();
    const callerData = callerSnap.exists ? callerSnap.data() : {};

    if (!isCallerAdmin(callerData, callerEmail)) {
      return res.status(403).json({ error: 'No tienes permisos de administrador para cambiar contraseñas.' });
    }

    const { targetUid } = req.body || {};
    if (!targetUid || typeof targetUid !== 'string') {
      return res.status(400).json({ error: 'UID de usuario objetivo inválido.' });
    }

    const targetUserSnap = await db.collection('users').doc(targetUid).get();
    const targetUserData = targetUserSnap.exists ? targetUserSnap.data() : {};

    const randomDigits = crypto.randomInt(1000, 10000);
    const tempPassword = `Sopota${randomDigits}`;

    await admin.auth().updateUser(targetUid, {
      password: tempPassword
    });

    await db.collection('users').doc(targetUid).set(
      {
        requirePasswordChange: true,
        tempPasswordSetAt: admin.firestore.FieldValue.serverTimestamp(),
        tempPasswordSetBy: callerEmail || callerUid
      },
      { merge: true }
    );

    await db.collection('auditLogs').add({
      action: 'RESET_PASSWORD_TEMP',
      module: 'COLABORADORES',
      details: `Se generó contraseña temporal para ${targetUserData?.name || targetUserData?.email || targetUid}`,
      user: {
        uid: callerUid,
        email: callerEmail,
        name: callerData?.name || callerEmail
      },
      timestamp: admin.firestore.FieldValue.serverTimestamp()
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
