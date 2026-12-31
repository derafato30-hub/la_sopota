import { FieldValue } from 'firebase-admin/firestore';
import { getAdminAuth, getAdminDb, isCallerAdmin } from '../_lib/firebaseAdmin.js';
import { syncIdentityClaims } from '../_lib/identityProvider.js';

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
      return res.status(403).json({ error: 'Acceso restringido a Administradores.' });
    }

    const callerName = callerData?.name || decoded.email || callerUid;
    const { action, payload = {} } = req.body || {};

    if (action === 'APPROVE_DEVICE' || action === 'BLOCK_DEVICE' || action === 'PENDING_DEVICE') {
      const { deviceId, label } = payload;
      if (!deviceId) return res.status(400).json({ error: 'deviceId requerido' });
      const nextStatus =
        action === 'APPROVE_DEVICE' ? 'APPROVED' : action === 'BLOCK_DEVICE' ? 'BLOCKED' : 'PENDING';

      await db.collection('authorized_devices').doc(deviceId).set(
        {
          status: nextStatus,
          ...(label ? { label } : {}),
          reviewedBy: callerName,
          reviewedAt: FieldValue.serverTimestamp()
        },
        { merge: true }
      );

      if (nextStatus === 'BLOCKED') {
        const sesSnap = await db
          .collection('active_sessions')
          .where('deviceId', '==', deviceId)
          .where('status', '==', 'ACTIVE')
          .get();
        const batch = db.batch();
        sesSnap.forEach(d =>
          batch.update(d.ref, {
            status: 'REVOKED',
            revokedAt: FieldValue.serverTimestamp(),
            revokedBy: callerName,
            revokedReason: 'DEVICE_BLOCKED'
          })
        );
        await batch.commit();
      }

      await db.collection('auditLogs').add({
        action: action,
        module: 'GESTION_TECNICA',
        details: `${callerName} cambió estado del dispositivo ${deviceId} a ${nextStatus}`,
        critical: true,
        user: { uid: callerUid, name: callerName, email: decoded.email || '' },
        timestamp: FieldValue.serverTimestamp()
      });

      return res.status(200).json({ success: true, status: nextStatus });
    }

    if (action === 'RENAME_DEVICE') {
      const { deviceId, label } = payload;
      if (!deviceId || !label) return res.status(400).json({ error: 'deviceId y label requeridos' });
      await db.collection('authorized_devices').doc(deviceId).set({ label: label.trim() }, { merge: true });
      return res.status(200).json({ success: true });
    }

    if (action === 'BLOCK_ENTITY') {
      const { type, value, reason = 'Bloqueado por Administrador' } = payload;
      if (!['USER', 'DEVICE', 'IP'].includes(type) || !value) {
        return res.status(400).json({ error: 'Tipo o valor inválido' });
      }
      const blockId = `${type}_${value}`.replace(/[^a-zA-Z0-9_.-]/g, '_');
      await db.collection('blocked_entities').doc(blockId).set({
        type,
        value,
        reason,
        active: true,
        blockedBy: callerName,
        createdAt: FieldValue.serverTimestamp()
      });

      // Revocar sesiones activas coincidentes
      const field = type === 'USER' ? 'uid' : type === 'DEVICE' ? 'deviceId' : 'ip';
      const sesSnap = await db
        .collection('active_sessions')
        .where(field, '==', value)
        .where('status', '==', 'ACTIVE')
        .get();
      if (!sesSnap.empty) {
        const batch = db.batch();
        sesSnap.forEach(d =>
          batch.update(d.ref, {
            status: 'REVOKED',
            revokedAt: FieldValue.serverTimestamp(),
            revokedBy: callerName,
            revokedReason: reason
          })
        );
        await batch.commit();
      }
      if (type === 'USER') {
        await getAdminAuth().revokeRefreshTokens(value);
      }

      await db.collection('auditLogs').add({
        action: 'BLOQUEAR_ENTIDAD',
        module: 'GESTION_TECNICA',
        details: `${callerName} bloqueó ${type} (${value}). Motivo: ${reason}`,
        critical: true,
        user: { uid: callerUid, name: callerName, email: decoded.email || '' },
        timestamp: FieldValue.serverTimestamp()
      });

      return res.status(200).json({ success: true });
    }

    if (action === 'UNBLOCK_ENTITY') {
      const { blockId } = payload;
      if (!blockId) return res.status(400).json({ error: 'blockId requerido' });
      await db.collection('blocked_entities').doc(blockId).delete();
      await db.collection('auditLogs').add({
        action: 'DESBLOQUEAR_ENTIDAD',
        module: 'GESTION_TECNICA',
        details: `${callerName} desbloqueó entidad ${blockId}`,
        critical: true,
        user: { uid: callerUid, name: callerName, email: decoded.email || '' },
        timestamp: FieldValue.serverTimestamp()
      });
      return res.status(200).json({ success: true });
    }

    if (action === 'SYNC_USER_CLAIMS') {
      const { targetUid, role, isAdmin, branchId } = payload;
      if (!targetUid) return res.status(400).json({ error: 'targetUid requerido' });
      await syncIdentityClaims(targetUid, { role, isAdmin, branchId });
      return res.status(200).json({ success: true });
    }

    if (action === 'SAVE_SCHEDULE') {
      const { id, label, targetType, targetId, startTime, endTime, allowedDays, timezone, active = true, enforceAutoLogout = true } = payload;
      if (!targetType || !targetId || !startTime || !endTime) {
        return res.status(400).json({ error: 'Datos de horario incompletos' });
      }
      const docId = id || `${targetType}_${targetId}`.replace(/[^a-zA-Z0-9_-]/g, '_');
      await db.collection('security_schedules').doc(docId).set({
        label: label || `${targetType}: ${targetId}`,
        targetType,
        targetId,
        startTime,
        endTime,
        allowedDays: Array.isArray(allowedDays) ? allowedDays : [0, 1, 2, 3, 4, 5, 6],
        timezone: timezone || 'America/Tegucigalpa',
        active: !!active,
        enforceAutoLogout: !!enforceAutoLogout,
        updatedBy: callerName,
        updatedAt: FieldValue.serverTimestamp()
      });
      await db.collection('auditLogs').add({
        action: 'CONFIG_HORARIO',
        module: 'GESTION_TECNICA',
        details: `${callerName} configuró horario ${startTime}-${endTime} para ${targetType}:${targetId}`,
        critical: true,
        user: { uid: callerUid, name: callerName, email: decoded.email || '' },
        timestamp: FieldValue.serverTimestamp()
      });
      return res.status(200).json({ success: true, id: docId });
    }

    if (action === 'DELETE_SCHEDULE') {
      const { id } = payload;
      if (!id) return res.status(400).json({ error: 'id requerido' });
      await db.collection('security_schedules').doc(id).delete();
      return res.status(200).json({ success: true });
    }

    if (action === 'SEED_DEFAULT_SCHEDULES') {
      const defaults = [
        { id: 'ROLE_CAJERO', label: 'Cajeros (07:00 - 22:00)', targetType: 'ROLE', targetId: 'CAJERO' },
        { id: 'ROLE_COCINERO', label: 'Cocina KDS (07:00 - 22:00)', targetType: 'ROLE', targetId: 'COCINERO' }
      ];
      for (const item of defaults) {
        await db.collection('security_schedules').doc(item.id).set({
          ...item,
          startTime: '07:00',
          endTime: '22:00',
          allowedDays: [0, 1, 2, 3, 4, 5, 6],
          timezone: 'America/Tegucigalpa',
          active: true,
          enforceAutoLogout: true,
          updatedBy: callerName,
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });
      }
      return res.status(200).json({ success: true });
    }

    return res.status(400).json({ error: 'Acción no reconocida' });
  } catch (err) {
    console.error('Error en /api/security/manage:', err);
    return res.status(500).json({ error: err.message || 'Error en Gestión Técnica' });
  }
}
