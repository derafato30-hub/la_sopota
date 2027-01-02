import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'sonner';
import SuperAdminAuthModal from '../components/SuperAdminAuthModal';
import { collection, getDocs, onSnapshot, query, orderBy, limit, addDoc, doc, getDoc, setDoc, serverTimestamp, updateDoc, runTransaction } from "firebase/firestore";
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { logAuditAction } from '../utils/auditLogger';
import { printInvoice } from '../utils/printService';
import {
  ShoppingCart, Send, UserPlus, FileEdit, Search, Edit, Save, Bell,
  ChevronDown, ChevronUp, RotateCcw, Printer, CreditCard, CheckCircle2,
  Truck, Utensils, ShoppingBag, Trash2, Loader2, Clock, AlertTriangle, PlusCircle
} from 'lucide-react';
import './POS.css';

export default function POS() {
  const { currentUser, hasPermission } = useAuth();
  const [items, setItems] = useState([]);
  const [outOfStockItems, setOutOfStockItems] = useState([]);
  const [dailyMenuConfig, setDailyMenuConfig] = useState(null);
  const [cart, setCart] = useState([]);
  const [orderType, setOrderType] = useState('LOCAL'); // LOCAL, LLEVAR, ENVIO_GRATIS, ENVIO_COBRADO
  const [deliveryFee, setDeliveryFee] = useState(0);

  // UI State
  const [isCreatingOrder, setIsCreatingOrder] = useState(false);
  const [activeOrders, setActiveOrders] = useState([]);
  const [expandedOrderId, setExpandedOrderId] = useState(null);
  const [draggedOrder, setDraggedOrder] = useState(null);
  const [dragOverCol, setDragOverCol] = useState(null);
  const actionLocksRef = useRef(new Set());
  const [busyActions, setBusyActions] = useState({});
  
  // Estado para las pestañas móviles del POS
  const [mobileTab, setMobileTab] = useState('menu'); // 'menu' | 'ticket'
  const [editingOrderId, setEditingOrderId] = useState(null);

  // Payment State
  const [paymentModalOrder, setPaymentModalOrder] = useState(null);
  const [isPaymentCorrection, setIsPaymentCorrection] = useState(false);
  const [unpaidWarningOrder, setUnpaidWarningOrder] = useState(null);
  const [showDriverPaymentPrompt, setShowDriverPaymentPrompt] = useState(false);
  const [driverPaymentAmount, setDriverPaymentAmount] = useState('');
  const [summaryOrder, setSummaryOrder] = useState(null);
  const [paymentMethod, setPaymentMethod] = useState('EFECTIVO');
  const [paymentBank, setPaymentBank] = useState('Bac Antony');
  const [amountReceived, setAmountReceived] = useState('');
  const [splitPayments, setSplitPayments] = useState([]);
  const [isMultiplePayments, setIsMultiplePayments] = useState(false);
  const [currentPaymentAmount, setCurrentPaymentAmount] = useState('');
  const [modalDeliveryFee, setModalDeliveryFee] = useState(0);
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);
  const [includeDeliveryInInvoice, setIncludeDeliveryInInvoice] = useState(true);
  const [deliveryPaidByTransfer, setDeliveryPaidByTransfer] = useState(true);

  const [showDispatchModal, setShowDispatchModal] = useState(false);
  const [dispatchOrder, setDispatchOrder] = useState(null);
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [payDriverFromRegister, setPayDriverFromRegister] = useState(true);

  // Table assignment ("Consumiendo en el Local")
  const [tableModalOrder, setTableModalOrder] = useState(null);
  const [selectedTableNumber, setSelectedTableNumber] = useState('1');
  const [customTableInput, setCustomTableInput] = useState('');


  // States for Customer handling State
  const [dailyMenuData, setDailyMenuData] = useState({ carnes: [], acompanantes: [], sopas: [] });
  const [showDailyMenuModal, setShowDailyMenuModal] = useState(false);
  const [dmSize, setDmSize] = useState(null);
  const [dmSelectedCarne, setDmSelectedCarne] = useState(null);
  const [dmSelectedSides, setDmSelectedSides] = useState([]);
  const [showSopaModal, setShowSopaModal] = useState(false);
  const [activeCategoryFilter, setActiveCategoryFilter] = useState('Todos');
  const [menuSearchTerm, setMenuSearchTerm] = useState('');
  const [alitasStep, setAlitasStep] = useState(1);

  // Order Scheduling
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [deliveryTime, setDeliveryTime] = useState('');
  const [scheduledTime, setScheduledTime] = useState('');
  
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  
  // Stock de Sopas
  const [soldSoups, setSoldSoups] = useState({});
  const [soldCarnes, setSoldCarnes] = useState({});
  
  // Customer Management
  const [customers, setCustomers] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [customerSearch, setCustomerSearch] = useState('');
  const [showNewCustomerForm, setShowNewCustomerForm] = useState(false);
  const [newCustomer, setNewCustomer] = useState({ name: '', phone: '', direccion: '', rtn: '', razonSocial: '' });
  
  // Client Info Modal
  const [showClientInfoModal, setShowClientInfoModal] = useState(false);
  const [clientInfoData, setClientInfoData] = useState(null);
  const [superAuthAction, setSuperAuthAction] = useState(null);
  const [editingClientField, setEditingClientField] = useState(null);
  const [clientEditValue, setClientEditValue] = useState('');
  // States for variations modal
  const [salsasDisponibles, setSalsasDisponibles] = useState([]);
  const [showVariationModal, setShowVariationModal] = useState(false);
  const [selectedItem, setSelectedItem] = useState(null);
  const [selectedVariation, setSelectedVariation] = useState(null);
  const [variationQtys, setVariationQtys] = useState({});
  const [modalGlobalQty, setModalGlobalQty] = useState(1);
  const [selectedSauces, setSelectedSauces] = useState([]);

  // States for Cart Item editing (Extras & Comments)
  const [availableExtras, setAvailableExtras] = useState([]);
  const [editingCartItem, setEditingCartItem] = useState(null);
  const [cartItemComment, setCartItemComment] = useState('');
  const [cartItemExtras, setCartItemExtras] = useState([]);
  const [cartItemPrice, setCartItemPrice] = useState(0);

  useEffect(() => {
    fetchData();
    const hoy = new Date();
    hoy.setHours(0,0,0,0);
    const qOrders = query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(300));
    const unsub = onSnapshot(qOrders, (snap) => {
      const data = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setActiveOrders(data.filter(o => {
        const isSettled = o.estadoEntrega === 'ENTREGADO' && (o.estadoPago === 'PAGADO' || o.estadoPago === 'CREDITO' || o.estadoPago === 'CONSUMO_PROPIO');
        if (!isSettled) return true;
        if (o.createdAt?.toDate) return o.createdAt.toDate().getTime() >= hoy.getTime();
        return false;
      }));
      
      const sold = {};
      const soldC = {};
      data.forEach(o => {
        if (o.createdAt?.toDate && o.createdAt.toDate().getTime() >= hoy.getTime() && o.estadoCocina !== 'BORRADOR') {
          (o.items || []).forEach(item => {
            if (item.type === 'sopa' || item.name.toLowerCase().includes('sopa')) sold[item.id] = (sold[item.id] || 0) + item.qty;
            if (item.type === 'menu_dia' && item.carneId) {
              const qtyMedios = item.dmSize === 'COMPLETO' ? (item.qty * 1.5) : (item.qty * 1);
              soldC[item.carneId] = (soldC[item.carneId] || 0) + qtyMedios;
            }
          });
        }
      });
      setSoldSoups(sold);
      setSoldCarnes(soldC);
    });
    return () => unsub();
  }, []);

  const loadOrders = async () => { /* Now using onSnapshot realtime */ };

  const runLockedAction = async (lockKey, asyncFn) => {
    if (actionLocksRef.current.has(lockKey)) return;
    actionLocksRef.current.add(lockKey);
    setBusyActions(prev => ({ ...prev, [lockKey]: true }));
    try {
      await asyncFn();
    } finally {
      actionLocksRef.current.delete(lockKey);
      setBusyActions(prev => {
        const next = { ...prev };
        delete next[lockKey];
        return next;
      });
    }
  };

  const isDrinkItem = (item) => {
    const text = `${item?.category || ''} ${item?.type || ''} ${item?.name || ''}`.toLowerCase();
    return /(fresco|bebida|jugo|refresco|soda|coca|pepsi|agua|horchata|jamaica|tamarindo|limonada|naranjada|té |te |cafe|café|licuado|malteada|cerveza|piña|maracuy|mel[oó]n|sand[ií]a|ponche)/i.test(text);
  };

  const getOrderDrinks = (order) => {
    const drinks = [];
    (order?.items || []).forEach(it => {
      if (isDrinkItem(it)) {
        drinks.push(`${it.qty || 1}x ${it.name}`);
      }
      (it.addedExtras || []).forEach(ext => {
        if (isDrinkItem(ext)) {
          drinks.push(`${it.qty || 1}x ${ext.name}`);
        }
      });
    });
    return drinks;
  };

  const formatTime12h = (timeStr) => {
    if (!timeStr) return '';
    const [hStr, mStr] = timeStr.split(':');
    const h = parseInt(hStr, 10);
    const m = parseInt(mStr, 10);
    if (isNaN(h) || isNaN(m)) return timeStr;
    const ampm = h >= 12 ? 'PM' : 'AM';
    const hour12 = h % 12 || 12;
    return `${hour12}:${String(m).padStart(2, '0')} ${ampm}`;
  };

  const updateOrderStatus = async (orderId, field, value, extraFields = {}) => {
    await runLockedAction(`status-${orderId}`, async () => {
      try {
        await updateDoc(doc(db, 'orders', orderId), { [field]: value, ...extraFields });
        loadOrders();
      } catch (e) {
        console.error(e);
        toast.error('Error al actualizar el estado de la orden.');
      }
    });
  };

  const handleReopenInKitchen = async (order) => {
    await runLockedAction(`reopen-${order.id}`, async () => {
      try {
        await updateDoc(doc(db, 'orders', order.id), {
          estadoCocina: 'PENDIENTE',
          estadoEntrega: 'EN_LOCAL',
          pingTimestamp: serverTimestamp()
        });
        await logAuditAction('REABRIR_COCINA', 'POS', `Orden de ${order.clientName} reenviada a cocina`, currentUser);
        toast.success(`🔄 Orden de ${order.clientName} enviada nuevamente a Cocina`);
      } catch (e) {
        console.error(e);
        toast.error('Error al reenviar la orden a cocina.');
      }
    });
  };

  const openTableModal = (order) => {
    const existing = order?.tableNumber ? String(order.tableNumber) : '1';
    setTableModalOrder(order);
    if (['1', '2', '3', '4', '5'].includes(existing)) {
      setSelectedTableNumber(existing);
      setCustomTableInput('');
    } else {
      setSelectedTableNumber('CUSTOM');
      setCustomTableInput(existing);
    }
  };

  const handleAssignTable = async (e) => {
    if (e) e.preventDefault();
    if (!tableModalOrder) return;
    const finalTable =
      selectedTableNumber === 'CUSTOM'
        ? customTableInput.trim()
        : selectedTableNumber;
    if (!finalTable) {
      toast.error('Selecciona o escribe un número de mesa.');
      return;
    }
    const targetOrder = tableModalOrder;
    await runLockedAction(`table-${targetOrder.id}`, async () => {
      try {
        await updateDoc(doc(db, 'orders', targetOrder.id), {
          estadoCocina: 'LISTO',
          estadoEntrega: 'CONSUMIENDO',
          tableNumber: finalTable
        });
        await logAuditAction(
          'ASIGNAR_MESA',
          'POS',
          `Orden de ${targetOrder.clientName} pasada a Consumiendo en el Local (Mesa ${finalTable})`,
          currentUser
        );
        toast.success(`🍽️ ${targetOrder.clientName} asignado a Mesa ${finalTable}`);
        setTableModalOrder(null);
      } catch (err) {
        console.error(err);
        toast.error('Error al asignar la mesa.');
      }
    });
  };

  const handleDropOnColumn = async (targetColumn) => {
    const order = draggedOrder;
    setDraggedOrder(null);
    setDragOverCol(null);
    if (!order) return;

    if (targetColumn === 'BORRADOR' && order.estadoCocina !== 'BORRADOR') {
      await updateOrderStatus(order.id, 'estadoCocina', 'BORRADOR');
      toast.info(`Orden de ${order.clientName} movida a Borradores`);
    } else if (targetColumn === 'PENDIENTE' && order.estadoCocina !== 'PENDIENTE') {
      await handleReopenInKitchen(order);
    } else if (targetColumn === 'LISTO' && (order.estadoCocina !== 'LISTO' || order.estadoEntrega !== 'EN_LOCAL')) {
      await updateOrderStatus(order.id, 'estadoCocina', 'LISTO', { estadoEntrega: 'EN_LOCAL' });
      toast.success(`Orden de ${order.clientName} marcada como Lista`);
    } else if (targetColumn === 'CONSUMIENDO') {
      if (order.orderType !== 'LOCAL') {
        toast.warning('Solo los pedidos de "Comer Aquí" pueden pasar a Consumiendo en el Local.');
        return;
      }
      openTableModal(order);
    } else if (targetColumn === 'ENTREGADO' && order.estadoEntrega !== 'ENTREGADO') {
      if (order.estadoCocina !== 'LISTO') {
        await updateOrderStatus(order.id, 'estadoCocina', 'LISTO');
      }
      handleMarkDelivered(order);
    }
  };

  const handlePingOrder = async (orderId) => {
    await runLockedAction(`ping-${orderId}`, async () => {
      try {
        await updateDoc(doc(db, 'orders', orderId), { pingTimestamp: serverTimestamp() });
        toast.success("Notificación enviada a cocina.");
        // Pequeño enfriamiento para evitar spam accidental de timbre
        await new Promise(resolve => setTimeout(resolve, 1500));
      } catch (e) {
        console.error(e);
        toast.error("Error al enviar notificación.");
      }
    });
  };

  const openClientInfoModal = async (clienteId) => {
    try {
      if (!clienteId) return toast.error('Este pedido no tiene un ID de cliente válido.');
      const cDoc = await getDoc(doc(db, 'clients', clienteId));
      if (cDoc.exists()) {
        setClientInfoData({ id: cDoc.id, ...cDoc.data() });
        setShowClientInfoModal(true);
        setEditingClientField(null);
      } else {
        toast.error('Cliente no encontrado en la base de datos.');
      }
    } catch (error) {
      console.error(error);
      toast.error('Error al cargar la información del cliente.');
    }
  };

  const handleSaveClientField = async (field) => {
    try {
      await updateDoc(doc(db, 'clients', clientInfoData.id), {
        [field]: clientEditValue
      });
      // Actualizar vista local
      setClientInfoData(prev => ({ ...prev, [field]: clientEditValue }));
      // También podríamos actualizar la colección de customers global si está cargada
      setCustomers(prev => prev.map(c => c.id === clientInfoData.id ? { ...c, [field]: clientEditValue } : c));
      
      toast.success('Información actualizada');
      setEditingClientField(null);
    } catch (error) {
      console.error(error);
      toast.error('Error al actualizar');
    }
  };

  const handleMarkDelivered = (order) => {
    if (order.estadoPago === 'PENDIENTE') {
      setUnpaidWarningOrder(order);
    } else {
      updateOrderStatus(order.id, 'estadoEntrega', 'ENTREGADO');
    }
  };

  const handleEditOrder = (order) => {
    setCart(order.items);
    setOrderType(order.orderType);
    setDeliveryFee(order.deliveryFee || 0);
    setScheduledTime(order.scheduledTime || '');
    setDeliveryTime(order.deliveryTime || '');
    const cust = customers.find(c => c.id === order.clienteId);
    setSelectedCustomer(cust || { id: order.clienteId, name: order.clientName });
    setEditingOrderId(order.id);
    setIsCreatingOrder(true);
  };

  const handleCancelOrder = async (order) => {
    if (!window.confirm(`¿Estás seguro de que deseas cancelar la orden de ${order.clientName}? Esta acción no se puede deshacer y no se sumará a tus ventas.`)) return;

    await runLockedAction(`cancel-${order.id}`, async () => {
    try {
      // 1. Update Order
      await updateDoc(doc(db, 'orders', order.id), {
        estadoCocina: 'CANCELADA',
        estadoEntrega: 'CANCELADO',
        estadoPago: 'CANCELADO'
      });

      // 2. Update Invoice if exists
      if (order.invoiceId) {
        await updateDoc(doc(db, 'invoices', order.invoiceId), {
          estado: 'CANCELADA'
        });
      }

      // 4. Reverse Finanzas Ledger if it was already paid
      if (order.estadoPago !== 'PENDIENTE' && order.estadoPago !== 'CANCELADO') {
         const oldPayments = order.pagosMultiples || [];
         const pagosReales = oldPayments.filter(p => p.method === 'EFECTIVO' || p.method === 'TRANSFERENCIA');
         
         if (pagosReales.length > 0) {
           const accSnap = await getDocs(collection(db, 'fin_accounts'));
           const finAccounts = accSnap.docs.map(d => ({ id: d.id, ...d.data() }));

           const getAccountId = (method, bank) => {
             if (method === 'EFECTIVO') return finAccounts.find(a => a.type === 'CASH')?.id || 'efectivo_caja';
             if (method === 'TRANSFERENCIA' && bank) {
               const normalizedBank = bank.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
               return finAccounts.find(a => a.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").includes(normalizedBank))?.id || bank.toLowerCase().replace(/\s+/g, '_');
             }
             return null;
           };

           const orderVuelto = order.vuelto || 0;
            for (const oldP of pagosReales) {
              const netRefund = (oldP.method === 'EFECTIVO' && orderVuelto > 0) ? Math.max(0, oldP.amount - orderVuelto) : oldP.amount;
              const targetAccountId = getAccountId(oldP.method, oldP.bank);
              if (targetAccountId && netRefund > 0) {
                await runTransaction(db, async (t) => {
                  const accRef = doc(db, 'fin_accounts', targetAccountId);
                  const accDoc = await t.get(accRef);
                  
                  const txRef = doc(collection(db, 'fin_transactions'));
                  t.set(txRef, {
                    amount: netRefund,
                    type: 'OUT',
                    category: 'DEVOLUCION_POS',
                    description: `REEMBOLSO por Cancelación - Fac: ${order.invoiceId || 'N/A'}`,
                    sourceAccountId: targetAccountId,
                    destinationAccountId: null,
                    date: serverTimestamp(),
                    createdBy: currentUser.uid,
                    metadata: { orderId: order.id, invoiceId: order.invoiceId, isRefund: true }
                  });

                  if (accDoc.exists()) {
                    t.update(accRef, { balance: (accDoc.data().balance || 0) - netRefund });
                  }
                });
              }
            }
         }
      }

      // 3. Reverse Credit if applicable
      if (order.estadoPago === 'CREDITO' && order.clienteId !== 'generico') {
        const custRef = doc(db, 'clients', order.clienteId);
        const custSnap = await getDoc(custRef);
        if (custSnap.exists()) {
           const currentBalance = custSnap.data().creditBalance || 0;
           await updateDoc(custRef, { creditBalance: currentBalance - order.total });
        }
      }

      await logAuditAction('CANCELAR_ORDEN', 'POS', `Orden cancelada para ${order.clientName} (Total: L.${order.total})`, currentUser);
      loadOrders();
      toast.success("La orden ha sido cancelada exitosamente.");
    } catch (e) {
      console.error(e);
      toast.error("Hubo un error al cancelar la orden.");
    }
    });
  };

  const handleConfirmPayment = async (overrideSplitPayments = null) => {
    if (!paymentModalOrder) return;
    if (isProcessingPayment || actionLocksRef.current.has('payment-confirm')) return;
    actionLocksRef.current.add('payment-confirm');
    setIsProcessingPayment(true);
    
    const hasDelivery = paymentModalOrder.orderType === 'ENVIO_COBRADO';
    const finalTotal = paymentModalOrder.total + (hasDelivery ? modalDeliveryFee : 0);
    
    let effectiveSplitPayments = overrideSplitPayments || [...splitPayments];

    const totalAdded = effectiveSplitPayments.reduce((acc, p) => acc + p.amount, 0);

    const isConsumo = effectiveSplitPayments.some(p => p.method === 'CONSUMO_PROPIO');
    const hasCredit = effectiveSplitPayments.some(p => p.method === 'CREDITO');
    
    const realPayments = effectiveSplitPayments.filter(p => p.method !== 'PAGO_REPARTIDOR');
    const primaryMethod = realPayments.length === 1 ? realPayments[0].method : (realPayments.length > 1 ? 'MULTIPLE' : 'EFECTIVO');
    const primaryBank = realPayments.length === 1 ? realPayments[0].bank : null;
    
    let estadoBase = 'PAGADA';
    if (isConsumo) estadoBase = 'CORTESÍA';
    if (hasCredit) estadoBase = 'CRÉDITO';

    try {
      let invoiceId = (isPaymentCorrection && paymentModalOrder.invoiceId) ? paymentModalOrder.invoiceId : null;
      let nextNum = null;
      let metaRef = null;
      if (!invoiceId) {
        metaRef = doc(db, 'metadata', 'invoices');
        const metaSnap = await getDoc(metaRef);
        nextNum = 1;
        if (metaSnap.exists()) {
          nextNum = metaSnap.data().lastCorrelative + 1;
        }
        invoiceId = `FAC-${String(nextNum).padStart(4, '0')}`;
        // correlative set when created
      }
      
      const cust = customers.find(c => c.id === paymentModalOrder.clienteId);

      const newInvoice = {
        id: invoiceId, 
        orderId: paymentModalOrder.id,
        clienteId: paymentModalOrder.clienteId,
        clientName: cust?.razonSocial || paymentModalOrder.clientName,
        rtn: cust?.rtn || null,
        razonSocial: cust?.razonSocial || null,
        total: finalTotal,
        foodTotal: paymentModalOrder.total,
        deliveryFee: hasDelivery ? modalDeliveryFee : 0,
        includeDeliveryInInvoice,
        items: paymentModalOrder.items,
        metodoPago: primaryMethod,
        banco: primaryBank,
        pagosMultiples: effectiveSplitPayments,
        estado: estadoBase,
        createdBy: currentUser.uid,
        createdAt: serverTimestamp(),
        saldoPendiente: hasCredit ? (effectiveSplitPayments.filter(p => p.method === 'CREDITO').reduce((acc, p) => acc + p.amount, 0)) : 0
      };
      
      await setDoc(doc(db, 'invoices', invoiceId), newInvoice);
      if (metaRef && nextNum !== null) {
        await setDoc(metaRef, { lastCorrelative: nextNum });
      }

      const updateData = {
        estadoPago: hasCredit ? 'CREDITO' : (isConsumo ? 'CONSUMO_PROPIO' : 'PAGADO'),
        metodoPago: primaryMethod,
        banco: primaryBank,
        pagosMultiples: effectiveSplitPayments,
        total: finalTotal,
        deliveryFee: hasDelivery ? modalDeliveryFee : 0,
        includeDeliveryInInvoice,
        invoiceId,
        deliveryPaidByTransfer: hasDelivery ? deliveryPaidByTransfer : false 
      };
      
      let vuelto = 0;
      const lastPayment = effectiveSplitPayments[effectiveSplitPayments.length - 1];
      if (totalAdded > finalTotal && lastPayment?.method === 'EFECTIVO') {
         vuelto = totalAdded - finalTotal;
         updateData.vuelto = vuelto;
         updateData.montoRecibido = lastPayment.amount;
      }

      
        await updateDoc(doc(db, 'orders', paymentModalOrder.id), updateData);
        
        // --- INICIO INTEGRACION CON FINANZAS (LEDGER) ---
        const accSnap = await getDocs(collection(db, 'fin_accounts'));
        const finAccounts = accSnap.docs.map(d => ({ id: d.id, ...d.data() })).filter(a => a.id !== 'banco_atlantida');

        const getTargetAccountId = (method, bank) => {
          if (method === 'EFECTIVO') {
            const cashAcc = finAccounts.find(a => a.type === 'CASH');
            return cashAcc ? cashAcc.id : 'efectivo_caja';
          }
          if (method === 'TRANSFERENCIA' && bank) {
            const clean = bank.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
            if (clean.includes("atlant")) return 'atlantida';
            const matched = finAccounts.find(a => {
              const aName = (a.name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
              const aId = (a.id || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
              return aName.includes(clean) || clean.includes(aName) || aId === clean || aId.includes(clean);
            });
            return matched ? matched.id : clean.replace(/\s+/g, '_');
          }
          return null;
        };

        // PASO 1: Si es corrección de pago o ya estaba pagado, REVERTIR pagos anteriores en Finanzas para no duplicar saldo
        const isCorrection = isPaymentCorrection || (paymentModalOrder.estadoPago && paymentModalOrder.estadoPago !== 'PENDIENTE' && paymentModalOrder.estadoPago !== 'CANCELADO');
        if (isCorrection) {
          const oldPayments = paymentModalOrder.pagosMultiples || [];
          const oldVuelto = paymentModalOrder.vuelto || 0;
          const oldRealPayments = oldPayments.filter(p => p.method === 'EFECTIVO' || p.method === 'TRANSFERENCIA');

          for (const oldP of oldRealPayments) {
            const oldTargetId = getTargetAccountId(oldP.method, oldP.bank);
            const oldNet = (oldP.method === 'EFECTIVO' && oldVuelto > 0) ? Math.max(0, oldP.amount - oldVuelto) : oldP.amount;

            if (oldTargetId && oldNet > 0) {
              await runTransaction(db, async (t) => {
                const accRef = doc(db, 'fin_accounts', oldTargetId);
                const accDoc = await t.get(accRef);

                const txRef = doc(collection(db, 'fin_transactions'));
                t.set(txRef, {
                  amount: oldNet,
                  type: 'OUT',
                  category: 'AJUSTE_NEGATIVO',
                  description: `Corrección de Pago (Reversión previa) - Fac: ${invoiceId}`,
                  sourceAccountId: oldTargetId,
                  destinationAccountId: null,
                  date: serverTimestamp(),
                  createdBy: currentUser.uid,
                  metadata: { orderId: paymentModalOrder.id, invoiceId, isCorrection: true }
                });

                if (accDoc.exists()) {
                  t.update(accRef, { balance: (accDoc.data().balance || 0) - oldNet });
                }
              });
            }
          }
        }

        // PASO 2: REGISTRAR LOS NUEVOS PAGOS
        const pagosAProcesar = effectiveSplitPayments.filter(p => 
          p.method === 'EFECTIVO' || p.method === 'TRANSFERENCIA'
        );

        for (const payment of pagosAProcesar) {
          const targetAccountId = getTargetAccountId(payment.method, payment.bank);
          // Si es efectivo y hubo vuelto, el monto REAL ingresado a la caja es el dinero recibido MENOS el vuelto!
          const netAmount = (payment.method === 'EFECTIVO' && vuelto > 0) ? Math.max(0, payment.amount - vuelto) : payment.amount;

          if (targetAccountId && netAmount > 0) {
             await runTransaction(db, async (t) => {
               const accRef = doc(db, 'fin_accounts', targetAccountId);
               const accDoc = await t.get(accRef);
               
               const txRef = doc(collection(db, 'fin_transactions'));
               t.set(txRef, {
                 amount: netAmount,
                 type: 'IN',
                 category: isCorrection ? 'AJUSTE_POSITIVO' : 'VENTA_POS',
                 description: isCorrection 
                   ? `Cobro Corregido POS - Fac: ${invoiceId}${vuelto > 0 ? ` (Recibido: L. ${payment.amount}, Vuelto: L. ${vuelto})` : ''}`
                   : `Cobro Venta POS - Fac: ${invoiceId}${vuelto > 0 ? ` (Recibido: L. ${payment.amount}, Vuelto: L. ${vuelto})` : ''}`,
                 sourceAccountId: null,
                 destinationAccountId: targetAccountId,
                 date: serverTimestamp(),
                 createdBy: currentUser.uid,
                 metadata: { orderId: paymentModalOrder.id, invoiceId, montoRecibido: payment.amount, vuelto }
               });

               if (accDoc.exists()) {
                 t.update(accRef, { balance: (accDoc.data().balance || 0) + netAmount });
               }
             });
          }
        }
        // --- FIN INTEGRACION CON FINANZAS ---

      
      if (hasCredit && paymentModalOrder.clienteId !== 'generico') {
        const creditTotal = effectiveSplitPayments.filter(p => p.method === 'CREDITO').reduce((acc, p) => acc + p.amount, 0);
        if (creditTotal > 0) {
          const custRef = doc(db, 'clients', paymentModalOrder.clienteId);
          const custSnap = await getDoc(custRef);
          if (custSnap.exists()) {
            const currentBalance = custSnap.data().creditBalance || 0;
            await updateDoc(custRef, { creditBalance: currentBalance + creditTotal });
          }
        }
      }

      await logAuditAction('COBRO_ORDEN', 'POS', `Orden cobrada por L.${finalTotal} (Metodo: ${primaryMethod}). Fac: ${invoiceId}`, currentUser);
      
      setPaymentModalOrder(null);
      setIsPaymentCorrection(false);
      setPaymentMethod('EFECTIVO');
      setPaymentBank('Bac Antony');
      setAmountReceived('');
      setSplitPayments([]);
      setCurrentPaymentAmount('');
      loadOrders();
      
      let msg = vuelto > 0 ? `Cobro exitoso.\nFactura generada: ${invoiceId}\n\nVuelto a entregar: L. ${vuelto.toFixed(2)}` : `Cobro registrado.\nFactura generada: ${invoiceId}`;
      
      if (window.confirm(`${msg}\n\n¿Deseas imprimir la factura ahora?`)) {
        printInvoice({
          ...newInvoice,
          orderType: paymentModalOrder.orderType,
          createdAt: { toDate: () => new Date() }
        });
      }
    } catch(e) { console.error(e); toast.error('Error procesando cobro: ' + (e.message || e)); } finally {
      actionLocksRef.current.delete('payment-confirm');
      setIsProcessingPayment(false);
    }
  };

  const fetchData = async () => {
    try {
      // Traer menú general
      const snapshot = await getDocs(collection(db, 'menuItems'));
      const menuData = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      
      const salsas = menuData.filter(i => i.type === 'salsa_alitas' && i.available !== false);
      setSalsasDisponibles(salsas);

      const extrasList = menuData.filter(i => i.type === 'extra' && i.available !== false);
      setAvailableExtras(extrasList);

      // Traer configuración del menú del día de hoy
      const today = new Date();
      const dateStr = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
      const menuRef = doc(db, 'dailyMenus', dateStr);
      const menuSnap = await getDoc(menuRef);
      let cfg = null;
      if (menuSnap.exists()) {
        cfg = menuSnap.data();
        setDailyMenuConfig(cfg);
        setDailyMenuData({
          carnes: menuData.filter(i => cfg.carnesSeleccionadas?.includes(i.id) && i.available !== false),
          acompanantes: menuData.filter(i => cfg.acompanantesSeleccionados?.includes(i.id) && i.available !== false),
          sopas: menuData.filter(i => cfg.sopasSeleccionadas?.includes(i.id) && i.available !== false),
        });
      }

      // Filter standard items. Hide soups from the main grid (they have their own button now)
      setItems(menuData.filter(i => {
        if (i.available === false) return false;
        if (i.type === 'sopa' || (i.type === 'platillo' && i.name.toLowerCase().includes('sopa'))) {
          return false; // hide soups from general menu
        }
        return ['platillo', 'pollo_frito', 'tacos', 'alitas', 'combo', 'bebida', 'extra'].includes(i.type);
      }));
      
      const outOfStock = menuData.filter(i => i.available === false);
      setOutOfStockItems(outOfStock);

      // Traer clientes
      const custSnap = await getDocs(collection(db, 'clients'));
      setCustomers(custSnap.docs.map(d => ({ id: d.id, ...d.data() })));
      const driverSnap = await getDocs(collection(db, 'drivers'));
      setDrivers(driverSnap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (error) {
      console.error("Error fetching POS data:", error);
    }
  };

  const handleItemClick = (item) => {
    if (item.hasVariations || item.type === 'alitas') {
      setSelectedItem(item);
      setSelectedVariation(item.type === 'alitas' ? null : (item.variations && item.variations.length > 0 ? item.variations[0] : null));
      setVariationQtys({});
      setModalGlobalQty(1);
      setSelectedSauces([]);
      setAlitasStep(1);
      setShowVariationModal(true);
    } else {
      addToCartDirect(item);
    }
  };

  const addToCartDirect = (item, variation = null, sauces = [], qty = 1) => {
    let finalName = item.name;
    let finalPrice = item.price;

    if (variation) {
      finalName = `${item.name} (${variation.name})`;
      finalPrice = variation.price;
    }
    
    if (sauces.length > 0) {
      finalName += ` [Salsas: ${sauces.map(s => s.name).join(', ')}]`;
    }

    const cartItem = {
      ...item,
      cartId: Date.now().toString() + Math.random().toString().substring(2, 6),
      name: finalName,
      price: finalPrice,
      qty: qty,
      comment: '',
      extras: sauces
    };
    
    setCart(prev => {
      const existing = prev.find(c => c.id === item.id && c.name === finalName && !c.comment && (!c.extras || c.extras.length === 0));
      if (existing) {
         return prev.map(c => c.cartId === existing.cartId ? {...c, qty: c.qty + qty} : c);
      } else {
         return [...prev, cartItem];
      }
    });
  };

  const handleConfirmVariation = (keepOpen = false) => {
    if (selectedItem.type === 'alitas') {
      if (!selectedVariation) return toast.error("Debes seleccionar un tamaño de alitas");
      if (modalGlobalQty < 1) return toast.error("La cantidad debe ser al menos 1");
      
      if (selectedSauces.length === 0) {
        return toast.error("Debes seleccionar al menos una salsa para las alitas");
      }

      addToCartDirect(selectedItem, selectedVariation, selectedSauces, modalGlobalQty);
      toast.success(`${selectedVariation.name} agregadas al ticket`);
      
      if (keepOpen === true) {
        setAlitasStep(1);
        setSelectedVariation(null);
        setSelectedSauces([]);
        setModalGlobalQty(1);
        return; // stay in modal
      }
    } else if (selectedItem.hasVariations) {
      const hasAnyQty = Object.values(variationQtys).some(q => q > 0);
      if (!hasAnyQty) {
        return toast.error("Debes agregar al menos una variación");
      }
      
      selectedItem.variations.forEach(v => {
        const qty = variationQtys[v.id] || 0;
        if (qty > 0) {
           addToCartDirect(selectedItem, v, selectedSauces, qty);
        }
      });
    } else {
      addToCartDirect(selectedItem, null, selectedSauces, modalGlobalQty);
    }
    setShowVariationModal(false);
  };

  const toggleSauce = (salsa) => {
    if (selectedSauces.find(s => s.id === salsa.id)) {
      setSelectedSauces(selectedSauces.filter(s => s.id !== salsa.id));
    } else {
      let maxSauces = 1;
      if (selectedItem?.type === 'alitas') {
        const name = ((selectedVariation?.name || '') + ' ' + (selectedItem?.name || '')).toLowerCase();
        if (name.includes('24')) maxSauces = 4;
        else if (name.includes('18')) maxSauces = 3;
        else if (name.includes('8') || name.includes('12')) maxSauces = 2;
        else if (name.includes('6')) maxSauces = 1;
      } else {
        maxSauces = 99; // no limit for other items if any
      }

      if (selectedSauces.length >= maxSauces) {
        toast.error(`Solo puedes elegir un máximo de ${maxSauces} salsa${maxSauces === 1 ? '' : 's'} para este tamaño.`);
        return;
      }
      setSelectedSauces([...selectedSauces, salsa]);
    }
  };

  const removeFromCart = (cartId) => {
    setCart(cart.filter(item => item.cartId !== cartId));
  };

  const openEditCartItem = (cartItem) => {
    setEditingCartItem(cartItem);
    setCartItemComment(cartItem.comment || '');
    setCartItemExtras(cartItem.addedExtras || []);
    setCartItemPrice(cartItem.price || 0);
  };

  const handleSaveCartItemEdits = () => {
    const parsedPrice = parseFloat(cartItemPrice);
    if (isNaN(parsedPrice) || parsedPrice < 0) return toast.error("Precio inválido");

    const updatedCart = cart.map(item => {
      if (item.cartId === editingCartItem.cartId) {
        return {
          ...item,
          comment: cartItemComment,
          addedExtras: cartItemExtras,
          price: parsedPrice
        };
      }
      return item;
    });
    setCart(updatedCart);
    setEditingCartItem(null);
  };

  const toggleCartItemExtra = (extra) => {
    if (cartItemExtras.find(e => e.id === extra.id)) {
      setCartItemExtras(cartItemExtras.filter(e => e.id !== extra.id));
    } else {
      setCartItemExtras([...cartItemExtras, extra]);
    }
  };

  const [dmQuantity, setDmQuantity] = useState(1);

  const openDailyMenuModal = () => {
    setDmSize(null);
    setDmSelectedCarne(null);
    setDmSelectedSides([]);
    setDmQuantity(1);
    setShowDailyMenuModal(true);
  };

  const handleSelectDmSize = (size) => {
    setDmSize(size);
    
    if (dailyMenuData.carnes.length === 1) {
       setDmSelectedCarne(dailyMenuData.carnes[0]);
    } else {
       setDmSelectedCarne(null);
    }

    if (size === 'COMPLETO') {
       if (dailyMenuData.acompanantes.length === (dailyMenuConfig?.acompanantesCompleto || 3)) {
          setDmSelectedSides(dailyMenuData.acompanantes.map(a => ({ side: a, qty: 1 })));
       } else {
          setDmSelectedSides([]);
       }
    } else if (size === 'MEDIO') {
       if (dailyMenuData.acompanantes.length === (dailyMenuConfig?.acompanantesMedio || 2)) {
          setDmSelectedSides(dailyMenuData.acompanantes.map(a => ({ side: a, qty: 1 })));
       } else {
          setDmSelectedSides([]);
       }
    }
  };

  const updateDmSideQty = (side, delta) => {
    const existing = dmSelectedSides.find(s => s.side.id === side.id);
    if (existing) {
       const newQty = existing.qty + delta;
       if (newQty <= 0) {
          setDmSelectedSides(dmSelectedSides.filter(s => s.side.id !== side.id));
       } else {
          setDmSelectedSides(dmSelectedSides.map(s => s.side.id === side.id ? { ...s, qty: newQty } : s));
       }
    } else if (delta > 0) {
       setDmSelectedSides([...dmSelectedSides, { side, qty: 1 }]);
    }
  };

  const handleAddDailyMenuToCart = () => {
    if (!dmSize) return toast.error("Debes seleccionar el tamaño (Completo o Medio)");
    if (!dmSelectedCarne) return toast.error("Debes seleccionar una carne");
    const maxSides = dmSize === 'COMPLETO' ? dailyMenuConfig.acompanantesCompleto : dailyMenuConfig.acompanantesMedio;
    // flatten sides with quantities
    const flatSides = [];
    dmSelectedSides.forEach(s => {
      for(let i = 0; i < s.qty; i++) flatSides.push(s.side);
    });

    if (flatSides.length < maxSides) {
       if(!window.confirm(`Solo has seleccionado ${flatSides.length} de ${maxSides} acompañantes. ¿Deseas continuar de todos modos?`)) return;
    }
    
    const basePrice = dmSize === 'COMPLETO' ? dailyMenuConfig.precioCompleto : dailyMenuConfig.precioMedio;
    const tortillas = dmSize === 'COMPLETO' ? dailyMenuConfig.tortillasCompleto : dailyMenuConfig.tortillasMedio;
    
    // Si seleccionó extras, cobrarlos
    let addedExtras = [];
    let includedSides = flatSides;
    
    if (flatSides.length > maxSides) {
       includedSides = flatSides.slice(0, maxSides);
       const extraSides = flatSides.slice(maxSides);
       extraSides.forEach(e => {
         addedExtras.push({ name: `Extra: ${e.name}`, price: e.price || 0 });
       });
    }

    const name = `Plato del Día (${dmSize}) - ${dmSelectedCarne.name} [${includedSides.map(s=>s.name).join(', ')}] + ${tortillas} Tortillas`;
    
    const cartItem = {
      id: `MENU_DIA_${Date.now()}`,
      cartId: Date.now().toString(),
      type: 'menu_dia',
      name,
      price: basePrice,
      qty: dmQuantity,
      comment: '',
      addedExtras,
      carneId: dmSelectedCarne.id,
      dmSize: dmSize
    };
    setCart([...cart, cartItem]);
    setShowDailyMenuModal(false);
  };

  const updateCartItemQty = (cartId, delta) => {
    setCart(cart.map(item => {
      if (item.cartId === cartId) {
        const newQty = item.qty + delta;
        return { ...item, qty: newQty > 0 ? newQty : 1 };
      }
      return item;
    }));
  };

  const subtotalItems = cart.reduce((acc, item) => {
    let itemTotal = item.price;
    if (item.addedExtras && item.addedExtras.length > 0) {
      itemTotal += item.addedExtras.reduce((sum, e) => sum + e.price, 0);
    }
    return acc + (itemTotal * item.qty);
  }, 0);
  
  const total = subtotalItems;

  const handleReprintInvoice = async (order) => {
    if (!order.invoiceId) return toast.error("Esta orden no tiene una factura asociada.");
    await runLockedAction(`print-${order.id}`, async () => {
      try {
        const invDoc = await getDoc(doc(db, 'invoices', order.invoiceId));
        if (invDoc.exists()) {
          const invData = invDoc.data();
          printInvoice({
            ...invData,
            orderType: order.orderType,
            deliveryFee: order.deliveryFee
          });
        } else {
          toast.error("No se encontró el registro de la factura.");
        }
      } catch(e) { console.error(e); }
    });
  };

  const handleSendToKitchen = async (asDraft = false) => {
    if(cart.length === 0) return toast.error("El carrito está vacío");
    if(!selectedCustomer) return toast.error("Debes seleccionar o crear un cliente para la orden.");

    await runLockedAction('submit-order', async () => {
    try {
      if (editingOrderId) {
        const orderRef = doc(db, 'orders', editingOrderId);
        const orderSnap = await getDoc(orderRef);
        const updatePayload = {
          clienteId: selectedCustomer.id,
          clientName: selectedCustomer.name || 'Cliente Genérico',
          orderType,
          items: cart,
          total,
          foodTotal: total,
          scheduledTime: scheduledTime || null,
          deliveryTime: deliveryTime || null
        };
        
        if (orderSnap.exists()) {
           const oldData = orderSnap.data();
           if (!asDraft && (oldData.estadoCocina !== 'PENDIENTE' || oldData.estadoEntrega !== 'EN_LOCAL')) {
               updatePayload.estadoCocina = 'PENDIENTE';
               updatePayload.estadoEntrega = 'EN_LOCAL';
               updatePayload.pingTimestamp = serverTimestamp();
           }
           if (oldData.estadoPago === 'PAGADO' || oldData.estadoPago === 'CREDITO' || oldData.estadoPago === 'CONSUMO_PROPIO') {
               const oldPayments = oldData.pagosMultiples || [];
               const totalPaid = oldPayments.reduce((acc, p) => acc + p.amount, 0);
               const hasDelivery = orderType === 'ENVIO_COBRADO';
               const expectedTotal = total + (hasDelivery && oldData.deliveryPaidByTransfer ? (oldData.deliveryFee || 0) : 0);
               
               if (expectedTotal > totalPaid) {
                   updatePayload.estadoPago = 'PENDIENTE';
               }
           }
        }
        await updateDoc(orderRef, updatePayload);
        await logAuditAction('ACTUALIZAR_ORDEN', 'POS', `Orden actualizada para ${selectedCustomer.name}`, currentUser);
        toast.success(asDraft ? "¡Borrador guardado!" : "¡Orden actualizada y enviada a cocina!");
      } else {
        const order = {
          clienteId: selectedCustomer.id,
          clientName: selectedCustomer.name || 'Cliente Genérico',
          orderType,
          items: cart,
          total,
          foodTotal: total, // Initialize foodTotal as total
          deliveryFee: 0,
          includeDeliveryInInvoice: false,
          scheduledTime: scheduledTime || null,
          deliveryTime: deliveryTime || null,
          estadoCocina: asDraft ? 'BORRADOR' : 'PENDIENTE',
          estadoEntrega: 'EN_LOCAL',
          estadoPago: 'PENDIENTE',
          createdBy: currentUser.uid,
          createdAt: serverTimestamp()
        };

        await addDoc(collection(db, 'orders'), order);
        await logAuditAction(asDraft ? 'NUEVO_BORRADOR' : 'ENVIAR_ORDEN', 'POS', `Orden para ${order.clientName} por L. ${total}`, currentUser);
        toast.success(asDraft ? "¡Orden guardada como borrador!" : "¡Orden enviada a cocina!");
      }
      
      
      setCart([]);
      setSelectedCustomer(null);
      setEditingOrderId(null);
      setOrderType('LOCAL');
      setDeliveryFee(0);
      setScheduledTime('');
      setDeliveryTime('');
      setIsCreatingOrder(false);
      setShowCheckoutModal(false);
      loadOrders();
    } catch (error) {
      console.error("Error enviando orden:", error);
      toast.error("Error al procesar la orden.");
    }
    });
  };

  const openPaymentForOrder = (o, correction = false) => {
    setIsPaymentCorrection(correction);
    setPaymentMethod('EFECTIVO');
    setAmountReceived('');
    setSplitPayments(o.pagosMultiples || o.splitPayments || []);
    setCurrentPaymentAmount('');
    setModalDeliveryFee(o.deliveryFee || 0);
    setIncludeDeliveryInInvoice(o.includeDeliveryInInvoice ?? true);
    setDeliveryPaidByTransfer(o.deliveryPaidByTransfer || false);
    setPaymentModalOrder(o);
  };

  const renderOrderCard = (o, colType) => {
    const isExpanded = expandedOrderId === o.id;
    const isLocal = o.orderType === 'LOCAL';
    const isEnvio = (o.orderType || '').includes('ENVIO');
    const isFinalizado = colType === 'FINALIZADO';
    const drinks = getOrderDrinks(o);
    const totalUnits = (o.items || []).reduce((acc, it) => acc + (it.qty || 1), 0);

    const statusBusy = !!busyActions[`status-${o.id}`];
    const reopenBusy = !!busyActions[`reopen-${o.id}`];
    const pingBusy = !!busyActions[`ping-${o.id}`];
    const cancelBusy = !!busyActions[`cancel-${o.id}`];
    const printBusy = !!busyActions[`print-${o.id}`];
    const anyCardBusy = statusBusy || reopenBusy || cancelBusy;

    const cardToneClass = isFinalizado
      ? 'tone-finalizado'
      : isLocal
      ? 'tone-local'
      : 'tone-llevar';

    return (
      <motion.div
        key={o.id}
        layout
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: isFinalizado ? 0.85 : 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96 }}
        transition={{ duration: 0.2 }}
        draggable={!anyCardBusy}
        onDragStart={() => setDraggedOrder(o)}
        onDragEnd={() => {
          setDraggedOrder(null);
          setDragOverCol(null);
        }}
        onClick={() => setExpandedOrderId(prev => (prev === o.id ? null : o.id))}
        className={`pos-trello-card ${cardToneClass} ${isExpanded ? 'is-expanded' : ''} ${draggedOrder?.id === o.id ? 'is-dragging' : ''}`}
      >
        {/* VIEWING AREA: CABECERA COMPACTA SIEMPRE VISIBLE */}
        <div className="pos-card-top">
          <div className="pos-card-client-wrap">
            <strong className={`pos-card-client ${isFinalizado ? 'is-done' : ''}`}>
              {o.clientName}
            </strong>
            <div className="pos-card-mini-tools" onClick={e => e.stopPropagation()}>
              {o.clienteId && (
                <button
                  type="button"
                  className="pos-mini-icon-btn"
                  title="Información del Cliente"
                  onClick={() => openClientInfoModal(o.clienteId)}
                >
                  <UserPlus size={14} />
                </button>
              )}
              {!isFinalizado && (
                <button
                  type="button"
                  className="pos-mini-icon-btn is-bell"
                  title="Timbrar / Recordar a Cocina"
                  disabled={pingBusy}
                  onClick={() => handlePingOrder(o.id)}
                >
                  {pingBusy ? <Loader2 size={14} className="spin" /> : <Bell size={14} />}
                </button>
              )}
            </div>
          </div>

          <div className="pos-card-type-col">
            <span className={`pos-type-pill ${isLocal ? 'pill-local' : isEnvio ? 'pill-envio' : 'pill-llevar'}`}>
              {isLocal ? <Utensils size={12} /> : isEnvio ? <Truck size={12} /> : <ShoppingBag size={12} />}
              {isLocal ? 'COMER AQUÍ' : isEnvio ? 'ENVÍO' : 'LLEVAR'}
            </span>
          </div>
        </div>

        {/* METADATOS COMPACTOS: TOTAL, ITEMS, PAGO, HORARIOS Y ALERTA DE FRESCO */}
        <div className="pos-card-meta-row">
          <span className="pos-card-total">L. {(o.total || 0).toFixed(2)}</span>
          <span className="pos-card-count">{totalUnits} {totalUnits === 1 ? 'ítem' : 'ítems'}</span>
          <span className={`pos-pay-pill ${o.estadoPago === 'PENDIENTE' ? 'pay-pending' : 'pay-paid'}`}>
            {o.estadoPago === 'PENDIENTE' ? '⏳ Por cobrar' : `✅ ${o.estadoPago}`}
          </span>
        </div>

        {(o.tableNumber || o.deliveryTime || o.scheduledTime || o.driverName || drinks.length > 0) && (
          <div className="pos-card-alerts-row">
            {o.tableNumber && (
              <span className="pos-table-pill">
                🪑 Mesa {o.tableNumber}
              </span>
            )}
            {drinks.length > 0 && (
              <span className="pos-drink-alert-pill" title={drinks.join(', ')}>
                🥤 {drinks.length === 1 ? drinks[0] : `${drinks.length} Frescos/Bebidas`}
              </span>
            )}
            {o.deliveryTime && (
              <span className="pos-time-pill pill-delivery">
                <Clock size={12} /> Entrega: {formatTime12h(o.deliveryTime)}
              </span>
            )}
            {o.scheduledTime && (
              <span className="pos-time-pill pill-kitchen">
                <Bell size={12} /> Cocina: {formatTime12h(o.scheduledTime)}
              </span>
            )}
            {o.driverName && (
              <span className="pos-time-pill pill-driver">
                🛵 {o.driverName}
              </span>
            )}
          </div>
        )}

        <div className="pos-card-expand-hint">
          <span>{isExpanded ? 'Ocultar detalle y acciones' : 'Toca para ver pedido y acciones'}</span>
          {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </div>

        {/* CONTENIDO DESPLEGABLE ESTILO TRELLO: RESUMEN COMPLETO + BOTONES */}
        <AnimatePresence initial={false}>
          {isExpanded && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              style={{ overflow: 'hidden' }}
              onClick={e => e.stopPropagation()}
            >
              <div className="pos-card-expanded-body">
                {/* RESUMEN DE PRODUCTOS */}
                <div className="pos-summary-box">
                  <div className="pos-summary-title">Resumen del Pedido</div>
                  <ul className="pos-summary-list">
                    {(o.items || []).map((item, idx) => {
                      const drink = isDrinkItem(item);
                      return (
                        <li key={idx} className={`pos-summary-item ${drink ? 'is-drink' : ''}`}>
                          <div className="pos-summary-item-top">
                            <span className="pos-summary-qty">{item.qty}x</span>
                            <span className="pos-summary-name">
                              {drink ? '🥤 ' : ''}{item.name}
                            </span>
                            <span className="pos-summary-price">
                              L. {((item.qty || 1) * (item.price || 0)).toFixed(2)}
                            </span>
                          </div>
                          {item.addedExtras && item.addedExtras.length > 0 && (
                            <div className="pos-summary-sub">
                              {item.addedExtras.map((ext, ei) => (
                                <span key={ei} className={`pos-summary-extra ${isDrinkItem(ext) ? 'is-drink-extra' : ''}`}>
                                  {isDrinkItem(ext) ? '🥤 ' : '+ '}{ext.name}
                                </span>
                              ))}
                            </div>
                          )}
                          {(item.comment || item.notes) && (
                            <div className="pos-summary-comment">
                              <AlertTriangle size={13} /> {item.comment || item.notes}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {o.invoiceId && (
                    <div className="pos-summary-invoice">Factura: {o.invoiceId}</div>
                  )}
                </div>

                {/* INTERACTION AREA: ACCIONES DEL PEDIDO */}
                <div className="pos-card-actions-grid">
                  {colType === 'BORRADOR' && (
                    <button
                      type="button"
                      className="pos-action-btn btn-kitchen"
                      disabled={anyCardBusy}
                      onClick={() => updateOrderStatus(o.id, 'estadoCocina', 'PENDIENTE')}
                    >
                      {statusBusy ? <Loader2 size={16} className="spin" /> : <Send size={16} />}
                      <span>{statusBusy ? 'Enviando...' : 'Mandar a Cocina'}</span>
                    </button>
                  )}

                  {colType === 'COCINA' && (
                    <button
                      type="button"
                      className="pos-action-btn btn-ready"
                      disabled={anyCardBusy}
                      onClick={() => updateOrderStatus(o.id, 'estadoCocina', 'LISTO')}
                    >
                      {statusBusy ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={16} />}
                      <span>{statusBusy ? 'Actualizando...' : 'Marcar Listo'}</span>
                    </button>
                  )}

                  {colType === 'LISTO' && (
                    isEnvio ? (
                      <button
                        type="button"
                        className="pos-action-btn btn-dispatch"
                        disabled={anyCardBusy}
                        onClick={() => {
                          setDispatchOrder(o);
                          setDriverName('');
                          setDriverPhone('');
                          setPayDriverFromRegister(true);
                          setShowDispatchModal(true);
                        }}
                      >
                        <Truck size={16} />
                        <span>Enviar en Ruta</span>
                      </button>
                    ) : (
                      <>
                        {isLocal && (
                          <button
                            type="button"
                            className="pos-action-btn btn-table"
                            disabled={anyCardBusy}
                            onClick={() => openTableModal(o)}
                          >
                            <Utensils size={16} />
                            <span>Pasar a Mesa (Consumiendo)</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="pos-action-btn btn-deliver"
                          disabled={anyCardBusy}
                          onClick={() => handleMarkDelivered(o)}
                        >
                          {statusBusy ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={16} />}
                          <span>{statusBusy ? 'Procesando...' : 'Entregar en Local'}</span>
                        </button>
                      </>
                    )
                  )}

                  {colType === 'CONSUMIENDO' && (
                    <>
                      <button
                        type="button"
                        className="pos-action-btn btn-table"
                        disabled={anyCardBusy}
                        onClick={() => openTableModal(o)}
                      >
                        <Utensils size={16} />
                        <span>Cambiar Mesa ({o.tableNumber ? `Mesa ${o.tableNumber}` : 'Asignar'})</span>
                      </button>
                      <button
                        type="button"
                        className="pos-action-btn btn-deliver"
                        disabled={anyCardBusy}
                        onClick={() => handleMarkDelivered(o)}
                      >
                        {statusBusy ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={16} />}
                        <span>{statusBusy ? 'Procesando...' : 'Finalizar / Entregado'}</span>
                      </button>
                    </>
                  )}

                  {/* BOTÓN COBRAR O IMPRIMIR */}
                  {!isFinalizado && (
                    o.estadoPago === 'PENDIENTE' ? (
                      <button
                        type="button"
                        className="pos-action-btn btn-pay"
                        disabled={anyCardBusy}
                        onClick={() => openPaymentForOrder(o, false)}
                      >
                        <CreditCard size={16} />
                        <span>{colType === 'PENDIENTE_PAGO' ? 'Cobrar Ahora' : 'Cobrar'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="pos-action-btn btn-print"
                        disabled={printBusy}
                        onClick={() => handleReprintInvoice(o)}
                      >
                        {printBusy ? <Loader2 size={16} className="spin" /> : <Printer size={16} />}
                        <span>{printBusy ? 'Cargando...' : 'Imprimir Factura'}</span>
                      </button>
                    )
                  )}

                  {/* REENVIAR A COCINA (para agregar otra sopa o rehacer pedido ya listo/entregado) */}
                  {(colType === 'LISTO' || colType === 'CONSUMIENDO' || colType === 'PENDIENTE_PAGO' || colType === 'FINALIZADO') && (
                    <button
                      type="button"
                      className="pos-action-btn btn-reopen-kitchen"
                      disabled={anyCardBusy}
                      onClick={() => handleReopenInKitchen(o)}
                      title="Regresar este mismo pedido a Cocina / KDS"
                    >
                      {reopenBusy ? <Loader2 size={16} className="spin" /> : <RotateCcw size={16} />}
                      <span>{reopenBusy ? 'Enviando...' : 'Mandar otra vez a Cocina'}</span>
                    </button>
                  )}

                  {/* ACCIONES SECUNDARIAS: EDITAR / EDITAR PAGO / CANCELAR */}
                  <div className="pos-secondary-actions-row">
                    {!isFinalizado ? (
                      <button
                        type="button"
                        className="pos-action-btn btn-edit"
                        disabled={anyCardBusy}
                        onClick={() => handleEditOrder(o)}
                      >
                        <PlusCircle size={15} />
                        <span>Editar / Agregar</span>
                      </button>
                    ) : hasPermission('SUPERUSUARIO') ? (
                      <button
                        type="button"
                        className="pos-action-btn btn-edit"
                        disabled={anyCardBusy}
                        onClick={() => setSuperAuthAction({ type: 'EDIT_ORDER', order: o })}
                      >
                        <FileEdit size={15} />
                        <span>Editar Orden</span>
                      </button>
                    ) : null}

                    {hasPermission('SUPERUSUARIO') && o.estadoPago !== 'PENDIENTE' && (
                      <button
                        type="button"
                        className="pos-action-btn btn-edit-pay"
                        disabled={anyCardBusy}
                        onClick={() =>
                          isFinalizado
                            ? setSuperAuthAction({ type: 'EDIT_PAYMENT', order: o })
                            : openPaymentForOrder(o, true)
                        }
                      >
                        <Edit size={15} />
                        <span>Editar Pago</span>
                      </button>
                    )}

                    {!isFinalizado && (
                      <button
                        type="button"
                        className="pos-action-btn btn-cancel"
                        disabled={anyCardBusy}
                        onClick={() => handleCancelOrder(o)}
                      >
                        {cancelBusy ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />}
                        <span>{cancelBusy ? '...' : 'Cancelar'}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    );
  };

  const draftOrders = activeOrders.filter(o => o.estadoCocina === 'BORRADOR');
  const kitchenOrders = activeOrders.filter(o => o.estadoCocina === 'PENDIENTE');
  const readyOrders = activeOrders.filter(o => o.estadoCocina === 'LISTO' && o.estadoEntrega === 'EN_LOCAL');
  const consumingOrders = activeOrders.filter(o => o.estadoCocina === 'LISTO' && o.estadoEntrega === 'CONSUMIENDO');
  const unpaidDeliveredOrders = activeOrders.filter(o => o.estadoPago === 'PENDIENTE' && o.estadoEntrega === 'ENTREGADO');
  const finishedOrders = activeOrders.filter(o => o.estadoEntrega === 'ENTREGADO' && (o.estadoPago === 'PAGADO' || o.estadoPago === 'CREDITO' || o.estadoPago === 'CONSUMO_PROPIO'));

  return (
    <div className="pos-board-shell">
      
      {/* KANBAN BOARD COMO VISTA PRINCIPAL */}
      <div className="kanban-header">
        <div className="kanban-header-left">
          <h2>📊 Tablero de Órdenes</h2>
          <span className="kanban-hint-pill">Toca cualquier tarjeta para ver el pedido o arrástrala entre columnas</span>
        </div>
        <button className="btn-primary pos-new-order-btn" onClick={() => setIsCreatingOrder(true)}>
          + NUEVO PEDIDO
        </button>
      </div>

      <div className="kanban-board">
        
        {/* COLUMNA 1: Borradores */}
        {draftOrders.length > 0 && (
          <div
            className={`kanban-col col-draft ${dragOverCol === 'BORRADOR' ? 'is-drag-over' : ''}`}
            onDragOver={e => { e.preventDefault(); setDragOverCol('BORRADOR'); }}
            onDragLeave={() => setDragOverCol(null)}
            onDrop={e => { e.preventDefault(); handleDropOnColumn('BORRADOR'); }}
          >
            <div className="kanban-col-header header-draft">
              <h3>📝 Borradores</h3>
              <span className="kanban-col-count">{draftOrders.length}</span>
            </div>
            <div className="kanban-col-list">
              <AnimatePresence>
                {draftOrders.map(o => renderOrderCard(o, 'BORRADOR'))}
              </AnimatePresence>
            </div>
          </div>
        )}

        {/* COLUMNA 2: En Cocina */}
        <div
          className={`kanban-col col-kitchen ${dragOverCol === 'PENDIENTE' ? 'is-drag-over' : ''}`}
          onDragOver={e => { e.preventDefault(); setDragOverCol('PENDIENTE'); }}
          onDragLeave={() => setDragOverCol(null)}
          onDrop={e => { e.preventDefault(); handleDropOnColumn('PENDIENTE'); }}
        >
          <div className="kanban-col-header header-kitchen">
            <h3>🔥 En Cocina</h3>
            <span className="kanban-col-count">{kitchenOrders.length}</span>
          </div>
          <div className="kanban-col-list">
            <AnimatePresence>
              {kitchenOrders.map(o => renderOrderCard(o, 'COCINA'))}
            </AnimatePresence>
            {kitchenOrders.length === 0 && <p className="kanban-empty-msg">No hay órdenes en cocina.</p>}
          </div>
        </div>

        {/* COLUMNA 3: Listos (Para entregar o Enviar a ruta) */}
        <div
          className={`kanban-col col-ready ${dragOverCol === 'LISTO' ? 'is-drag-over' : ''}`}
          onDragOver={e => { e.preventDefault(); setDragOverCol('LISTO'); }}
          onDragLeave={() => setDragOverCol(null)}
          onDrop={e => { e.preventDefault(); handleDropOnColumn('LISTO'); }}
        >
          <div className="kanban-col-header header-ready">
            <h3>✅ Listos</h3>
            <span className="kanban-col-count">{readyOrders.length}</span>
          </div>
          <div className="kanban-col-list">
            <AnimatePresence>
              {readyOrders.map(o => renderOrderCard(o, 'LISTO'))}
            </AnimatePresence>
            {readyOrders.length === 0 && <p className="kanban-empty-msg">No hay órdenes listas en local.</p>}
          </div>
        </div>

        {/* COLUMNA 3.5: Consumiendo en el Local (visible desde que hay un pedido Comer Aquí en Cocina/Listos o en mesa) */}
        {(consumingOrders.length > 0 ||
          kitchenOrders.some(o => o.orderType === 'LOCAL') ||
          readyOrders.some(o => o.orderType === 'LOCAL')) && (
          <div
            className={`kanban-col col-consuming ${dragOverCol === 'CONSUMIENDO' ? 'is-drag-over' : ''}`}
            onDragOver={e => { e.preventDefault(); setDragOverCol('CONSUMIENDO'); }}
            onDragLeave={() => setDragOverCol(null)}
            onDrop={e => { e.preventDefault(); handleDropOnColumn('CONSUMIENDO'); }}
          >
            <div className="kanban-col-header header-consuming">
              <h3>🍽️ Consumiendo en el Local</h3>
              <span className="kanban-col-count">{consumingOrders.length}</span>
            </div>
            <div className="kanban-col-list">
              <AnimatePresence>
                {consumingOrders.map(o => renderOrderCard(o, 'CONSUMIENDO'))}
              </AnimatePresence>
              {consumingOrders.length === 0 && (
                <p className="kanban-empty-msg">Arrastra aquí un pedido de Comer Aquí para asignarle mesa.</p>
              )}
            </div>
          </div>
        )}

        {/* COLUMNA 4: Pendientes de Pago */}
        <div
          className={`kanban-col col-unpaid ${dragOverCol === 'ENTREGADO' ? 'is-drag-over' : ''}`}
          onDragOver={e => { e.preventDefault(); setDragOverCol('ENTREGADO'); }}
          onDragLeave={() => setDragOverCol(null)}
          onDrop={e => { e.preventDefault(); handleDropOnColumn('ENTREGADO'); }}
        >
          <div className="kanban-col-header header-unpaid">
            <h3>⏳ Pendientes de Pago</h3>
            <span className="kanban-col-count">{unpaidDeliveredOrders.length}</span>
          </div>
          <div className="kanban-col-list">
            <AnimatePresence>
              {unpaidDeliveredOrders.map(o => renderOrderCard(o, 'PENDIENTE_PAGO'))}
            </AnimatePresence>
            {unpaidDeliveredOrders.length === 0 && <p className="kanban-empty-msg">No hay órdenes pendientes de pago.</p>}
          </div>
        </div>

        {/* COLUMNA 5: Entregados Hoy */}
        <div
          className={`kanban-col col-finished ${dragOverCol === 'ENTREGADO' ? 'is-drag-over' : ''}`}
          onDragOver={e => { e.preventDefault(); setDragOverCol('ENTREGADO'); }}
          onDragLeave={() => setDragOverCol(null)}
          onDrop={e => { e.preventDefault(); handleDropOnColumn('ENTREGADO'); }}
        >
          <div className="kanban-col-header header-finished">
            <h3>🏁 Finalizados Hoy</h3>
            <span className="kanban-col-count">{finishedOrders.length}</span>
          </div>
          <div className="kanban-col-list">
            <AnimatePresence>
              {finishedOrders.map(o => renderOrderCard(o, 'FINALIZADO'))}
            </AnimatePresence>
            {finishedOrders.length === 0 && <p className="kanban-empty-msg">Sin entregas hoy.</p>}
          </div>
        </div>

      </div>

      {/* MODAL / DRAWER DE NUEVA ORDEN */}
      {isCreatingOrder && (
        <div className="modal-overlay pos-order-modal-overlay">
          <div className="modal-card pos-order-modal-card">
            
            <div className="pos-order-modal-header">
              <h2>📝 {editingOrderId ? 'Editando Orden' : 'Armar Nueva Orden'}</h2>
              <button className="icon-btn pos-order-close-btn" onClick={() => {
                setIsCreatingOrder(false);
                setEditingOrderId(null);
                setCart([]);
                setSelectedCustomer(null);
              }}>✕</button>
            </div>

            <div className="pos-container" style={{flex: 1, overflow: 'hidden'}}>
     
              
              {/* PESTAÑAS MÓVILES */}
              <div className="mobile-tabs-container">
                <button 
                  className={`mobile-tab-btn ${mobileTab === 'menu' ? 'active' : ''}`}
                  onClick={() => setMobileTab('menu')}
                >
                  Menú
                </button>
                <button 
                  className={`mobile-tab-btn ${mobileTab === 'ticket' ? 'active' : ''}`}
                  onClick={() => setMobileTab('ticket')}
                >
                  Ticket ({cart.reduce((sum, item) => sum + item.qty, 0)})
                </button>
              </div>

              {/* SECCIÓN IZQUIERDA: MENÚ */}
      <div className={`pos-menu-section ${mobileTab !== 'menu' ? 'mobile-hidden' : ''}`}>
        <div className="pos-header" style={{flexDirection: 'column', alignItems: 'flex-start'}}>
          <div style={{display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center', marginBottom: '1rem'}}>
            <h2 className="hide-title-mobile">Menú</h2>
            {dailyMenuConfig && (
              <div style={{display: 'flex', gap: '0.5rem'}}>
                <button className="btn-primary highlight-btn" onClick={openDailyMenuModal}>
                  🍲 Plato del Día
                </button>
                <button className="btn-primary highlight-btn" style={{backgroundColor: '#FF9800'}} onClick={() => setShowSopaModal(true)}>
                  🥣 Vender Sopa
                </button>
              </div>
            )}
          </div>

          {outOfStockItems.length > 0 && (
            <div style={{width: '100%', marginBottom: '1rem', padding: '0.5rem 0.75rem', backgroundColor: 'rgba(255, 82, 82, 0.1)', border: '1px solid #FF5252', borderRadius: '6px', display: 'flex', alignItems: 'center', gap: '0.5rem', overflowX: 'auto'}}>
              <strong style={{color: '#FF5252', whiteSpace: 'nowrap', fontSize: '0.9rem'}}>⚠️ Agotados:</strong>
              <div style={{display: 'flex', gap: '0.4rem'}}>
                {outOfStockItems.map(item => (
                  <span key={item.id} style={{fontSize: '0.8rem', color: '#FF5252', backgroundColor: 'rgba(255, 82, 82, 0.15)', padding: '0.1rem 0.4rem', borderRadius: '4px', whiteSpace: 'nowrap'}}>
                    {item.name}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div style={{display: 'flex', gap: '0.5rem', marginBottom: '1rem', width: '100%'}}>
            <div style={{flex: 1, position: 'relative'}}>
              <Search size={18} style={{position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-secondary)'}} />
              <input 
                type="text" 
                placeholder="Buscar platillo por nombre..." 
                value={menuSearchTerm}
                onChange={(e) => setMenuSearchTerm(e.target.value)}
                style={{width: '100%', padding: '0.6rem 1rem 0.6rem 2.2rem', borderRadius: '6px', border: '1px solid var(--border-color)', backgroundColor: 'rgba(0,0,0,0.2)', color: 'var(--text-primary)'}}
              />
            </div>
          </div>

          <div style={{display: 'flex', gap: '0.5rem', overflowX: 'auto', width: '100%', paddingBottom: '0.5rem'}}>
            {['Todos', 'platillo', 'pollo_frito', 'tacos', 'alitas', 'combo', 'bebida', 'extra'].map(cat => (
              <button 
                key={cat}
                className={`btn-secondary ${activeCategoryFilter === cat ? 'btn-primary' : ''}`}
                style={{padding: '0.4rem 0.8rem', fontSize: '0.85rem', textTransform: 'capitalize', whiteSpace: 'nowrap'}}
                onClick={() => setActiveCategoryFilter(cat)}
              >
                {cat.replace('_', ' ')}
              </button>
            ))}
          </div>
        </div>

        <div className="pos-grid">
          {items.filter(item => {
            const matchesCategory = activeCategoryFilter === 'Todos' || item.type === activeCategoryFilter;
            const matchesSearch = item.name.toLowerCase().includes(menuSearchTerm.toLowerCase());
            return matchesCategory && matchesSearch;
          }).map(item => {
            let stockDisplay = null;
            if (item.type === 'sopa' || item.name.toLowerCase().includes('sopa')) {
               if (dailyMenuConfig && dailyMenuConfig.sopasInventario && dailyMenuConfig.sopasInventario[item.id] !== undefined) {
                  const total = dailyMenuConfig.sopasInventario[item.id];
                  const sold = soldSoups[item.id] || 0;
                  const available = total - sold;
                  stockDisplay = <span className="badge" style={{backgroundColor: available <= 3 ? '#FF5252' : 'var(--primary-color)', fontSize: '0.75rem', padding: '0.2rem 0.4rem'}}>Quedan {available}</span>;
               }
            }

            return (
              <div key={item.id} className="pos-item-card card" onClick={() => handleItemClick(item)}>
                <h3 style={{display: 'flex', flexDirection: 'column', gap: '0.25rem'}}>
                  {item.name}
                  {stockDisplay && <div style={{marginTop: '0.25rem'}}>{stockDisplay}</div>}
                </h3>
                {item.hasVariations ? (
                   <p className="item-price" style={{fontSize: '0.85rem'}}>Varios precios</p>
                ) : (
                   <p className="item-price">L. {item.price.toFixed(2)}</p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* SECCIÓN DERECHA: TICKET/CARRITO */}
      <div className={`pos-ticket-section card ${mobileTab !== 'ticket' ? 'mobile-hidden' : ''}`}>
        <div className="ticket-header hide-title-mobile">
          <h2><ShoppingCart size={24} /> Ticket</h2>
        </div>

        <div className="client-info" style={{padding: '0.5rem 1rem', borderBottom: '1px solid var(--border-color)', backgroundColor: 'rgba(255,255,255,0.02)'}}>
           <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center'}}>
             <span style={{color: 'var(--text-secondary)', fontSize: '0.9rem'}}>Cliente seleccionado:</span>
             <strong style={{color: selectedCustomer ? 'var(--text-primary)' : 'var(--accent-color)'}}>
               {selectedCustomer ? `👤 ${selectedCustomer.name}` : 'Ninguno (Asignar al Procesar)'}
             </strong>
           </div>
        </div>

        <div className="ticket-items">
          {cart.length === 0 && <p className="empty-cart">No hay artículos seleccionados</p>}
          {cart.map(item => {
            const extraCost = (item.addedExtras || []).reduce((sum, e) => sum + e.price, 0);
            return (
              <div key={item.cartId} className="ticket-item">
                <div className="ticket-item-info">
                  <strong>{item.name}</strong>
                  <span>L. {((item.price + extraCost) * item.qty).toFixed(2)} {item.qty > 1 && <small style={{color:'var(--text-secondary)'}}> (L.{(item.price + extraCost).toFixed(2)} c/u)</small>}</span>
                  {item.comment && <div style={{fontSize: '0.8rem', color: 'var(--accent-color)', fontStyle: 'italic'}}>"{item.comment}"</div>}
                  {item.addedExtras && item.addedExtras.length > 0 && (
                    <div style={{fontSize: '0.8rem', color: 'var(--text-secondary)'}}>
                      + {item.addedExtras.map(e => `${e.name} (L.${e.price})`).join(', ')}
                    </div>
                  )}
                </div>
                <div className="ticket-item-actions" style={{display: 'flex', alignItems: 'center', gap: '0.5rem'}}>
                  <div style={{display: 'flex', alignItems: 'center', gap: '0.25rem', backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: '4px', padding: '2px'}}>
                    <button className="icon-btn" style={{padding: '2px 6px', fontSize: '1rem'}} onClick={() => updateCartItemQty(item.cartId, -1)} disabled={item.qty <= 1}>-</button>
                    <span style={{fontWeight: 'bold', width: '20px', textAlign: 'center'}}>{item.qty}</span>
                    <button className="icon-btn" style={{padding: '2px 6px', fontSize: '1rem'}} onClick={() => updateCartItemQty(item.cartId, 1)}>+</button>
                  </div>
                  <button className="icon-btn" title="Editar/Comentario" onClick={() => openEditCartItem(item)}><FileEdit size={16}/></button>
                  <button className="icon-btn del-btn" onClick={() => removeFromCart(item.cartId)}>✕</button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="ticket-footer">
          <div className="ticket-totals">
            <h3>Subtotal Productos: <span>L. {subtotalItems.toFixed(2)}</span></h3>
            <h2 className="total">Total: <span>L. {total.toFixed(2)}</span></h2>
          </div>
          
          <div style={{display: 'flex', gap: '0.5rem', marginTop: '1rem'}}>
            <button className="btn-primary send-btn" onClick={() => {
              if (cart.length === 0) return toast.error('El carrito está vacío');
              setShowCheckoutModal(true);
            }}>
              Procesar Pedido ➔
            </button>
          </div>
          {editingOrderId && (
            <button className="btn-secondary" style={{width: '100%', marginTop: '0.5rem'}} onClick={() => {
              setEditingOrderId(null);
              setCart([]);
              setSelectedCustomer(null);
            }}>Cancelar Edición</button>
          )}
        </div>
      </div>

      {showSopaModal && dailyMenuData && (
        <div className="modal-overlay">
          <div className="modal-card card" style={{maxWidth: '600px'}}>
            <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem'}}>
              <h2>🥣 Sopas del Día</h2>
              <button className="icon-btn" onClick={() => setShowSopaModal(false)}>✕</button>
            </div>
            
            <div className="pos-grid">
              {dailyMenuData.sopas.map(item => {
                const total = (dailyMenuConfig.sopasInventario || {})[item.id] || 0;
                const sold = soldSoups[item.id] || 0;
                const available = total - sold;
                const stockDisplay = <span className="badge" style={{backgroundColor: available <= 3 ? '#FF5252' : 'var(--primary-color)', fontSize: '0.75rem', padding: '0.2rem 0.4rem'}}>Quedan {available}</span>;

                return (
                  <div key={item.id} className="pos-item-card card" onClick={() => { addToCartDirect(item); setShowSopaModal(false); }}>
                    <h3 style={{display: 'flex', flexDirection: 'column', gap: '0.25rem'}}>
                      {item.name}
                      <div style={{marginTop: '0.25rem'}}>{stockDisplay}</div>
                    </h3>
                    <p className="item-price">L. {item.price.toFixed(2)}</p>
                  </div>
                );
              })}
              {dailyMenuData.sopas.length === 0 && <p style={{gridColumn: '1 / -1', color: 'var(--text-secondary)'}}>No hay sopas configuradas para hoy.</p>}
            </div>
          </div>
        </div>
      )}

      {showVariationModal && selectedItem && (
        <div className="modal-overlay" style={{padding: '1rem'}}>
          <div className="modal-card card" style={{maxWidth: '500px', maxHeight: '95vh', overflowY: 'auto', display: 'flex', flexDirection: 'column'}}>
            <h2>Configurar: {selectedItem.name}</h2>
            <div style={{overflowY: 'auto', flex: 1, paddingRight: '0.5rem', marginTop: '1rem'}}>
            
            {selectedItem.hasVariations && selectedItem.type !== 'alitas' && (
              <div style={{marginTop: '1rem'}}>
                <h3 style={{fontSize: '1rem', marginBottom: '0.5rem', color: 'var(--text-secondary)'}}>Añadir Variaciones (Cantidades):</h3>
                <div style={{display: 'flex', flexDirection: 'column', gap: '0.5rem'}}>
                  {selectedItem.variations.map(v => {
                    const qty = variationQtys[v.id] || 0;
                    return (
                      <div key={v.id} style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.75rem', backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: '8px', border: qty > 0 ? '1px solid var(--accent-color)' : '1px solid transparent'}}>
                        <div style={{display: 'flex', flexDirection: 'column'}}>
                          <span style={{fontSize: '1.1rem'}}>{v.name}</span>
                          <strong style={{color: 'var(--accent-color)', fontSize: '1.1rem'}}>L. {v.price}</strong>
                        </div>
                        <div style={{display: 'flex', alignItems: 'center', gap: '1rem'}}>
                           <button className="icon-btn" style={{padding: '0.5rem 1rem', fontSize: '1.2rem'}} onClick={() => setVariationQtys({...variationQtys, [v.id]: Math.max(0, qty - 1)})}>-</button>
                           <span style={{fontWeight: 'bold', fontSize: '1.4rem', minWidth: '30px', textAlign: 'center'}}>{qty}</span>
                           <button className="icon-btn" style={{padding: '0.5rem 1rem', fontSize: '1.2rem'}} onClick={() => setVariationQtys({...variationQtys, [v.id]: qty + 1})}>+</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {selectedItem.hasVariations && selectedItem.type === 'alitas' && alitasStep === 1 && (
              <div style={{marginTop: '1rem'}}>
                <h3 style={{fontSize: '1rem', marginBottom: '0.5rem', color: 'var(--text-secondary)'}}>Selecciona el Tamaño:</h3>
                <div style={{display: 'flex', flexDirection: 'column', gap: '0.5rem'}}>
                  {selectedItem.variations.map(v => (
                    <div key={v.id} onClick={() => { setSelectedVariation(v); setSelectedSauces([]); setAlitasStep(2); }} style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.75rem', backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: '8px', border: '1px solid transparent', cursor: 'pointer'}}>
                      <div style={{display: 'flex', flexDirection: 'column'}}>
                        <span style={{fontSize: '1.1rem'}}>{v.name}</span>
                        <strong style={{color: 'var(--primary-color)', fontSize: '1.1rem'}}>L. {v.price}</strong>
                      </div>
                      <div style={{color: 'var(--text-secondary)'}}>➔</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            
            {selectedItem.type === 'alitas' && alitasStep === 2 && (
              <div style={{marginTop: '1rem'}}>
                <button className="btn-secondary" style={{marginBottom: '1rem', padding: '0.4rem 0.8rem', fontSize: '0.9rem'}} onClick={() => setAlitasStep(1)}>← Volver a Tamaños</button>
                <div style={{padding: '0.75rem', backgroundColor: 'rgba(var(--primary-color-rgb), 0.1)', borderRadius: '8px', border: '1px solid var(--primary-color)', marginBottom: '1rem'}}>
                  <strong style={{color: 'var(--primary-color)', fontSize: '1.1rem'}}>{selectedVariation?.name}</strong>
                </div>

                <h3 style={{fontSize: '1rem', marginBottom: '0.5rem', color: 'var(--text-secondary)'}}>
                  Elige Salsas (Max {
                    (() => {
                      const n = ((selectedVariation?.name || '') + ' ' + (selectedItem?.name || '')).toLowerCase();
                      if (n.includes('24')) return 4;
                      if (n.includes('18')) return 3;
                      if (n.includes('8') || n.includes('12')) return 2;
                      if (n.includes('6')) return 1;
                      return 1;
                    })()
                  }):
                </h3>
                <div style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem'}}>
                  {salsasDisponibles.map(s => (
                    <label key={s.id} style={{display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem', backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: '4px', cursor: 'pointer'}}>
                      <input 
                        type="checkbox" 
                        checked={!!selectedSauces.find(x => x.id === s.id)}
                        onChange={() => toggleSauce(s)}
                      />
                      <span>{s.name}</span>
                    </label>
                  ))}
                  {salsasDisponibles.length === 0 && <p style={{gridColumn: '1 / -1', fontSize: '0.9rem'}}>No hay salsas disponibles.</p>}
                </div>
              </div>
            )}
            
            {(!selectedItem.hasVariations || (selectedItem.type === 'alitas' && alitasStep === 2)) && (
              <div style={{marginTop: '1.5rem'}}>
                <h3 style={{fontSize: '1rem', marginBottom: '0.5rem', color: 'var(--text-secondary)'}}>{selectedItem.type === 'alitas' ? 'Cantidad de Órdenes:' : 'Cantidad:'}</h3>
                <div style={{display: 'flex', alignItems: 'center', gap: '1rem'}}>
                  <button className="icon-btn" style={{padding: '0.5rem 1rem', fontSize: '1.5rem'}} onClick={() => setModalGlobalQty(Math.max(1, modalGlobalQty - 1))}>-</button>
                  <span style={{fontWeight: 'bold', fontSize: '1.5rem', minWidth: '40px', textAlign: 'center'}}>{modalGlobalQty}</span>
                  <button className="icon-btn" style={{padding: '0.5rem 1rem', fontSize: '1.5rem'}} onClick={() => setModalGlobalQty(modalGlobalQty + 1)}>+</button>
                </div>
              </div>
            )}

            </div>
            {selectedItem.type === 'alitas' ? (
              <div style={{marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '0.5rem'}}>
                {alitasStep === 1 ? (
                  <button className="btn-secondary" onClick={() => setShowVariationModal(false)}>Cancelar</button>
                ) : (
                  <>
                    <button className="btn-primary" onClick={() => handleConfirmVariation(false)}>Añadir al Ticket y Terminar</button>
                    <button className="btn-secondary" onClick={() => handleConfirmVariation(true)}>Añadir y Pedir Más Alitas</button>
                  </>
                )}
              </div>
            ) : (
              <div className="form-actions" style={{marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--border-color)'}}>
                <button className="btn-secondary" onClick={() => setShowVariationModal(false)}>Cancelar</button>
                <button className="btn-primary" onClick={handleConfirmVariation}>Confirmar y Añadir</button>
              </div>
            )}
          </div>
        </div>
      )}

      {editingCartItem && (
        <div className="modal-overlay">
          <div className="modal-card card" style={{maxWidth: '450px'}}>
            <h2>Personalizar: {editingCartItem.name}</h2>
            
            <div className="form-group" style={{marginTop: '1rem'}}>
              <label>Precio Manual (L.):</label>
              <input type="number" step="0.01" className="input-field" value={cartItemPrice} onChange={e => setCartItemPrice(e.target.value)} />
            </div>

            <div className="form-group">
              <label>Comentario para Cocina (ej. "Sin cebolla", "Para llevar")</label>
              <input type="text" className="input-field" value={cartItemComment} onChange={e => setCartItemComment(e.target.value)} placeholder="Opcional..." />
            </div>

            <div style={{marginTop: '1.5rem'}}>
              <h3 style={{fontSize: '1rem', marginBottom: '0.5rem', color: 'var(--text-secondary)'}}>Agregar Extras:</h3>
              <div style={{display: 'flex', flexDirection: 'column', gap: '0.5rem', maxHeight: '200px', overflowY: 'auto'}}>
                {availableExtras.map(extra => (
                  <label key={extra.id} style={{display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem', backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: '4px', cursor: 'pointer'}}>
                    <input 
                      type="checkbox" 
                      checked={!!cartItemExtras.find(x => x.id === extra.id)}
                      onChange={() => toggleCartItemExtra(extra)}
                    />
                    <span style={{flex: 1}}>{extra.name}</span>
                    <strong style={{color: 'var(--accent-color)'}}>+ L. {extra.price}</strong>
                  </label>
                ))}
                {availableExtras.length === 0 && <p style={{fontSize: '0.9rem', color: 'var(--text-secondary)'}}>No hay extras configurados en el sistema.</p>}
              </div>
            </div>

            <div className="form-actions" style={{marginTop: '2rem'}}>
              <button className="btn-secondary" onClick={() => setEditingCartItem(null)}>Cancelar</button>
              <button className="btn-primary" onClick={handleSaveCartItemEdits}>Guardar Cambios</button>
            </div>
          </div>
        </div>
      )}

      {showDailyMenuModal && dailyMenuConfig && (
        <div className="modal-overlay" style={{zIndex: 110}}>
          <div className="modal-card card" style={{maxWidth: '600px', width: '90%', maxHeight: '90vh', overflowY: 'auto'}}>
            <h2 style={{borderBottom: '2px solid var(--accent-color)', paddingBottom: '0.5rem', marginBottom: '1rem'}}>🍽️ Armar Plato del Día</h2>
            
            <div style={{display: 'flex', gap: '1rem', marginBottom: '1.5rem'}}>
              <label style={{flex: 1, display: 'flex', flexDirection: 'column', padding: '1rem', backgroundColor: dmSize === 'COMPLETO' ? 'rgba(255,152,0,0.1)' : 'rgba(255,255,255,0.05)', border: dmSize === 'COMPLETO' ? '2px solid var(--accent-color)' : '2px solid transparent', borderRadius: '8px', cursor: 'pointer', textAlign: 'center'}}>
                <input type="radio" name="dmsize" checked={dmSize === 'COMPLETO'} onChange={() => handleSelectDmSize('COMPLETO')} style={{display: 'none'}} />
                <strong style={{fontSize: '1.2rem', color: dmSize === 'COMPLETO' ? 'var(--accent-color)' : 'inherit'}}>COMPLETO</strong>
                <span style={{fontSize: '1.1rem', fontWeight: 'bold'}}>L. {dailyMenuConfig.precioCompleto}</span>
                <span style={{fontSize: '0.85rem', color: 'var(--text-secondary)'}}>{dailyMenuConfig.acompanantesCompleto} Acompañantes + {dailyMenuConfig.tortillasCompleto} Tortillas</span>
              </label>

              <label style={{flex: 1, display: 'flex', flexDirection: 'column', padding: '1rem', backgroundColor: dmSize === 'MEDIO' ? 'rgba(255,152,0,0.1)' : 'rgba(255,255,255,0.05)', border: dmSize === 'MEDIO' ? '2px solid var(--accent-color)' : '2px solid transparent', borderRadius: '8px', cursor: 'pointer', textAlign: 'center'}}>
                <input type="radio" name="dmsize" checked={dmSize === 'MEDIO'} onChange={() => handleSelectDmSize('MEDIO')} style={{display: 'none'}} />
                <strong style={{fontSize: '1.2rem', color: dmSize === 'MEDIO' ? 'var(--accent-color)' : 'inherit'}}>MEDIO (1/2)</strong>
                <span style={{fontSize: '1.1rem', fontWeight: 'bold'}}>L. {dailyMenuConfig.precioMedio}</span>
                <span style={{fontSize: '0.85rem', color: 'var(--text-secondary)'}}>{dailyMenuConfig.acompanantesMedio} Acompañantes + {dailyMenuConfig.tortillasMedio} Tortillas</span>
              </label>
            </div>

            <div style={{marginBottom: '1.5rem'}}>
              <h3 style={{fontSize: '1.1rem', marginBottom: '0.5rem'}}>1. Selecciona la Carne (Elige 1)</h3>
              <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '0.5rem'}}>
                {dailyMenuData.carnes.map(carne => {
                  let stockDisplay = null;
                  if (dailyMenuConfig && dailyMenuConfig.carnesInventario && dailyMenuConfig.carnesInventario[carne.id] !== undefined) {
                      const totalMedios = dailyMenuConfig.carnesInventario[carne.id];
                      const soldMedios = soldCarnes[carne.id] || 0;
                      const availableMedios = totalMedios - soldMedios;
                      const availableCompletos = availableMedios / 1.5;
                      
                      const badgeColor = availableCompletos <= 2 ? '#FF5252' : 'var(--primary-color)';
                      stockDisplay = (
                         <div style={{fontSize: '0.75rem', color: badgeColor, fontWeight: 'bold', marginTop: '0.2rem', marginLeft: '1.5rem'}}>
                           Quedan {Number.isInteger(availableCompletos) ? availableCompletos : availableCompletos.toFixed(1)} Comp. o {Number.isInteger(availableMedios) ? availableMedios : availableMedios.toFixed(1)} Med.
                         </div>
                      );
                  }

                  return (
                    <label key={carne.id} style={{display: 'flex', flexDirection: 'column', padding: '0.75rem', backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: '4px', cursor: 'pointer', border: dmSelectedCarne?.id === carne.id ? '1px solid var(--accent-color)' : '1px solid transparent'}}>
                      <div style={{display: 'flex', alignItems: 'center', gap: '0.5rem'}}>
                        <input type="radio" name="dmcarne" checked={dmSelectedCarne?.id === carne.id} onChange={() => setDmSelectedCarne(carne)} />
                        <span>{carne.name}</span>
                      </div>
                      {stockDisplay}
                    </label>
                  );
                })}
              </div>
            </div>

            <div style={{marginBottom: '1.5rem'}}>
              <h3 style={{fontSize: '1.1rem', marginBottom: '0.5rem'}}>2. Selecciona Acompañantes (Máx sin costo: {dmSize === 'COMPLETO' ? dailyMenuConfig.acompanantesCompleto : dailyMenuConfig.acompanantesMedio})</h3>
              <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '0.5rem'}}>
                {dailyMenuData.acompanantes.map(side => {
                  const selection = dmSelectedSides.find(s => s.side.id === side.id);
                  const qty = selection ? selection.qty : 0;
                  return (
                    <div key={side.id} style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.75rem', backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: '4px', border: qty > 0 ? '1px solid var(--accent-color)' : '1px solid transparent'}}>
                      <span>{side.name}</span>
                      <div style={{display: 'flex', alignItems: 'center', gap: '0.5rem'}}>
                        <button className="icon-btn" style={{padding: '2px 8px'}} onClick={() => updateDmSideQty(side, -1)} disabled={qty === 0}>-</button>
                        <span style={{fontWeight: 'bold', width: '20px', textAlign: 'center'}}>{qty}</span>
                        <button className="icon-btn" style={{padding: '2px 8px'}} onClick={() => updateDmSideQty(side, 1)}>+</button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            <div style={{marginBottom: '1.5rem'}}>
              <h3 style={{fontSize: '1.1rem', marginBottom: '0.5rem'}}>3. Cantidad de Platos Idénticos</h3>
              <div style={{display: 'flex', alignItems: 'center', gap: '1rem'}}>
                <button className="btn-secondary" style={{fontSize: '1.5rem', padding: '0.5rem 1rem'}} onClick={() => setDmQuantity(Math.max(1, dmQuantity - 1))}>-</button>
                <span style={{fontSize: '1.5rem', fontWeight: 'bold'}}>{dmQuantity}</span>
                <button className="btn-secondary" style={{fontSize: '1.5rem', padding: '0.5rem 1rem'}} onClick={() => setDmQuantity(dmQuantity + 1)}>+</button>
              </div>
              <p style={{fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '0.5rem'}}>Si necesitas platos con diferentes carnes o acompañantes, agrégalos por separado al carrito.</p>
            </div>

            <div className="form-actions">
              <button className="btn-secondary" onClick={() => setShowDailyMenuModal(false)}>Cancelar</button>
              <button className="btn-primary" onClick={handleAddDailyMenuToCart}>Añadir al Carrito ({dmQuantity})</button>
            </div>
          </div>
        </div>
      )}


            </div>
          </div>
        </div>
      )}

      {paymentModalOrder && (
        <div className="modal-overlay">
          <div className="modal-card card" style={{maxWidth: '450px', maxHeight: '90vh', overflowY: 'auto'}}>
            <h2>Cobrar Orden</h2>
            
            {paymentModalOrder.orderType === 'ENVIO_COBRADO' && (
              <div style={{backgroundColor: 'rgba(59, 130, 246, 0.1)', padding: '1rem', borderRadius: '8px', marginBottom: '1rem', border: '1px solid rgba(59, 130, 246, 0.3)'}}>
                <div className="form-group" style={{marginBottom: '0.5rem'}}>
                  <label>Costo del Envío (L.)</label>
                  <input type="number" className="input-field" min="0" value={modalDeliveryFee} disabled={paymentModalOrder.estadoEntrega === 'ENTREGADO'} onChange={e => {
                    const newFee = Number(e.target.value);
                    setModalDeliveryFee(newFee);
                    setSplitPayments(prev => prev.map(p => p.isAuto ? { ...p, amount: newFee } : p));
                  }} />
                </div>
                <div style={{display: 'flex', alignItems: 'center', gap: '0.5rem'}}>
                  <input type="checkbox" id="includeDelivery" checked={includeDeliveryInInvoice} disabled={paymentModalOrder.estadoEntrega === 'ENTREGADO'} onChange={e => setIncludeDeliveryInInvoice(e.target.checked)} />
                  <label htmlFor="includeDelivery" style={{cursor: 'pointer', fontSize: '0.9rem'}}>Mostrar costo de envío en la factura (como cargo de tercero)</label>

                <div style={{marginTop: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.8rem', backgroundColor: 'rgba(246, 167, 75, 0.1)', borderRadius: '8px', border: '1px solid rgba(246, 167, 75, 0.3)'}}>
                  <input 
                    type="checkbox" 
                    id="deliveryPaidByTransfer" 
                    checked={deliveryPaidByTransfer} 
                    disabled={paymentModalOrder.estadoEntrega === 'ENTREGADO'}
                    onChange={e => setDeliveryPaidByTransfer(e.target.checked)} 
                  />
                  <label htmlFor="deliveryPaidByTransfer" style={{cursor: 'pointer', fontSize: '0.9rem', margin: 0}}>El cliente depositó/transfirió también el cobro de envío</label>
                </div>
                </div>
              </div>
            )}
            

            {(() => {
              const baseTotal = paymentModalOrder.total;
              const hasDelivery = paymentModalOrder.orderType === 'ENVIO_COBRADO';
              const invoiceTotal = baseTotal + (hasDelivery && includeDeliveryInInvoice ? modalDeliveryFee : 0);
              const finalTotal = baseTotal + (hasDelivery ? modalDeliveryFee : 0);
              
              let expectedToCollect = baseTotal;
              if (hasDelivery && deliveryPaidByTransfer) {
                 expectedToCollect = finalTotal;
              }
              const totalAdded = splitPayments.reduce((acc, p) => acc + p.amount, 0);
              const remaining = Math.max(0, expectedToCollect - totalAdded);
              const hasConsumo = splitPayments.some(p => p.method === 'CONSUMO_PROPIO');
              const canAddPayment = remaining > 0 && !hasConsumo;

              const handleAddPayment = () => {
                let newPayments = [...splitPayments];

                if (paymentMethod === 'CONSUMO_PROPIO') {
                  newPayments = [{ method: 'CONSUMO_PROPIO', amount: finalTotal, bank: null }];
                  setSplitPayments(newPayments);
                  setCurrentPaymentAmount('');
                  return;
                }
                
                let amt = Number(currentPaymentAmount);
                if (!currentPaymentAmount) {
                   amt = remaining;
                }

                if (amt <= 0) return toast.error("Ingresa un monto válido");
                if (amt > remaining && paymentMethod !== 'EFECTIVO') {
                  return toast.error("Solo efectivo puede superar el saldo pendiente para calcular vuelto.");
                }
                
                newPayments.push({ method: paymentMethod, amount: amt, bank: paymentMethod === 'TRANSFERENCIA' ? paymentBank : null });
                setSplitPayments(newPayments);
                setCurrentPaymentAmount('');
                setPaymentMethod('EFECTIVO');
                
                const newTotalAdded = newPayments.reduce((acc, p) => acc + p.amount, 0);
              };

              const removePayment = (idx) => {
                setSplitPayments(splitPayments.filter((_, i) => i !== idx));
              };

              // Si es un pago simple, "remaining" es todo menos el envio (si el envio está auto-asociado a PAGO_REPARTIDOR)
              // Wait, in Single Mode we just ask for Amount to get change.
              const simpleRemaining = finalTotal - (hasDelivery && splitPayments.some(p => p.isAuto && p.method === 'PAGO_REPARTIDOR') ? modalDeliveryFee : 0);

              return (
                <div>
                  <div style={{fontSize: '1.2rem', fontWeight: 'bold', margin: '1rem 0', color: 'var(--text-color)', textAlign: 'center'}}>
                    Total Factura: L. {invoiceTotal.toFixed(2)}
                  </div>
                  
                    <>
                      {splitPayments.length > 0 && (
                        <div style={{marginBottom: '1rem'}}>
                          <h4>Pagos Añadidos:</h4>
                          <ul style={{listStyle: 'none', padding: 0}}>
                            {splitPayments.map((p, idx) => (
                              <li key={idx} style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.05)', padding: '0.5rem', marginBottom: '0.5rem', borderRadius: '4px'}}>
                                <div>
                                  <strong>{p.method === 'PAGO_REPARTIDOR' ? 'Retenido por Repartidor' : p.method}</strong> {p.bank ? `(${p.bank})` : ''}
                                </div>
                                <div style={{display: 'flex', alignItems: 'center', gap: '1rem'}}>
                                  <span>L. {p.amount.toFixed(2)}</span>
                                  {!p.isAuto && <button className="icon-btn" style={{color: 'red'}} onClick={() => removePayment(idx)}>❌</button>}
                                </div>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <div style={{fontSize: '1.5rem', fontWeight: 'bold', margin: '1rem 0', color: remaining > 0 ? 'var(--accent-color)' : '#4CAF50', textAlign: 'center'}}>
                        {remaining > 0 ? `Saldo Pendiente: L. ${remaining.toFixed(2)}` : 'Saldo Completado'}
                      </div>

                      {totalAdded > finalTotal && splitPayments[splitPayments.length - 1]?.method === 'EFECTIVO' && (
                        <div style={{marginTop: '0.5rem', fontSize: '1.2rem', color: '#4CAF50', fontWeight: 'bold', textAlign: 'center'}}>
                          Vuelto: L. {(totalAdded - finalTotal).toFixed(2)}
                        </div>
                      )}

                      {canAddPayment && (
                        <div style={{padding: '1rem', backgroundColor: 'rgba(255, 255, 255, 0.05)', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.1)'}}>
                          <h4 style={{marginBottom: '0.5rem'}}>Agregar Pago</h4>
                          <div className="form-group">
                            <label>Método</label>
                            <select className="input-field" value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)}>
                              <option value="EFECTIVO">Efectivo</option>
                              <option value="TRANSFERENCIA">Transferencia</option>
                              <option value="CREDITO">Crédito (Cuenta Cliente)</option>
                              {hasDelivery && <option value="PAGO_REPARTIDOR">Retenido por Repartidor</option>}
                              {splitPayments.length === 0 && <option value="CONSUMO_PROPIO">Consumo Interno / Cortesía</option>}
                            </select>
                          </div>

                          {paymentMethod === 'TRANSFERENCIA' && (
                            <div className="form-group">
                              <label>Banco de Destino</label>
                              <select className="input-field" value={paymentBank} onChange={e => setPaymentBank(e.target.value)}>
                                <option value="Bac Antony">Bac Antony</option>
                                <option value="Bac Delmy">Bac Delmy</option>
                                <option value="Bac Elmer">Bac Elmer</option>
                                <option value="Banpais">Banpais</option>
                                <option value="Banco Atlántida">Banco Atlántida</option>
                                <option value="Ficohsa">Ficohsa</option>
                                <option value="Davivienda">Davivienda</option>
                                <option value="Occidente">Occidente</option>
                              </select>
                            </div>
                          )}

                          {paymentMethod !== 'CONSUMO_PROPIO' && (
                            <div className="form-group">
                              <label>Monto a cobrar con {paymentMethod}</label>
                              <input 
                                type="number" 
                                className="input-field" 
                                value={currentPaymentAmount} 
                                placeholder={`L. ${remaining.toFixed(2)}`}
                                onChange={e => setCurrentPaymentAmount(e.target.value)} 
                              />
                              {paymentMethod === 'EFECTIVO' && Number(currentPaymentAmount) > remaining && (
                                <div style={{marginTop: '0.5rem', fontSize: '1.2rem', color: '#4CAF50', fontWeight: 'bold', textAlign: 'center'}}>
                                  Vuelto a entregar: L. {(Number(currentPaymentAmount) - remaining).toFixed(2)}
                                </div>
                              )}
                            </div>
                          )}
                          
                          <button className="btn-secondary" style={{width: '100%', borderColor: 'var(--primary-color)', color: 'var(--primary-color)'}} onClick={handleAddPayment}>
                            ➕ Añadir Pago
                          </button>
                        </div>
                      )}
                    </>

                  <div className="form-actions" style={{marginTop: '2rem'}}>
                    <button className="btn-secondary" onClick={() => {
                      setPaymentModalOrder(null);
                      setIsMultiplePayments(false);
      setIsPaymentCorrection(false);
                    }}>Cancelar</button>
                    {remaining === 0 && (
                      <button 
                        className="btn-primary" 
                        style={{ padding: '1rem', fontSize: '1.2rem', flex: 2, opacity: isProcessingPayment ? 0.65 : 1 }}
                        disabled={isProcessingPayment}
                        onClick={() => handleConfirmPayment()}
                      >
                        {isProcessingPayment ? '⏳ Procesando Cobro...' : '✅ Finalizar Cobro'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      
      {unpaidWarningOrder && (
        <div className="modal-overlay" style={{zIndex: 120}}>
          <div className="modal-card card" style={{maxWidth: '400px', textAlign: 'center'}}>
            <h2 style={{color: '#FF9800', marginBottom: '1rem'}}>⚠️ Pedido sin cobrar</h2>
            <p style={{marginBottom: '1.5rem'}}>Este pedido (<strong>{unpaidWarningOrder.clientName}</strong>) no ha sido pagado. ¿Qué deseas hacer?</p>
            <div style={{display: 'flex', flexDirection: 'column', gap: '1rem'}}>
              {!showDriverPaymentPrompt ? (
                <>
                  <button className="btn-secondary" onClick={() => {
                    if (unpaidWarningOrder.orderType === 'ENVIO_COBRADO') {
                      setShowDriverPaymentPrompt(true);
                    } else {
                      updateOrderStatus(unpaidWarningOrder.id, 'estadoEntrega', 'ENTREGADO');
                      setUnpaidWarningOrder(null);
                    }
                  }}>Dejar como Pendiente de Pago</button>
                  <button className="btn-primary" style={{backgroundColor: '#FF9800'}} onClick={() => {
                    setPaymentMethod('EFECTIVO'); 
                    setAmountReceived(''); 
                    setSplitPayments(unpaidWarningOrder.pagosMultiples || unpaidWarningOrder.splitPayments || []);
                    setCurrentPaymentAmount('');
                    setModalDeliveryFee(unpaidWarningOrder.deliveryFee || 0); setIncludeDeliveryInInvoice(unpaidWarningOrder.includeDeliveryInInvoice ?? true); setDeliveryPaidByTransfer(unpaidWarningOrder.deliveryPaidByTransfer || false); 
                    setPaymentModalOrder(unpaidWarningOrder);
                  
                    setUnpaidWarningOrder(null);
                  }}>Cobrar Ahora</button>
                </>
              ) : (
                <div style={{textAlign: 'left', padding: '1rem', backgroundColor: 'rgba(246, 167, 75, 0.1)', borderRadius: '8px'}}>
                  <p style={{marginBottom: '0.5rem', fontSize: '0.9rem'}}>¿Le pagaste el envío al repartidor de la caja?</p>
                  <input 
                    type="number" 
                    className="input-field" 
                    placeholder="Monto pagado al repartidor" 
                    value={driverPaymentAmount}
                    onChange={e => setDriverPaymentAmount(e.target.value)}
                    style={{marginBottom: '1rem'}}
                  />
                  <div style={{display: 'flex', gap: '0.5rem'}}>
                    <button className="btn-primary" style={{flex: 1}} onClick={async () => {
                      const amount = Number(driverPaymentAmount);
                      if (amount > 0) {
                        try {
                          await addDoc(collection(db, 'expenses'), {
                            reason: `Pago a repartidor (Orden ${unpaidWarningOrder.clientName})`,
                            amount: amount,
                            date: new Date().toISOString().split('T')[0],
                            createdAt: serverTimestamp(),
                            isThirdParty: true,
                            invoiceNumber: '',
                            sellerName: unpaidWarningOrder.clientName
                          });
                          await updateDoc(doc(db, 'orders', unpaidWarningOrder.id), {
                            deliveryFee: amount,
                            deliveryPaidByTransfer: true,
                            includeDeliveryInInvoice: true,
                            estadoEntrega: 'ENTREGADO'
                          });
                          toast.success('Envío pagado y sumado a la deuda del cliente');
                        } catch (e) {
                          toast.error('Error al registrar el pago al repartidor');
                        }
                      } else {
                        await updateOrderStatus(unpaidWarningOrder.id, 'estadoEntrega', 'ENTREGADO');
                      }
                      setShowDriverPaymentPrompt(false);
                      setDriverPaymentAmount('');
                      setUnpaidWarningOrder(null);
                    }}>Confirmar</button>
                    <button className="btn-secondary" style={{flex: 1}} onClick={() => {
                      updateOrderStatus(unpaidWarningOrder.id, 'estadoEntrega', 'ENTREGADO');
                      setShowDriverPaymentPrompt(false);
                      setDriverPaymentAmount('');
                      setUnpaidWarningOrder(null);
                    }}>No pagué nada</button>
                  </div>
                </div>
              )}
            </div>
            {!showDriverPaymentPrompt && (
              <button className="btn-secondary" style={{marginTop: '1.5rem', width: '100%'}} onClick={() => {
                setShowDriverPaymentPrompt(false);
                setUnpaidWarningOrder(null);
              }}>Cancelar</button>
            )}
          </div>
        </div>
      )}

      {summaryOrder && (
        <div className="modal-overlay" style={{zIndex: 130}}>
          <div className="modal-card card" style={{maxWidth: '500px', width: '90%'}}>
            <h2 style={{borderBottom: '2px solid var(--primary-color)', paddingBottom: '0.5rem', marginBottom: '1rem'}}>
              Resumen: {summaryOrder.clientName}
            </h2>
            <div style={{maxHeight: '40vh', overflowY: 'auto', marginBottom: '1rem'}}>
              <ul style={{listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: '0.5rem'}}>
                {summaryOrder.items.map((item, i) => (
                  <li key={i} style={{backgroundColor: 'rgba(255,255,255,0.05)', padding: '0.75rem', borderRadius: '4px'}}>
                    <div style={{display: 'flex', justifyContent: 'space-between'}}>
                      <strong>{item.qty}x {item.name}</strong>
                      <span>L. {(item.qty * item.price).toFixed(2)}</span>
                    </div>
                    {item.variation && <div style={{fontSize: '0.85rem', color: 'var(--text-secondary)'}}>{item.variation}</div>}
                    {item.notes && <div style={{fontSize: '0.85rem', color: '#FF9800', fontStyle: 'italic'}}>Nota: {item.notes}</div>}
                  </li>
                ))}
              </ul>
              <div style={{textAlign: 'right', marginTop: '1rem', fontSize: '1.2rem'}}>
                <strong>Total: L. {summaryOrder.total.toFixed(2)}</strong>
              </div>
            </div>
            <div style={{display: 'flex', flexDirection: 'column', gap: '0.75rem'}}>
               {summaryOrder.estadoCocina === 'BORRADOR' && (
                  <button className="btn-primary" onClick={() => { setSummaryOrder(null); updateOrderStatus(summaryOrder.id, 'estadoCocina', 'PENDIENTE'); }}>Mandar a Cocina</button>
               )}
               {summaryOrder.estadoCocina === 'PENDIENTE' && (
                  <button className="btn-primary" onClick={() => { setSummaryOrder(null); updateOrderStatus(summaryOrder.id, 'estadoCocina', 'LISTO'); }}>Marcar Listo</button>
               )}
               {summaryOrder.estadoCocina === 'LISTO' && (
                 summaryOrder.orderType.includes('ENVIO') ? (
                    <button className="btn-primary" onClick={() => { setSummaryOrder(null); setDispatchOrder(summaryOrder); setDriverName(''); setDriverPhone(''); setPayDriverFromRegister(true); setShowDispatchModal(true); }}>Enviar en Ruta</button>
                 ) : (
                    <button className="btn-primary" onClick={() => { setSummaryOrder(null); handleMarkDelivered(summaryOrder); }}>Entregar en Local</button>
                 )
               )}
               <button className="btn-secondary" onClick={() => { setSummaryOrder(null); handleEditOrder(summaryOrder); }}>✏️ Editar Orden</button>
               <button className="btn-secondary" onClick={() => setSummaryOrder(null)}>Cerrar</button>
            </div>
          </div>
        </div>
      )}

      {showDispatchModal && (
        <div className="modal-overlay" style={{zIndex: 110}}>
          <div className="modal-card card" style={{maxWidth: '400px', maxHeight: '90vh', overflowY: 'auto'}}>
            <h2>Despachar Orden en Ruta</h2>
            <div className="form-group" style={{marginTop: '1rem'}}>
              <label>Nombre del Repartidor (Opcional)</label>
              <input type="text" className="input-field" value={driverName} onChange={e => {
                const val = e.target.value;
                setDriverName(val);
                const found = drivers.find(d => d.name.toLowerCase() === val.toLowerCase());
                if (found && found.phone) {
                  setDriverPhone(found.phone);
                }
              }} list="drivers-list" autoFocus />
              <datalist id="drivers-list">
                {drivers.map(d => <option key={d.id} value={d.name} />)}
              </datalist>
            </div>
            <div className="form-group">
              <label>Teléfono del Repartidor (Opcional)</label>
              <input type="text" className="input-field" value={driverPhone} onChange={e => setDriverPhone(e.target.value)} />
            </div>
            
            {dispatchOrder && dispatchOrder.deliveryFee > 0 && (
              <div style={{backgroundColor: 'rgba(255, 152, 0, 0.1)', padding: '1rem', borderRadius: '8px', marginTop: '1rem', border: '1px solid rgba(255, 152, 0, 0.3)'}}>
                <div style={{display: 'flex', alignItems: 'flex-start', gap: '0.75rem'}}>
                  <input type="checkbox" id="payDriver" checked={payDriverFromRegister} onChange={e => setPayDriverFromRegister(e.target.checked)} style={{marginTop: '0.2rem'}} />
                  <label htmlFor="payDriver" style={{cursor: 'pointer', fontSize: '0.95rem', margin: 0, fontWeight: 'bold', color: 'var(--text-color)'}}>
                    ¿Pagar L. {dispatchOrder.deliveryFee.toFixed(2)} al repartidor desde la caja de efectivo?
                    <p style={{fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '0.25rem', fontWeight: 'normal'}}>
                      Esto creará automáticamente un registro de salida de dinero en los Gastos para que la caja cuadre perfectamente.
                    </p>
                  </label>
                </div>
              </div>
            )}
            
            <div className="form-actions" style={{marginTop: '1.5rem'}}>
              <button className="btn-secondary" onClick={() => setShowDispatchModal(false)}>Cancelar</button>
              <button className="btn-primary" onClick={async () => {
                await updateDoc(doc(db, 'orders', dispatchOrder.id), {
                  estadoEntrega: 'ENTREGADO',
                  driverName,
                  driverPhone,
                  driverPaidFromRegister: (dispatchOrder.deliveryFee > 0 && payDriverFromRegister)
                });
                
                if (driverName.trim()) {
                  await setDoc(doc(db, 'drivers', driverName.trim().toLowerCase().replace(/\s+/g, '_')), {
                    name: driverName.trim(),
                    phone: driverPhone.trim()
                  });
                }
                
                // Si está marcado, generamos el gasto automático
                if (dispatchOrder.deliveryFee > 0 && payDriverFromRegister) {
                   await addDoc(collection(db, 'expenses'), {
                     amount: dispatchOrder.deliveryFee,
                     reason: `Pago a repartidor: ${driverName || 'No especificado'} - Fac: ${dispatchOrder.invoiceId || 'N/A'}`,
                     isThirdParty: true, // Etiqueta especial para identificar que no es un gasto operativo del restaurante
                     createdBy: currentUser.uid,
                     createdAt: serverTimestamp()
                   });
                   await logAuditAction('NUEVO_GASTO', 'POS', `L. ${dispatchOrder.deliveryFee} pagados a repartidor por envío.`, currentUser);
                }
                
                await logAuditAction('DESPACHAR_ORDEN', 'POS', `Orden despachada. Repartidor: ${driverName || 'No especificado'}`, currentUser);
                  setShowDispatchModal(false);
                  
                  // Update local object so the modal sees the fresh driverPaidFromRegister flag
                  const freshOrder = { ...dispatchOrder, driverPaidFromRegister: (dispatchOrder.deliveryFee > 0 && payDriverFromRegister) };

                  if (dispatchOrder.estadoPago === 'PENDIENTE') {
                    setUnpaidWarningOrder(freshOrder);
                } else {
                  loadOrders();
                }
                setDispatchOrder(null);
                loadOrders();
              }}>Confirmar Despacho</button>
            </div>
          </div>
        </div>
      )}

      {showScheduleModal && (
        <div className="modal-overlay" style={{zIndex: 1200}}>
          <div className="modal-card card" style={{maxWidth: '400px'}}>
            <h2>Programar Orden</h2>
            
            <div className="form-group" style={{marginTop: '1rem'}}>
              <label>Hora de entrega al cliente</label>
              <input type="time" className="input-field" value={deliveryTime} onChange={e => setDeliveryTime(e.target.value)} />
              <p style={{fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0.25rem 0'}}>A esta hora el cliente espera recibir la orden.</p>
            </div>

            <div className="form-group" style={{marginTop: '1rem'}}>
              <label>Recordatorio en Cocina (KDS)</label>
              <input type="time" className="input-field" value={scheduledTime} onChange={e => setScheduledTime(e.target.value)} />
              <p style={{fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0.25rem 0'}}>A esta hora la orden saltará como urgente en la pantalla de cocina.</p>
            </div>

            <div className="form-actions" style={{marginTop: '2rem'}}>
              <button className="btn-secondary" onClick={() => { setDeliveryTime(''); setScheduledTime(''); setShowScheduleModal(false); }}>Borrar Tiempos</button>
              <button className="btn-primary" onClick={() => setShowScheduleModal(false)}>Aceptar</button>
            </div>
          </div>
        </div>
      )}

      {showCheckoutModal && (
        <div className="modal-overlay" style={{zIndex: 1100}}>
          <div className="modal-card card" style={{maxWidth: '600px', width: '90%', maxHeight: '90vh', overflowY: 'auto'}}>
            <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '2px solid var(--accent-color)', paddingBottom: '0.5rem', marginBottom: '1.5rem'}}>
                <h2 style={{margin: 0}}>🛒 Checkout de la Orden</h2>
                <button className="icon-btn" onClick={() => setShowCheckoutModal(false)}>❌</button>
              </div>
            
            <div style={{display: 'flex', flexDirection: 'column', gap: '1.5rem'}}>
              
              {/* Asignación de Cliente */}
              <div>
                <h3 style={{fontSize: '1.1rem', marginBottom: '0.75rem'}}>1. Asignar Cliente (Requerido)</h3>
                {!selectedCustomer ? (
                  <div style={{position: 'relative', width: '100%'}}>
                    <input 
                      type="text" 
                      className="input-field" 
                      style={{padding: '0.75rem', fontSize: '1rem'}}
                      value={customerSearch} 
                      onChange={e => setCustomerSearch(e.target.value)}
                      placeholder="🔍 Buscar cliente (Nombre o Teléfono)"
                    />
                    {customerSearch && (
                      <div style={{position: 'absolute', top: '100%', left: 0, right: 0, backgroundColor: 'var(--bg-color)', border: '1px solid var(--border-color)', zIndex: 10, maxHeight: '200px', overflowY: 'auto', borderRadius: '0 0 4px 4px', boxShadow: '0 4px 12px rgba(0,0,0,0.5)'}}>
                        {customers.filter(c => (c.name || '').toLowerCase().includes(customerSearch.toLowerCase()) || (c.phone && c.phone.includes(customerSearch))).map(c => (
                           <div key={c.id} onClick={() => { setSelectedCustomer(c); setCustomerSearch(''); }} style={{padding: '1rem', cursor: 'pointer', borderBottom: '1px solid var(--border-color)', transition: 'background 0.2s'}}>
                             <strong style={{fontSize: '1.1rem'}}>{c.name}</strong> {c.phone && <span style={{color: 'var(--text-secondary)', fontSize: '0.9rem'}}> - {c.phone}</span>}
                           </div>
                        ))}
                        <div onClick={() => { setShowNewCustomerForm(true); setNewCustomer({...newCustomer, name: customerSearch}); setCustomerSearch(''); }} style={{padding: '1rem', cursor: 'pointer', color: 'var(--accent-color)', fontWeight: 'bold', backgroundColor: 'rgba(255,152,0,0.1)'}}>
                           + Crear nuevo cliente: "{customerSearch}"
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'rgba(76, 175, 80, 0.1)', border: '1px solid #4CAF50', padding: '1rem', borderRadius: '4px'}}>
                     <div>
                       <strong style={{fontSize: '1.2rem', color: '#4CAF50'}}>👤 {selectedCustomer.name}</strong> 
                       {selectedCustomer.hasCredit && <span className="badge badge-combo" style={{marginLeft: '0.5rem'}}>Crédito Aprobado</span>}
                       {selectedCustomer.phone && <div style={{fontSize: '0.9rem', color: 'var(--text-secondary)', marginTop: '4px'}}>{selectedCustomer.phone}</div>}
                       {selectedCustomer.rtn && <div style={{fontSize: '0.85rem', color: 'var(--text-secondary)'}}>RTN: {selectedCustomer.rtn}</div>}
                     </div>
                     <button className="btn-secondary" style={{padding: '0.4rem 0.8rem', fontSize: '0.85rem'}} onClick={() => setSelectedCustomer(null)}>Cambiar</button>
                  </div>
                )}
              </div>

              {/* Tipo de Orden y Envíos */}
              <div>
                <h3 style={{fontSize: '1.1rem', marginBottom: '0.75rem'}}>2. Tipo de Entrega</h3>
                <div style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem'}}>
                  <button className="btn-secondary" style={{border: orderType === 'LOCAL' ? '2px solid var(--primary-color)' : '1px solid var(--border-color)', backgroundColor: orderType === 'LOCAL' ? 'rgba(249, 115, 22, 0.15)' : 'transparent', fontWeight: orderType === 'LOCAL' ? 'bold' : 'normal'}} onClick={() => setOrderType('LOCAL')}>
                    {orderType === 'LOCAL' ? '✓ Local' : 'Local'}
                  </button>
                  <button className="btn-secondary" style={{border: orderType === 'LLEVAR' ? '2px solid var(--primary-color)' : '1px solid var(--border-color)', backgroundColor: orderType === 'LLEVAR' ? 'rgba(249, 115, 22, 0.15)' : 'transparent', fontWeight: orderType === 'LLEVAR' ? 'bold' : 'normal'}} onClick={() => setOrderType('LLEVAR')}>
                    {orderType === 'LLEVAR' ? '✓ Para Llevar' : 'Para Llevar'}
                  </button>
                  <button className="btn-secondary" style={{border: orderType === 'ENVIO_GRATIS' ? '2px solid var(--primary-color)' : '1px solid var(--border-color)', backgroundColor: orderType === 'ENVIO_GRATIS' ? 'rgba(249, 115, 22, 0.15)' : 'transparent', fontWeight: orderType === 'ENVIO_GRATIS' ? 'bold' : 'normal'}} onClick={() => setOrderType('ENVIO_GRATIS')}>
                    {orderType === 'ENVIO_GRATIS' ? '✓ Envío Gratis' : 'Envío Gratis'}
                  </button>
                  <button className="btn-secondary" style={{border: orderType === 'ENVIO_COBRADO' ? '2px solid #3B82F6' : '1px solid var(--border-color)', backgroundColor: orderType === 'ENVIO_COBRADO' ? 'rgba(59, 130, 246, 0.15)' : 'transparent', fontWeight: orderType === 'ENVIO_COBRADO' ? 'bold' : 'normal'}} onClick={() => setOrderType('ENVIO_COBRADO')}>
                    {orderType === 'ENVIO_COBRADO' ? '✓ Envío Cobrado' : 'Envío Cobrado'}
                  </button>
                </div>
              </div>

              {/* Programar Orden */}
              <div>
                <h3 style={{fontSize: '1.1rem', marginBottom: '0.75rem'}}>3. Tiempos y Programación (Opcional)</h3>
                <button 
                  className="btn-secondary" 
                  style={{width: '100%', padding: '0.75rem', fontSize: '1rem', backgroundColor: scheduledTime || deliveryTime ? 'rgba(103, 58, 183, 0.2)' : undefined, border: scheduledTime || deliveryTime ? '1px solid #673AB7' : undefined}} 
                  onClick={() => setShowScheduleModal(true)}
                >
                   ⏱ {scheduledTime || deliveryTime ? 'Orden Programada (Clic para cambiar)' : 'Configurar Horas de Entrega y Cocina'}
                </button>
                {(scheduledTime || deliveryTime) && (
                   <div style={{display: 'flex', justifyContent: 'space-between', backgroundColor: 'rgba(103, 58, 183, 0.1)', padding: '0.75rem', borderRadius: '4px', marginTop: '0.5rem'}}>
                     {deliveryTime && <span style={{fontSize: '0.9rem', color: '#B39DDB'}}><strong>Entrega:</strong> {deliveryTime}</span>}
                     {scheduledTime && <span style={{fontSize: '0.9rem', color: '#FFAB91'}}><strong>Cocina:</strong> {scheduledTime}</span>}
                   </div>
                )}
              </div>
              
              {/* Resumen Final */}
              <div style={{marginTop: '0.5rem', padding: '1rem', backgroundColor: 'var(--bg-color)', borderRadius: '8px', border: '1px solid var(--border-color)'}}>
                <div style={{display: 'flex', justifyContent: 'space-between', fontSize: '1.5rem', fontWeight: 'bold', color: 'var(--primary-color)'}}>
                  <span>TOTAL:</span>
                  <span>L. {total.toFixed(2)}</span>
                </div>
              </div>

              <div style={{display: 'flex', gap: '0.5rem', marginTop: '0.5rem'}}>
                <button
                  className="btn-secondary"
                  style={{flex: 1, padding: '1rem', opacity: busyActions['submit-order'] ? 0.65 : 1}}
                  disabled={!!busyActions['submit-order']}
                  onClick={() => handleSendToKitchen(true)}
                >
                  {busyActions['submit-order'] ? '⏳ Guardando...' : '📝 Guardar Borrador'}
                </button>
                <button
                  className="btn-primary send-btn"
                  style={{flex: 2, padding: '1rem', opacity: busyActions['submit-order'] ? 0.65 : 1}}
                  disabled={!!busyActions['submit-order']}
                  onClick={() => {
                   if (!selectedCustomer) {
                     toast.error("⚠️ Por favor, busca y selecciona un cliente primero (Paso 1).");
                     return;
                   }
                   handleSendToKitchen(false);
                }}>
                  {busyActions['submit-order'] ? (
                    <><Loader2 size={20} className="spin" /> Enviando...</>
                  ) : (
                    <><Send size={20} /> {editingOrderId ? 'Actualizar Orden' : 'Confirmar y Enviar a Cocina'}</>
                  )}
                </button>
              </div>

            </div>
          </div>
        </div>
      )}

      {showClientInfoModal && clientInfoData && (
        <div className="modal-overlay" style={{zIndex: 9999}}>
          <div className="modal-card card" style={{maxWidth: '450px', maxHeight: '90vh', overflowY: 'auto'}}>
            <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem'}}>
              <h2 style={{margin: 0}}>👤 Información del Cliente</h2>
              <button className="icon-btn" onClick={() => setShowClientInfoModal(false)}>✕</button>
            </div>
            
            <div style={{display: 'flex', flexDirection: 'column', gap: '1rem'}}>
              {[
                { label: 'Nombre', field: 'name' },
                { label: 'Teléfono', field: 'phone' },
                { label: 'RTN', field: 'rtn' },
                { label: 'Razón Social', field: 'razonSocial' },
                { label: 'Dirección', field: 'direccion' },
                { label: 'Cumpleaños', field: 'cumpleanios', type: 'date' }
              ].map(item => (
                <div key={item.field} style={{backgroundColor: 'var(--bg-secondary)', padding: '0.75rem', borderRadius: '6px'}}>
                  <div style={{fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.25rem'}}>{item.label}</div>
                  
                  {editingClientField === item.field ? (
                    <div style={{display: 'flex', gap: '0.5rem'}}>
                      <input 
                        type={item.type || 'text'} 
                        className="input-field" 
                        style={{padding: '0.4rem', flex: 1}}
                        value={clientEditValue} 
                        onChange={e => setClientEditValue(e.target.value)} 
                        autoFocus
                      />
                      <button className="btn-primary" style={{padding: '0.4rem'}} onClick={() => handleSaveClientField(item.field)}>
                        <Save size={16} />
                      </button>
                      <button className="btn-secondary" style={{padding: '0.4rem'}} onClick={() => setEditingClientField(null)}>
                        ✕
                      </button>
                    </div>
                  ) : (
                    <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center'}}>
                      <span style={{fontWeight: 'bold', fontSize: '1.1rem'}}>{clientInfoData[item.field] || <span style={{color: '#777', fontWeight: 'normal'}}>N/A</span>}</span>
                      <button className="icon-btn" style={{color: 'var(--text-secondary)'}} onClick={() => {
                        setEditingClientField(item.field);
                        setClientEditValue(clientInfoData[item.field] || '');
                      }}>
                        <Edit size={16} />
                      </button>
                    </div>
                  )}
                </div>
              ))}
              
              <div style={{backgroundColor: 'rgba(249, 115, 22, 0.1)', border: '1px solid var(--primary-color)', padding: '0.75rem', borderRadius: '6px', marginTop: '0.5rem'}}>
                 <div style={{fontSize: '0.85rem', color: 'var(--primary-color)'}}>Saldo de Crédito Actual</div>
                 <strong style={{fontSize: '1.2rem', color: 'var(--primary-color)'}}>L. {(clientInfoData.creditBalance || 0).toFixed(2)}</strong>
              </div>
            </div>
          </div>
        </div>
      )}

      {showNewCustomerForm && (
        <div className="modal-overlay" style={{zIndex: 9999}}>
          <div className="modal-card card" style={{maxWidth: '400px', maxHeight: '90vh', overflowY: 'auto'}}>
            <h2>Registrar Cliente Rápido</h2>
            <div className="form-group" style={{marginTop: '1rem'}}>
              <label>Nombre del Cliente</label>
              <input type="text" className="input-field" value={newCustomer.name} onChange={e => setNewCustomer({...newCustomer, name: e.target.value})} autoFocus />
            </div>
            <div className="form-group">
              <label>Teléfono (Opcional)</label>
              <input type="text" className="input-field" value={newCustomer.phone} onChange={e => setNewCustomer({...newCustomer, phone: e.target.value})} />
            </div>
            <div className="form-group">
              <label>Dirección / Referencia (Opcional)</label>
              <textarea className="input-field" value={newCustomer.direccion} onChange={e => setNewCustomer({...newCustomer, direccion: e.target.value})} rows="2" />
            </div>
            <div className="form-group">
              <label>RTN (Opcional)</label>
              <input type="text" className="input-field" value={newCustomer.rtn} onChange={e => setNewCustomer({...newCustomer, rtn: e.target.value})} />
            </div>
            <div className="form-group">
              <label>Razón Social (Opcional)</label>
              <input type="text" className="input-field" value={newCustomer.razonSocial} onChange={e => setNewCustomer({...newCustomer, razonSocial: e.target.value})} />
            </div>
            <div className="form-actions" style={{marginTop: '1.5rem'}}>
              <button className="btn-secondary" onClick={() => setShowNewCustomerForm(false)}>Cancelar</button>
              <button className="btn-primary" onClick={async () => {
                if (!newCustomer.name.trim()) return toast.error("El nombre es obligatorio");
                try {
                  const custDoc = await addDoc(collection(db, 'clients'), { ...newCustomer, hasCredit: false, creditBalance: 0 });
                  const finalCust = { id: custDoc.id, ...newCustomer, hasCredit: false, creditBalance: 0 };
                  setCustomers([...customers, finalCust]);
                  setSelectedCustomer(finalCust);
                  setShowNewCustomerForm(false);
                  setNewCustomer({ name: '', phone: '', direccion: '', rtn: '', razonSocial: '' });
                } catch(e) { console.error(e); }
              }}>Guardar Cliente</button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE ASIGNACIÓN DE MESA (CONSUMIENDO EN EL LOCAL) */}
      {tableModalOrder && (
        <div className="modal-overlay" style={{ zIndex: 9999 }} onClick={() => setTableModalOrder(null)}>
          <div className="modal-card card pos-table-modal" onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Utensils size={20} color="#38bdf8" /> Asignar Mesa
              </h2>
              <button type="button" className="icon-btn" onClick={() => setTableModalOrder(null)}>✕</button>
            </div>
            <p style={{ color: '#94a3b8', fontSize: '0.9rem', margin: '0 0 1rem' }}>
              Pedido de <strong style={{ color: '#f8fafc' }}>{tableModalOrder.clientName}</strong> — pasará a{' '}
              <strong style={{ color: '#38bdf8' }}>Consumiendo en el Local</strong>.
            </p>

            <form onSubmit={handleAssignTable}>
              <div className="pos-table-grid">
                {['1', '2', '3', '4', '5'].map(num => {
                  const occupiedBy = consumingOrders.find(
                    c => String(c.tableNumber) === num && c.id !== tableModalOrder.id
                  );
                  const isSelected = selectedTableNumber === num;
                  return (
                    <button
                      key={num}
                      type="button"
                      className={`pos-table-btn ${isSelected ? 'is-selected' : ''} ${occupiedBy ? 'is-occupied' : ''}`}
                      onClick={() => setSelectedTableNumber(num)}
                    >
                      <span className="pos-table-btn-num">Mesa {num}</span>
                      <span className="pos-table-btn-sub">
                        {occupiedBy ? `Ocupada (${occupiedBy.clientName.split(' ')[0]})` : 'Disponible'}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  className={`pos-table-btn ${selectedTableNumber === 'CUSTOM' ? 'is-selected' : ''}`}
                  onClick={() => setSelectedTableNumber('CUSTOM')}
                >
                  <span className="pos-table-btn-num">Otra</span>
                  <span className="pos-table-btn-sub">Personalizada</span>
                </button>
              </div>

              {selectedTableNumber === 'CUSTOM' && (
                <div className="form-group" style={{ marginTop: '0.85rem' }}>
                  <label>Número o nombre de mesa</label>
                  <input
                    type="text"
                    className="input-field"
                    placeholder="Ej: 6, Barra, Terraza..."
                    value={customTableInput}
                    onChange={e => setCustomTableInput(e.target.value)}
                    autoFocus
                  />
                </div>
              )}

              <div className="form-actions" style={{ marginTop: '1.25rem' }}>
                <button type="button" className="btn-secondary" onClick={() => setTableModalOrder(null)}>
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={!!busyActions[`table-${tableModalOrder.id}`]}
                >
                  Confirmar Mesa
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SUPER ADMIN MODAL */}
      {superAuthAction && (
        <SuperAdminAuthModal
          currentUser={currentUser}
          onCancel={() => setSuperAuthAction(null)}
          onSuccess={() => {
            if (superAuthAction.type === 'EDIT_ORDER') {
              handleEditOrder(superAuthAction.order);
            } else if (superAuthAction.type === 'EDIT_PAYMENT') {
              setPaymentModalOrder(superAuthAction.order);
            }
            setSuperAuthAction(null);
          }}
        />
      )}
    </div>
  );
}
