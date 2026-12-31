/**
 * Capa desacoplada de Proveedor de Identidad (Base para futura integración AD / LDAP / OIDC / GPO)
 * Hoy respaldada por Firebase Auth + Firestore `users`.
 */
import { getAdminAuth, getAdminDb, isCallerAdmin } from './firebaseAdmin.js';

export const AD_GROUP_MAPPING = {
  ADMIN: 'CN=LaSopota-Admins,OU=SecurityGroups,DC=lasopota,DC=local',
  CAJERO: 'CN=LaSopota-Cajeros,OU=SecurityGroups,DC=lasopota,DC=local',
  COCINERO: 'CN=LaSopota-Cocina,OU=SecurityGroups,DC=lasopota,DC=local',
  GUEST: 'CN=LaSopota-Invitados,OU=SecurityGroups,DC=lasopota,DC=local'
};

export async function resolveIdentityFromToken(idToken) {
  const decoded = await getAdminAuth().verifyIdToken(idToken, true);
  const db = getAdminDb();
  const userSnap = await db.collection('users').doc(decoded.uid).get();
  const userData = userSnap.exists ? userSnap.data() : null;

  const isAdmin = userData ? isCallerAdmin(userData, decoded) : false;
  const roleUpper = isAdmin
    ? 'ADMIN'
    : (userData?.role || 'GUEST').toString().trim().toUpperCase();

  return {
    uid: decoded.uid,
    email: decoded.email || '',
    userName: (userData?.name || decoded.email?.split('@')[0] || 'Usuario').trim(),
    active: userSnap.exists && userData?.active !== false,
    isAdmin,
    role: roleUpper,
    branchId: userData?.assignedBranchId || null,
    branchName: userData?.assignedBranchName || null,
    adGroup: AD_GROUP_MAPPING[roleUpper] || AD_GROUP_MAPPING.GUEST,
    rawUserData: userData,
    decodedToken: decoded
  };
}

export async function syncIdentityClaims(uid, { role, isAdmin, branchId }) {
  await getAdminAuth().setCustomUserClaims(uid, {
    role: role || 'GUEST',
    isAdmin: !!isAdmin,
    branchId: branchId || null
  });
}
