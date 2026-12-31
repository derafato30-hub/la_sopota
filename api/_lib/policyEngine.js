/**
 * Motor de Políticas y Horarios de Actividad (Evaluación en Servidor)
 * Zona horaria por defecto: America/Tegucigalpa (Honduras, UTC-6)
 */
import { getAdminDb } from './firebaseAdmin.js';

export const DEFAULT_TIMEZONE = 'America/Tegucigalpa';

function getCurrentTimeInZone(timezone = DEFAULT_TIMEZONE) {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(now);

  const map = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }

  const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const dayOfWeek = dayMap[map.weekday] ?? now.getDay();
  const hh = map.hour === '24' ? '00' : map.hour;
  const mm = map.minute;
  return {
    dayOfWeek,
    hhmm: `${hh}:${mm}`
  };
}

function isWithinScheduleWindow(rule, timezone) {
  const { dayOfWeek, hhmm } = getCurrentTimeInZone(rule.timezone || timezone || DEFAULT_TIMEZONE);
  const allowedDays = Array.isArray(rule.allowedDays) ? rule.allowedDays : [0, 1, 2, 3, 4, 5, 6];
  if (!allowedDays.includes(dayOfWeek)) {
    return { allowed: false, reason: `Día no autorizado (${hhmm})`, hhmm };
  }
  const start = rule.startTime || '07:00';
  const end = rule.endTime || '22:00';
  if (hhmm < start || hhmm > end) {
    return {
      allowed: false,
      reason: `Fuera de horario autorizado (${start} - ${end}, hora actual ${hhmm})`,
      hhmm
    };
  }
  return { allowed: true, hhmm };
}

/**
 * Evalúa si el usuario tiene permitido operar en el horario actual.
 * Prioridad: USER > BRANCH > ROLE.
 * Los administradores no son bloqueados salvo regla explícita para 'ADMIN'.
 */
export async function evaluateSchedulePolicy({ uid, role, branchId, isAdmin }) {
  const db = getAdminDb();
  const snap = await db.collection('security_schedules').where('active', '==', true).get();
  if (snap.empty) {
    return { allowed: true };
  }

  const rules = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  const userRule = rules.find(r => r.targetType === 'USER' && r.targetId === uid);
  const branchRule = branchId ? rules.find(r => r.targetType === 'BRANCH' && r.targetId === branchId) : null;
  const roleRule = rules.find(r => r.targetType === 'ROLE' && r.targetId === role);

  const selectedRule = userRule || (!isAdmin ? (branchRule || roleRule) : null);
  if (!selectedRule) {
    return { allowed: true };
  }

  const check = isWithinScheduleWindow(selectedRule, selectedRule.timezone);
  return {
    allowed: check.allowed,
    reason: check.reason || null,
    ruleName: selectedRule.label || `${selectedRule.targetType}:${selectedRule.targetId}`,
    enforceAutoLogout: selectedRule.enforceAutoLogout !== false
  };
}
