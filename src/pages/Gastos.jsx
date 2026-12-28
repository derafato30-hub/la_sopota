import { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { collection, getDocs, addDoc, serverTimestamp, query, orderBy, limit, where, Timestamp, runTransaction, doc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { logAuditAction } from '../utils/auditLogger';
import {
  Wallet, TrendingDown, CheckSquare, History, X,
  DollarSign, Landmark, Receipt, AlertTriangle, CheckCircle2, Loader2, RefreshCw
} from 'lucide-react';
import './Gastos.css';

export default function Gastos() {
  const { currentUser, userRole, hasPermission } = useAuth();
  const [gastos, setGastos] = useState([]);
  const [finAccounts, setFinAccounts] = useState([]);
  const [cierres, setCierres] = useState([]);
  const [loading, setLoading] = useState(true);
  const [hasPendingOrders, setHasPendingOrders] = useState(false);

  // Formularios
  const [showGastoModal, setShowGastoModal] = useState(false);
  const [gastoData, setGastoData] = useState({ amount: 0, reason: '', sourceAcc: 'efectivo_caja' });

  const [showCierreModal, setShowCierreModal] = useState(false);
  const [cierreData, setCierreData] = useState({ actualCash: 0, notes: '' });
  const [selectedCierre, setSelectedCierre] = useState(null);

  const [showAbonosDetalleModal, setShowAbonosDetalleModal] = useState(false);

  // Anti-double-click locks
  const [isSavingGasto, setIsSavingGasto] = useState(false);
  const [isClosingCaja, setIsClosingCaja] = useState(false);
  const gastoLockRef = useRef(false);
  const cierreLockRef = useRef(false);

  // Totales Calculados del Día
  const [cierreStats, setCierreStats] = useState({
    ventaTotal: 0,
    creditoOtorgado: 0,
    efectivoVentas: 0,
    transferenciasVentas: 0,
    abonosEfectivo: 0,
    abonosTransferencia: 0,
    gastosOperativos: 0,
    gastosTerceros: 0,
    pagosRepartidores: 0,
    efectivoEsperado: 0,
    depositosTotal: 0, // transferenciasVentas + abonosTransferencia
    bancos: {
      'Bac Antony': 0, 'Bac Delmy': 0, 'Bac Elmer': 0, 'Banpais': 0,
      'Atlantida': 0, 'Ficohsa': 0, 'Davivienda': 0, 'Occidente': 0
    },
    abonosList: []
  });

  useEffect(() => {
    fetchGastosYCierres();
  }, []);

  const fetchGastosYCierres = async () => {
    try {
      setLoading(true);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const startOfToday = Timestamp.fromDate(today);

      // Traer gastos (SOLO DE HOY)
      const snapAcc = await getDocs(collection(db, 'fin_accounts'));
      setFinAccounts(snapAcc.docs.map(d => ({ id: d.id, ...d.data() })).filter(a => a.id !== 'banco_atlantida'));

      const qGastos = query(collection(db, 'expenses'), where('createdAt', '>=', startOfToday));
      const snapGastos = await getDocs(qGastos);
      let mappedGastos = snapGastos.docs.map(d => ({ id: d.id, ...d.data() }));
      
      // Filtrar CAJA CHICA y por usuario (si no es admin, solo los de l)
      mappedGastos = mappedGastos.filter(g => {
        if (g.category && g.category !== 'CAJA_CHICA') return false;
        const isAdmin = userRole === 'ADMIN' || userRole === 'admin' || hasPermission('*') || hasPermission('SUPERUSUARIO');
          if (!isAdmin && g.createdBy !== currentUser.uid) return false;
        return true;
      });
      // Ordenar localmente
      mappedGastos.sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
      setGastos(mappedGastos);

      // Traer historial de cierres (ltimos 50 para poder filtrar en memoria)
      const qCierres = query(collection(db, 'dailyClosings'), orderBy('createdAt', 'desc'), limit(50));
      const snapCierres = await getDocs(qCierres);
      let mappedCierres = snapCierres.docs.map(d => ({ id: d.id, ...d.data() }));
      
      // Filtrar por usuario (si no es admin)
      const isAdmin = userRole === 'ADMIN' || userRole === 'admin' || hasPermission('*') || hasPermission('SUPERUSUARIO');
        if (!isAdmin) {
        mappedCierres = mappedCierres.filter(c => c.createdBy === currentUser.uid);
      }
      setCierres(mappedCierres.slice(0, 10)); // Mostrar solo los ltimos 10 del usuario

      await calcularTotalesDelDia();
    } catch (error) {
      console.error("Error fetching data:", error);
    } finally {
      setLoading(false);
    }
  };

  const calcularTotalesDelDia = async () => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const startOfToday = Timestamp.fromDate(today);

    // 1. Órdenes de Hoy (Ventas)
    const qOrders = query(collection(db, 'orders'), where('createdAt', '>=', startOfToday));
    const snapOrders = await getDocs(qOrders);
    
    // 2. Abonos de Hoy (Receipts)
    const qReceipts = query(collection(db, 'receipts'), where('createdAt', '>=', startOfToday));
    const snapReceipts = await getDocs(qReceipts);

    // 3. Gastos de Hoy (Expenses)
    const qExp = query(collection(db, 'expenses'), where('createdAt', '>=', startOfToday));
    const snapExp = await getDocs(qExp);

      let stats = {
        ventaTotal: 0, creditoOtorgado: 0, consumoInterno: 0,
        efectivoVentas: 0, transferenciasVentas: 0,
        abonosEfectivo: 0, abonosTransferencia: 0,
        gastosOperativos: 0, gastosTerceros: 0, pagosRepartidores: 0,
      enviosTransferencia: 0,
      efectivoEsperado: 0, depositosTotal: 0,
      bancos: { 'Bac Antony': 0, 'Bac Delmy': 0, 'Bac Elmer': 0, 'Banpais': 0, 'Atlantida': 0, 'Ficohsa': 0, 'Davivienda': 0, 'Occidente': 0 },
      abonosList: []
    };

    let pending = false;

    snapOrders.forEach(doc => {
      const o = doc.data();
      if (o.estadoCocina === 'CANCELADA' || o.estadoPago === 'CANCELADO' || o.estado === 'CANCELADA') return;
      if (o.estadoEntrega !== 'ENTREGADO' || o.estadoPago === 'PENDIENTE') {
        pending = true;
      }
      const food = o.foodTotal !== undefined ? o.foodTotal : (o.total - (o.deliveryFee || 0));
      
      let isConsumoTotal = o.metodoPago === 'CONSUMO_PROPIO' || (o.pagosMultiples && o.pagosMultiples.length === 1 && o.pagosMultiples[0].method === 'CONSUMO_PROPIO');
      if (isConsumoTotal) {
         stats.consumoInterno = (stats.consumoInterno || 0) + food;
      } else {
         stats.ventaTotal += food;
      }

      if (o.pagosMultiples && o.pagosMultiples.length > 0) {
        let remainingDeliveryToAllocate = (o.orderType === 'ENVIO_COBRADO') ? (o.deliveryFee || 0) : 0;

        o.pagosMultiples.forEach(p => {
          let pAmt = p.amount;
          if (p.method === 'PAGO_REPARTIDOR') {
             remainingDeliveryToAllocate -= Math.min(pAmt, remainingDeliveryToAllocate);
             return;
          }
          if (p.method === 'CONSUMO_PROPIO') {
             if (!isConsumoTotal) {
                stats.consumoInterno = (stats.consumoInterno || 0) + pAmt;
                stats.ventaTotal -= pAmt;
             }
             return;
          }

          let deliveryPortion = 0;
          if (remainingDeliveryToAllocate > 0) {
            if (o.deliveryPaidByTransfer && p.method === 'TRANSFERENCIA') {
               deliveryPortion = Math.min(pAmt, remainingDeliveryToAllocate);
               stats.enviosTransferencia += deliveryPortion;
               remainingDeliveryToAllocate -= deliveryPortion;
            } else if (!o.deliveryPaidByTransfer && p.method === 'EFECTIVO') {
               deliveryPortion = Math.min(pAmt, remainingDeliveryToAllocate);
               // We don't have enviosEfectivo stats, we just subtract it from the food portion
               remainingDeliveryToAllocate -= deliveryPortion;
            }
          }

          let foodPortion = pAmt - deliveryPortion;

          if (p.method === 'CREDITO') {
            stats.creditoOtorgado += foodPortion;
          } else if (p.method === 'EFECTIVO') {
            stats.efectivoVentas += foodPortion; 
          } else if (p.method === 'TRANSFERENCIA') {
            stats.transferenciasVentas += foodPortion; 
            const bankName = p.bank;
            if (bankName) {
              const cleanB = bankName.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
              if (cleanB.includes("atlant")) {
                stats.bancos['Atlantida'] = (stats.bancos['Atlantida'] || 0) + pAmt;
              } else if (stats.bancos[bankName] !== undefined) {
                stats.bancos[bankName] += pAmt;
              } else {
                const matchK = Object.keys(stats.bancos).find(k => k.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().includes(cleanB));
                if (matchK) stats.bancos[matchK] += pAmt;
              }
            }
          }
        });
        if (o.vuelto && o.vuelto > 0) {
          stats.efectivoVentas -= o.vuelto;
        }
      } else {
        if (o.estadoPago === 'CREDITO') {
          stats.creditoOtorgado += food;
        } else if (o.metodoPago === 'EFECTIVO') {
          if (o.orderType === 'ENVIO_COBRADO') {
             stats.efectivoVentas += food; 
          } else {
             stats.efectivoVentas += (o.total || 0); 
          }
        } else if (o.metodoPago === 'TRANSFERENCIA') {
          let depositToBank = o.total || 0;
          if (o.orderType === 'ENVIO_COBRADO') {
             if (o.deliveryPaidByTransfer) {
                stats.enviosTransferencia += (o.deliveryFee || 0);
             } else {
                depositToBank = food;
             }
          }
          stats.transferenciasVentas += food; 
           const bankName = o.banco || o.paymentBank;
           if (bankName) {
             const cleanB = bankName.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
             if (cleanB.includes("atlant")) {
               stats.bancos['Atlantida'] = (stats.bancos['Atlantida'] || 0) + depositToBank;
             } else if (stats.bancos[bankName] !== undefined) {
               stats.bancos[bankName] += depositToBank;
             } else {
               const matchK = Object.keys(stats.bancos).find(k => k.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().includes(cleanB));
               if (matchK) stats.bancos[matchK] += depositToBank;
             }
           }
        }
      }
    });

    snapReceipts.forEach(doc => {
      const r = doc.data();
      stats.abonosList.push(r);
      if (r.metodoPago === 'EFECTIVO') {
        stats.abonosEfectivo += r.amount;
      } else if (r.metodoPago === 'TRANSFERENCIA') {
        stats.abonosTransferencia += r.amount;
        if (r.paymentBank && stats.bancos[r.paymentBank] !== undefined) {
          stats.bancos[r.paymentBank] += r.amount;
        }
      }
    });

    snapExp.forEach(doc => {
      const e = doc.data();
      // Ignorar gastos del backoffice (Inversiones, Nomina, etc.)
      if (e.category && e.category !== 'CAJA_CHICA') return;

      if (!e.sourceAccountId || e.sourceAccountId === 'efectivo_caja') {
        if (e.isThirdParty) {
          if (e.reason && e.reason.toLowerCase().includes('repartidor')) {
            stats.pagosRepartidores += e.amount;
          } else {
            stats.gastosTerceros += e.amount;
          }
        } else {
          stats.gastosOperativos += e.amount;
        }
      }
    });

    stats.depositosTotal = stats.transferenciasVentas + stats.abonosTransferencia + stats.enviosTransferencia;
    const totalEfectivoEntrante = stats.efectivoVentas + stats.abonosEfectivo;
    const totalSalidas = stats.gastosOperativos + stats.gastosTerceros + stats.pagosRepartidores;
    stats.efectivoEsperado = totalEfectivoEntrante - totalSalidas;

    setCierreStats(stats);
    setHasPendingOrders(pending);
  };

  const handleSaveGasto = async (e) => {
    e.preventDefault();
    if (gastoLockRef.current) return;
    if (gastoData.amount <= 0) return toast.error("El monto debe ser válido.");
    
    gastoLockRef.current = true;
    setIsSavingGasto(true);
    try {
      const val = Number(gastoData.amount);
      const sAcc = gastoData.sourceAcc || 'efectivo_caja';

      const expRef = await addDoc(collection(db, 'expenses'), {
        amount: val,
        reason: gastoData.reason,
        category: 'CAJA_CHICA',
        sourceAccountId: sAcc,
        createdBy: currentUser.uid,
        createdAt: serverTimestamp()
      });

      await runTransaction(db, async (t) => {
         const accRef = doc(db, 'fin_accounts', sAcc);
         const accDoc = await t.get(accRef);
         
         const txRef = doc(collection(db, 'fin_transactions'));
         t.set(txRef, {
           amount: val,
           type: 'OUT',
           category: 'GASTO_OPERATIVO',
           description: `Gasto POS/Caja: ${gastoData.reason}`,
           sourceAccountId: sAcc,
           destinationAccountId: null,
           date: serverTimestamp(),
           createdBy: currentUser.uid,
           metadata: { expenseId: expRef.id }
         });

         if (accDoc.exists()) {
           t.update(accRef, { balance: (accDoc.data().balance || 0) - val });
         }
      });
      await logAuditAction('NUEVO_GASTO', 'CAJA', `L. ${gastoData.amount} por ${gastoData.reason}`, currentUser);
      
      toast.success('Gasto registrado correctamente');
      setShowGastoModal(false);
      setGastoData({ amount: 0, reason: '', sourceAcc: 'efectivo_caja' });
      fetchGastosYCierres();
    } catch (error) {
      console.error("Error guardando el gasto:", error);
      toast.error('Error guardando el gasto');
    } finally {
      gastoLockRef.current = false;
      setIsSavingGasto(false);
    }
  };

  const handleCierreCaja = async (e) => {
    e.preventDefault();
    if (cierreLockRef.current) return;
    const diff = Number(cierreData.actualCash) - cierreStats.efectivoEsperado;
    
    cierreLockRef.current = true;
    setIsClosingCaja(true);
    try {
      await addDoc(collection(db, 'dailyClosings'), {
        expectedCash: cierreStats.efectivoEsperado,
        actualCash: Number(cierreData.actualCash),
        difference: diff,
        stats: cierreStats, // Guardar la radiografía completa del día
        notes: cierreData.notes,
        createdBy: currentUser.uid,
        createdAt: serverTimestamp()
      });
      
      await logAuditAction('CIERRE_CAJA', 'CAJA', `Cierre realizado. Diferencia: L. ${diff}`, currentUser);
      
      setShowCierreModal(false);
      setCierreData({ actualCash: 0, notes: '' });
      fetchGastosYCierres();
      if (Math.abs(diff) < 0.01) {
        toast.success('¡Cierre registrado con cuadre exacto (L. 0.00)!');
      } else {
        toast.warning(`Cierre registrado. Diferencia de caja: L. ${diff.toFixed(2)}`);
      }
    } catch (error) {
      console.error("Error realizando el cierre:", error);
      toast.error('Error al registrar el cierre de caja');
    } finally {
      cierreLockRef.current = false;
      setIsClosingCaja(false);
    }
  };

  const formatDate = (timestamp) => {
    if (!timestamp) return '';
    return new Date(timestamp.toMillis()).toLocaleString();
  };

  const totalSalidasHoy =
    cierreStats.gastosOperativos + cierreStats.gastosTerceros + cierreStats.pagosRepartidores;

  return (
    <div className="gastos-container">
      {/* VIEWING AREA: HEADER + ESTADO */}
      <div className="gastos-header">
        <div className="gastos-title-group">
          <div className="gastos-header-icon">
            <Wallet size={26} />
          </div>
          <div>
            <h1>Gastos y Cierre de Caja</h1>
            <div className="gastos-status-row">
              {hasPendingOrders ? (
                <span className="gastos-status-pill status-warn">
                  <AlertTriangle size={14} /> Hay pedidos pendientes de entrega o cobro
                </span>
              ) : (
                <span className="gastos-status-pill status-ok">
                  <CheckCircle2 size={14} /> Órdenes del día al día
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="header-actions-group">
          <button
            type="button"
            className="gastos-action-btn btn-refresh"
            onClick={fetchGastosYCierres}
            disabled={loading}
            title="Actualizar totales"
          >
            <RefreshCw size={18} className={loading ? 'spin' : ''} />
            <span>Actualizar</span>
          </button>
          <button
            type="button"
            className="gastos-action-btn btn-expense"
            onClick={() => setShowGastoModal(true)}
          >
            <TrendingDown size={18} />
            <span>Registrar Gasto</span>
          </button>
          <button
            type="button"
            className="gastos-action-btn btn-cierre"
            onClick={() => setShowCierreModal(true)}
          >
            <CheckSquare size={18} />
            <span>Realizar Cierre Diario</span>
          </button>
        </div>
      </div>

      {/* FOCUS BLOCKS: KPIs EN VIVO DEL DÍA */}
      <div className="gastos-kpi-grid">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="gastos-kpi-card tone-orange"
        >
          <div className="kpi-head">
            <span>Venta Total Hoy</span>
            <Receipt size={18} />
          </div>
          <strong className="kpi-amount">L. {cierreStats.ventaTotal.toFixed(2)}</strong>
          <span className="kpi-sub">
            Efectivo L. {cierreStats.efectivoVentas.toFixed(2)} · Bancos L. {cierreStats.transferenciasVentas.toFixed(2)}
          </span>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24 }}
          className="gastos-kpi-card tone-green"
        >
          <div className="kpi-head">
            <span>Efectivo Esperado en Caja</span>
            <DollarSign size={18} />
          </div>
          <strong className="kpi-amount">L. {cierreStats.efectivoEsperado.toFixed(2)}</strong>
          <span className="kpi-sub">
            Incluye abonos efec. L. {cierreStats.abonosEfectivo.toFixed(2)}
          </span>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28 }}
          className="gastos-kpi-card tone-blue"
        >
          <div className="kpi-head">
            <span>Total en Bancos</span>
            <Landmark size={18} />
          </div>
          <strong className="kpi-amount">L. {cierreStats.depositosTotal.toFixed(2)}</strong>
          <span className="kpi-sub">
            Transferencias + abonos bancarios
          </span>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32 }}
          className="gastos-kpi-card tone-rose"
        >
          <div className="kpi-head">
            <span>Salidas de Caja Hoy</span>
            <TrendingDown size={18} />
          </div>
          <strong className="kpi-amount">L. {totalSalidasHoy.toFixed(2)}</strong>
          <span className="kpi-sub">
            {gastos.length} {gastos.length === 1 ? 'gasto registrado' : 'gastos registrados'} hoy
          </span>
        </motion.div>
      </div>

      {/* DOS COLUMNAS GLASSMORPHISM: GASTOS Y HISTORIAL DE CIERRES */}
      <div className="gastos-content">
        <div className="gastos-glass-panel gastos-list-card">
          <div className="panel-title-row">
            <h2><TrendingDown size={20} /> Últimos Gastos (Hoy)</h2>
            <span className="panel-count-pill">{gastos.length}</span>
          </div>

          {loading ? (
            <div className="gastos-loading"><Loader2 size={22} className="spin" /> Cargando gastos...</div>
          ) : gastos.length === 0 ? (
            <div className="gastos-empty">No hay gastos registrados el día de hoy.</div>
          ) : (
            <div className="gastos-cards-list">
              {gastos.map(g => (
                <div key={g.id} className="gasto-row-card">
                  <div className="gasto-row-main">
                    <strong className="gasto-reason">
                      {g.reason}
                      {g.isThirdParty && (
                        <span className="gasto-third-badge">Pago a Terceros</span>
                      )}
                    </strong>
                    <span className="gasto-date">{formatDate(g.createdAt)}</span>
                  </div>
                  <strong className="gasto-amount">- L. {g.amount.toFixed(2)}</strong>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="gastos-glass-panel cierres-list-card">
          <div className="panel-title-row">
            <h2><History size={20} /> Historial de Cierres</h2>
            <span className="panel-count-pill">{cierres.length}</span>
          </div>

          {loading ? (
            <div className="gastos-loading"><Loader2 size={22} className="spin" /> Cargando cierres...</div>
          ) : cierres.length === 0 ? (
            <div className="gastos-empty">No hay cierres registrados aún.</div>
          ) : (
            <div className="cierres-list">
              {cierres.map(c => {
                const isExact = Math.abs(c.difference || 0) < 0.01;
                const isNeg = (c.difference || 0) < 0;
                return (
                  <div
                    key={c.id}
                    className={`cierre-item ${isNeg ? 'diff-neg' : isExact ? 'diff-ok' : 'diff-pos'}`}
                    onClick={() => setSelectedCierre(c)}
                    title="Toca para ver la radiografía completa del cierre"
                  >
                    <div className="cierre-info">
                      <span className="cierre-date-label">{formatDate(c.createdAt)}</span>
                      {c.notes && <span className="cierre-notes">"{c.notes}"</span>}
                    </div>
                    <div className="cierre-stats">
                      <span className="cierre-cash-val">Físico: <b>L. {(c.actualCash || 0).toFixed(2)}</b></span>
                      <span className={`cierre-diff-pill ${isNeg ? 'neg' : isExact ? 'ok' : 'pos'}`}>
                        Dif: {(c.difference || 0) > 0 ? '+' : ''}L. {(c.difference || 0).toFixed(2)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Modal Nuevo Gasto */}
      {showGastoModal && (
        <div className="modal-overlay gastos-modal-overlay">
          <div className="modal-card card gastos-modal-card" style={{ maxWidth: '460px' }}>
            <div className="gastos-modal-header">
              <h2>📉 Registrar Salida / Gasto</h2>
              <button type="button" className="gastos-close-btn" onClick={() => setShowGastoModal(false)}><X size={20} /></button>
            </div>

            <form onSubmit={handleSaveGasto} className="modal-form">
              <div className="form-group">
                <label>Cuenta de Pago</label>
                <select className="input-field" value={gastoData.sourceAcc} onChange={e => setGastoData({ ...gastoData, sourceAcc: e.target.value })}>
                  {finAccounts.filter(a => a.type !== 'PAYABLE').map(a => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label>Monto (L.)</label>
                <input
                  type="number"
                  className="input-field"
                  required
                  min="1"
                  step="0.01"
                  value={gastoData.amount}
                  onChange={e => setGastoData({ ...gastoData, amount: Number(e.target.value) })}
                />
              </div>
              <div className="form-group">
                <label>Motivo del gasto (Ej: Compra de tomate, Pago de agua)</label>
                <input
                  type="text"
                  className="input-field"
                  required
                  value={gastoData.reason}
                  onChange={e => setGastoData({ ...gastoData, reason: e.target.value })}
                />
              </div>
              <div className="form-actions">
                <button type="button" className="btn-secondary" onClick={() => setShowGastoModal(false)} disabled={isSavingGasto}>
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn-primary gastos-submit-danger"
                  disabled={isSavingGasto}
                >
                  {isSavingGasto ? <><Loader2 size={18} className="spin" /> Guardando...</> : 'Registrar Salida'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Cierre Diario - Glassmorphism Dark Mode */}
      {showCierreModal && (
        <div className="modal-overlay gastos-modal-overlay" style={{ padding: '1rem', zIndex: 1050 }}>
          <div className="modal-card card gastos-modal-card" style={{ maxWidth: '640px', width: '100%', maxHeight: '90vh', overflowY: 'auto' }}>
            <div className="gastos-modal-header">
              <h2>📊 Reporte de Cierre de Caja</h2>
              <button type="button" className="gastos-close-btn" onClick={() => setShowCierreModal(false)}><X size={20} /></button>
            </div>

            <div className="cierre-sections-stack">
              {/* SECCION 1: VENTAS DE HOY */}
              <div className="cierre-section-block tone-blue">
                <div className="cierre-section-title">
                  <h3>1. Cuadre de Ventas del Día</h3>
                  <span className="section-total-pill">L. {cierreStats.ventaTotal.toFixed(2)}</span>
                </div>
                <div className="cierre-section-body">
                  <div className="cierre-line">
                    <span>Ventas cobradas en Efectivo</span>
                    <strong>L. {cierreStats.efectivoVentas.toFixed(2)}</strong>
                  </div>
                  <div className="cierre-line">
                    <span>Ventas cobradas en Bancos</span>
                    <strong>L. {cierreStats.transferenciasVentas.toFixed(2)}</strong>
                  </div>
                  <div className="cierre-line">
                    <span>Ventas dadas al Crédito</span>
                    <strong>L. {cierreStats.creditoOtorgado.toFixed(2)}</strong>
                  </div>
                  <div className="cierre-line muted">
                    <span>Consumo Interno / Cortesías (No suma)</span>
                    <span>L. {cierreStats.consumoInterno?.toFixed(2) || '0.00'}</span>
                  </div>
                  <div className={`cierre-sum-check ${(Math.abs(cierreStats.efectivoVentas + cierreStats.transferenciasVentas + cierreStats.creditoOtorgado - cierreStats.ventaTotal) < 0.01) ? 'ok' : 'err'}`}>
                    Suma desglose: L. {(cierreStats.efectivoVentas + cierreStats.transferenciasVentas + cierreStats.creditoOtorgado).toFixed(2)}
                  </div>
                </div>
              </div>

              {/* SECCION 2: ABONOS DE HOY */}
              <div className="cierre-section-block tone-green">
                <div className="cierre-section-title">
                  <h3>2. Abonos Recibidos</h3>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span className="section-total-pill">L. {(cierreStats.abonosEfectivo + cierreStats.abonosTransferencia).toFixed(2)}</span>
                    <button type="button" className="cierre-mini-btn" onClick={() => setShowAbonosDetalleModal(true)}>
                      Ver Detalles
                    </button>
                  </div>
                </div>
                <div className="cierre-section-body">
                  <div className="cierre-line">
                    <span>Abonos recibidos en Efectivo</span>
                    <strong>L. {cierreStats.abonosEfectivo.toFixed(2)}</strong>
                  </div>
                  <div className="cierre-line">
                    <span>Abonos recibidos en Banco</span>
                    <strong>L. {cierreStats.abonosTransferencia.toFixed(2)}</strong>
                  </div>
                </div>
              </div>

              {/* SECCION 3: SALIDAS Y GASTOS */}
              <div className="cierre-section-block tone-rose">
                <div className="cierre-section-title">
                  <h3>3. Salidas de Efectivo</h3>
                  <span className="section-total-pill">L. {totalSalidasHoy.toFixed(2)}</span>
                </div>
                <div className="cierre-section-body">
                  <div className="cierre-line">
                    <span>Gastos Operativos</span>
                    <strong className="danger-text">L. {cierreStats.gastosOperativos.toFixed(2)}</strong>
                  </div>
                  <div className="cierre-line">
                    <span>Pagos a Terceros (Varios)</span>
                    <strong className="danger-text">L. {cierreStats.gastosTerceros.toFixed(2)}</strong>
                  </div>
                  <div className="cierre-line">
                    <span>Pagos a Repartidores (Delivery)</span>
                    <strong className="danger-text">L. {cierreStats.pagosRepartidores.toFixed(2)}</strong>
                  </div>
                </div>
              </div>

              {/* SECCION 4: GRAN TOTAL A CUADRAR */}
              <div className="cierre-section-block tone-orange">
                <div className="cierre-section-title">
                  <h3>4. Totales Financieros (Lo que debe haber)</h3>
                </div>
                <div className="cierre-section-body" style={{ gap: '0.75rem' }}>
                  <div className="cierre-highlight-box box-orange">
                    <div className="cierre-highlight-top">
                      <span>💵 EFECTIVO A ENTREGAR</span>
                      <strong>L. {cierreStats.efectivoEsperado.toFixed(2)}</strong>
                    </div>
                    <div className="cierre-highlight-formula">
                      Ventas L. {cierreStats.efectivoVentas.toFixed(2)} + Abonos L. {cierreStats.abonosEfectivo.toFixed(2)} - Salidas L. {totalSalidasHoy.toFixed(2)}
                    </div>
                  </div>

                  <div className="cierre-highlight-box box-blue">
                    <div className="cierre-highlight-top">
                      <span>🏦 TOTAL EN BANCOS</span>
                      <strong>L. {cierreStats.depositosTotal.toFixed(2)}</strong>
                    </div>
                    <div className="cierre-highlight-formula">
                      Ventas L. {cierreStats.transferenciasVentas.toFixed(2)} + Abonos L. {cierreStats.abonosTransferencia.toFixed(2)}{cierreStats.enviosTransferencia > 0 ? ` + Envíos L. ${cierreStats.enviosTransferencia.toFixed(2)}` : ''}
                    </div>
                    <div className="cierre-banks-breakdown">
                      {Object.entries(cierreStats.bancos).filter(([, v]) => v > 0).map(([banco, monto]) => (
                        <div key={banco} className="cierre-line">
                          <span>{banco}</span>
                          <strong>L. {monto.toFixed(2)}</strong>
                        </div>
                      ))}
                      {Object.values(cierreStats.bancos).every(v => v === 0) && (
                        <div className="cierre-empty-banks">No hubo transferencias hoy</div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <form onSubmit={handleCierreCaja} className="cierre-physical-form">
              <div className="cierre-physical-box">
                <p className="physical-title">Cuadre Físico de Caja</p>
                <p className="physical-expected">
                  Efectivo Esperado: <strong>L. {cierreStats.efectivoEsperado.toFixed(2)}</strong>
                </p>

                <div className="form-group">
                  <label style={{ textAlign: 'center', display: 'block' }}>Efectivo Físico Contado (L.)</label>
                  <input
                    type="number"
                    className="input-field physical-input"
                    required
                    min="0"
                    step="0.01"
                    value={cierreData.actualCash}
                    onChange={e => setCierreData({ ...cierreData, actualCash: Number(e.target.value) })}
                  />
                </div>

                {cierreData.actualCash > 0 && (
                  <div className="physical-diff-readout">
                    Diferencia:{' '}
                    <strong className={(cierreData.actualCash - cierreStats.efectivoEsperado) < 0 ? 'danger-text' : 'success-text'}>
                      L. {(cierreData.actualCash - cierreStats.efectivoEsperado).toFixed(2)}
                    </strong>
                  </div>
                )}
              </div>

              <div className="form-group">
                <label>Observaciones / Comentarios</label>
                <textarea
                  className="input-field"
                  rows="2"
                  value={cierreData.notes}
                  onChange={e => setCierreData({ ...cierreData, notes: e.target.value })}
                  placeholder="Justificación si hay diferencia..."
                />
              </div>

              <div className="form-actions">
                <button type="button" className="btn-secondary" onClick={() => setShowCierreModal(false)} disabled={isClosingCaja}>
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn-primary gastos-action-btn btn-cierre"
                  style={{ flex: 2 }}
                  disabled={hasPendingOrders || isClosingCaja}
                >
                  {isClosingCaja ? (
                    <><Loader2 size={18} className="spin" /> Guardando Cierre...</>
                  ) : hasPendingOrders ? (
                    'Hay Pedidos Pendientes'
                  ) : (
                    'Confirmar Cierre Diario'
                  )}
                </button>
              </div>
              {hasPendingOrders && (
                <p className="cierre-pending-warning">
                  ⚠️ No puedes realizar el cierre porque aún tienes pedidos pendientes de entrega o pendientes de pago en el día.
                </p>
              )}
            </form>
          </div>
        </div>
      )}

      {/* Modal Historial Cierre Detalle */}
      {selectedCierre && selectedCierre.stats && (
        <div className="modal-overlay gastos-modal-overlay" style={{ padding: '1rem', zIndex: 1050 }}>
          <div className="modal-card card gastos-modal-card" style={{ maxWidth: '640px', width: '100%', maxHeight: '90vh', overflowY: 'auto' }}>
            <div className="gastos-modal-header">
              <div>
                <h2 style={{ margin: 0 }}>🧾 Detalle de Cierre</h2>
                <p style={{ fontSize: '0.85rem', color: '#94a3b8', margin: '4px 0 0 0' }}>{formatDate(selectedCierre.createdAt)}</p>
              </div>
              <button type="button" className="gastos-close-btn" onClick={() => setSelectedCierre(null)}><X size={20} /></button>
            </div>

            <div className="cierre-sections-stack">
              <div className="cierre-section-block tone-blue">
                <div className="cierre-section-title">
                  <h3>1. Cuadre de Ventas del Día</h3>
                  <span className="section-total-pill">L. {selectedCierre.stats.ventaTotal?.toFixed(2) || '0.00'}</span>
                </div>
                <div className="cierre-section-body">
                  <div className="cierre-line">
                    <span>Ventas cobradas en Efectivo</span>
                    <strong>L. {selectedCierre.stats.efectivoVentas?.toFixed(2) || '0.00'}</strong>
                  </div>
                  <div className="cierre-line">
                    <span>Ventas cobradas en Bancos</span>
                    <strong>L. {selectedCierre.stats.transferenciasVentas?.toFixed(2) || '0.00'}</strong>
                  </div>
                  <div className="cierre-line">
                    <span>Ventas dadas al Crédito</span>
                    <strong>L. {selectedCierre.stats.creditoOtorgado?.toFixed(2) || '0.00'}</strong>
                  </div>
                </div>
              </div>

              <div className="cierre-section-block tone-green">
                <div className="cierre-section-title">
                  <h3>2. Abonos Recibidos</h3>
                  <span className="section-total-pill">
                    L. {((selectedCierre.stats.abonosEfectivo || 0) + (selectedCierre.stats.abonosTransferencia || 0)).toFixed(2)}
                  </span>
                </div>
                <div className="cierre-section-body">
                  <div className="cierre-line">
                    <span>Abonos recibidos en Efectivo</span>
                    <strong>L. {selectedCierre.stats.abonosEfectivo?.toFixed(2) || '0.00'}</strong>
                  </div>
                  <div className="cierre-line">
                    <span>Abonos recibidos en Banco</span>
                    <strong>L. {selectedCierre.stats.abonosTransferencia?.toFixed(2) || '0.00'}</strong>
                  </div>
                </div>
              </div>

              <div className="cierre-section-block tone-rose">
                <div className="cierre-section-title">
                  <h3>3. Salidas de Efectivo</h3>
                  <span className="section-total-pill">
                    L. {((selectedCierre.stats.gastosOperativos || 0) + (selectedCierre.stats.gastosTerceros || 0) + (selectedCierre.stats.pagosRepartidores || 0)).toFixed(2)}
                  </span>
                </div>
                <div className="cierre-section-body">
                  <div className="cierre-line">
                    <span>Gastos Operativos</span>
                    <strong className="danger-text">L. {selectedCierre.stats.gastosOperativos?.toFixed(2) || '0.00'}</strong>
                  </div>
                  <div className="cierre-line">
                    <span>Pagos a Terceros (Varios)</span>
                    <strong className="danger-text">L. {selectedCierre.stats.gastosTerceros?.toFixed(2) || '0.00'}</strong>
                  </div>
                  <div className="cierre-line">
                    <span>Pagos a Repartidores (Delivery)</span>
                    <strong className="danger-text">L. {selectedCierre.stats.pagosRepartidores?.toFixed(2) || '0.00'}</strong>
                  </div>
                </div>
              </div>

              <div className="cierre-section-block tone-orange">
                <div className="cierre-section-title">
                  <h3>4. Totales Financieros</h3>
                </div>
                <div className="cierre-section-body" style={{ gap: '0.75rem' }}>
                  <div className="cierre-highlight-box box-orange">
                    <div className="cierre-highlight-top">
                      <span>💵 EFECTIVO A ENTREGAR</span>
                      <strong>L. {selectedCierre.stats.efectivoEsperado?.toFixed(2) || '0.00'}</strong>
                    </div>
                  </div>
                  <div className="cierre-highlight-box box-blue">
                    <div className="cierre-highlight-top">
                      <span>🏦 TOTAL EN BANCOS</span>
                      <strong>L. {selectedCierre.stats.depositosTotal?.toFixed(2) || '0.00'}</strong>
                    </div>
                    <div className="cierre-banks-breakdown">
                      {selectedCierre.stats.bancos && Object.entries(selectedCierre.stats.bancos).filter(([, v]) => v > 0).map(([banco, monto]) => (
                        <div key={banco} className="cierre-line">
                          <span>{banco}</span>
                          <strong>L. {monto.toFixed(2)}</strong>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="cierre-physical-box">
                <p className="physical-title">Cuadre Físico Reportado</p>
                <div className="cierre-line">
                  <span>Efectivo Físico Contado</span>
                  <strong>L. {selectedCierre.actualCash?.toFixed(2) || '0.00'}</strong>
                </div>
                <div className="cierre-line">
                  <span>Diferencia (Sobrante/Faltante)</span>
                  <strong className={(selectedCierre.difference || 0) < 0 ? 'danger-text' : 'success-text'}>
                    L. {selectedCierre.difference?.toFixed(2) || '0.00'}
                  </strong>
                </div>
                {selectedCierre.notes && (
                  <div className="cierre-notes" style={{ marginTop: '0.75rem' }}>
                    <strong>Observaciones:</strong> {selectedCierre.notes}
                  </div>
                )}
              </div>
            </div>

            <div className="form-actions" style={{ marginTop: '1.5rem' }}>
              <button type="button" className="btn-secondary" style={{ width: '100%' }} onClick={() => setSelectedCierre(null)}>
                Cerrar Detalle
              </button>
            </div>
          </div>
        </div>
      )}

      {showAbonosDetalleModal && (
        <div className="modal-overlay gastos-modal-overlay" style={{ zIndex: 1200 }}>
          <div className="modal-card card gastos-modal-card" style={{ maxWidth: '500px', width: '92%' }}>
            <div className="gastos-modal-header">
              <h2>Abonos a Crédito (Hoy)</h2>
              <button type="button" className="gastos-close-btn" onClick={() => setShowAbonosDetalleModal(false)}><X size={20} /></button>
            </div>

            {cierreStats.abonosList.length === 0 ? (
              <p className="gastos-empty">No se han registrado abonos el día de hoy.</p>
            ) : (
              <div className="gastos-cards-list">
                {cierreStats.abonosList.map((a, i) => (
                  <div key={i} className="gasto-row-card">
                    <div className="gasto-row-main">
                      <strong className="gasto-reason">{a.clientName}</strong>
                      <span className="gasto-date">
                        Recibo: {a.id} · {a.metodoPago} {a.paymentBank ? `(${a.paymentBank})` : ''}
                      </span>
                    </div>
                    <strong className="success-text">L. {a.amount.toFixed(2)}</strong>
                  </div>
                ))}
              </div>
            )}

            <button type="button" className="btn-secondary" style={{ width: '100%', marginTop: '1rem' }} onClick={() => setShowAbonosDetalleModal(false)}>
              Volver al Cierre
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
