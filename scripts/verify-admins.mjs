/**
 * Script de verificación y migración de Administradores y Custom Claims (Fase 1)
 *
 * Uso (PowerShell):
 *   $env:GOOGLE_APPLICATION_CREDENTIALS="C:\ruta\a\tu-service-account.json"; node scripts/verify-admins.mjs
 *   (Para aplicar correcciones explícitas de role:'ADMIN' y Custom Claims):
 *   node scripts/verify-admins.mjs --key="C:\ruta\a\tu-service-account.json" --fix
 */
import fs from 'fs';
import path from 'path';
import { initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const args = process.argv.slice(2);
const applyFix = args.includes('--fix');
const keyArg = args.find(a => a.startsWith('--key='));
const keyPath = keyArg ? keyArg.split('=')[1].replace(/^["']|["']$/g, '') : process.env.GOOGLE_APPLICATION_CREDENTIALS;

let serviceAccount;
if (process.env.FIREBASE_SERVICE_ACCOUNT) {
  serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
} else if (keyPath && fs.existsSync(path.resolve(keyPath))) {
  serviceAccount = JSON.parse(fs.readFileSync(path.resolve(keyPath), 'utf8'));
} else {
  console.error('❌ No se encontró Service Account. Pasa --key="ruta.json" o define FIREBASE_SERVICE_ACCOUNT.');
  process.exit(1);
}

if (serviceAccount.private_key) {
  serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
}

initializeApp({
  credential: cert(serviceAccount)
});

const auth = getAuth();
const db = getFirestore();

const ADMIN_ROLES = new Set(['ADMIN', 'SUPERADMIN', 'ADMINISTRADOR', 'OWNER']);

async function run() {
  console.log(`\n🔍 Auditando usuarios en Firebase Auth + Firestore (${applyFix ? 'MODO --fix' : 'SOLO LECTURA'})...\n`);

  const listResult = await auth.listUsers(1000);
  const authUsers = listResult.users;

  const flaggedAdmins = [];
  let updatedClaimsCount = 0;

  for (const au of authUsers) {
    const email = (au.email || '').toLowerCase().trim();
    const userRef = db.collection('users').doc(au.uid);
    const snap = await userRef.get();
    const data = snap.exists ? snap.data() : null;

    const roleUpper = (data?.role || '').toString().trim().toUpperCase();
    const perms = data?.permissions || {};
    const hasExplicitAdmin =
      ADMIN_ROLES.has(roleUpper) ||
      perms['*'] === true ||
      perms['SUPERUSUARIO'] === true;

    const reliedOnEmailHeuristic =
      email.includes('admin') ||
      email.includes('sopota') ||
      email === 'elmermerino04@gmail.com';

    const missingUserDoc = !snap.exists;

    if (missingUserDoc || (reliedOnEmailHeuristic && !hasExplicitAdmin)) {
      flaggedAdmins.push({
        uid: au.uid,
        email: au.email,
        missingUserDoc,
        currentRole: data?.role || '(sin doc)',
        reliedOnEmailHeuristic
      });
    }

    const effectiveRole = hasExplicitAdmin ? (roleUpper || 'ADMIN') : (roleUpper || 'GUEST');
    const effectiveIsAdmin = hasExplicitAdmin || (missingUserDoc && reliedOnEmailHeuristic);

    console.log(
      `- ${au.email || au.uid} | Doc: ${snap.exists ? 'OK' : 'FALTA'} | Role: ${data?.role || 'N/A'} | Admin explícito: ${hasExplicitAdmin ? 'SÍ' : 'NO'} | Claims: ${JSON.stringify(au.customClaims || {})}`
    );

    if (applyFix) {
      // 1. Si le faltaba doc o dependía de heurística de correo para ser admin conocido, escribir role:'ADMIN' explícito
      if (missingUserDoc && reliedOnEmailHeuristic) {
        await userRef.set({
          email: au.email || '',
          name: au.displayName || (au.email ? au.email.split('@')[0] : 'Admin'),
          role: 'ADMIN',
          permissions: { '*': true },
          active: true,
          migratedAt: FieldValue.serverTimestamp()
        }, { merge: true });
        console.log(`  ✅ Creado users/${au.uid} con role: 'ADMIN' explícito`);
      } else if (hasExplicitAdmin && !ADMIN_ROLES.has(roleUpper)) {
        await userRef.set({ role: 'ADMIN' }, { merge: true });
        console.log(`  ✅ Normalizado role: 'ADMIN' en users/${au.uid}`);
      }

      // 2. Sincronizar Custom Claims en Firebase Auth (para Firestore Rules)
      const targetClaims = {
        role: effectiveIsAdmin ? 'ADMIN' : effectiveRole,
        isAdmin: effectiveIsAdmin,
        branchId: data?.assignedBranchId || null
      };

      const cur = au.customClaims || {};
      if (cur.role !== targetClaims.role || cur.isAdmin !== targetClaims.isAdmin || cur.branchId !== targetClaims.branchId) {
        await auth.setCustomUserClaims(au.uid, targetClaims);
        updatedClaimsCount++;
        console.log(`  🔐 Custom Claims actualizados -> ${JSON.stringify(targetClaims)}`);
      }
    }
  }

  console.log('\n📋 Resumen:');
  console.log(`Total usuarios Auth: ${authUsers.length}`);
  if (flaggedAdmins.length > 0) {
    console.log('⚠️ Cuentas que dependían de fallback/correo y requieren verificación:');
    flaggedAdmins.forEach(f => console.log(`   - ${f.email} (uid: ${f.uid}, role actual: ${f.currentRole}, sin doc: ${f.missingUserDoc})`));
  } else {
    console.log('✅ Todos los administradores tienen documento y rol explícito.');
  }
  if (applyFix) {
    console.log(`✅ Custom Claims sincronizados en ${updatedClaimsCount} cuentas.`);
  } else {
    console.log('\n💡 Ejecuta con --fix para escribir role: "ADMIN" explícito y sincronizar Custom Claims.');
  }
}

run().then(() => process.exit(0)).catch(err => {
  console.error('❌ Error:', err);
  process.exit(1);
});
