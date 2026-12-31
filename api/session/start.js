import crypto from 'crypto';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  try {
    const { FieldValue } = await import('firebase-admin/firestore');
    const {
      getAdminAuth,
      getAdminDb,
      getClientIp,
      getRoleSessionPolicy,
      isCallerAdmin
    } = await import('../_lib/firebaseAdmin.js');
    const { evaluateSchedulePolicy } = await import('../_lib/policyEngine.js');

    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Token de autorización requerido' });
    }
    const idToken = authHeader.slice(7).trim();
    const decoded = await getAdminAuth().verifyIdToken(idToken, true);
    const uid = decoded.uid;

    const db = getAdminDb();
    const ip = getClientIp(req);
    const userAgent = (req.headers['user-agent'] || 'Desconocido').slice(0, 300);
    const { deviceId, deviceLabel, existingSessionId } = req.body || {};

    if (!deviceId || typeof deviceId !== 'string') {
      return res.status(400).json({ error: 'deviceId requerido' });
    }

    // 1. Verificar perfil de usuario
    const userSnap = await db.collection('users').doc(uid).get();
    const userData = userSnap.exists ? userSnap.data() : null;
    if (!userSnap.exists || userData?.active === false) {
      return res.status(403).json({ error: 'Cuenta inactiva o sin perfil autorizado.', code: 'ACCOUNT_SUSPENDED' });
    }

    const adminFlag = isCallerAdmin(userData, decoded);
    const roleUpper = adminFlag ? 'ADMIN' : (userData.role || 'GUEST').toString().trim().toUpperCase();
    const userName = (userData.name || decoded.email?.split('@')[0] || 'Usuario').trim();

    // 2. Verificar bloqueos por cuenta, dispositivo o IP
    const blocksSnap = await db.collection('blocked_entities').where('active', '==', true).get();
    for (const bDoc of blocksSnap.docs) {
      const b = bDoc.data();
      if (
        (b.type === 'USER' && b.value === uid) ||
        (b.type === 'DEVICE' && b.value === deviceId) ||
        (b.type === 'IP' && b.value === ip)
      ) {
        await db.collection('auditLogs').add({
          action: 'ACCESO_BLOQUEADO',
          module: 'SEGURIDAD',
          details: `Acceso bloqueado (${b.type}: ${b.value}) para ${userName} desde IP ${ip}`,
          critical: true,
          device: deviceLabel || deviceId,
          user: { uid, name: userName, email: decoded.email || '' },
          timestamp: FieldValue.serverTimestamp()
        });
        return res.status(403).json({
          error: b.reason || 'Acceso bloqueado por el administrador.',
          code: 'ENTITY_BLOCKED'
        });
      }
    }

    // 2.5 Evaluar horario permitido en servidor (America/Tegucigalpa)
    const sched = await evaluateSchedulePolicy({
      uid,
      role: roleUpper,
      branchId: userData.assignedBranchId || null,
      isAdmin: adminFlag
    });
    if (!sched.allowed) {
      await db.collection('auditLogs').add({
        action: 'FUERA_DE_HORARIO',
        module: 'SEGURIDAD',
        details: `Acceso denegado fuera de horario para ${userName}: ${sched.reason}`,
        critical: true,
        device: deviceLabel || deviceId,
        user: { uid, name: userName, email: decoded.email || '' },
        timestamp: FieldValue.serverTimestamp()
      });
      return res.status(403).json({
        error: `Acceso fuera de horario autorizado (${sched.reason}).`,
        code: 'OUTSIDE_SCHEDULE'
      });
    }

    // 3. Política de sesión por rol + posible override en app_config/security
    const policy = getRoleSessionPolicy(roleUpper);
    if (roleUpper !== 'COCINERO') {
      const secSnap = await db.collection('app_config').doc('security').get();
      if (secSnap.exists && secSnap.data()?.inactivityTimeoutMinutes !== undefined) {
        policy.inactivityTimeoutMinutes = Number(secSnap.data().inactivityTimeoutMinutes);
      }
    }

    // 4. Device Binding (estricto para COCINERO: requiere aprobación explícita)
    const devRef = db.collection('authorized_devices').doc(deviceId);
    const devSnap = await devRef.get();
    let deviceStatus = 'APPROVED';

    if (devSnap.exists) {
      const devData = devSnap.data();
      deviceStatus = devData.status || 'PENDING';
      await devRef.set(
        {
          lastIp: ip,
          lastUserAgent: userAgent,
          lastSeenAt: FieldValue.serverTimestamp(),
          lastUid: uid,
          lastUserName: userName
        },
        { merge: true }
      );
    } else {
      deviceStatus = policy.requiresDeviceApproval ? 'PENDING' : 'REGISTERED';
      await devRef.set({
        deviceId,
        label: deviceLabel || 'Dispositivo sin etiqueta',
        role: roleUpper,
        boundUid: uid,
        userName,
        branchId: userData.assignedBranchId || null,
        branchName: userData.assignedBranchName || null,
        status: deviceStatus,
        lastIp: ip,
        lastUserAgent: userAgent,
        createdAt: FieldValue.serverTimestamp(),
        lastSeenAt: FieldValue.serverTimestamp()
      });

      if (policy.requiresDeviceApproval) {
        await db.collection('auditLogs').add({
          action: 'DISPOSITIVO_PENDIENTE',
          module: 'SEGURIDAD',
          details: `Nuevo dispositivo de Cocina (${deviceId} · ${deviceLabel || 'Tablet'}) esperando aprobación para ${userName}`,
          critical: true,
          device: deviceLabel || deviceId,
          user: { uid, name: userName, email: decoded.email || '' },
          timestamp: FieldValue.serverTimestamp()
        });
      }
    }

    if (deviceStatus === 'BLOCKED') {
      return res.status(403).json({
        error: 'Este dispositivo fue bloqueado por el administrador.',
        code: 'DEVICE_BLOCKED',
        deviceStatus
      });
    }

    if (policy.requiresDeviceApproval && deviceStatus !== 'APPROVED') {
      return res.status(200).json({
        sessionId: null,
        policy,
        deviceStatus: 'PENDING',
        deviceId
      });
    }

    // 5. Reutilizar sesión activa válida si coincide dispositivo y no fue revocada
    let sessionId = null;
    if (existingSessionId && typeof existingSessionId === 'string') {
      const prevSnap = await db.collection('active_sessions').doc(existingSessionId).get();
      if (prevSnap.exists) {
        const prev = prevSnap.data();
        const notExpired = prev.expiresAtMs ? Date.now() < prev.expiresAtMs : true;
        if (prev.uid === uid && prev.deviceId === deviceId && prev.status === 'ACTIVE' && notExpired) {
          sessionId = existingSessionId;
          await db.collection('active_sessions').doc(sessionId).update({
            ip,
            userAgent,
            role: roleUpper,
            lastHeartbeatAt: FieldValue.serverTimestamp(),
            lastActivityAt: FieldValue.serverTimestamp()
          });
        }
      }
    }

    // 6. Crear nueva sesión en active_sessions si no había una activa reutilizable
    if (!sessionId) {
      sessionId = `SES-${crypto.randomBytes(12).toString('hex')}`;
      const expiresAtMs = Date.now() + policy.sessionMaxHours * 60 * 60 * 1000;
      await db.collection('active_sessions').doc(sessionId).set({
        sessionId,
        uid,
        userName,
        email: decoded.email || '',
        role: roleUpper,
        branchId: userData.assignedBranchId || null,
        branchName: userData.assignedBranchName || null,
        deviceId,
        deviceLabel: deviceLabel || 'Dispositivo',
        ip,
        userAgent,
        status: 'ACTIVE',
        expiresAtMs,
        createdAt: FieldValue.serverTimestamp(),
        lastActivityAt: FieldValue.serverTimestamp(),
        lastHeartbeatAt: FieldValue.serverTimestamp()
      });
    }

    return res.status(200).json({
      sessionId,
      policy,
      deviceStatus: 'APPROVED',
      deviceId,
      role: roleUpper
    });
  } catch (err) {
    console.error('Error en /api/session/start:', err);
    if (err.code === 'auth/id-token-revoked' || err.code === 'auth/argument-error') {
      return res.status(401).json({ error: 'Sesión revocada o token inválido.', revoked: true });
    }
    return res.status(500).json({ error: err.message || 'Error iniciando sesión segura' });
  }
}
