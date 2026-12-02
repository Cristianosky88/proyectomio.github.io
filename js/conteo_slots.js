/* ==========================================================================
   MOTOR INTEGRAL DE CONTEO DE SLOTS & CONCILIACIÓN (js/conteo_slots.js)
   Incluye:
   1. Exportación nativa a Excel (.xlsx) con colores, bordes, 2 hojas y fórmulas reales
   2. Detector automático de máquinas reincidentes contra historial en Supabase
   4. Estados reales por máquina (Contada, $0 Real confirmado, Fuera de Servicio, Pendiente)
   5. Validador de Cierre Ciego contra Contadora General de Mesa / Tesorería
   6. Importador directo Drag & Drop de archivos .xlsx / .xls / .csv con selector de pestaña
   7. Barra contextual de etiquetas rápidas de observación en 1 clic
   8. Cierre y Firma de Acta en base de datos + Bitácora de auditoría (antes -> después)
   9. Cronómetro operativo en vivo, ritmo (máq/min) y hora estimada de finalización
   10. Panel de Estadísticas Mensuales (Top Drop, Top Diferencias, Mix Alta Denom, Evolución)
   ========================================================================== */
(function () {
    'use strict';

    const SUPABASE_SLOTS_TABLE = 'conteos_slots';
    const DRAFT_STORAGE_KEY = 'cctv_conteo_slots_draft_v1';
    const WIDE_PREF_KEY = 'cctv_conteo_slots_wide_v1';
    const DENOMS = [20000, 10000, 2000, 1000, 500, 200, 100, 50, 10];
    const MAX_UNDO_STEPS = 25;

    const DEFAULT_SLOTS_ORDER = [
        '120550', '120551', '120552', '120553', '120554', '120555', '120673', '120675', '120676', '120677', '120678',
        '110393', '110406', '110413', '110429', '120413', '120424', '120426', '120430', '120432', '120434', '120441',
        '120484', '120485', '120508', '120509', '120510', '120636', '120638', '120640', '120642', '120643', '120644',
        '120645', '120646', '120647', '120718', '120719', '120720', '120721', '120722', '120723', '120724', '120725',
        '110536', '110537', '120590', '120591', '120592', '120593', '120594', '120595', '120495', '120496', '120503',
        '120762', '120763', '120764', '120765', '120766', '120767', '120768', '120769', '120770', '120771', '120776',
        '120777', '110526', '120530', '120532', '120534', '120535', '120538', '120539', '120540', '120541', '120542',
        '120543', '120544', '120545', '120546', '120548', '120571', '120573', '120578', '120579', '120614', '120622',
        '120624', '120626', '120627', '120628', '120629', '120778', '120779', '120780', '120781', '120782', '120783',
        '120784', '120785', '120740', '120741', '120742', '120743', '120744', '120745', '120746', '120747', '110495',
        '110498', '110500', '110501', '110502', '110503', '110504', '120512', '120513', '120514', '120515', '120518',
        '120519', '120524', '120526', '120529', '120602', '120603', '120605', '120608', '120649', '120650', '120652',
        '120653', '120654', '120655', '120564', '120568', '120560', '120562', '120563', '120565', '120566', '120657',
        '120658', '120659', '120660', '120669', '110319', '110446', '110447', '110448', '110449', '110459', '120315',
        '120347', '120381', '120482', '120685', '120694', '120700', '120701', '120702', '120703', '120704', '120705',
        '120706', '120707', '120726', '120727', '120728', '120729', '120730', '120731', '120732', '120733'
    ];

    const fmtARS = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    const fmtInt = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });

    function $(id) {
        return document.getElementById(id);
    }

    function todayISO() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function nowHHMM() {
        const d = new Date();
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }

    function formatDateLat(iso) {
        if (!iso || !iso.includes('-')) return iso || '';
        const [y, m, d] = iso.split('-');
        return `${d}/${m}/${y}`;
    }

    function formatMoney(n) {
        const val = Number(n) || 0;
        const sign = val < 0 ? '-' : '';
        return `${sign}$${fmtARS.format(Math.abs(val))}`;
    }

    function formatSignedMoney(n) {
        const val = Number(n) || 0;
        if (Math.abs(val) < 0.005) return '$0';
        const sign = val > 0 ? '+' : '-';
        return `${sign}$${fmtARS.format(Math.abs(val))}`;
    }

    function normalizeSearchText(str) {
        if (window.CCTVTexto && typeof window.CCTVTexto.normalizar === 'function') {
            return window.CCTVTexto.normalizar(str);
        }
        return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    }

    function formatProperName(str) {
        if (window.CCTVTexto && typeof window.CCTVTexto.formatearNombrePropio === 'function') {
            return window.CCTVTexto.formatearNombrePropio(str);
        }
        return String(str || '').trim();
    }

    function parseFlexibleNumber(raw, isInteger = false) {
        if (window.CCTVTexto && typeof window.CCTVTexto.parseNumeroAR === 'function') {
            return window.CCTVTexto.parseNumeroAR(raw, { entero: isInteger });
        }
        if (raw === null || raw === undefined) return 0;
        if (typeof raw === 'number') {
            if (!Number.isFinite(raw)) return 0;
            return isInteger ? Math.round(raw) : raw;
        }
        let s = String(raw).trim();
        if (!s || s === '-') return 0;
        const neg = s.startsWith('-');
        s = s.replace(/[^0-9.,]/g, '');
        if (!s) return 0;

        if (s.includes(',') && s.includes('.')) {
            if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
            else s = s.replace(/,/g, '');
        } else if (s.includes(',')) {
            const parts = s.split(',');
            if (parts.length > 2) s = parts.join('');
            else if (isInteger && parts[1].length === 3 && parts[0] !== '0') s = parts[0] + parts[1];
            else s = parts[0] + '.' + parts[1];
        } else if (s.includes('.')) {
            const parts = s.split('.');
            if (parts.length > 2) {
                const last = parts[parts.length - 1];
                if (!isInteger && (last.length === 1 || last.length === 2)) {
                    const dec = parts.pop();
                    s = parts.join('') + '.' + dec;
                } else {
                    s = parts.join('');
                }
            } else {
                const intPart = parts[0] || '0';
                const fracPart = parts[1] || '';
                if (fracPart.length === 3 && intPart !== '0') s = intPart + fracPart;
                else s = intPart + '.' + fracPart;
            }
        }
        const num = Number(s);
        if (!Number.isFinite(num)) return 0;
        const signed = neg ? -num : num;
        return isInteger ? Math.round(signed) : signed;
    }

    function formatCellInputAR(num, isInteger = false) {
        const val = Number(num) || 0;
        if (val <= 0) return '';
        return isInteger ? fmtInt.format(Math.round(val)) : fmtARS.format(val);
    }

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function sanitizeCsvCell(val) {
        let s = String(val ?? '').replace(/\r?\n/g, ' ').trim();
        if (/^[=+\-@]/.test(s)) s = "'" + s;
        if (s.includes(';') || s.includes('"') || s.includes(',')) {
            return `"${s.replace(/"/g, '""')}"`;
        }
        return s;
    }

    function createEmptyCiegoMap() {
        const m = {};
        DENOMS.forEach(d => { m[d] = null; });
        return m;
    }

    // estado: 'normal' | 'cero_confirmado' | 'fuera_servicio'
    function createEmptyRow(slotId, orderIndex) {
        const denomsObj = {};
        DENOMS.forEach(d => { denomsObj[d] = 0; });
        return {
            slot: String(slotId).trim(),
            orden: orderIndex,
            estado: 'normal',
            denoms: denomsObj,
            punta: 0,
            obs: ''
        };
    }

    function buildInitialRows(slotList) {
        const list = (Array.isArray(slotList) && slotList.length > 0) ? slotList : DEFAULT_SLOTS_ORDER;
        return list.map((s, idx) => createEmptyRow(s, idx));
    }

    const state = {
        cloudId: null,
        fechaConteo: todayISO(),
        horaInicio: '',
        horaFin: '',
        sala: 'Casino Boulevard',
        turno: 'Recaudación Diaria',
        responsables: '',
        notasGenerales: '',
        modoEntrada: 'billetes', // 'billetes' | 'pesos'
        modoLectura: false,
        actaCerrada: false,
        cerradaAt: null,
        cerradaPor: '',
        reabiertaVeces: 0,
        historialCambios: [],
        esCompartido: true,
        umbralAlerta: 1,
        filtroActivo: 'all',
        ordenActivo: 'recorrido',
        busqueda: '',
        detalleFiltroSoloDif: false,
        wideMode: false,
        expandedHeight: false,
        arqueoCiego: createEmptyCiegoMap(),
        rows: buildInitialRows(DEFAULT_SLOTS_ORDER),
        undoStack: [],
        dirtyCloud: false,
        isSavingCloud: false
    };

    // Cachés auxiliares en memoria
    let reincidenciasPorSlot = {}; // normSlot -> { count, eventos: [{fecha, diff, obs}] }
    let jornadasAnalizadasReincidencia = 0;
    let cloudHistoryCache = [];
    let activeHistoryTab = 'lista'; // 'lista' | 'stats'
    let activeObsRowIdx = null;
    let uploadedExcelWorkbook = null;
    let draftSaveTimer = null;
    let cloudAutoSyncTimer = null;

    function getCurrentOperatorEmail() {
        return (window.CCTVBitacora && window.CCTVBitacora.getSession && window.CCTVBitacora.getSession()?.user?.email) || 'operador';
    }

    function appendAuditLog(tipo, detalle) {
        state.historialCambios.unshift({
            ts: new Date().toISOString(),
            operador: getCurrentOperatorEmail(),
            tipo,
            detalle
        });
        if (state.historialCambios.length > 150) {
            state.historialCambios.length = 150;
        }
        updateAuditBadgeUI();
    }

    function updateAuditBadgeUI() {
        if ($('auditLogCountBadge')) {
            $('auditLogCountBadge').textContent = String(state.historialCambios.length);
        }
    }

    function showToast(msg, type = 'info') {
        const toast = $('slotsToast');
        const toastText = $('slotsToastText');
        if (!toast || !toastText) return;
        toastText.textContent = msg;
        toast.classList.remove('opacity-0', 'translate-y-3', 'pointer-events-none', 'bg-slate-900', 'bg-emerald-700', 'bg-rose-700', 'bg-amber-700');
        if (type === 'success') toast.classList.add('bg-emerald-700');
        else if (type === 'error') toast.classList.add('bg-rose-700');
        else if (type === 'warn') toast.classList.add('bg-amber-700');
        else toast.classList.add('bg-slate-900');

        clearTimeout(showToast._t);
        showToast._t = setTimeout(() => {
            toast.classList.add('opacity-0', 'translate-y-3', 'pointer-events-none');
        }, 3200);
    }

    function isSheetLocked() {
        return Boolean(state.modoLectura || state.actaCerrada);
    }

    function pushUndoSnapshot(label) {
        const snap = {
            label: label || 'Cambio',
            modoEntrada: state.modoEntrada,
            rows: JSON.parse(JSON.stringify(state.rows)),
            arqueoCiego: Object.assign({}, state.arqueoCiego)
        };
        state.undoStack.push(snap);
        if (state.undoStack.length > MAX_UNDO_STEPS) state.undoStack.shift();
        updateUndoButtonUI();
    }

    function undoLastAction() {
        if (isSheetLocked()) {
            showToast('Desactiva el MODO LECTURA (o reabre el acta) para deshacer cambios.', 'warn');
            return;
        }
        if (state.undoStack.length === 0) {
            showToast('No hay acciones previas para deshacer.');
            return;
        }
        const snap = state.undoStack.pop();
        state.modoEntrada = snap.modoEntrada;
        state.rows = snap.rows;
        if (snap.arqueoCiego) state.arqueoCiego = snap.arqueoCiego;
        if (state.reabiertaVeces > 0) {
            appendAuditLog('DESHACER', `Se deshizo acción: ${snap.label}`);
        }
        updateUndoButtonUI();
        syncToolbarStateUI();
        renderMainTable();
        recalculateAllMetrics(true);
        scheduleDraftSave();
        showToast(`↩️ Deshecho: ${snap.label}`);
    }

    function updateUndoButtonUI() {
        const btn = $('btnUndoSlots');
        const badge = $('undoCountBadge');
        if (btn) btn.disabled = state.undoStack.length === 0 || isSheetLocked();
        if (badge) badge.textContent = String(state.undoStack.length);
    }

    // =========================================================================
    // CÁLCULO MATEMÁTICO POR FILA Y RESUMEN GLOBAL (CON ESTADOS $0 REAL / F.SERV)
    // =========================================================================
    function getReincidenciaInfo(slotId, currentHasDiff) {
        const key = normalizeSearchText(slotId);
        const hist = reincidenciasPorSlot[key];
        const pastCount = hist ? hist.count : 0;
        const totalOccurrences = pastCount + (currentHasDiff ? 1 : 0);
        const isReincidente = pastCount >= 2 || (pastCount >= 1 && currentHasDiff);
        return {
            pastCount,
            totalOccurrences,
            isReincidente,
            eventos: hist ? hist.eventos : []
        };
    }

    function computeRowMetrics(row) {
        let subtotal = 0;
        let totalBilletesFila = 0;
        let hasAnyDenom = false;
        let invalidDenom = false;

        for (let i = 0; i < DENOMS.length; i++) {
            const d = DENOMS[i];
            const rawVal = Number(row.denoms[d]) || 0;
            if (rawVal > 0) hasAnyDenom = true;
            if (state.modoEntrada === 'billetes') {
                subtotal += rawVal * d;
                totalBilletesFila += rawVal;
            } else {
                subtotal += rawVal;
                if (rawVal > 0 && rawVal % d !== 0) invalidDenom = true;
                totalBilletesFila += rawVal / d;
            }
        }

        const estadoManual = row.estado || 'normal';
        const isCountedCash = hasAnyDenom;
        const isZeroConfirmed = !isCountedCash && estadoManual === 'cero_confirmado';
        const isFueraServicio = !isCountedCash && estadoManual === 'fuera_servicio';
        const isRelevada = isCountedCash || isZeroConfirmed || isFueraServicio;

        const punta = Number(row.punta) || 0;
        const hasObs = Boolean(row.obs && row.obs.trim());
        const isActiveForDiff = isCountedCash || isZeroConfirmed || punta > 0;
        const diff = isActiveForDiff ? (subtotal - punta) : 0;
        const umbral = Math.max(0.01, Number(state.umbralAlerta) || 1);
        const hasDiff = isActiveForDiff && Math.abs(diff) >= umbral;
        const reinc = getReincidenciaInfo(row.slot, hasDiff);

        return {
            subtotal,
            punta,
            diff,
            totalBilletesFila,
            isCountedCash,
            isZeroConfirmed,
            isFueraServicio,
            isRelevada,
            isActiveForDiff,
            hasDiff,
            hasObs,
            invalidDenom,
            reinc
        };
    }

    function computeGlobalSummary() {
        const colMoneyTotals = {};
        const colBillCounts = {};
        DENOMS.forEach(d => {
            colMoneyTotals[d] = 0;
            colBillCounts[d] = 0;
        });

        let totalContado = 0;
        let totalPunta = 0;
        let totalDiferencia = 0;
        let maquinasConEfectivo = 0;
        let maquinasCeroConfirmado = 0;
        let maquinasFueraServicio = 0;
        let maquinasRelevadas = 0;
        let maquinasConPunta = 0;
        let maquinasConDiferencia = 0;
        let maquinasReincidentes = 0;
        let maquinasCuadradas = 0;
        let maquinasConObs = 0;
        let totalBilletes = 0;

        for (let r = 0; r < state.rows.length; r++) {
            const row = state.rows[r];
            const m = computeRowMetrics(row);

            for (let i = 0; i < DENOMS.length; i++) {
                const d = DENOMS[i];
                const rawVal = Number(row.denoms[d]) || 0;
                if (state.modoEntrada === 'billetes') {
                    colBillCounts[d] += rawVal;
                    colMoneyTotals[d] += rawVal * d;
                } else {
                    colMoneyTotals[d] += rawVal;
                    colBillCounts[d] += Math.floor(rawVal / d);
                }
            }

            totalContado += m.subtotal;
            totalPunta += m.punta;
            totalDiferencia += m.diff;
            totalBilletes += Math.round(m.totalBilletesFila);

            if (m.isCountedCash) maquinasConEfectivo++;
            if (m.isZeroConfirmed) maquinasCeroConfirmado++;
            if (m.isFueraServicio) maquinasFueraServicio++;
            if (m.isRelevada) maquinasRelevadas++;
            if (m.punta > 0) maquinasConPunta++;
            if (m.hasDiff) maquinasConDiferencia++;
            else if (m.isActiveForDiff) maquinasCuadradas++;
            if (m.reinc.isReincidente) maquinasReincidentes++;
            if (m.hasObs) maquinasConObs++;
        }

        return {
            totalMaquinas: state.rows.length,
            maquinasConEfectivo,
            maquinasCeroConfirmado,
            maquinasFueraServicio,
            maquinasContadas: maquinasRelevadas, // Avance real total relevado
            maquinasPendientes: Math.max(0, state.rows.length - maquinasRelevadas),
            maquinasConPunta,
            maquinasConDiferencia,
            maquinasReincidentes,
            maquinasCuadradas,
            maquinasConObs,
            totalContado,
            totalPunta,
            totalDiferencia,
            totalBilletes,
            colMoneyTotals,
            colBillCounts
        };
    }

    function rowMatchesActiveFilter(row, metrics) {
        if (state.busqueda) {
            const q = normalizeSearchText(state.busqueda);
            const matchSlot = normalizeSearchText(row.slot).includes(q);
            const matchObs = normalizeSearchText(row.obs || '').includes(q);
            if (!matchSlot && !matchObs) return false;
        }
        switch (state.filtroActivo) {
            case 'counted': return metrics.isCountedCash;
            case 'zero_ok': return metrics.isZeroConfirmed;
            case 'fserv': return metrics.isFueraServicio;
            case 'pending': return !metrics.isRelevada;
            case 'diff': return metrics.hasDiff;
            case 'repeat': return metrics.reinc.isReincidente;
            case 'ok': return metrics.isActiveForDiff && !metrics.hasDiff;
            case 'obs': return metrics.hasObs;
            default: return true;
        }
    }

    function getVisibleRowIndices() {
        const indices = [];
        for (let i = 0; i < state.rows.length; i++) {
            const m = computeRowMetrics(state.rows[i]);
            if (rowMatchesActiveFilter(state.rows[i], m)) {
                indices.push({ idx: i, row: state.rows[i], m });
            }
        }

        if (state.ordenActivo === 'slot') {
            indices.sort((a, b) => a.row.slot.localeCompare(b.row.slot, undefined, { numeric: true }));
        } else if (state.ordenActivo === 'diff_desc') {
            indices.sort((a, b) => Math.abs(b.m.diff) - Math.abs(a.m.diff) || (a.row.orden - b.row.orden));
        } else if (state.ordenActivo === 'subtotal_desc') {
            indices.sort((a, b) => b.m.subtotal - a.m.subtotal || (a.row.orden - b.row.orden));
        } else if (state.ordenActivo === 'repeat_desc') {
            indices.sort((a, b) => b.m.reinc.totalOccurrences - a.m.reinc.totalOccurrences || Math.abs(b.m.diff) - Math.abs(a.m.diff));
        } else {
            indices.sort((a, b) => a.row.orden - b.row.orden);
        }
        return indices;
    }

    function buildStatePillHTML(idx, m) {
        if (m.isCountedCash) {
            return `<span data-cycle-slot-state="${idx}" title="Máquina con efectivo arqueado" class="slot-state-pill bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300">💵 OK</span>`;
        }
        if (m.isZeroConfirmed) {
            return `<span data-cycle-slot-state="${idx}" title="Billetero abierto en $0 confirmado (clic para cambiar a Fuera de Servicio)" class="slot-state-pill bg-teal-100 dark:bg-teal-950/80 text-teal-700 dark:text-teal-300">🟢 $0</span>`;
        }
        if (m.isFueraServicio) {
            return `<span data-cycle-slot-state="${idx}" title="Fuera de servicio / Sin stacker (clic para volver a Pendiente)" class="slot-state-pill bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">🔧 F/S</span>`;
        }
        return `<span data-cycle-slot-state="${idx}" title="Pendiente de relevar (clic para marcar $0 Real o Fuera de Servicio)" class="slot-state-pill bg-slate-100 dark:bg-slate-800/80 text-slate-400 dark:text-slate-500">⚪ Pend</span>`;
    }

    function buildReincidenciaBadgeHTML(m) {
        if (!m.reinc.isReincidente) return '';
        const detail = m.reinc.eventos.slice(0, 5)
            .map(ev => `${formatDateLat(ev.fecha)} (${formatSignedMoney(ev.diff)})`)
            .join(', ');
        const tip = `Máquina reincidente (${m.reinc.pastCount} desvío(s) previo(s) en sala): ${detail}`;
        return `<span title="${escapeHtml(tip)}" class="px-1.5 py-0.2 rounded-full text-[9.5px] font-extrabold bg-purple-100 dark:bg-purple-950/80 text-purple-700 dark:text-purple-300 border border-purple-300 dark:border-purple-800 cursor-help">🔁${m.reinc.totalOccurrences}x</span>`;
    }

    function renderMainTable() {
        const tbody = $('tbodyConteoSlots');
        if (!tbody) return;
        const locked = isSheetLocked();

        const visible = getVisibleRowIndices();
        if (visible.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="14" class="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                        No hay máquinas que coincidan con el filtro o búsqueda actual.
                    </td>
                </tr>`;
            return;
        }

        const htmlRows = visible.map((item, visPos) => {
            const { idx, row, m } = item;
            const rowClasses = [
                'transition-colors',
                m.isCountedCash ? 'row-counted' : '',
                m.isZeroConfirmed ? 'row-zero-ok' : '',
                m.isFueraServicio ? 'row-fserv' : '',
                m.hasDiff ? 'row-has-diff' : ''
            ].filter(Boolean).join(' ');

            const denomCells = DENOMS.map((d, colIdx) => {
                const val = Number(row.denoms[d]) || 0;
                const displayVal = formatCellInputAR(val, state.modoEntrada === 'billetes');
                const invalidCls = (state.modoEntrada === 'pesos' && val > 0 && val % d !== 0) ? 'invalid-multiple' : '';
                const nonZeroCls = val > 0 ? 'has-nonzero' : '';
                const titleTip = val > 0
                    ? (state.modoEntrada === 'billetes'
                        ? `${fmtInt.format(val)} billetes × $${fmtInt.format(d)} = ${formatMoney(val * d)}`
                        : `${formatMoney(val)} (${(val / d).toFixed(val % d === 0 ? 0 : 2)} billetes de $${fmtInt.format(d)})`)
                    : `Slot ${row.slot} · $${fmtInt.format(d)}`;
                return `<td class="p-0.5">
                    <input type="text" inputmode="${state.modoEntrada === 'billetes' ? 'numeric' : 'decimal'}" autocomplete="off"
                        data-row-idx="${idx}" data-col-type="denom" data-denom="${d}" data-nav-col="${colIdx}"
                        value="${escapeHtml(displayVal)}"
                        placeholder="0"
                        title="${escapeHtml(titleTip)}"
                        ${locked ? 'readonly tabindex="-1"' : ''}
                        class="slot-cell-input ${nonZeroCls} ${invalidCls}">
                </td>`;
            }).join('');

            const puntaVal = Number(row.punta) || 0;
            const puntaDisplay = formatCellInputAR(puntaVal, false);

            let diffBadgeClass = 'text-slate-400 dark:text-slate-500';
            let diffText = '$0';
            if (m.isActiveForDiff) {
                if (m.hasDiff) {
                    diffBadgeClass = m.diff < 0
                        ? 'text-rose-600 dark:text-rose-400 font-bold'
                        : 'text-amber-600 dark:text-amber-400 font-bold';
                    diffText = formatSignedMoney(m.diff);
                } else {
                    diffBadgeClass = 'text-emerald-600 dark:text-emerald-400 font-bold';
                    diffText = 'OK ($0)';
                }
            } else if (m.isFueraServicio) {
                diffText = 'F/Serv';
            }

            return `<tr data-tr-idx="${idx}" class="${rowClasses}">
                <td class="sticky-slot-col px-2 py-1 text-left whitespace-nowrap">
                    <div class="flex items-center justify-between gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-[10px] font-mono text-slate-400 dark:text-slate-500">${visPos + 1}.</span>
                            <span class="font-mono font-bold text-xs text-slate-800 dark:text-slate-100">${escapeHtml(row.slot)}</span>
                            <span data-reinc-slot="${idx}">${buildReincidenciaBadgeHTML(m)}</span>
                        </div>
                        <span data-state-pill-wrap="${idx}">${buildStatePillHTML(idx, m)}</span>
                    </div>
                </td>
                ${denomCells}
                <td data-subtotal-cell="${idx}" class="px-2 py-1 text-right font-mono text-xs font-bold ${m.subtotal > 0 ? 'text-slate-900 dark:text-white bg-slate-50/80 dark:bg-slate-800/40' : 'text-slate-400 dark:text-slate-600'}">
                    ${formatMoney(m.subtotal)}
                </td>
                <td class="p-0.5 bg-amber-50/40 dark:bg-amber-950/15">
                    <input type="text" inputmode="decimal" autocomplete="off"
                        data-row-idx="${idx}" data-col-type="punta" data-nav-col="${DENOMS.length}"
                        value="${escapeHtml(puntaDisplay)}"
                        placeholder="0"
                        title="Punta Preliminar Sistema · Slot ${escapeHtml(row.slot)}"
                        ${locked ? 'readonly tabindex="-1"' : ''}
                        class="slot-cell-input ${puntaVal > 0 ? 'has-nonzero' : ''}">
                </td>
                <td data-diff-cell="${idx}" class="px-2 py-1 text-right font-mono text-xs whitespace-nowrap ${diffBadgeClass}">
                    ${diffText}
                </td>
                <td class="p-0.5">
                    <input type="text" maxlength="220"
                        data-row-idx="${idx}" data-col-type="obs" data-nav-col="${DENOMS.length + 1}"
                        value="${escapeHtml(row.obs)}"
                        placeholder="Clic para etiquetas..."
                        ${locked ? 'readonly tabindex="-1"' : ''}
                        class="slot-obs-input ${m.hasObs ? 'font-semibold text-amber-700 dark:text-amber-300' : ''}">
                </td>
            </tr>`;
        });

        tbody.innerHTML = htmlRows.join('');
    }

    function updateSingleRowDOM(idx) {
        const row = state.rows[idx];
        if (!row) return;
        const m = computeRowMetrics(row);
        const tr = document.querySelector(`tr[data-tr-idx="${idx}"]`);
        if (!tr) return;

        tr.classList.toggle('row-counted', m.isCountedCash);
        tr.classList.toggle('row-zero-ok', m.isZeroConfirmed);
        tr.classList.toggle('row-fserv', m.isFueraServicio);
        tr.classList.toggle('row-has-diff', m.hasDiff);

        const pillWrap = tr.querySelector(`[data-state-pill-wrap="${idx}"]`);
        if (pillWrap) pillWrap.innerHTML = buildStatePillHTML(idx, m);

        const reincWrap = tr.querySelector(`[data-reinc-slot="${idx}"]`);
        if (reincWrap) reincWrap.innerHTML = buildReincidenciaBadgeHTML(m);

        const subCell = tr.querySelector(`[data-subtotal-cell="${idx}"]`);
        if (subCell) {
            subCell.textContent = formatMoney(m.subtotal);
            subCell.className = `px-2 py-1 text-right font-mono text-xs font-bold ${m.subtotal > 0 ? 'text-slate-900 dark:text-white bg-slate-50/80 dark:bg-slate-800/40' : 'text-slate-400 dark:text-slate-600'}`;
        }

        const diffCell = tr.querySelector(`[data-diff-cell="${idx}"]`);
        if (diffCell) {
            let diffBadgeClass = 'text-slate-400 dark:text-slate-500';
            let diffText = '$0';
            if (m.isActiveForDiff) {
                if (m.hasDiff) {
                    diffBadgeClass = m.diff < 0
                        ? 'text-rose-600 dark:text-rose-400 font-bold'
                        : 'text-amber-600 dark:text-amber-400 font-bold';
                    diffText = formatSignedMoney(m.diff);
                } else {
                    diffBadgeClass = 'text-emerald-600 dark:text-emerald-400 font-bold';
                    diffText = 'OK ($0)';
                }
            } else if (m.isFueraServicio) {
                diffText = 'F/Serv';
            }
            diffCell.className = `px-2 py-1 text-right font-mono text-xs whitespace-nowrap ${diffBadgeClass}`;
            diffCell.textContent = diffText;
        }
    }

    // =========================================================================
    // ITEM 9: CRONÓMETRO OPERATIVO EN VIVO, RITMO (MÁQ/MIN) Y HORA ESTIMADA FIN
    // =========================================================================
    function parseMinutesHHMM(hhmm) {
        if (!hhmm || !/^\d{1,2}:\d{2}$/.test(hhmm.trim())) return null;
        const [h, m] = hhmm.trim().split(':').map(Number);
        return h * 60 + m;
    }

    function minutesToHHMM(totalMin) {
        const norm = ((Math.round(totalMin) % 1440) + 1440) % 1440;
        return `${String(Math.floor(norm / 60)).padStart(2, '0')}:${String(norm % 60).padStart(2, '0')}`;
    }

    function updateLivePaceMetrics(summaryOpt) {
        const s = summaryOpt || computeGlobalSummary();
        const elapsedEl = $('paceElapsedLabel');
        const rateBadge = $('paceRateBadge');
        const etaEl = $('paceEtaLabel');

        const startMin = parseMinutesHHMM(state.horaInicio);
        if (startMin === null) {
            if (elapsedEl) elapsedEl.textContent = 'Duración: define Hora Inicio';
            if (rateBadge) rateBadge.textContent = '-- máq/min';
            if (etaEl) etaEl.textContent = 'Fin estimado: --:-- Hs.';
            return;
        }

        const endMinExplicit = parseMinutesHHMM(state.horaFin);
        const nowMin = parseMinutesHHMM(nowHHMM());
        const refEnd = endMinExplicit !== null ? endMinExplicit : nowMin;
        let elapsed = refEnd - startMin;
        if (elapsed < 0) elapsed += 1440; // cruce de medianoche

        const hrs = Math.floor(elapsed / 60);
        const mins = elapsed % 60;
        const durStr = hrs > 0 ? `${hrs}h ${String(mins).padStart(2, '0')}m` : `${mins} min`;

        if (elapsedEl) {
            elapsedEl.textContent = endMinExplicit !== null
                ? `Duración final: ${durStr} (${state.horaInicio} a ${state.horaFin})`
                : `En curso: ${durStr} (desde ${state.horaInicio})`;
        }

        if (elapsed >= 1 && s.maquinasContadas > 0) {
            const rate = s.maquinasContadas / elapsed;
            if (rateBadge) rateBadge.textContent = `${rate.toFixed(1)} máq/min`;
            if (s.maquinasPendientes === 0 || endMinExplicit !== null) {
                if (etaEl) etaEl.textContent = `✅ Recorrido completado (${s.maquinasContadas}/${s.totalMaquinas})`;
            } else {
                const minsLeft = Math.ceil(s.maquinasPendientes / Math.max(0.05, rate));
                const etaClock = minutesToHHMM((nowMin || 0) + minsLeft);
                if (etaEl) etaEl.textContent = `Fin estimado: ~${etaClock} Hs. (faltan ~${minsLeft} min para ${s.maquinasPendientes} máq.)`;
            }
        } else {
            if (rateBadge) rateBadge.textContent = s.maquinasContadas > 0 ? `${s.maquinasContadas} máq.` : '-- máq/min';
            if (etaEl) etaEl.textContent = s.maquinasPendientes === 0 ? '✅ Recorrido completado' : `Pendientes: ${s.maquinasPendientes} máquinas`;
        }
    }

    // =========================================================================
    // ITEM 5: ARQUEO DE FAJOS + VALIDADOR DE CIERRE CIEGO (TESORERÍA)
    // =========================================================================
    function renderFajosAndCiegoTable(summary, preserveInputs = false) {
        const tbody = $('tbodyArqueoFajos');
        if (!tbody) return;
        const locked = isSheetLocked();

        if (!preserveInputs || !tbody.querySelector('[data-ciego-denom]')) {
            const rowsHtml = DENOMS.map(d => {
                const bills = Math.round(summary.colBillCounts[d] || 0);
                const money = summary.colMoneyTotals[d] || 0;
                const fajos = Math.floor(bills / 100);
                const pico = bills % 100;
                const ciegoVal = state.arqueoCiego[d];
                const ciegoDisp = (ciegoVal !== null && ciegoVal !== undefined && ciegoVal !== '') ? fmtInt.format(Number(ciegoVal)) : '';

                return `<tr class="border-b border-slate-100 dark:border-slate-800/80">
                    <td class="py-1.5 px-2.5 font-mono font-bold text-xs text-slate-800 dark:text-slate-200">$${fmtInt.format(d)}</td>
                    <td data-fajo-bills="${d}" class="py-1.5 px-2 text-right font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-400">${fmtInt.format(bills)}</td>
                    <td data-fajo-pack="${d}" class="py-1.5 px-2 text-right font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        ${fajos > 0 ? `<strong class="text-emerald-600 dark:text-emerald-400">${fajos}f</strong> + ${pico}u` : `${pico} u.`}
                    </td>
                    <td class="py-1 px-2 text-right no-print">
                        <input type="text" inputmode="numeric" autocomplete="off"
                            data-ciego-denom="${d}"
                            value="${escapeHtml(ciegoDisp)}"
                            placeholder="—"
                            ${locked ? 'readonly tabindex="-1"' : ''}
                            class="ciego-input">
                    </td>
                    <td data-ciego-diff="${d}" class="py-1.5 px-2 text-right font-mono text-xs whitespace-nowrap no-print">—</td>
                    <td data-fajo-money="${d}" class="py-1.5 px-2.5 text-right font-mono text-xs font-bold text-slate-900 dark:text-white">${formatMoney(money)}</td>
                </tr>`;
            }).join('');

            tbody.innerHTML = rowsHtml;
        }

        // Actualizar valores y diferencias sin destruir el foco del input activo
        let anyCiegoLoaded = false;
        let totalMoneyDiffCiego = 0;
        let denomsWithDiffCiego = 0;

        DENOMS.forEach(d => {
            const bills = Math.round(summary.colBillCounts[d] || 0);
            const money = summary.colMoneyTotals[d] || 0;
            const fajos = Math.floor(bills / 100);
            const pico = bills % 100;

            const elBills = tbody.querySelector(`[data-fajo-bills="${d}"]`);
            const elPack = tbody.querySelector(`[data-fajo-pack="${d}"]`);
            const elMoney = tbody.querySelector(`[data-fajo-money="${d}"]`);
            const elDiff = tbody.querySelector(`[data-ciego-diff="${d}"]`);

            if (elBills) elBills.textContent = fmtInt.format(bills);
            if (elPack) elPack.innerHTML = fajos > 0 ? `<strong class="text-emerald-600 dark:text-emerald-400">${fajos}f</strong> + ${pico}u` : `${pico} u.`;
            if (elMoney) elMoney.textContent = formatMoney(money);

            const rawCiego = state.arqueoCiego[d];
            if (rawCiego === null || rawCiego === undefined || rawCiego === '') {
                if (elDiff) {
                    elDiff.textContent = '—';
                    elDiff.className = 'py-1.5 px-2 text-right font-mono text-xs text-slate-400 no-print';
                }
            } else {
                anyCiegoLoaded = true;
                const ciegoNum = Math.round(Number(rawCiego) || 0);
                const diffBills = ciegoNum - bills;
                const diffPesos = diffBills * d;
                totalMoneyDiffCiego += diffPesos;
                if (diffBills === 0) {
                    if (elDiff) {
                        elDiff.textContent = '✅ OK';
                        elDiff.className = 'py-1.5 px-2 text-right font-mono text-xs font-bold text-emerald-600 dark:text-emerald-400 no-print';
                    }
                } else {
                    denomsWithDiffCiego++;
                    const sign = diffBills > 0 ? '+' : '';
                    if (elDiff) {
                        elDiff.textContent = `${sign}${fmtInt.format(diffBills)} u. (${formatSignedMoney(diffPesos)})`;
                        elDiff.className = 'py-1.5 px-2 text-right font-mono text-[11px] font-bold text-rose-600 dark:text-rose-400 whitespace-nowrap no-print';
                    }
                }
            }
        });

        const badge = $('ciegoStatusBadge');
        if (badge) {
            if (!anyCiegoLoaded) {
                badge.textContent = 'Sin carga ciega';
                badge.className = 'text-[11px] font-bold px-2.5 py-1 rounded-full bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300';
            } else if (denomsWithDiffCiego === 0) {
                badge.textContent = '✅ Cuadre Ciego Exacto ($0)';
                badge.className = 'text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800';
            } else {
                badge.textContent = `⚠️ Dif. Mesa: ${formatSignedMoney(totalMoneyDiffCiego)} (${denomsWithDiffCiego} denom.)`;
                badge.className = 'text-[11px] font-bold px-2.5 py-1 rounded-full bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800';
            }
        }
    }

    function recalculateAllMetrics(forceFullFajosRender = false) {
        const s = computeGlobalSummary();

        if ($('kpiTotalContado')) $('kpiTotalContado').textContent = formatMoney(s.totalContado);
        if ($('kpiTotalBilletesSub')) $('kpiTotalBilletesSub').textContent = `${fmtInt.format(s.totalBilletes)} billetes físicos arqueados`;
        if ($('kpiTotalPunta')) $('kpiTotalPunta').textContent = formatMoney(s.totalPunta);
        if ($('kpiConPuntaSub')) $('kpiConPuntaSub').textContent = `${s.maquinasConPunta} de ${s.totalMaquinas} slots con punta cargada`;

        const kpiDif = $('kpiDiferenciaNeta');
        const kpiDifCard = $('kpiCardDiferencia');
        const kpiDifSub = $('kpiDiferenciaSub');
        if (kpiDif) {
            kpiDif.textContent = formatSignedMoney(s.totalDiferencia);
            kpiDif.className = 'text-xl sm:text-2xl font-extrabold font-mono tracking-tight ' + (
                s.maquinasConDiferencia === 0 && (s.maquinasContadas > 0 || s.maquinasConPunta > 0)
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : (s.totalDiferencia < 0 ? 'text-rose-600 dark:text-rose-400' : (s.totalDiferencia > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-800 dark:text-slate-100'))
            );
        }
        if (kpiDifCard) {
            kpiDifCard.classList.remove('border-emerald-300', 'dark:border-emerald-800', 'border-rose-300', 'dark:border-rose-800', 'border-slate-200', 'dark:border-slate-800');
            if (s.maquinasConDiferencia > 0) kpiDifCard.classList.add('border-rose-300', 'dark:border-rose-800');
            else if (s.maquinasContadas > 0) kpiDifCard.classList.add('border-emerald-300', 'dark:border-emerald-800');
            else kpiDifCard.classList.add('border-slate-200', 'dark:border-slate-800');
        }
        if (kpiDifSub) {
            kpiDifSub.textContent = s.maquinasConDiferencia > 0
                ? `⚠️ ${s.maquinasConDiferencia} máquina(s) con desvío vs Punta`
                : (s.maquinasContadas > 0 ? '✅ Sin desvíos sobre máquinas conciliadas' : 'Esperando carga de conteo o punta');
        }

        if ($('kpiProgresoContadas')) $('kpiProgresoContadas').textContent = `${s.maquinasContadas} / ${s.totalMaquinas}`;
        const pct = s.totalMaquinas > 0 ? Math.round((s.maquinasContadas / s.totalMaquinas) * 100) : 0;
        if ($('kpiProgresoBar')) $('kpiProgresoBar').style.width = `${pct}%`;
        if ($('kpiProgresoSub')) {
            $('kpiProgresoSub').textContent = `${pct}% (${s.maquinasConEfectivo} efvo · ${s.maquinasCeroConfirmado} en $0 · ${s.maquinasFueraServicio} F/S · ${s.maquinasPendientes} pend.)`;
        }

        // Filtros y contadores
        if ($('badgeFilterAll')) $('badgeFilterAll').textContent = String(s.totalMaquinas);
        if ($('badgeFilterCounted')) $('badgeFilterCounted').textContent = String(s.maquinasConEfectivo);
        if ($('badgeFilterZeroOk')) $('badgeFilterZeroOk').textContent = String(s.maquinasCeroConfirmado);
        if ($('badgeFilterFserv')) $('badgeFilterFserv').textContent = String(s.maquinasFueraServicio);
        if ($('badgeFilterPending')) $('badgeFilterPending').textContent = String(s.maquinasPendientes);
        if ($('badgeFilterDiff')) $('badgeFilterDiff').textContent = String(s.maquinasConDiferencia);
        if ($('badgeFilterRepeat')) $('badgeFilterRepeat').textContent = String(s.maquinasReincidentes);
        if ($('badgeFilterOk')) $('badgeFilterOk').textContent = String(s.maquinasCuadradas);
        if ($('badgeFilterObs')) $('badgeFilterObs').textContent = String(s.maquinasConObs);

        if ($('btnAbrirPadronSlots')) $('btnAbrirPadronSlots').textContent = `⚙️ Padrón Slots (${s.totalMaquinas})`;
        if ($('btnToggleExpandHeight') && !state.expandedHeight) {
            $('btnToggleExpandHeight').textContent = `↕️ Desplegar ${s.totalMaquinas} Filas`;
        }

        // Totales sticky en encabezado
        if ($('sumColCountLabel')) $('sumColCountLabel').textContent = `TOTAL (${s.maquinasContadas}/${s.totalMaquinas})`;
        DENOMS.forEach(d => {
            const el = $(`sumDenom_${d}`);
            if (!el) return;
            if (state.modoEntrada === 'billetes') {
                el.textContent = fmtInt.format(s.colBillCounts[d]);
                el.title = `${fmtInt.format(s.colBillCounts[d])} billetes = ${formatMoney(s.colMoneyTotals[d])}`;
            } else {
                el.textContent = formatMoney(s.colMoneyTotals[d]);
                el.title = `${fmtInt.format(s.colBillCounts[d])} billetes aprox.`;
            }
        });
        if ($('sumSubtotalCol')) $('sumSubtotalCol').textContent = formatMoney(s.totalContado);
        if ($('sumPuntaCol')) $('sumPuntaCol').textContent = formatMoney(s.totalPunta);
        if ($('sumDiffCol')) {
            $('sumDiffCol').textContent = formatSignedMoney(s.totalDiferencia);
            $('sumDiffCol').className = 'text-right ' + (Math.abs(s.totalDiferencia) < 0.01 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-600 dark:text-rose-400');
        }

        // Resumen de reincidencias
        const reincBadge = $('reincidenciasSummaryBadge');
        if (reincBadge) {
            if (jornadasAnalizadasReincidencia === 0) {
                reincBadge.textContent = '🔁 Historial sala: sin conteos previos comparables aún';
                reincBadge.className = 'text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400';
            } else if (s.maquinasReincidentes > 0) {
                reincBadge.textContent = `🔁 Alerta: ${s.maquinasReincidentes} máquina(s) reincidente(s) en últimos ${jornadasAnalizadasReincidencia} conteos`;
                reincBadge.className = 'text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-purple-100 dark:bg-purple-950/70 text-purple-700 dark:text-purple-300 border border-purple-300 dark:border-purple-800';
            } else {
                reincBadge.textContent = `✅ 0 máquinas reincidentes (comparado contra últimos ${jornadasAnalizadasReincidencia} conteos)`;
                reincBadge.className = 'text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300';
            }
        }

        updateLivePaceMetrics(s);
        renderFajosAndCiegoTable(s, !forceFullFajosRender);
        renderCompactDetallesBlock();
    }

    function renderCompactDetallesBlock() {
        const tbody = $('tbodyDetallesCompacto');
        const metaHora = $('detallesHoraLabel');
        if (metaHora) {
            const rango = (state.horaInicio || state.horaFin)
                ? `${state.horaInicio || '--:--'} a ${state.horaFin || '--:--'} Hs.`
                : 'Sin horario registrado';
            metaHora.textContent = `${state.fechaConteo} · ${rango}`;
        }
        if (!tbody) return;

        const items = [];
        for (let i = 0; i < state.rows.length; i++) {
            const row = state.rows[i];
            const m = computeRowMetrics(row);
            if (state.detalleFiltroSoloDif) {
                if (m.hasDiff || m.hasObs || m.isFueraServicio) items.push({ row, m });
            } else if (m.isRelevada || m.punta > 0 || m.hasObs) {
                items.push({ row, m });
            }
        }

        if (items.length === 0) {
            tbody.innerHTML = `<tr><td colspan="4" class="py-6 text-center text-xs text-slate-400">No hay máquinas ${state.detalleFiltroSoloDif ? 'con diferencias u observaciones' : 'relevadas todavía'} para mostrar.</td></tr>`;
            return;
        }

        tbody.innerHTML = items.map(({ row, m }) => {
            const difClass = m.hasDiff
                ? (m.diff < 0 ? 'text-rose-600 dark:text-rose-400 font-bold' : 'text-amber-600 dark:text-amber-400 font-bold')
                : 'text-emerald-600 dark:text-emerald-400 font-semibold';
            const estPrefix = m.isFueraServicio ? '[F/Serv] ' : (m.isZeroConfirmed ? '[$0 Real] ' : '');
            return `<tr class="border-b border-slate-100 dark:border-slate-800/70 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <td class="py-1.5 px-2.5 font-mono text-xs font-bold text-slate-800 dark:text-slate-200">${escapeHtml(row.slot)}</td>
                <td class="py-1.5 px-2.5 text-right font-mono text-xs text-slate-800 dark:text-slate-200">${formatMoney(m.subtotal)}</td>
                <td class="py-1.5 px-2.5 text-right font-mono text-xs ${difClass}">${m.isFueraServicio ? 'F/Serv' : (m.hasDiff ? formatSignedMoney(m.diff) : '$0')}</td>
                <td class="py-1.5 px-2.5 text-xs text-slate-500 dark:text-slate-400 truncate max-w-[180px]" title="${escapeHtml(estPrefix + (row.obs || ''))}">${escapeHtml(estPrefix + (row.obs || '—'))}</td>
            </tr>`;
        }).join('');
    }

    function syncToolbarStateUI() {
        const locked = isSheetLocked();
        if ($('inputFechaConteo')) {
            $('inputFechaConteo').value = state.fechaConteo;
            $('inputFechaConteo').disabled = state.actaCerrada;
        }
        if ($('selectSalaConteo')) {
            $('selectSalaConteo').value = state.sala;
            $('selectSalaConteo').disabled = state.actaCerrada;
        }
        if ($('selectTurnoConteo')) {
            $('selectTurnoConteo').value = state.turno;
            $('selectTurnoConteo').disabled = state.actaCerrada;
        }
        if ($('inputHoraInicio')) $('inputHoraInicio').value = state.horaInicio;
        if ($('inputHoraFin')) $('inputHoraFin').value = state.horaFin;
        if ($('inputResponsables')) $('inputResponsables').value = state.responsables;
        if ($('inputNotasGenerales')) $('inputNotasGenerales').value = state.notasGenerales;
        if ($('inputUmbralAlerta')) $('inputUmbralAlerta').value = fmtARS.format(Number(state.umbralAlerta) || 0);
        if ($('checkCompartirEquipo')) $('checkCompartirEquipo').checked = Boolean(state.esCompartido);
        if ($('selectOrdenSlots')) $('selectOrdenSlots').value = state.ordenActivo;
        if ($('inputBuscarSlot')) $('inputBuscarSlot').value = state.busqueda;

        // Estado Acta Firmada (Item 8)
        const signedBadge = $('actaSignedBadge');
        const signedBanner = $('actaFirmadaBanner');
        const signedBannerTxt = $('actaFirmadaBannerText');
        const btnFirma = $('btnCerrarFirmarActa');
        if (signedBadge) signedBadge.classList.toggle('hidden', !state.actaCerrada);
        if (signedBanner) signedBanner.classList.toggle('hidden', !state.actaCerrada);
        if (signedBannerTxt && state.actaCerrada) {
            const fechaCierre = state.cerradaAt ? new Date(state.cerradaAt).toLocaleString('es-AR') : 'Recién';
            signedBannerTxt.textContent = `🔐 Acta cerrada y firmada por ${state.cerradaPor || getCurrentOperatorEmail()} (${fechaCierre})${state.reabiertaVeces > 0 ? ` · Reabierta ${state.reabiertaVeces} vez/veces` : ''}`;
        }
        if (btnFirma) {
            if (state.actaCerrada) {
                btnFirma.innerHTML = '<span>🔓 Reabrir Acta</span>';
                btnFirma.className = 'px-3.5 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white shadow-sm transition inline-flex items-center gap-1.5 cursor-pointer';
            } else {
                btnFirma.innerHTML = '<span>🔐 Cerrar Acta</span>';
                btnFirma.className = 'px-3.5 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-500 text-white shadow-sm transition inline-flex items-center gap-1.5 cursor-pointer';
            }
        }

        const btnModo = $('btnToggleModoLectura');
        const sheetWrap = $('slotsSheetWrapper');
        if (btnModo) {
            if (state.actaCerrada) {
                btnModo.innerHTML = '🔐 ACTA FIRMADA (LECTURA)';
                btnModo.className = 'px-3.5 py-2 rounded-xl text-xs font-extrabold tracking-wide bg-amber-500/25 text-amber-900 dark:text-amber-200 border border-amber-500/60 opacity-90 cursor-not-allowed';
            } else if (state.modoLectura) {
                btnModo.innerHTML = '🔒 MODO: LECTURA';
                btnModo.className = 'px-3.5 py-2 rounded-xl text-xs font-extrabold tracking-wide bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/50 hover:bg-amber-500/30 transition cursor-pointer';
            } else {
                btnModo.innerHTML = '✏️ MODO: CARGA DE DATOS';
                btnModo.className = 'px-3.5 py-2 rounded-xl text-xs font-extrabold tracking-wide bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/25 transition cursor-pointer';
            }
        }
        if (sheetWrap) {
            sheetWrap.classList.toggle('modo-lectura-activo', locked);
            sheetWrap.classList.toggle('sheet-expanded', state.expandedHeight);
        }
        if (locked) {
            $('quickObsChipsBar')?.classList.add('hidden');
        }

        const btnBilletes = $('btnEntradaBilletes');
        const btnPesos = $('btnEntradaPesos');
        if (btnBilletes && btnPesos) {
            const activeCls = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white shadow-sm cursor-pointer';
            const idleCls = 'px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer';
            btnBilletes.className = state.modoEntrada === 'billetes' ? activeCls : idleCls;
            btnPesos.className = state.modoEntrada === 'pesos' ? activeCls : idleCls;
        }
        if ($('modoEntradaSubhint')) {
            $('modoEntradaSubhint').textContent = state.modoEntrada === 'billetes'
                ? 'Ingresando CANTIDAD de billetes · Punta admite miles (20.000) y centavos (145,50)'
                : 'Ingresando MONTO en pesos · Admite miles con punto (20.000) y centavos con coma (145,50)';
        }

        document.querySelectorAll('[data-slot-filter]').forEach(btn => {
            const f = btn.getAttribute('data-slot-filter');
            const isAct = f === state.filtroActivo;
            btn.classList.toggle('bg-indigo-600', isAct);
            btn.classList.toggle('text-white', isAct);
            btn.classList.toggle('border-indigo-600', isAct);
            btn.classList.toggle('bg-white', !isAct);
            btn.classList.toggle('dark:bg-slate-900', !isAct);
            btn.classList.toggle('text-slate-700', !isAct);
            btn.classList.toggle('dark:text-slate-300', !isAct);
        });

        updateCloudBadgeUI();
        updateUndoButtonUI();
        updateAuditBadgeUI();
    }

    function updateCloudBadgeUI(customText) {
        const badge = $('cloudSyncStatusBadge');
        if (!badge) return;
        if (customText) {
            badge.textContent = customText;
            return;
        }
        if (state.cloudId) {
            badge.textContent = state.dirtyCloud ? '☁️ Cambios sin subir' : '☁️ Sincronizado en Supabase';
            badge.className = 'text-[11px] font-semibold px-2.5 py-1 rounded-full border ' + (
                state.dirtyCloud
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                    : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
            );
        } else {
            badge.textContent = '💾 Borrador Local';
            badge.className = 'text-[11px] font-semibold px-2.5 py-1 rounded-full border bg-slate-800 text-slate-300 border-slate-700';
        }
    }

    // =========================================================================
    // ITEM 4: ALTERNAR ESTADO DE MÁQUINA ($0 REAL / FUERA DE SERVICIO)
    // =========================================================================
    function cycleRowMachineState(idx) {
        if (isSheetLocked()) {
            showToast('Desbloquea la planilla para cambiar el estado de la máquina.', 'warn');
            return;
        }
        const row = state.rows[idx];
        if (!row) return;
        const m = computeRowMetrics(row);
        if (m.isCountedCash) {
            showToast(`Slot ${row.slot} ya tiene ${formatMoney(m.subtotal)} cargados (estado Contada).`);
            return;
        }

        const prevEstado = row.estado || 'normal';
        const nextEstado = prevEstado === 'normal'
            ? 'cero_confirmado'
            : (prevEstado === 'cero_confirmado' ? 'fuera_servicio' : 'normal');

        row.estado = nextEstado;
        if (state.reabiertaVeces > 0) {
            appendAuditLog('ESTADO_MAQUINA', `Slot ${row.slot}: ${prevEstado} → ${nextEstado}`);
        }
        updateSingleRowDOM(idx);
        recalculateAllMetrics();
        scheduleDraftSave();
    }

    function confirmarCerosRestantesEnBloque() {
        if (isSheetLocked()) {
            showToast('Desactiva el MODO LECTURA primero.', 'warn');
            return;
        }
        const pendientes = state.rows.filter(r => !computeRowMetrics(r).isRelevada);
        if (pendientes.length === 0) {
            showToast('Todas las máquinas ya están relevadas (100%).', 'success');
            return;
        }
        if (!confirm(`¿Confirmar las ${pendientes.length} máquinas pendientes como abiertas y verificadas en $0 Real?`)) {
            return;
        }
        pushUndoSnapshot(`Confirmar ${pendientes.length} máquinas en $0 Real`);
        pendientes.forEach(r => { r.estado = 'cero_confirmado'; });
        if (state.reabiertaVeces > 0) {
            appendAuditLog('CONFIRMAR_CEROS', `Se confirmaron ${pendientes.length} máquinas restantes en $0 Real`);
        }
        renderMainTable();
        recalculateAllMetrics();
        scheduleDraftSave();
        showToast(`🟢 ${pendientes.length} máquinas confirmadas en $0 Real.`, 'success');
    }

    // =========================================================================
    // PERSISTENCIA LOCAL Y NUBE SUPABASE + ITEM 2 (DETECTOR DE REINCIDENCIAS)
    // =========================================================================
    function serializeCurrentState() {
        return {
            cloudId: state.cloudId,
            fechaConteo: state.fechaConteo,
            horaInicio: state.horaInicio,
            horaFin: state.horaFin,
            sala: state.sala,
            turno: state.turno,
            responsables: state.responsables,
            notasGenerales: state.notasGenerales,
            modoEntrada: state.modoEntrada,
            modoLectura: state.modoLectura,
            actaCerrada: state.actaCerrada,
            cerradaAt: state.cerradaAt,
            cerradaPor: state.cerradaPor,
            reabiertaVeces: state.reabiertaVeces,
            historialCambios: state.historialCambios,
            esCompartido: state.esCompartido,
            umbralAlerta: state.umbralAlerta,
            arqueoCiego: state.arqueoCiego,
            rows: state.rows,
            savedAt: new Date().toISOString()
        };
    }

    function scheduleDraftSave() {
        state.dirtyCloud = true;
        updateCloudBadgeUI();
        clearTimeout(draftSaveTimer);
        draftSaveTimer = setTimeout(() => {
            try {
                localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(serializeCurrentState()));
            } catch (e) {}
        }, 220);

        if (state.cloudId && !state.actaCerrada) {
            clearTimeout(cloudAutoSyncTimer);
            cloudAutoSyncTimer = setTimeout(() => {
                if (state.dirtyCloud && !state.isSavingCloud && !state.actaCerrada) {
                    saveToSupabaseCloud(true);
                }
            }, 4000);
        }
    }

    function restoreDraftFromLocal() {
        try {
            const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
            if (!raw) return false;
            const parsed = JSON.parse(raw);
            if (!parsed || !Array.isArray(parsed.rows) || parsed.rows.length === 0) return false;
            applyLoadedRecord(parsed, false);
            state.dirtyCloud = false;
            updateCloudBadgeUI();
            return true;
        } catch (e) {
            return false;
        }
    }

    function applyLoadedRecord(rec, fromCloud = false) {
        state.cloudId = rec.id || rec.cloudId || null;
        state.fechaConteo = rec.fecha_conteo || rec.fechaConteo || todayISO();
        state.horaInicio = rec.hora_inicio ?? rec.horaInicio ?? '';
        state.horaFin = rec.hora_fin ?? rec.horaFin ?? '';
        state.sala = rec.sala || 'Casino Boulevard';
        state.turno = rec.turno || 'Recaudación Diaria';
        state.responsables = rec.responsables || '';
        state.notasGenerales = rec.notas_generales ?? rec.notasGenerales ?? '';
        state.modoEntrada = (rec.modo_entrada || rec.modoEntrada) === 'pesos' ? 'pesos' : 'billetes';
        state.actaCerrada = Boolean(rec.acta_cerrada ?? rec.actaCerrada ?? false);
        state.cerradaAt = rec.cerrada_at ?? rec.cerradaAt ?? null;
        state.cerradaPor = rec.cerrada_por ?? rec.cerradaPor ?? '';
        state.reabiertaVeces = Number(rec.reabierta_veces ?? rec.reabiertaVeces) || 0;
        state.historialCambios = Array.isArray(rec.historial_cambios)
            ? rec.historial_cambios
            : (Array.isArray(rec.historialCambios) ? rec.historialCambios : []);
        state.modoLectura = state.actaCerrada ? true : Boolean(rec.modo_lectura ?? rec.modoLectura ?? false);
        state.esCompartido = rec.es_compartido !== undefined ? Boolean(rec.es_compartido) : Boolean(rec.esCompartido ?? true);
        if (rec.umbralAlerta !== undefined) state.umbralAlerta = Number(rec.umbralAlerta) || 1;

        const ciegoFromCloud = rec.totales_denominacion && rec.totales_denominacion.arqueo_ciego;
        const ciegoSource = ciegoFromCloud || rec.arqueoCiego || {};
        state.arqueoCiego = createEmptyCiegoMap();
        DENOMS.forEach(d => {
            const v = ciegoSource[d];
            state.arqueoCiego[d] = (v !== null && v !== undefined && v !== '') ? Number(v) : null;
        });

        const incomingRows = Array.isArray(rec.detalle_maquinas) ? rec.detalle_maquinas : (Array.isArray(rec.rows) ? rec.rows : []);
        if (incomingRows.length > 0) {
            state.rows = incomingRows.map((r, idx) => {
                const denomsObj = {};
                DENOMS.forEach(d => { denomsObj[d] = Number(r.denoms && r.denoms[d]) || 0; });
                return {
                    slot: String(r.slot || '').trim() || `SLOT-${idx + 1}`,
                    orden: typeof r.orden === 'number' ? r.orden : idx,
                    estado: ['normal', 'cero_confirmado', 'fuera_servicio'].includes(r.estado) ? r.estado : 'normal',
                    denoms: denomsObj,
                    punta: Number(r.punta) || 0,
                    obs: String(r.obs || '')
                };
            });
        }

        state.undoStack = [];
        state.dirtyCloud = !fromCloud && Boolean(state.cloudId);
        syncToolbarStateUI();
        renderMainTable();
        recalculateAllMetrics(true);
        fetchReincidenciasSala();
    }

    async function getSupabaseAuthenticatedClient() {
        if (!window.CCTVBitacora || typeof window.CCTVBitacora.ensureSupabaseReady !== 'function') return null;
        const client = await window.CCTVBitacora.ensureSupabaseReady();
        const session = window.CCTVBitacora.getSession && window.CCTVBitacora.getSession();
        if (!client || !session || !session.user) return null;
        return client;
    }

    // Item 2: Consultar últimos 15 conteos de la sala para detectar máquinas con fallas/desvíos repetidos
    async function fetchReincidenciasSala() {
        const client = await getSupabaseAuthenticatedClient();
        if (!client) return;

        try {
            let q = client
                .from(SUPABASE_SLOTS_TABLE)
                .select('id, fecha_conteo, modo_entrada, detalle_maquinas')
                .eq('sala', state.sala)
                .order('fecha_conteo', { ascending: false })
                .limit(16);

            const { data, error } = await q;
            if (error || !Array.isArray(data)) return;

            const otrosConteos = data.filter(row => row.id !== state.cloudId).slice(0, 15);
            jornadasAnalizadasReincidencia = otrosConteos.length;
            const nuevoMapa = {};
            const umbral = Math.max(0.01, Number(state.umbralAlerta) || 1);

            otrosConteos.forEach(jornada => {
                const modoJ = jornada.modo_entrada === 'pesos' ? 'pesos' : 'billetes';
                const lista = Array.isArray(jornada.detalle_maquinas) ? jornada.detalle_maquinas : [];
                lista.forEach(item => {
                    if (!item || !item.slot) return;
                    let sub = 0;
                    let hasCash = false;
                    DENOMS.forEach(d => {
                        const v = Number(item.denoms && item.denoms[d]) || 0;
                        if (v > 0) hasCash = true;
                        sub += modoJ === 'billetes' ? (v * d) : v;
                    });
                    const punta = Number(item.punta) || 0;
                    const active = hasCash || item.estado === 'cero_confirmado' || punta > 0;
                    const diff = active ? (sub - punta) : 0;
                    if (active && Math.abs(diff) >= umbral) {
                        const key = normalizeSearchText(item.slot);
                        if (!nuevoMapa[key]) nuevoMapa[key] = { count: 0, eventos: [] };
                        nuevoMapa[key].count++;
                        nuevoMapa[key].eventos.push({
                            fecha: jornada.fecha_conteo,
                            diff,
                            obs: item.obs || ''
                        });
                    }
                });
            });

            reincidenciasPorSlot = nuevoMapa;
            renderMainTable();
            recalculateAllMetrics();
        } catch (e) {}
    }

    async function saveToSupabaseCloud(silentAuto = false, forceTransitionPayload = null) {
        if (state.isSavingCloud) return false;
        const client = await getSupabaseAuthenticatedClient();
        if (!client) {
            if (!silentAuto) showToast('Debes tener sesión activa para guardar en Supabase.', 'error');
            return false;
        }

        state.isSavingCloud = true;
        updateCloudBadgeUI('☁️ Guardando...');

        const summary = computeGlobalSummary();
        const detalleCompacto = state.rows.map((r, i) => ({
            slot: r.slot,
            orden: typeof r.orden === 'number' ? r.orden : i,
            estado: r.estado || 'normal',
            denoms: r.denoms,
            punta: Number(r.punta) || 0,
            obs: (r.obs || '').trim()
        }));

        const payload = Object.assign({
            fecha_conteo: state.fechaConteo || todayISO(),
            hora_inicio: (state.horaInicio || '').slice(0, 20),
            hora_fin: (state.horaFin || '').slice(0, 20),
            sala: (state.sala || 'Casino Boulevard').slice(0, 120),
            turno: (state.turno || 'Recaudación Diaria').slice(0, 100),
            responsables: (state.responsables || '').slice(0, 400),
            modo_entrada: state.modoEntrada === 'pesos' ? 'pesos' : 'billetes',
            modo_lectura: Boolean(state.modoLectura || state.actaCerrada),
            acta_cerrada: Boolean(state.actaCerrada),
            historial_cambios: state.historialCambios.slice(0, 150),
            es_compartido: Boolean(state.esCompartido),
            total_maquinas: summary.totalMaquinas,
            maquinas_contadas: summary.maquinasContadas,
            maquinas_con_diferencia: summary.maquinasConDiferencia,
            total_contado: Number(summary.totalContado.toFixed(2)),
            total_punta: Number(summary.totalPunta.toFixed(2)),
            total_diferencia: Number(summary.totalDiferencia.toFixed(2)),
            notas_generales: (state.notasGenerales || '').slice(0, 4000),
            totales_denominacion: {
                montos: summary.colMoneyTotals,
                billetes: summary.colBillCounts,
                arqueo_ciego: state.arqueoCiego
            },
            detalle_maquinas: detalleCompacto
        }, forceTransitionPayload || {});

        try {
            let result;
            if (state.cloudId) {
                result = await client
                    .from(SUPABASE_SLOTS_TABLE)
                    .update(payload)
                    .eq('id', state.cloudId)
                    .select('id, updated_at, acta_cerrada, cerrada_at, cerrada_por, reabierta_veces')
                    .maybeSingle();

                if (!result.error && !result.data) {
                    result = await client
                        .from(SUPABASE_SLOTS_TABLE)
                        .insert(payload)
                        .select('id, updated_at, acta_cerrada, cerrada_at, cerrada_por, reabierta_veces')
                        .single();
                }
            } else {
                result = await client
                    .from(SUPABASE_SLOTS_TABLE)
                    .insert(payload)
                    .select('id, updated_at, acta_cerrada, cerrada_at, cerrada_por, reabierta_veces')
                    .single();
            }

            if (result.error) throw result.error;
            if (result.data) {
                state.cloudId = result.data.id || state.cloudId;
                state.actaCerrada = Boolean(result.data.acta_cerrada);
                state.cerradaAt = result.data.cerrada_at || state.cerradaAt;
                state.cerradaPor = result.data.cerrada_por || state.cerradaPor;
                state.reabiertaVeces = Number(result.data.reabierta_veces) || state.reabiertaVeces;
            }
            state.dirtyCloud = false;
            try {
                localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(serializeCurrentState()));
            } catch (e) {}
            syncToolbarStateUI();
            if (!silentAuto) {
                showToast('☁️ Conteo sincronizado en Supabase.', 'success');
            }
            return true;
        } catch (err) {
            updateCloudBadgeUI('⚠️ Error al sincronizar');
            if (!silentAuto) {
                showToast('Error en Supabase: ' + (err.message || 'Verifica conexión'), 'error');
            }
            return false;
        } finally {
            state.isSavingCloud = false;
        }
    }

    // =========================================================================
    // ITEM 8: CERRAR Y FIRMAR ACTA EN BASE DE DATOS + REAPERTURA AUDITADA
    // =========================================================================
    async function toggleCerrarReabrirActa() {
        const s = computeGlobalSummary();
        if (!state.actaCerrada) {
            if (!confirm(`¿Cerrar y FIRMAR definitivamente esta planilla en Supabase?\n\n• Total Contado: ${formatMoney(s.totalContado)}\n• Diferencia Neta: ${formatSignedMoney(s.totalDiferencia)}\n• Máquinas relevadas: ${s.maquinasContadas}/${s.totalMaquinas}\n\nUna vez firmada, la base de datos bloqueará cambios accidentales.`)) {
                return;
            }
            if (!state.horaFin) {
                state.horaFin = nowHHMM();
            }
            state.actaCerrada = true;
            state.modoLectura = true;
            appendAuditLog('CIERRE_FIRMADO', `Acta cerrada y firmada · Contado ${formatMoney(s.totalContado)} · Dif ${formatSignedMoney(s.totalDiferencia)} (${s.maquinasContadas}/${s.totalMaquinas} máq.)`);
            const ok = await saveToSupabaseCloud(true, { acta_cerrada: true, modo_lectura: true });
            syncToolbarStateUI();
            renderMainTable();
            recalculateAllMetrics(true);
            if (ok) {
                showToast('🔐 Acta cerrada y sellada en Supabase.', 'success');
            } else {
                showToast('🔐 Acta cerrada localmente (inicia sesión para sellar en Supabase).', 'warn');
            }
        } else {
            const motivo = prompt('🔓 REAPERTURA DE ACTA FIRMADA\nEscribe el motivo obligatorio de reapertura (quedará asentado en la Bitácora de Auditoría):');
            if (motivo === null) return;
            const motivoLimpio = motivo.trim();
            if (motivoLimpio.length < 4) {
                showToast('Debes indicar un motivo válido (mínimo 4 caracteres) para reabrir un acta firmada.', 'error');
                return;
            }
            state.actaCerrada = false;
            state.modoLectura = false;
            state.reabiertaVeces = (Number(state.reabiertaVeces) || 0) + 1;
            appendAuditLog('REAPERTURA', `Acta reabierta (#${state.reabiertaVeces}). Motivo: "${motivoLimpio}"`);
            const ok = await saveToSupabaseCloud(true, { acta_cerrada: false, modo_lectura: false });
            syncToolbarStateUI();
            renderMainTable();
            recalculateAllMetrics(true);
            showToast(ok ? '🔓 Acta reabierta. Todo cambio de celda quedará auditado.' : '🔓 Acta reabierta localmente.', 'warn');
        }
    }

    function openBitacoraActaModal() {
        const modal = $('modalBitacoraActa');
        const cont = $('bitacoraActaListContainer');
        if (!modal || !cont) return;

        if (state.historialCambios.length === 0) {
            cont.innerHTML = `<div class="py-10 text-center text-xs text-slate-400">Aún no hay cierres, reaperturas ni ediciones posteriores registradas en esta acta.</div>`;
        } else {
            cont.innerHTML = state.historialCambios.map(ev => {
                const fechaFmt = ev.ts ? new Date(ev.ts).toLocaleString('es-AR') : '';
                let badgeCls = 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300';
                if (ev.tipo === 'CIERRE_FIRMADO') badgeCls = 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300';
                else if (ev.tipo === 'REAPERTURA') badgeCls = 'bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300';
                else if (ev.tipo === 'EDICION_CELDA') badgeCls = 'bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300';

                return `<div class="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-xs space-y-1">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold ${badgeCls}">${escapeHtml(ev.tipo)}</span>
                        <span class="font-mono text-[11px] text-slate-400">${escapeHtml(fechaFmt)} · ${escapeHtml(ev.operador || '')}</span>
                    </div>
                    <p class="font-mono text-slate-800 dark:text-slate-200">${escapeHtml(ev.detalle)}</p>
                </div>`;
            }).join('');
        }

        modal.classList.remove('hidden');
        modal.classList.add('flex');
    }

    // =========================================================================
    // ITEM 10: HISTORIAL DIARIO + PESTAÑA DE ESTADÍSTICAS MENSUALES
    // =========================================================================
    function switchHistoryModalTab(tab) {
        activeHistoryTab = tab === 'stats' ? 'stats' : 'lista';
        const btnLista = $('btnTabHistLista');
        const btnStats = $('btnTabHistStats');
        const paneLista = $('histTabListaPane');
        const paneStats = $('histTabStatsPane');

        const onCls = 'px-3 py-1 rounded-lg text-xs font-bold bg-indigo-600 text-white shadow-2xs cursor-pointer';
        const offCls = 'px-3 py-1 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-300/50 dark:hover:bg-slate-700 cursor-pointer';

        if (btnLista) btnLista.className = activeHistoryTab === 'lista' ? onCls : offCls;
        if (btnStats) btnStats.className = activeHistoryTab === 'stats' ? onCls : offCls;
        paneLista?.classList.toggle('hidden', activeHistoryTab !== 'lista');
        paneStats?.classList.toggle('hidden', activeHistoryTab !== 'stats');

        if (activeHistoryTab === 'stats') {
            renderMonthlyStatsPane(cloudHistoryCache);
        }
    }

    async function openCloudHistoryModal() {
        const modal = $('modalHistorialNube');
        if (!modal) return;
        modal.classList.remove('hidden');
        modal.classList.add('flex');
        switchHistoryModalTab(activeHistoryTab);
        await refreshCloudHistoryList();
    }

    function closeCloudHistoryModal() {
        const modal = $('modalHistorialNube');
        if (!modal) return;
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }

    async function refreshCloudHistoryList() {
        const container = $('histTabListaPane');
        if (container) container.innerHTML = `<div class="py-10 text-center text-sm text-slate-400">Consultando conteos en Supabase...</div>`;

        const client = await getSupabaseAuthenticatedClient();
        if (!client) {
            if (container) container.innerHTML = `<div class="py-8 text-center text-sm text-rose-500">Inicia sesión para consultar el archivo en la nube.</div>`;
            return;
        }

        const salaFilter = $('histFiltroSala') ? $('histFiltroSala').value : 'TODAS';
        const mesFilter = $('histFiltroMes') ? $('histFiltroMes').value : '';

        try {
            let query = client
                .from(SUPABASE_SLOTS_TABLE)
                .select('id, created_at, updated_at, created_by, operator_email, fecha_conteo, hora_inicio, hora_fin, sala, turno, responsables, modo_entrada, modo_lectura, acta_cerrada, cerrada_por, es_compartido, total_maquinas, maquinas_contadas, maquinas_con_diferencia, total_contado, total_punta, total_diferencia, totales_denominacion, detalle_maquinas')
                .order('fecha_conteo', { ascending: false })
                .order('updated_at', { ascending: false })
                .limit(90);

            if (salaFilter && salaFilter !== 'TODAS') query = query.eq('sala', salaFilter);
            if (mesFilter && /^\d{4}-\d{2}$/.test(mesFilter)) {
                const [yy, mm] = mesFilter.split('-').map(Number);
                const lastDay = new Date(yy, mm, 0).getDate();
                query = query.gte('fecha_conteo', `${mesFilter}-01`).lte('fecha_conteo', `${mesFilter}-${String(lastDay).padStart(2, '0')}`);
            }

            const { data, error } = await query;
            if (error) throw error;

            cloudHistoryCache = Array.isArray(data) ? data : [];

            if (cloudHistoryCache.length === 0) {
                if ($('histResumenPeriodo')) $('histResumenPeriodo').textContent = '0 jornadas en el filtro actual';
                if (container) container.innerHTML = `<div class="py-10 text-center text-sm text-slate-500 dark:text-slate-400">No hay conteos registrados para ese filtro todavía.</div>`;
                renderMonthlyStatsPane([]);
                return;
            }

            const myUid = window.CCTVBitacora.getSession()?.user?.id || '';
            const sumPeriodo = cloudHistoryCache.reduce((acc, r) => acc + (Number(r.total_contado) || 0), 0);
            const sumDifPeriodo = cloudHistoryCache.reduce((acc, r) => acc + (Number(r.total_diferencia) || 0), 0);
            if ($('histResumenPeriodo')) {
                $('histResumenPeriodo').textContent = `${cloudHistoryCache.length} jornadas · Recaudación acumulada: ${formatMoney(sumPeriodo)} · Dif. acumulada: ${formatSignedMoney(sumDifPeriodo)}`;
            }

            if (container) {
                container.innerHTML = cloudHistoryCache.map(item => {
                    const isActive = state.cloudId === item.id;
                    const isMine = item.created_by === myUid;
                    const dif = Number(item.total_diferencia) || 0;
                    const nDif = Number(item.maquinas_con_diferencia) || 0;
                    const difBadge = nDif > 0
                        ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300">⚠️ ${nDif} con dif (${formatSignedMoney(dif)})</span>`
                        : `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">✅ Cuadrado ($0)</span>`;

                    const signedPill = item.acta_cerrada
                        ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-400/40">🔐 Firmada</span>`
                        : '';

                    return `<div class="p-3.5 rounded-xl border ${isActive ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/30' : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'} flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div class="space-y-1">
                            <div class="flex flex-wrap items-center gap-2">
                                <span class="font-mono font-extrabold text-sm text-slate-900 dark:text-white">${escapeHtml(item.fecha_conteo)}</span>
                                <span class="text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">${escapeHtml(item.sala)}</span>
                                <span class="text-xs text-slate-500">${escapeHtml(item.turno || '')}</span>
                                ${signedPill}
                                ${difBadge}
                            </div>
                            <div class="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap gap-x-4 gap-y-1 font-mono">
                                <span>Contado: <strong class="text-slate-900 dark:text-white">${formatMoney(item.total_contado)}</strong></span>
                                <span>Punta: <strong>${formatMoney(item.total_punta)}</strong></span>
                                <span>Máquinas: <strong>${item.maquinas_contadas}/${item.total_maquinas}</strong></span>
                                <span>Operador: ${escapeHtml(item.operator_email || '—')}</span>
                            </div>
                        </div>
                        <div class="flex items-center gap-2 shrink-0">
                            <button type="button" data-hist-load="${escapeHtml(item.id)}"
                                class="px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white transition cursor-pointer">
                                📂 Abrir
                            </button>
                            ${(isMine && !item.acta_cerrada) ? `<button type="button" data-hist-del="${escapeHtml(item.id)}"
                                class="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-300 hover:bg-rose-100 border border-rose-200 dark:border-rose-800 transition cursor-pointer" title="Eliminar registro">
                                🗑️
                            </button>` : ''}
                        </div>
                    </div>`;
                }).join('');
            }

            if (activeHistoryTab === 'stats') {
                renderMonthlyStatsPane(cloudHistoryCache);
            }
        } catch (err) {
            if (container) container.innerHTML = `<div class="py-8 text-center text-sm text-rose-500">Error al consultar historial: ${escapeHtml(err.message || '')}</div>`;
        }
    }

    function renderMonthlyStatsPane(records) {
        const pane = $('histTabStatsPane');
        if (!pane) return;
        if (!Array.isArray(records) || records.length === 0) {
            pane.innerHTML = `<div class="py-10 text-center text-sm text-slate-400">No hay datos en el período seleccionado para calcular estadísticas.</div>`;
            return;
        }

        let sumRecaudado = 0;
        let jornadasSinDesvio = 0;
        let billetesAltaDenom = 0; // $20.000 + $10.000
        let billetesTotales = 0;
        const dropPorSlot = {};
        const difPorSlot = {};

        records.forEach(jornada => {
            const totJ = Number(jornada.total_contado) || 0;
            sumRecaudado += totJ;
            if ((Number(jornada.maquinas_con_diferencia) || 0) === 0) jornadasSinDesvio++;

            const billsMap = jornada.totales_denominacion && jornada.totales_denominacion.billetes;
            if (billsMap) {
                DENOMS.forEach(d => {
                    const b = Number(billsMap[d]) || 0;
                    billetesTotales += b;
                    if (d >= 10000) billetesAltaDenom += b;
                });
            }

            const modoJ = jornada.modo_entrada === 'pesos' ? 'pesos' : 'billetes';
            const det = Array.isArray(jornada.detalle_maquinas) ? jornada.detalle_maquinas : [];
            det.forEach(r => {
                if (!r || !r.slot) return;
                let sub = 0;
                let hasCash = false;
                DENOMS.forEach(d => {
                    const v = Number(r.denoms && r.denoms[d]) || 0;
                    if (v > 0) hasCash = true;
                    sub += modoJ === 'billetes' ? (v * d) : v;
                });
                const punta = Number(r.punta) || 0;
                const active = hasCash || r.estado === 'cero_confirmado' || punta > 0;
                const diff = active ? (sub - punta) : 0;

                if (!dropPorSlot[r.slot]) dropPorSlot[r.slot] = { slot: r.slot, total: 0, conteos: 0 };
                if (sub > 0) {
                    dropPorSlot[r.slot].total += sub;
                    dropPorSlot[r.slot].conteos++;
                }

                if (active && Math.abs(diff) >= 1) {
                    if (!difPorSlot[r.slot]) difPorSlot[r.slot] = { slot: r.slot, veces: 0, absSum: 0, netSum: 0 };
                    difPorSlot[r.slot].veces++;
                    difPorSlot[r.slot].absSum += Math.abs(diff);
                    difPorSlot[r.slot].netSum += diff;
                }
            });
        });

        const promJornada = sumRecaudado / records.length;
        const pctCuadre = Math.round((jornadasSinDesvio / records.length) * 100);
        const pctAltaDenom = billetesTotales > 0 ? ((billetesAltaDenom / billetesTotales) * 100).toFixed(1) : '0.0';

        const topDrop = Object.values(dropPorSlot).sort((a, b) => b.total - a.total).slice(0, 10);
        const maxDropVal = topDrop[0]?.total || 1;
        const topDiff = Object.values(difPorSlot).sort((a, b) => b.veces - a.veces || b.absSum - a.absSum).slice(0, 10);
        const maxDaily = Math.max(1, ...records.map(r => Number(r.total_contado) || 0));

        pane.innerHTML = `
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                    <span class="text-[10px] font-bold uppercase text-slate-400">Recaudación Período</span>
                    <p class="text-base font-extrabold font-mono text-emerald-600 dark:text-emerald-400 mt-0.5">${formatMoney(sumRecaudado)}</p>
                    <span class="text-[10px] text-slate-500">${records.length} jornadas analizadas</span>
                </div>
                <div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                    <span class="text-[10px] font-bold uppercase text-slate-400">Promedio Diario</span>
                    <p class="text-base font-extrabold font-mono text-slate-900 dark:text-white mt-0.5">${formatMoney(promJornada)}</p>
                    <span class="text-[10px] text-slate-500">Por operativo de conteo</span>
                </div>
                <div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                    <span class="text-[10px] font-bold uppercase text-slate-400">Billetes Alta Denom.</span>
                    <p class="text-base font-extrabold font-mono text-indigo-600 dark:text-indigo-400 mt-0.5">${pctAltaDenom}%</p>
                    <span class="text-[10px] text-slate-500">$20.000 + $10.000 (${fmtInt.format(billetesAltaDenom)} u.)</span>
                </div>
                <div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                    <span class="text-[10px] font-bold uppercase text-slate-400">Jornadas 100% Cuadradas</span>
                    <p class="text-base font-extrabold font-mono text-amber-600 dark:text-amber-400 mt-0.5">${pctCuadre}%</p>
                    <span class="text-[10px] text-slate-500">${jornadasSinDesvio} de ${records.length} sin diferencias</span>
                </div>
            </div>

            <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div class="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
                    <h4 class="text-xs font-extrabold uppercase text-slate-700 dark:text-slate-200">🏆 Top 10 Máquinas de Mayor Recaudación (Drop)</h4>
                    ${topDrop.length === 0 ? '<p class="text-xs text-slate-400 py-4">Sin recaudación registrada.</p>' : topDrop.map((it, i) => {
                        const w = Math.max(4, Math.round((it.total / maxDropVal) * 100));
                        return `<div class="space-y-0.5">
                            <div class="flex justify-between text-xs font-mono">
                                <span class="font-bold text-slate-800 dark:text-slate-200">#${i + 1} · Slot ${escapeHtml(it.slot)}</span>
                                <span class="font-semibold text-emerald-600 dark:text-emerald-400">${formatMoney(it.total)}</span>
                            </div>
                            <div class="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                                <div class="h-full bg-emerald-500" style="width:${w}%"></div>
                            </div>
                        </div>`;
                    }).join('')}
                </div>

                <div class="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
                    <h4 class="text-xs font-extrabold uppercase text-slate-700 dark:text-slate-200">🔁 Top 10 Máquinas con Más Diferencias</h4>
                    ${topDiff.length === 0 ? '<p class="text-xs text-emerald-600 dark:text-emerald-400 py-4 font-semibold">✅ Ninguna máquina registró diferencias en este período.</p>' : topDiff.map((it) => `
                        <div class="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800 text-xs font-mono">
                            <div>
                                <span class="font-bold text-slate-900 dark:text-white">Slot ${escapeHtml(it.slot)}</span>
                                <span class="ml-1.5 px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 text-[10px] font-bold">${it.veces} vez/veces</span>
                            </div>
                            <span class="font-bold ${it.netSum < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'}">Neto: ${formatSignedMoney(it.netSum)}</span>
                        </div>
                    `).join('')}
                </div>
            </div>

            <div class="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
                <h4 class="text-xs font-extrabold uppercase text-slate-700 dark:text-slate-200">📈 Evolución Diaria de Recaudación y Duración</h4>
                <div class="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                    ${records.slice(0, 31).map(r => {
                        const tot = Number(r.total_contado) || 0;
                        const w = Math.max(2, Math.round((tot / maxDaily) * 100));
                        const iniM = parseMinutesHHMM(r.hora_inicio);
                        const finM = parseMinutesHHMM(r.hora_fin);
                        let durTxt = '--';
                        if (iniM !== null && finM !== null) {
                            let d = finM - iniM;
                            if (d < 0) d += 1440;
                            durTxt = `${d} min`;
                        }
                        return `<div class="grid grid-cols-12 items-center gap-2 text-xs font-mono">
                            <span class="col-span-3 sm:col-span-2 text-slate-700 dark:text-slate-300 font-bold">${escapeHtml(formatDateLat(r.fecha_conteo))}</span>
                            <div class="col-span-5 sm:col-span-6 h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                                <div class="h-full bg-indigo-500" style="width:${w}%"></div>
                            </div>
                            <span class="col-span-4 text-right font-semibold text-slate-900 dark:text-white">${formatMoney(tot)} <span class="text-[10px] text-slate-400">(${durTxt})</span></span>
                        </div>`;
                    }).join('')}
                </div>
            </div>
        `;
    }

    async function loadRecordByIdFromCloud(id) {
        const cached = cloudHistoryCache.find(r => r.id === id);
        if (cached && Array.isArray(cached.detalle_maquinas)) {
            applyLoadedRecord(cached, true);
            try { localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(serializeCurrentState())); } catch (e) {}
            closeCloudHistoryModal();
            showToast(`📂 Conteo del ${cached.fecha_conteo} (${cached.sala}) cargado.`, 'success');
            return;
        }
        const client = await getSupabaseAuthenticatedClient();
        if (!client || !id) return;
        try {
            const { data, error } = await client.from(SUPABASE_SLOTS_TABLE).select('*').eq('id', id).single();
            if (error) throw error;
            applyLoadedRecord(data, true);
            try { localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(serializeCurrentState())); } catch (e) {}
            closeCloudHistoryModal();
            showToast(`📂 Conteo del ${data.fecha_conteo} (${data.sala}) cargado.`, 'success');
        } catch (err) {
            showToast('No se pudo abrir la planilla: ' + (err.message || ''), 'error');
        }
    }

    async function deleteRecordByIdFromCloud(id) {
        if (!confirm('¿Eliminar definitivamente este conteo guardado en Supabase?')) return;
        const client = await getSupabaseAuthenticatedClient();
        if (!client || !id) return;
        try {
            const { error } = await client.from(SUPABASE_SLOTS_TABLE).delete().eq('id', id);
            if (error) throw error;
            if (state.cloudId === id) {
                state.cloudId = null;
                updateCloudBadgeUI();
            }
            showToast('Registro eliminado de Supabase.');
            await refreshCloudHistoryList();
        } catch (err) {
            showToast('No se pudo eliminar: ' + (err.message || ''), 'error');
        }
    }

    // =========================================================================
    // ITEM 6: IMPORTADOR DIRECTO DE ARCHIVO .XLSX / .XLS / .CSV + DRAG & DROP
    // =========================================================================
    function openCargarPuntaModal() {
        if (isSheetLocked()) {
            showToast('Desbloquea la planilla antes de importar Punta Preliminar.', 'warn');
            return;
        }
        const modal = $('modalCargarPunta');
        if (!modal) return;
        modal.classList.remove('hidden');
        modal.classList.add('flex');
        const ta = $('textareaImportPunta');
        if (ta) setTimeout(() => ta.focus(), 60);
    }

    function closeCargarPuntaModal() {
        const modal = $('modalCargarPunta');
        if (!modal) return;
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }

    function extractSlotPuntaLinesFromMatrix(rowsMatrix) {
        if (!Array.isArray(rowsMatrix) || rowsMatrix.length === 0) return [];
        const knownSlots = new Set(state.rows.map(r => normalizeSearchText(r.slot)));

        // Buscar fila de encabezado con columnas tipo "SLOT" / "MAQUINA" y "PUNTA" / "PRELIMINAR" / "DROP" / "SISTEMA"
        let slotCol = -1;
        let puntaCol = -1;
        let headerRowIdx = -1;

        for (let r = 0; r < Math.min(rowsMatrix.length, 15); r++) {
            const row = rowsMatrix[r] || [];
            for (let c = 0; c < row.length; c++) {
                const txt = normalizeSearchText(row[c]);
                if (!txt) continue;
                if (slotCol === -1 && (txt.includes('slot') || txt === 'maquina' || txt.includes('nro maq') || txt.includes('n maq'))) {
                    slotCol = c;
                    headerRowIdx = r;
                }
                if (txt.includes('punta') || txt.includes('prelim') || txt.includes('teoric') || txt.includes('sistema') || txt === 'drop') {
                    puntaCol = c;
                    if (headerRowIdx === -1) headerRowIdx = r;
                }
            }
            if (slotCol !== -1 && puntaCol !== -1) break;
        }

        // Si no había títulos claros, detectar por contenido buscando columna donde coincidan números de Slot conocidos
        if (slotCol === -1) {
            let bestMatches = 0;
            const maxCols = Math.max(...rowsMatrix.slice(0, 30).map(r => (r ? r.length : 0)), 0);
            for (let c = 0; c < maxCols; c++) {
                let hits = 0;
                for (let r = 0; r < Math.min(rowsMatrix.length, 60); r++) {
                    const cellVal = normalizeSearchText(rowsMatrix[r] && rowsMatrix[r][c]);
                    if (knownSlots.has(cellVal)) hits++;
                }
                if (hits > bestMatches) {
                    bestMatches = hits;
                    slotCol = c;
                }
            }
            if (slotCol !== -1 && puntaCol === -1) {
                // Tomar la última columna numérica a la derecha de slotCol
                for (let r = 0; r < Math.min(rowsMatrix.length, 40); r++) {
                    const row = rowsMatrix[r] || [];
                    if (knownSlots.has(normalizeSearchText(row[slotCol]))) {
                        for (let c = row.length - 1; c > slotCol; c--) {
                            const raw = String(row[c] ?? '').trim();
                            if (raw !== '' && /[0-9]/.test(raw)) {
                                puntaCol = c;
                                break;
                            }
                        }
                        if (puntaCol !== -1) break;
                    }
                }
            }
        }

        const extracted = [];
        if (slotCol !== -1 && puntaCol !== -1) {
            for (let r = headerRowIdx + 1; r < rowsMatrix.length; r++) {
                const row = rowsMatrix[r] || [];
                const sRaw = String(row[slotCol] ?? '').trim().replace(/\.0$/, '');
                const pRaw = String(row[puntaCol] ?? '').trim();
                if (!sRaw || /^total|^subtotal|^slot/i.test(sRaw)) continue;
                if (knownSlots.has(normalizeSearchText(sRaw)) || /^\d{4,8}$/.test(sRaw)) {
                    extracted.push(`${sRaw}\t${pRaw || '0'}`);
                }
            }
        } else {
            // Fallback: primera columna útil
            rowsMatrix.forEach(row => {
                if (!row || !row.length) return;
                const nonEmpty = row.map(x => String(x ?? '').trim()).filter(Boolean);
                if (nonEmpty.length >= 2) extracted.push(`${nonEmpty[0].replace(/\.0$/, '')}\t${nonEmpty[nonEmpty.length - 1]}`);
                else if (nonEmpty.length === 1) extracted.push(nonEmpty[0]);
            });
        }
        return extracted;
    }

    function loadSelectedWorkbookSheet(sheetName) {
        if (!uploadedExcelWorkbook || !window.XLSX) return;
        const ws = uploadedExcelWorkbook.Sheets[sheetName];
        if (!ws) return;
        const matrix = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
        const lines = extractSlotPuntaLinesFromMatrix(matrix);
        if ($('textareaImportPunta')) $('textareaImportPunta').value = lines.join('\n');
        updateImportPreviewSummary();
    }

    function handleImportFileObject(file) {
        if (!file) return;
        const ext = (file.name.split('.').pop() || '').toLowerCase();

        if ((ext === 'xlsx' || ext === 'xls') && window.XLSX) {
            const reader = new FileReader();
            reader.onload = (ev) => {
                try {
                    const data = new Uint8Array(ev.target.result);
                    uploadedExcelWorkbook = window.XLSX.read(data, { type: 'array' });
                    const names = uploadedExcelWorkbook.SheetNames || [];
                    const boxSheet = $('boxSelectHojaExcel');
                    const selSheet = $('selectHojaExcelImport');

                    if (names.length > 1 && boxSheet && selSheet) {
                        boxSheet.classList.remove('hidden');
                        selSheet.innerHTML = names.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('');
                    } else if (boxSheet) {
                        boxSheet.classList.add('hidden');
                    }

                    if (names.length > 0) {
                        loadSelectedWorkbookSheet(names[0]);
                        showToast(`📊 Excel "${file.name}" leído (${names.length} pestaña${names.length > 1 ? 's' : ''}).`, 'success');
                    }
                } catch (err) {
                    showToast('No se pudo leer el Excel binario, intentando modo texto...', 'warn');
                }
            };
            reader.readAsArrayBuffer(file);
            return;
        }

        const reader = new FileReader();
        reader.onload = () => {
            $('boxSelectHojaExcel')?.classList.add('hidden');
            if ($('textareaImportPunta')) {
                $('textareaImportPunta').value = String(reader.result || '');
                updateImportPreviewSummary();
                showToast(`📄 Archivo "${file.name}" cargado.`);
            }
        };
        reader.readAsText(file);
    }

    function splitSmartImportColumns(line) {
        const s = String(line || '').trim();
        if (!s) return [];
        if (s.includes('\t')) return s.split('\t').map(c => c.replace(/^"|"$/g, '').trim());
        if (s.includes(';')) return s.split(';').map(c => c.replace(/^"|"$/g, '').trim());
        const mPair = s.match(/^([A-Za-z0-9_-]{3,12})\s*,\s*"?([0-9.$,\s-]+)"?$/);
        if (mPair && !s.startsWith('0,') && (mPair[1].length >= 4 || /^slot/i.test(mPair[1]))) {
            return [mPair[1].trim(), mPair[2].trim()];
        }
        return [s.replace(/^"|"$/g, '').trim()];
    }

    function updateImportPreviewSummary() {
        const summaryEl = $('importPreviewSummary');
        if (!summaryEl) return;
        const raw = ($('textareaImportPunta')?.value || '').trim();
        if (!raw) {
            summaryEl.textContent = 'Esperando archivo o pegado...';
            return;
        }
        const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        const known = new Set(state.rows.map(r => normalizeSearchText(r.slot)));
        let matched = 0;
        lines.forEach(l => {
            const cols = splitSmartImportColumns(l);
            if (cols.length >= 2 && known.has(normalizeSearchText(cols[0]))) matched++;
        });
        summaryEl.textContent = matched > 0
            ? `✅ ${matched} máquinas del padrón detectadas por código`
            : `📋 ${lines.length} líneas listas para importar en orden`;
    }

    function processBulkPuntaImport() {
        const rawText = ($('textareaImportPunta')?.value || '').trim();
        const mode = $('selectModoImportacion')?.value || 'auto';
        if (!rawText) {
            showToast('Sube un archivo Excel o pega los datos primero.', 'warn');
            return;
        }

        const lines = rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        if (lines.length === 0) return;

        pushUndoSnapshot('Carga masiva de Punta Preliminar');

        const slotIndexMap = new Map();
        state.rows.forEach((r, idx) => slotIndexMap.set(normalizeSearchText(r.slot), idx));

        let matchedBySlot = 0;
        let sequentialApplied = 0;
        let unmatchedSlots = [];

        const sampleCols = splitSmartImportColumns(lines[0]);
        const looksLikePairs = mode === 'slot_punta' || (
            mode === 'auto' &&
            sampleCols.length >= 2 &&
            (slotIndexMap.has(normalizeSearchText(sampleCols[0])) || /^slot|^maquina/i.test(sampleCols[0]))
        );

        if (looksLikePairs) {
            lines.forEach(line => {
                const cols = splitSmartImportColumns(line);
                if (cols.length < 2) return;
                const key = normalizeSearchText(cols[0]);
                if (/^slot|^maquina/.test(key)) return;
                const val = parseFlexibleNumber(cols[cols.length - 1], false);
                if (slotIndexMap.has(key)) {
                    state.rows[slotIndexMap.get(key)].punta = Math.max(0, val);
                    matchedBySlot++;
                } else if (/^\d{4,8}$/.test(cols[0])) {
                    unmatchedSlots.push(cols[0]);
                }
            });
        } else {
            let rowPtr = 0;
            lines.forEach(line => {
                if (/punta|preliminar|subtotal/i.test(line)) return;
                if (rowPtr >= state.rows.length) return;
                const cols = splitSmartImportColumns(line);
                const val = parseFlexibleNumber(cols[0], false);
                state.rows[rowPtr].punta = Math.max(0, val);
                rowPtr++;
                sequentialApplied++;
            });
        }

        if (state.reabiertaVeces > 0) {
            appendAuditLog('IMPORTACION_PUNTA', `Importación masiva de Punta Preliminar (${matchedBySlot || sequentialApplied} máquinas)`);
        }

        renderMainTable();
        recalculateAllMetrics();
        scheduleDraftSave();
        closeCargarPuntaModal();
        if ($('textareaImportPunta')) $('textareaImportPunta').value = '';
        $('boxSelectHojaExcel')?.classList.add('hidden');
        updateImportPreviewSummary();

        if (matchedBySlot > 0) {
            const extra = unmatchedSlots.length > 0 ? ` (${unmatchedSlots.length} N° fuera de padrón)` : '';
            showToast(`✅ Punta cargada por N° de Slot en ${matchedBySlot} máquinas${extra}.`, 'success');
        } else {
            showToast(`✅ Punta cargada secuencialmente en ${sequentialApplied} máquinas.`, 'success');
        }
    }

    function handleGridPaste(e) {
        if (isSheetLocked()) return;
        const target = e.target;
        if (!target || !target.hasAttribute('data-row-idx')) return;

        const clip = (e.clipboardData || window.clipboardData)?.getData('text');
        if (!clip || (!clip.includes('\n') && !clip.includes('\t'))) return;

        e.preventDefault();
        const matrix = clip.replace(/\r/g, '').split('\n');
        if (matrix[matrix.length - 1] === '') matrix.pop();
        if (matrix.length === 0) return;

        const startRowIdx = Number(target.getAttribute('data-row-idx'));
        const startNavCol = Number(target.getAttribute('data-nav-col'));
        const visibleOrder = getVisibleRowIndices().map(v => v.idx);
        const startVisPos = visibleOrder.indexOf(startRowIdx);
        if (startVisPos === -1) return;

        pushUndoSnapshot('Pegado de bloque desde portapapeles');

        let cellsUpdated = 0;
        for (let rOff = 0; rOff < matrix.length; rOff++) {
            const visPos = startVisPos + rOff;
            if (visPos >= visibleOrder.length) break;
            const realRowIdx = visibleOrder[visPos];
            const rowObj = state.rows[realRowIdx];
            const cols = matrix[rOff].split('\t');

            for (let cOff = 0; cOff < cols.length; cOff++) {
                const targetCol = startNavCol + cOff;
                const rawCell = cols[cOff].trim();
                if (targetCol >= 0 && targetCol < DENOMS.length) {
                    const denom = DENOMS[targetCol];
                    rowObj.denoms[denom] = Math.max(0, parseFlexibleNumber(rawCell, state.modoEntrada === 'billetes'));
                    cellsUpdated++;
                } else if (targetCol === DENOMS.length) {
                    rowObj.punta = Math.max(0, parseFlexibleNumber(rawCell, false));
                    cellsUpdated++;
                } else if (targetCol === DENOMS.length + 1) {
                    rowObj.obs = rawCell.slice(0, 220);
                    cellsUpdated++;
                }
            }
        }

        if (state.reabiertaVeces > 0) {
            appendAuditLog('PEGADO_BLOQUE', `Pegado masivo de ${cellsUpdated} celdas desde portapapeles`);
        }

        renderMainTable();
        recalculateAllMetrics(true);
        scheduleDraftSave();
        showToast(`📋 Bloque pegado (${cellsUpdated} celdas actualizadas).`, 'success');
    }

    function handleGridKeydown(e) {
        const target = e.target;
        if (!target || !target.hasAttribute('data-nav-col')) return;
        const navCol = Number(target.getAttribute('data-nav-col'));
        const rowIdx = Number(target.getAttribute('data-row-idx'));

        if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const visibleOrder = getVisibleRowIndices().map(v => v.idx);
            const pos = visibleOrder.indexOf(rowIdx);
            if (pos === -1) return;
            const nextPos = e.key === 'ArrowUp' ? pos - 1 : pos + 1;
            if (nextPos >= 0 && nextPos < visibleOrder.length) {
                const nextIdx = visibleOrder[nextPos];
                const nextInput = document.querySelector(`input[data-row-idx="${nextIdx}"][data-nav-col="${navCol}"]`);
                if (nextInput) {
                    nextInput.focus();
                    nextInput.select();
                }
            }
        }
    }

    // =========================================================================
    // ITEM 1: EXPORTADOR NATIVO EXCEL (.XLSX) CON 2 HOJAS, COLORES Y FÓRMULAS
    // =========================================================================
    function buildUncompressedZipBlob(filesList) {
        const encoder = new TextEncoder();
        const crcTable = (function () {
            const t = new Uint32Array(256);
            for (let n = 0; n < 256; n++) {
                let c = n;
                for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
                t[n] = c >>> 0;
            }
            return t;
        })();

        function crc32(bytes) {
            let crc = 0xFFFFFFFF;
            for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
            return (crc ^ 0xFFFFFFFF) >>> 0;
        }

        const localChunks = [];
        const centralChunks = [];
        let offset = 0;

        filesList.forEach(entry => {
            const nameBytes = encoder.encode(entry.name);
            const dataBytes = encoder.encode(entry.content);
            const crc = crc32(dataBytes);
            const size = dataBytes.length;

            const lh = new Uint8Array(30 + nameBytes.length);
            const lv = new DataView(lh.buffer);
            lv.setUint32(0, 0x04034b50, true);
            lv.setUint16(4, 20, true);
            lv.setUint16(6, 0x0800, true);
            lv.setUint16(8, 0, true);
            lv.setUint16(10, 0, true);
            lv.setUint16(12, 0x2100, true);
            lv.setUint32(14, crc, true);
            lv.setUint32(18, size, true);
            lv.setUint32(22, size, true);
            lv.setUint16(26, nameBytes.length, true);
            lv.setUint16(28, 0, true);
            lh.set(nameBytes, 30);
            localChunks.push(lh, dataBytes);

            const ch = new Uint8Array(46 + nameBytes.length);
            const cv = new DataView(ch.buffer);
            cv.setUint32(0, 0x02014b50, true);
            cv.setUint16(4, 20, true);
            cv.setUint16(6, 20, true);
            cv.setUint16(8, 0x0800, true);
            cv.setUint16(10, 0, true);
            cv.setUint16(12, 0, true);
            cv.setUint16(14, 0x2100, true);
            cv.setUint32(16, crc, true);
            cv.setUint32(20, size, true);
            cv.setUint32(24, size, true);
            cv.setUint16(28, nameBytes.length, true);
            cv.setUint16(30, 0, true);
            cv.setUint16(32, 0, true);
            cv.setUint16(34, 0, true);
            cv.setUint16(36, 0, true);
            cv.setUint32(38, 0, true);
            cv.setUint32(42, offset, true);
            ch.set(nameBytes, 46);
            centralChunks.push(ch);

            offset += lh.length + size;
        });

        const centralSize = centralChunks.reduce((a, b) => a + b.length, 0);
        const eocd = new Uint8Array(22);
        const ev = new DataView(eocd.buffer);
        ev.setUint32(0, 0x06054b50, true);
        ev.setUint16(8, filesList.length, true);
        ev.setUint16(10, filesList.length, true);
        ev.setUint32(12, centralSize, true);
        ev.setUint32(16, offset, true);

        return new Blob([...localChunks, ...centralChunks, eocd], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });
    }

    function escXml(str) {
        let s = String(str ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
        if (/^[=+\-@]/.test(s)) s = "'" + s;
        return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
    }

    function exportToNativeXlsx() {
        const s = computeGlobalSummary();
        const denomColsLetters = ['C', 'D', 'F', 'G', 'H', 'I', 'J', 'K']; // usado abajo con índice exacto
        const colsMap = ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K']; // 9 denominaciones: C..K
        const firstRow = 5;
        const lastRow = firstRow + state.rows.length - 1;

        const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="#,##0"/>
    <numFmt numFmtId="165" formatCode="$#,##0.00;-$#,##0.00;&quot;$0&quot;"/>
  </numFmts>
  <fonts count="5">
    <font><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="10.5"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFB91C1C"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF047857"/><name val="Calibri"/></font>
  </fonts>
  <fills count="7">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE0E7FF"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="3">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>
    <border><left style="medium"><color rgb="FF0F172A"/></left><right style="medium"><color rgb="FF0F172A"/></right><top style="medium"><color rgb="FF0F172A"/></top><bottom style="medium"><color rgb="FF0F172A"/></bottom><diagonal/></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="12">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="1" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="1" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="3" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="4" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
</styleSheet>`;

        const sheet1Rows = [];
        const tituloSup = `CONTEO DE SLOTS — ${state.sala.toUpperCase()} | FECHA: ${formatDateLat(state.fechaConteo)} | ${state.actaCerrada ? 'ACTA FIRMADA' : 'MODO ' + (state.modoEntrada === 'billetes' ? 'BILLETES' : 'PESOS')}`;
        const subSup = `Horario: ${state.horaInicio || '--:--'} a ${state.horaFin || '--:--'} Hs. | Relevadas: ${s.maquinasContadas}/${s.totalMaquinas} | Responsables: ${state.responsables || 'S/D'}`;

        sheet1Rows.push(`<row r="1" ht="21" customHeight="1"><c r="A1" s="1" t="inlineStr"><is><t>${escXml(tituloSup)}</t></is></c>${['B','C','D','E','F','G','H','I','J','K','L','M','N','O'].map(c => `<c r="${c}1" s="1"/>`).join('')}</row>`);
        sheet1Rows.push(`<row r="2" ht="18" customHeight="1"><c r="A2" s="2" t="inlineStr"><is><t>${escXml(subSup)}</t></is></c>${['B','C','D','E','F','G','H','I','J','K','L','M','N','O'].map(c => `<c r="${c}2" s="2"/>`).join('')}</row>`);

        // Fila 3: Cabeceras
        sheet1Rows.push(`<row r="3" ht="20" customHeight="1">
            <c r="A3" s="1" t="inlineStr"><is><t>SLOT NO.</t></is></c>
            <c r="B3" s="1" t="inlineStr"><is><t>ESTADO</t></is></c>
            ${DENOMS.map((d, i) => `<c r="${colsMap[i]}3" s="1" t="inlineStr"><is><t>$${fmtInt.format(d)}</t></is></c>`).join('')}
            <c r="L3" s="1" t="inlineStr"><is><t>Subtotal</t></is></c>
            <c r="M3" s="1" t="inlineStr"><is><t>Punta Prelim.</t></is></c>
            <c r="N3" s="1" t="inlineStr"><is><t>Dif. C/Punta</t></is></c>
            <c r="O3" s="1" t="inlineStr"><is><t>Observaciones</t></is></c>
        </row>`);

        // Fila 4: Sumatorias dinámicas con =SUM(...)
        const sumStyleDenom = state.modoEntrada === 'billetes' ? '3' : '4';
        sheet1Rows.push(`<row r="4" ht="19" customHeight="1">
            <c r="A4" s="2" t="inlineStr"><is><t>TOTALES</t></is></c>
            <c r="B4" s="2" t="inlineStr"><is><t>${s.maquinasContadas}/${s.totalMaquinas}</t></is></c>
            ${DENOMS.map((d, i) => {
                const colL = colsMap[i];
                const cached = state.modoEntrada === 'billetes' ? s.colBillCounts[d] : s.colMoneyTotals[d];
                return `<c r="${colL}4" s="${sumStyleDenom}"><f>SUM(${colL}${firstRow}:${colL}${lastRow})</f><v>${cached}</v></c>`;
            }).join('')}
            <c r="L4" s="4"><f>SUM(L${firstRow}:L${lastRow})</f><v>${s.totalContado.toFixed(2)}</v></c>
            <c r="M4" s="4"><f>SUM(M${firstRow}:M${lastRow})</f><v>${s.totalPunta.toFixed(2)}</v></c>
            <c r="N4" s="4"><f>SUM(N${firstRow}:N${lastRow})</f><v>${s.totalDiferencia.toFixed(2)}</v></c>
            <c r="O4" s="2"/>
        </row>`);

        // Filas 5..N: Máquinas con fórmulas reales de Subtotal y Dif. C/Punta
        state.rows.forEach((r, idx) => {
            const rNum = firstRow + idx;
            const m = computeRowMetrics(r);
            const estadoTxt = m.isCountedCash ? 'Contada' : (m.isZeroConfirmed ? '$0 Real' : (m.isFueraServicio ? 'F/Serv' : 'Pendiente'));
            const denomXml = DENOMS.map((d, i) => {
                const v = Number(r.denoms[d]) || 0;
                return v > 0 ? `<c r="${colsMap[i]}${rNum}" s="6"><v>${v}</v></c>` : `<c r="${colsMap[i]}${rNum}" s="6"/>`;
            }).join('');

            const subFormula = state.modoEntrada === 'billetes'
                ? DENOMS.map((d, i) => `${colsMap[i]}${rNum}*${d}`).join('+')
                : `SUM(C${rNum}:K${rNum})`;

            const puntaV = Number(r.punta) || 0;
            const diffStyle = m.hasDiff ? '8' : (m.isActiveForDiff ? '9' : '7');

            sheet1Rows.push(`<row r="${rNum}" ht="17" customHeight="1">
                <c r="A${rNum}" s="5" t="inlineStr"><is><t>${escXml(r.slot)}</t></is></c>
                <c r="B${rNum}" s="11" t="inlineStr"><is><t>${estadoTxt}</t></is></c>
                ${denomXml}
                <c r="L${rNum}" s="7"><f>${subFormula}</f><v>${m.subtotal.toFixed(2)}</v></c>
                ${puntaV > 0 ? `<c r="M${rNum}" s="7"><v>${puntaV.toFixed(2)}</v></c>` : `<c r="M${rNum}" s="7"/>`}
                <c r="N${rNum}" s="${diffStyle}"><f>IF(AND(L${rNum}=0,M${rNum}=0),0,L${rNum}-M${rNum})</f><v>${m.diff.toFixed(2)}</v></c>
                <c r="O${rNum}" s="10" t="inlineStr"><is><t>${escXml(r.obs || '')}</t></is></c>
            </row>`);
        });

        const sheet1Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>
    <col min="1" max="1" width="12" customWidth="1"/>
    <col min="2" max="2" width="11" customWidth="1"/>
    <col min="3" max="11" width="10" customWidth="1"/>
    <col min="12" max="14" width="15" customWidth="1"/>
    <col min="15" max="15" width="32" customWidth="1"/>
  </cols>
  <sheetData>${sheet1Rows.join('')}</sheetData>
  <mergeCells count="2">
    <mergeCell ref="A1:O1"/>
    <mergeCell ref="A2:O2"/>
  </mergeCells>
  <pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;

        // Hoja 2: Arqueo de Fajos + Cierre Ciego Tesorería
        const sheet2Rows = [];
        sheet2Rows.push(`<row r="1" ht="20" customHeight="1"><c r="A1" s="1" t="inlineStr"><is><t>ARQUEO DE FAJOS Y CIERRE CIEGO DE TESORERÍA</t></is></c><c r="B1" s="1"/><c r="C1" s="1"/><c r="D1" s="1"/><c r="E1" s="1"/><c r="F1" s="1"/><c r="G1" s="1"/></row>`);
        sheet2Rows.push(`<row r="2" ht="19" customHeight="1">
            <c r="A2" s="1" t="inlineStr"><is><t>Denominación</t></is></c>
            <c r="B2" s="1" t="inlineStr"><is><t>Billetes Slots</t></is></c>
            <c r="C2" s="1" t="inlineStr"><is><t>Fajos (x100)</t></is></c>
            <c r="D2" s="1" t="inlineStr"><is><t>Pico (u.)</t></is></c>
            <c r="E2" s="1" t="inlineStr"><is><t>Contadora Mesa</t></is></c>
            <c r="F2" s="1" t="inlineStr"><is><t>Dif. Billetes</t></is></c>
            <c r="G2" s="1" t="inlineStr"><is><t>Importe Slots</t></is></c>
        </row>`);

        DENOMS.forEach((d, idx) => {
            const rn = 3 + idx;
            const bills = Math.round(s.colBillCounts[d] || 0);
            const fajos = Math.floor(bills / 100);
            const pico = bills % 100;
            const money = s.colMoneyTotals[d] || 0;
            const ciego = state.arqueoCiego[d];
            const hasCiego = ciego !== null && ciego !== undefined && ciego !== '';
            const ciegoNum = hasCiego ? Math.round(Number(ciego) || 0) : 0;
            const diffB = hasCiego ? (ciegoNum - bills) : 0;

            sheet2Rows.push(`<row r="${rn}" ht="17" customHeight="1">
                <c r="A${rn}" s="5"><v>${d}</v></c>
                <c r="B${rn}" s="6"><v>${bills}</v></c>
                <c r="C${rn}" s="6"><f>INT(B${rn}/100)</f><v>${fajos}</v></c>
                <c r="D${rn}" s="6"><f>MOD(B${rn},100)</f><v>${pico}</v></c>
                ${hasCiego ? `<c r="E${rn}" s="6"><v>${ciegoNum}</v></c>` : `<c r="E${rn}" s="6"/>`}
                <c r="F${rn}" s="6"><f>IF(E${rn}="",0,E${rn}-B${rn})</f><v>${diffB}</v></c>
                <c r="G${rn}" s="7"><v>${money.toFixed(2)}</v></c>
            </row>`);
        });

        const sheet2Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>
    <col min="1" max="6" width="16" customWidth="1"/>
    <col min="7" max="7" width="18" customWidth="1"/>
  </cols>
  <sheetData>${sheet2Rows.join('')}</sheetData>
  <mergeCells count="1"><mergeCell ref="A1:G1"/></mergeCells>
</worksheet>`;

        const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Conteo Slots" sheetId="1" r:id="rId1"/>
    <sheet name="Arqueo y Ciego" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`;

        const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

        const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

        const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

        const blob = buildUncompressedZipBlob([
            { name: '[Content_Types].xml', content: contentTypesXml },
            { name: '_rels/.rels', content: rootRelsXml },
            { name: 'xl/workbook.xml', content: workbookXml },
            { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
            { name: 'xl/styles.xml', content: stylesXml },
            { name: 'xl/worksheets/sheet1.xml', content: sheet1Xml },
            { name: 'xl/worksheets/sheet2.xml', content: sheet2Xml }
        ]);

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Conteo_Slots_${state.sala.replace(/\s+/g, '_')}_${state.fechaConteo}.xlsx`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast('📊 Libro Excel (.xlsx) oficial descargado con fórmulas y 2 hojas.', 'success');
    }

    // =========================================================================
    // ADMINISTRADOR INTERACTIVO DE MÁQUINAS
    // =========================================================================
    let padronDraftItems = [];
    let padronTextMode = false;

    function syncPadronPositionSelect() {
        const sel = $('selectPosicionNuevoSlot');
        if (!sel) return;
        const prevVal = sel.value || '__END__';
        const opts = [
            `<option value="__START__">Al principio (#1 del recorrido)</option>`,
            `<option value="__END__">Al final del recorrido (#${padronDraftItems.length + 1})</option>`,
            ...padronDraftItems.map((it, idx) =>
                `<option value="${idx}">Después de Slot ${escapeHtml(it.slot)} (pos. #${idx + 2})</option>`
            )
        ];
        sel.innerHTML = opts.join('');
        sel.value = [...sel.options].some(o => o.value === prevVal) ? prevVal : '__END__';
    }

    function renderPadronVisualList() {
        const cont = $('padronVisualContainer');
        const lbl = $('padronCountLabel');
        if (lbl) lbl.textContent = `${padronDraftItems.length} máquinas en padrón`;
        syncPadronPositionSelect();
        if (!cont) return;

        const q = normalizeSearchText($('inputBuscarEnPadron')?.value || '');
        const filtered = padronDraftItems
            .map((item, idx) => ({ item, idx }))
            .filter(({ item }) => !q || normalizeSearchText(item.slot).includes(q) || (item.originalSlot && normalizeSearchText(item.originalSlot).includes(q)));

        if (filtered.length === 0) {
            cont.innerHTML = `<div class="py-8 text-center text-xs text-slate-400">No se encontraron máquinas con ese número.</div>`;
            return;
        }

        cont.innerHTML = filtered.map(({ item, idx }) => {
            const renamedBadge = (item.originalSlot && item.originalSlot !== item.slot)
                ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 font-semibold">antes ${escapeHtml(item.originalSlot)}</span>`
                : (!item.originalSlot ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold">nueva</span>` : '');

            return `<div class="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50">
                <div class="flex items-center gap-2 flex-1 min-w-0">
                    <span class="text-[11px] font-mono text-slate-400 w-8 shrink-0">#${idx + 1}</span>
                    <input type="text" data-padron-edit-idx="${idx}" value="${escapeHtml(item.slot)}"
                        class="w-36 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-mono font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500">
                    ${renamedBadge}
                </div>
                <div class="flex items-center gap-1 shrink-0">
                    <button type="button" data-padron-move-up="${idx}" ${idx === 0 ? 'disabled' : ''}
                        class="px-2 py-1 rounded-lg text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 disabled:opacity-30 hover:bg-slate-100 cursor-pointer">↑</button>
                    <button type="button" data-padron-move-down="${idx}" ${idx === padronDraftItems.length - 1 ? 'disabled' : ''}
                        class="px-2 py-1 rounded-lg text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 disabled:opacity-30 hover:bg-slate-100 cursor-pointer">↓</button>
                    <button type="button" data-padron-del="${idx}"
                        class="px-2 py-1 rounded-lg text-xs bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70 hover:bg-rose-100 cursor-pointer">🗑️</button>
                </div>
            </div>`;
        }).join('');
    }

    function openPadronSlotsModal() {
        if (isSheetLocked()) {
            showToast('Desbloquea la planilla antes de modificar el padrón de máquinas.', 'warn');
            return;
        }
        const modal = $('modalPadronSlots');
        const ta = $('textareaPadronSlots');
        if (!modal || !ta) return;

        padronDraftItems = state.rows.map((r, i) => ({
            uid: `row_${i}_${r.slot}`,
            originalSlot: r.slot,
            slot: r.slot,
            sourceRow: r
        }));
        padronTextMode = false;
        $('padronVisualContainer')?.classList.remove('hidden');
        $('padronTextoContainer')?.classList.add('hidden');
        if ($('btnToggleModoTextoPadron')) $('btnToggleModoTextoPadron').textContent = '📝 Edición Masiva por Lista';
        if ($('inputBuscarEnPadron')) $('inputBuscarEnPadron').value = '';
        if ($('inputNuevoSlotNumero')) $('inputNuevoSlotNumero').value = '';

        ta.value = padronDraftItems.map(x => x.slot).join('\n');
        renderPadronVisualList();
        modal.classList.remove('hidden');
        modal.classList.add('flex');
    }

    function closePadronSlotsModal() {
        const modal = $('modalPadronSlots');
        if (!modal) return;
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }

    function addIndividualSlotToDraft() {
        const inp = $('inputNuevoSlotNumero');
        const posSel = $('selectPosicionNuevoSlot');
        if (!inp) return;
        const nuevo = inp.value.trim();
        if (!nuevo) {
            showToast('Escribe el número de la máquina nueva.', 'warn');
            inp.focus();
            return;
        }
        if (padronDraftItems.some(x => normalizeSearchText(x.slot) === normalizeSearchText(nuevo))) {
            showToast(`La máquina ${nuevo} ya existe en el padrón.`, 'warn');
            return;
        }

        const newItem = { uid: `new_${Date.now()}`, originalSlot: null, slot: nuevo, sourceRow: null };
        const posVal = posSel ? posSel.value : '__END__';
        if (posVal === '__START__') padronDraftItems.unshift(newItem);
        else if (posVal === '__END__') padronDraftItems.push(newItem);
        else {
            const afterIdx = Number(posVal);
            if (Number.isInteger(afterIdx) && afterIdx >= 0 && afterIdx < padronDraftItems.length) {
                padronDraftItems.splice(afterIdx + 1, 0, newItem);
            } else {
                padronDraftItems.push(newItem);
            }
        }

        inp.value = '';
        if ($('textareaPadronSlots')) $('textareaPadronSlots').value = padronDraftItems.map(x => x.slot).join('\n');
        renderPadronVisualList();
        showToast(`➕ Máquina ${nuevo} añadida. Pulsa Guardar Padrón para aplicar.`, 'success');
    }

    async function applyAndSavePadronSlots() {
        let finalDraft = [];
        if (padronTextMode) {
            const ta = $('textareaPadronSlots');
            const byCurrentSlot = new Map();
            padronDraftItems.forEach(it => byCurrentSlot.set(normalizeSearchText(it.slot), it));
            const seen = new Set();
            (ta?.value || '').split(/[\r\n,;\t]+/).forEach(raw => {
                const s = raw.trim();
                const k = normalizeSearchText(s);
                if (s && !seen.has(k)) {
                    seen.add(k);
                    const prev = byCurrentSlot.get(k);
                    finalDraft.push(prev ? Object.assign({}, prev, { slot: s }) : { uid: `txt_${s}`, originalSlot: null, slot: s, sourceRow: null });
                }
            });
        } else {
            const seen = new Set();
            for (let i = 0; i < padronDraftItems.length; i++) {
                const s = String(padronDraftItems[i].slot || '').trim();
                if (!s) {
                    showToast(`La fila #${i + 1} tiene el número vacío.`, 'error');
                    return;
                }
                const key = normalizeSearchText(s);
                if (seen.has(key)) {
                    showToast(`El número de máquina "${s}" está duplicado.`, 'error');
                    return;
                }
                seen.add(key);
                finalDraft.push(Object.assign({}, padronDraftItems[i], { slot: s }));
            }
        }

        if (finalDraft.length === 0) {
            showToast('La lista de máquinas no puede quedar vacía.', 'error');
            return;
        }

        pushUndoSnapshot('Actualización de padrón de máquinas');
        const fallbackMap = new Map();
        state.rows.forEach(r => fallbackMap.set(normalizeSearchText(r.slot), r));

        state.rows = finalDraft.map((item, idx) => {
            const prevRow = item.sourceRow || fallbackMap.get(normalizeSearchText(item.slot));
            if (prevRow) {
                const copyDenoms = {};
                DENOMS.forEach(d => { copyDenoms[d] = Number(prevRow.denoms[d]) || 0; });
                return {
                    slot: item.slot,
                    orden: idx,
                    estado: prevRow.estado || 'normal',
                    denoms: copyDenoms,
                    punta: Number(prevRow.punta) || 0,
                    obs: String(prevRow.obs || '')
                };
            }
            return createEmptyRow(item.slot, idx);
        });

        const cleanSlotsList = state.rows.map(r => r.slot);
        renderMainTable();
        recalculateAllMetrics(true);
        scheduleDraftSave();

        let savedCloud = false;
        if (window.CCTVCatalogos && typeof window.CCTVCatalogos.saveSlotsOrdenSala === 'function') {
            savedCloud = await window.CCTVCatalogos.saveSlotsOrdenSala(cleanSlotsList);
        }

        closePadronSlotsModal();
        showToast(savedCloud
            ? `✅ Padrón actualizado (${cleanSlotsList.length} máquinas) y guardado en Supabase.`
            : `✅ Padrón aplicado (${cleanSlotsList.length} máquinas).`, 'success');
    }

    // =========================================================================
    // ACTA FORMAL CCTV + REGISTRO EN BITÁCORA + CSV SECUNDARIO
    // =========================================================================
    function buildFormalCCTVReportText() {
        const s = computeGlobalSummary();
        const fechaLat = formatDateLat(state.fechaConteo || todayISO());
        const horarioStr = (state.horaInicio || state.horaFin)
            ? `${state.horaInicio || '--:--'} a ${state.horaFin || '--:--'} Hs.`
            : 'Sin especificar';

        const diffRows = [];
        const obsRows = [];
        const fservRows = [];
        state.rows.forEach(r => {
            const m = computeRowMetrics(r);
            if (m.hasDiff) diffRows.push({ r, m });
            if (m.hasObs) obsRows.push({ r, m });
            if (m.isFueraServicio) fservRows.push(r.slot);
        });

        const lines = [
            `📊 ACTA DE CONTEO Y CONCILIACIÓN DE SLOTS — ${state.sala.toUpperCase()}`,
            `Fecha: ${fechaLat} | Operativo: ${state.turno} | Horario: ${horarioStr}${state.actaCerrada ? ' | [ACTA FIRMADA]' : ''}`,
            state.responsables ? `Personal interviniente: ${formatProperName(state.responsables)}` : null,
            `------------------------------------------------------------`,
            `• Avance del parque: ${s.maquinasContadas} de ${s.totalMaquinas} relevadas (${s.maquinasConEfectivo} con efvo · ${s.maquinasCeroConfirmado} en $0 Real · ${s.maquinasFueraServicio} F/Servicio)`,
            `• Total Recaudado (Conteo Físico): ${formatMoney(s.totalContado)} (${fmtInt.format(s.totalBilletes)} billetes)`,
            `• Total Punta Preliminar (Sistema): ${formatMoney(s.totalPunta)}`,
            `• Diferencia Neta (Contado - Punta): ${formatSignedMoney(s.totalDiferencia)}`,
            `------------------------------------------------------------`,
            `DESGLOSE POR DENOMINACIÓN:`,
            ...DENOMS.filter(d => s.colMoneyTotals[d] > 0).map(d =>
                `  - $${fmtInt.format(d)}: ${fmtInt.format(s.colBillCounts[d])} billetes (${Math.floor(s.colBillCounts[d] / 100)} fajos + ${s.colBillCounts[d] % 100} u.) = ${formatMoney(s.colMoneyTotals[d])}`
            )
        ].filter(Boolean);

        // Incluir resultado de Cierre Ciego si se cargó
        const ciegoLoaded = DENOMS.some(d => state.arqueoCiego[d] !== null && state.arqueoCiego[d] !== undefined && state.arqueoCiego[d] !== '');
        if (ciegoLoaded) {
            let difCiegoPesos = 0;
            DENOMS.forEach(d => {
                const cVal = state.arqueoCiego[d];
                if (cVal !== null && cVal !== undefined && cVal !== '') {
                    difCiegoPesos += (Math.round(Number(cVal) || 0) - Math.round(s.colBillCounts[d] || 0)) * d;
                }
            });
            lines.push(`• Cruce Ciego Contadora Tesorería: ${Math.abs(difCiegoPesos) < 1 ? 'CUADRE EXACTO ($0)' : `DESVÍO ${formatSignedMoney(difCiegoPesos)}`}`);
        }

        if (diffRows.length > 0) {
            lines.push(`------------------------------------------------------------`);
            lines.push(`⚠️ MÁQUINAS CON DIFERENCIA CONTRA PUNTA (${diffRows.length}):`);
            diffRows.forEach(({ r, m }) => {
                const reincTxt = m.reinc.isReincidente ? ` [🔁 Reincidente ${m.reinc.totalOccurrences}x]` : '';
                lines.push(`  • Slot ${r.slot}: Contado ${formatMoney(m.subtotal)} | Punta ${formatMoney(m.punta)} | Dif: ${formatSignedMoney(m.diff)}${reincTxt}${r.obs ? ` (${r.obs})` : ''}`);
            });
        } else {
            lines.push(`• Conciliación contra Punta Preliminar: SIN DIFERENCIAS ($0).`);
        }

        if (fservRows.length > 0) {
            lines.push(`• Máquinas Fuera de Servicio / Sin Stacker (${fservRows.length}): ${fservRows.join(', ')}`);
        }

        if (obsRows.length > 0) {
            lines.push(`------------------------------------------------------------`);
            lines.push(`📝 OBSERVACIONES DE CONTEO (${obsRows.length}):`);
            obsRows.forEach(({ r, m }) => {
                lines.push(`  • Slot ${r.slot} (${formatMoney(m.subtotal)}): ${r.obs}`);
            });
        }

        if (state.notasGenerales && state.notasGenerales.trim()) {
            lines.push(`------------------------------------------------------------`);
            lines.push(`Notas Generales CCTV: ${state.notasGenerales.trim()}`);
        }

        return lines.join('\n');
    }

    async function generateAndSendReportToBitacora() {
        const texto = buildFormalCCTVReportText();
        const s = computeGlobalSummary();

        if ($('textareaActaPreview')) $('textareaActaPreview').value = texto;
        const modal = $('modalActaPreview');
        if (modal) {
            modal.classList.remove('hidden');
            modal.classList.add('flex');
        }

        try { await navigator.clipboard.writeText(texto); } catch (e) {}

        if (!state.actaCerrada) {
            await saveToSupabaseCloud(true);
        }

        if (window.CCTVBitacora && typeof window.CCTVBitacora.registrar === 'function') {
            await window.CCTVBitacora.registrar({
                modulo: 'Conteo de Slots · Recaudación',
                categoria: 'Pagos y Valores',
                sala: state.sala || 'Casino Boulevard',
                fecha_evento: state.fechaConteo || todayISO(),
                hora_evento: state.horaFin || state.horaInicio || nowHHMM(),
                resumen: `Conteo Slots (${s.maquinasContadas}/${s.totalMaquinas}) · Total ${formatMoney(s.totalContado)} · Dif ${formatSignedMoney(s.totalDiferencia)}`,
                texto_reporte: texto,
                monto_principal: s.totalContado,
                es_compartido: state.esCompartido,
                datos_extra: {
                    cloud_conteo_id: state.cloudId,
                    acta_cerrada: state.actaCerrada,
                    total_punta: s.totalPunta,
                    total_diferencia: s.totalDiferencia,
                    maquinas_con_diferencia: s.maquinasConDiferencia
                }
            });
        }

        showToast('📋 Acta copiada al portapapeles y archivada en Bitácora CCTV.', 'success');
    }

    function exportToExcelCSV() {
        const s = computeGlobalSummary();
        const sep = ';';
        const lines = [];

        lines.push([
            'CONTEO SLOTS',
            `Fecha: ${state.fechaConteo}`,
            `Sala: ${state.sala}`,
            `Relevadas: ${s.maquinasContadas}/${s.totalMaquinas}`,
            `Total Contado: ${s.totalContado}`,
            `Total Punta: ${s.totalPunta}`,
            `Diferencia: ${s.totalDiferencia}`
        ].map(sanitizeCsvCell).join(sep));

        lines.push(['SLOT NO.', 'Estado', ...DENOMS.map(String), 'Subtotal', 'Observaciones', 'Dif. C/Punta', 'Punta Preliminar'].join(sep));

        state.rows.forEach(r => {
            const m = computeRowMetrics(r);
            const est = m.isCountedCash ? 'Contada' : (m.isZeroConfirmed ? '$0 Real' : (m.isFueraServicio ? 'F/Serv' : 'Pendiente'));
            lines.push([
                sanitizeCsvCell(r.slot),
                est,
                ...DENOMS.map(d => String(Number(r.denoms[d]) || 0)),
                String(m.subtotal),
                sanitizeCsvCell(r.obs || ''),
                String(m.diff),
                String(m.punta)
            ].join(sep));
        });

        const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Conteo_Slots_${state.sala.replace(/\s+/g, '_')}_${state.fechaConteo}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast('📥 Archivo CSV descargado.', 'success');
    }

    function switchModoEntrada(targetMode) {
        if (targetMode === state.modoEntrada) return;
        if (isSheetLocked()) {
            showToast('Desbloquea la planilla antes de cambiar el modo de entrada.', 'warn');
            return;
        }
        const hasValues = state.rows.some(r => DENOMS.some(d => (Number(r.denoms[d]) || 0) > 0));
        pushUndoSnapshot(`Cambio modo a ${targetMode}`);
        if (hasValues) {
            state.rows.forEach(r => {
                DENOMS.forEach(d => {
                    const v = Number(r.denoms[d]) || 0;
                    if (v <= 0) return;
                    if (state.modoEntrada === 'billetes' && targetMode === 'pesos') r.denoms[d] = v * d;
                    else if (state.modoEntrada === 'pesos' && targetMode === 'billetes') r.denoms[d] = Math.round((v / d) * 100) / 100;
                });
            });
        }
        state.modoEntrada = targetMode;
        syncToolbarStateUI();
        renderMainTable();
        recalculateAllMetrics(true);
        scheduleDraftSave();
        showToast(targetMode === 'billetes' ? 'Modo Cantidad de Billetes activado.' : 'Modo Monto en Pesos ($) activado.');
    }

    function startNewBlankSheet() {
        if (!confirm('¿Iniciar una nueva planilla limpia para un nuevo conteo? (Los conteos guardados en Supabase permanecen intactos en el Historial).')) {
            return;
        }
        const catalogSlots = (window.CCTVCatalogos && window.CCTVCatalogos.getSlotsOrdenSala()) || [];
        const currentOrder = catalogSlots.length > 0 ? catalogSlots : state.rows.map(r => r.slot);

        state.cloudId = null;
        state.fechaConteo = todayISO();
        state.horaInicio = nowHHMM();
        state.horaFin = '';
        state.notasGenerales = '';
        state.modoLectura = false;
        state.actaCerrada = false;
        state.cerradaAt = null;
        state.cerradaPor = '';
        state.reabiertaVeces = 0;
        state.historialCambios = [];
        state.arqueoCiego = createEmptyCiegoMap();
        state.rows = buildInitialRows(currentOrder);
        state.undoStack = [];
        state.dirtyCloud = false;

        syncToolbarStateUI();
        renderMainTable();
        recalculateAllMetrics(true);
        fetchReincidenciasSala();
        try { localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(serializeCurrentState())); } catch (e) {}
        showToast('✨ Nueva planilla de conteo iniciada.', 'success');
    }

    // =========================================================================
    // AUTOCOMPLETADO PRIVADO DE PERSONAL Y PADRÓN DESDE SUPABASE
    // =========================================================================
    let responsablesCatalogList = [];
    let respActiveIndex = -1;

    function hydrateCatalogsData() {
        if (!window.CCTVCatalogos) return;
        const byNorm = new Map();
        ['tesoro_staff', 'control_interno', 'supervisores', 'encargados', 'caja_empleados', 'desemp_raw'].forEach(grupo => {
            const arr = window.CCTVCatalogos.getPersonal(grupo);
            if (!Array.isArray(arr)) return;
            arr.forEach(item => {
                let rawNombre = typeof item === 'string' ? item : (item && (item.nombre || item.name));
                if (!rawNombre) return;
                rawNombre = String(rawNombre).split(' / ')[0].replace(/\s+-\s+\d+\s*$/, '').trim();
                if (!rawNombre) return;
                const proper = formatProperName(rawNombre);
                const key = normalizeSearchText(proper);
                if (key && !byNorm.has(key)) byNorm.set(key, { nombre: proper, norm: key });
            });
        });

        responsablesCatalogList = Array.from(byNorm.values()).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
        const datalist = $('datalistResponsablesSlots');
        if (datalist) {
            datalist.innerHTML = responsablesCatalogList.map(p => `<option value="${escapeHtml(p.nombre)}"></option>`).join('');
        }

        const slotsCloud = window.CCTVCatalogos.getSlotsOrdenSala();
        if (slotsCloud.length > 0 && !state.cloudId) {
            const anyTouched = state.rows.some(r => r.punta > 0 || r.estado !== 'normal' || (r.obs && r.obs.trim()) || DENOMS.some(d => (Number(r.denoms[d]) || 0) > 0));
            if (!anyTouched && slotsCloud.join('|') !== state.rows.map(r => r.slot).join('|')) {
                state.rows = buildInitialRows(slotsCloud);
                renderMainTable();
                recalculateAllMetrics(true);
            }
        }
        fetchReincidenciasSala();
    }

    function getResponsablesMatches(fullInputVal) {
        const parts = String(fullInputVal || '').split(/([,;/])/);
        const lastToken = (parts[parts.length - 1] || '').trim();
        const q = normalizeSearchText(lastToken);
        if (!q) return [];
        const alreadyIncluded = new Set(parts.slice(0, -1).filter((_, idx) => idx % 2 === 0).map(s => normalizeSearchText(s)).filter(Boolean));

        const starts = [];
        const contains = [];
        responsablesCatalogList.forEach(p => {
            if (alreadyIncluded.has(p.norm) || p.norm === q) return;
            if (p.norm.startsWith(q) || p.norm.split(/\s+/).some(w => w.startsWith(q))) starts.push(p);
            else if (p.norm.includes(q)) contains.push(p);
        });
        return [...starts, ...contains].slice(0, 10);
    }

    function renderResponsablesDropdown() {
        const inp = $('inputResponsables');
        const menu = $('dropdownResponsablesSlots');
        if (!inp || !menu) return;
        const matches = getResponsablesMatches(inp.value);
        if (matches.length === 0) {
            menu.classList.add('hidden');
            respActiveIndex = -1;
            return;
        }
        if (respActiveIndex >= matches.length || respActiveIndex < 0) respActiveIndex = 0;
        menu.innerHTML = matches.map((p, idx) => {
            const cls = idx === respActiveIndex
                ? 'bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300'
                : 'hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-800 dark:text-slate-200';
            return `<button type="button" data-resp-pick="${escapeHtml(p.nombre)}" class="w-full text-left px-3 py-2 text-xs font-semibold transition cursor-pointer ${cls}">👤 ${escapeHtml(p.nombre)}</button>`;
        }).join('');
        menu.classList.remove('hidden');
    }

    function pickResponsableFromDropdown(chosenName) {
        const inp = $('inputResponsables');
        const menu = $('dropdownResponsablesSlots');
        if (!inp || !chosenName) return;
        const parts = String(inp.value || '').split(/([,;/])/);
        parts[parts.length - 1] = (parts.length > 1 ? ' ' : '') + chosenName;
        inp.value = formatProperName(parts.join('')) + ', ';
        state.responsables = formatProperName(parts.join(''));
        menu?.classList.add('hidden');
        respActiveIndex = -1;
        recalculateAllMetrics();
        scheduleDraftSave();
        inp.focus();
    }

    function applyWideScreenPreference(isWide) {
        state.wideMode = Boolean(isWide);
        const mainCard = $('conteoMainContainer');
        if (mainCard) mainCard.style.maxWidth = state.wideMode ? '97vw' : '';
        const btn = $('btnToggleWideScreen');
        if (btn) btn.textContent = state.wideMode ? '🗗 Vista Estándar' : '↔️ Pantalla Ancha';
        try { localStorage.setItem(WIDE_PREF_KEY, state.wideMode ? '1' : '0'); } catch (e) {}
    }

    // =========================================================================
    // ENLACE DE EVENTOS DOM
    // =========================================================================
    function bindAllEvents() {
        const tbody = $('tbodyConteoSlots');
        if (tbody) {
            tbody.addEventListener('click', (e) => {
                const stateBtn = e.target.closest('[data-cycle-slot-state]');
                if (stateBtn) {
                    cycleRowMachineState(Number(stateBtn.getAttribute('data-cycle-slot-state')));
                }
            });

            tbody.addEventListener('focusin', (e) => {
                const tr = e.target.closest('tr[data-tr-idx]');
                document.querySelectorAll('#tbodyConteoSlots tr.row-focused').forEach(el => el.classList.remove('row-focused'));
                if (tr) tr.classList.add('row-focused');

                if (!isSheetLocked()) {
                    if (e.target.classList.contains('slot-cell-input')) {
                        e.target.select();
                    }
                    if (e.target && e.target.hasAttribute('data-row-idx')) {
                        const rIdx = Number(e.target.getAttribute('data-row-idx'));
                        e.target._beforeEditSnapshot = e.target.value;

                        // Item 7: Mostrar barra rápida de chips al enfocar Observaciones
                        if (e.target.getAttribute('data-col-type') === 'obs') {
                            activeObsRowIdx = rIdx;
                            if ($('quickObsTargetSlot')) $('quickObsTargetSlot').textContent = `Slot ${state.rows[rIdx]?.slot || ''}`;
                            $('quickObsChipsBar')?.classList.remove('hidden');
                        }
                    }
                }
            });

            tbody.addEventListener('focusout', (e) => {
                if (isSheetLocked()) return;
                const inp = e.target;
                if (!inp || !inp.hasAttribute('data-row-idx')) return;
                const idx = Number(inp.getAttribute('data-row-idx'));
                const colType = inp.getAttribute('data-col-type');
                const row = state.rows[idx];
                if (!row) return;

                let formattedAfter = inp.value;
                if (colType === 'denom') {
                    const denom = Number(inp.getAttribute('data-denom'));
                    formattedAfter = formatCellInputAR(Number(row.denoms[denom]) || 0, state.modoEntrada === 'billetes');
                    inp.value = formattedAfter;
                } else if (colType === 'punta') {
                    formattedAfter = formatCellInputAR(Number(row.punta) || 0, false);
                    inp.value = formattedAfter;
                }

                // Item 8: Si el acta fue reabierta, auditar cada modificación antes -> después
                if (state.reabiertaVeces > 0 && inp._beforeEditSnapshot !== undefined && inp._beforeEditSnapshot !== formattedAfter) {
                    const colLabel = colType === 'denom'
                        ? `$${fmtInt.format(Number(inp.getAttribute('data-denom')))}`
                        : (colType === 'punta' ? 'Punta Prelim.' : 'Observación');
                    appendAuditLog('EDICION_CELDA', `Slot ${row.slot} · ${colLabel}: "${inp._beforeEditSnapshot || '0'}" → "${formattedAfter || '0'}"`);
                    scheduleDraftSave();
                }
            });

            tbody.addEventListener('input', (e) => {
                if (isSheetLocked()) return;
                const inp = e.target;
                if (!inp || !inp.hasAttribute('data-row-idx')) return;
                const idx = Number(inp.getAttribute('data-row-idx'));
                const colType = inp.getAttribute('data-col-type');
                const row = state.rows[idx];
                if (!row) return;

                if (colType === 'denom') {
                    const cleaned = inp.value.replace(/[^0-9.,]/g, '');
                    if (cleaned !== inp.value) inp.value = cleaned;
                    const denom = Number(inp.getAttribute('data-denom'));
                    const val = Math.max(0, parseFlexibleNumber(cleaned, state.modoEntrada === 'billetes'));
                    row.denoms[denom] = val;
                    if (val > 0 && row.estado !== 'normal') row.estado = 'normal';
                    inp.classList.toggle('has-nonzero', val > 0);
                    inp.classList.toggle('invalid-multiple', state.modoEntrada === 'pesos' && val > 0 && val % denom !== 0);
                } else if (colType === 'punta') {
                    const cleaned = inp.value.replace(/[^0-9.,]/g, '');
                    if (cleaned !== inp.value) inp.value = cleaned;
                    const val = Math.max(0, parseFlexibleNumber(cleaned, false));
                    row.punta = val;
                    inp.classList.toggle('has-nonzero', val > 0);
                } else if (colType === 'obs') {
                    row.obs = inp.value;
                    inp.classList.toggle('font-semibold', Boolean(row.obs.trim()));
                }

                updateSingleRowDOM(idx);
                recalculateAllMetrics();
                scheduleDraftSave();
            });

            tbody.addEventListener('keydown', handleGridKeydown);
            tbody.addEventListener('paste', handleGridPaste);
        }

        // Item 7: Clic en chips de observación rápida
        $('quickObsChipsBar')?.addEventListener('mousedown', (e) => {
            const chip = e.target.closest('[data-quick-obs]');
            if (!chip) return;
            e.preventDefault();
            if (isSheetLocked() || activeObsRowIdx === null || !state.rows[activeObsRowIdx]) return;

            const row = state.rows[activeObsRowIdx];
            const tagText = chip.getAttribute('data-quick-obs') || '';
            const beforeObs = row.obs || '';
            if (!normalizeSearchText(beforeObs).includes(normalizeSearchText(tagText))) {
                row.obs = beforeObs.trim() ? `${beforeObs.trim()} · ${tagText}` : tagText;
            }
            if (chip.getAttribute('data-mark-fserv') === '1' && !computeRowMetrics(row).isCountedCash) {
                row.estado = 'fuera_servicio';
            }
            if (state.reabiertaVeces > 0) {
                appendAuditLog('EDICION_CELDA', `Slot ${row.slot} · Observación rápida: "${beforeObs}" → "${row.obs}"`);
            }

            const obsInp = document.querySelector(`input[data-row-idx="${activeObsRowIdx}"][data-col-type="obs"]`);
            if (obsInp) {
                obsInp.value = row.obs;
                obsInp.classList.add('font-semibold');
                obsInp.focus();
            }
            updateSingleRowDOM(activeObsRowIdx);
            recalculateAllMetrics();
            scheduleDraftSave();
        });

        $('btnCloseQuickObsBar')?.addEventListener('click', () => {
            $('quickObsChipsBar')?.classList.add('hidden');
        });

        // Item 5: Eventos de Cierre Ciego en tabla de Arqueo Tesorería
        const tbodyFajos = $('tbodyArqueoFajos');
        if (tbodyFajos) {
            tbodyFajos.addEventListener('input', (e) => {
                if (isSheetLocked()) return;
                const inp = e.target.closest('[data-ciego-denom]');
                if (!inp) return;
                const denom = Number(inp.getAttribute('data-ciego-denom'));
                const cleaned = inp.value.replace(/[^0-9.,]/g, '');
                if (cleaned !== inp.value) inp.value = cleaned;
                state.arqueoCiego[denom] = cleaned === '' ? null : Math.max(0, parseFlexibleNumber(cleaned, true));
                renderFajosAndCiegoTable(computeGlobalSummary(), true);
                scheduleDraftSave();
            });

            tbodyFajos.addEventListener('focusout', (e) => {
                const inp = e.target.closest('[data-ciego-denom]');
                if (!inp) return;
                const denom = Number(inp.getAttribute('data-ciego-denom'));
                const v = state.arqueoCiego[denom];
                inp.value = (v !== null && v !== undefined && v !== '') ? fmtInt.format(Math.round(Number(v))) : '';
            });
        }

        $('btnLimpiarCiego')?.addEventListener('click', () => {
            if (isSheetLocked()) return;
            state.arqueoCiego = createEmptyCiegoMap();
            renderFajosAndCiegoTable(computeGlobalSummary(), false);
            scheduleDraftSave();
            showToast('Columna de Cierre Ciego reiniciada.');
        });

        // Campos de cabecera de la ficha
        const bindField = (id, prop, transform, onExtra) => {
            const el = $(id);
            if (!el) return;
            const handler = () => {
                state[prop] = transform ? transform(el.value) : el.value;
                if (onExtra) onExtra();
                recalculateAllMetrics();
                scheduleDraftSave();
            };
            el.addEventListener('input', handler);
            el.addEventListener('change', handler);
        };

        bindField('inputFechaConteo', 'fechaConteo');
        bindField('selectSalaConteo', 'sala', null, () => fetchReincidenciasSala());
        bindField('selectTurnoConteo', 'turno');
        bindField('inputHoraInicio', 'horaInicio');
        bindField('inputHoraFin', 'horaFin');
        bindField('inputResponsables', 'responsables', v => v.replace(/,\s*$/, '').trim());
        bindField('inputNotasGenerales', 'notasGenerales');
        bindField('inputUmbralAlerta', 'umbralAlerta', v => Math.max(0, parseFlexibleNumber(v, false)));

        $('inputUmbralAlerta')?.addEventListener('blur', (e) => {
            e.target.value = fmtARS.format(Number(state.umbralAlerta) || 0);
            fetchReincidenciasSala();
        });

        // Autocompletado multi-persona #inputResponsables
        const inpResp = $('inputResponsables');
        const menuResp = $('dropdownResponsablesSlots');
        if (inpResp && menuResp) {
            inpResp.addEventListener('input', () => { respActiveIndex = 0; renderResponsablesDropdown(); });
            inpResp.addEventListener('focus', () => { if (inpResp.value.trim()) renderResponsablesDropdown(); });
            inpResp.addEventListener('blur', () => {
                setTimeout(() => {
                    menuResp.classList.add('hidden');
                    const cleaned = formatProperName(inpResp.value.replace(/[,;\s]+$/, ''));
                    if (cleaned !== inpResp.value) {
                        inpResp.value = cleaned;
                        state.responsables = cleaned;
                        scheduleDraftSave();
                    }
                }, 160);
            });
            inpResp.addEventListener('keydown', (e) => {
                if (menuResp.classList.contains('hidden')) return;
                const matches = getResponsablesMatches(inpResp.value);
                if (!matches.length) return;
                if (e.key === 'ArrowDown') { e.preventDefault(); respActiveIndex = (respActiveIndex + 1) % matches.length; renderResponsablesDropdown(); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); respActiveIndex = (respActiveIndex - 1 + matches.length) % matches.length; renderResponsablesDropdown(); }
                else if (e.key === 'Enter' && matches[respActiveIndex]) { e.preventDefault(); pickResponsableFromDropdown(matches[respActiveIndex].nombre); }
                else if (e.key === 'Escape') menuResp.classList.add('hidden');
            });
            menuResp.addEventListener('mousedown', (e) => {
                const btn = e.target.closest('[data-resp-pick]');
                if (!btn) return;
                e.preventDefault();
                pickResponsableFromDropdown(btn.getAttribute('data-resp-pick'));
            });
        }

        $('btnSetHoraInicioNow')?.addEventListener('click', () => {
            if (state.actaCerrada) return;
            state.horaInicio = nowHHMM();
            if ($('inputHoraInicio')) $('inputHoraInicio').value = state.horaInicio;
            recalculateAllMetrics();
            scheduleDraftSave();
        });

        $('btnSetHoraFinNow')?.addEventListener('click', () => {
            if (state.actaCerrada) return;
            state.horaFin = nowHHMM();
            if ($('inputHoraFin')) $('inputHoraFin').value = state.horaFin;
            recalculateAllMetrics();
            scheduleDraftSave();
        });

        $('checkCompartirEquipo')?.addEventListener('change', (e) => {
            state.esCompartido = e.target.checked;
            scheduleDraftSave();
        });

        $('btnToggleModoLectura')?.addEventListener('click', () => {
            if (state.actaCerrada) {
                showToast('El acta está firmada. Usa "🔓 Reabrir Acta" si necesitas editar.', 'warn');
                return;
            }
            state.modoLectura = !state.modoLectura;
            syncToolbarStateUI();
            renderMainTable();
            recalculateAllMetrics(true);
            scheduleDraftSave();
            showToast(state.modoLectura ? '🔒 MODO LECTURA activado.' : '✏️ MODO CARGA DE DATOS activado.');
        });

        $('btnEntradaBilletes')?.addEventListener('click', () => switchModoEntrada('billetes'));
        $('btnEntradaPesos')?.addEventListener('click', () => switchModoEntrada('pesos'));
        $('btnConfirmarCerosRestantes')?.addEventListener('click', confirmarCerosRestantesEnBloque);

        // Modal Cargar Punta + Drag & Drop Excel
        $('btnOpenCargarPunta')?.addEventListener('click', openCargarPuntaModal);
        $('btnHeaderCargarPunta')?.addEventListener('click', openCargarPuntaModal);
        $('btnCloseCargarPunta')?.addEventListener('click', closeCargarPuntaModal);
        $('btnApplyImportPunta')?.addEventListener('click', processBulkPuntaImport);
        $('textareaImportPunta')?.addEventListener('input', updateImportPreviewSummary);

        $('inputFileImportPunta')?.addEventListener('change', (e) => {
            const file = e.target.files && e.target.files[0];
            if (file) handleImportFileObject(file);
        });

        $('selectHojaExcelImport')?.addEventListener('change', (e) => {
            loadSelectedWorkbookSheet(e.target.value);
        });

        const dz = $('dropzoneArchivoPunta');
        if (dz) {
            ['dragenter', 'dragover'].forEach(evName => {
                dz.addEventListener(evName, (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    dz.classList.add('dropzone-active');
                });
            });
            ['dragleave', 'drop'].forEach(evName => {
                dz.addEventListener(evName, (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    dz.classList.remove('dropzone-active');
                });
            });
            dz.addEventListener('drop', (e) => {
                const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
                if (file) handleImportFileObject(file);
            });
        }

        // Búsqueda, filtros, orden y vista
        $('inputBuscarSlot')?.addEventListener('input', (e) => {
            state.busqueda = e.target.value.trim();
            renderMainTable();
        });

        document.querySelectorAll('[data-slot-filter]').forEach(btn => {
            btn.addEventListener('click', () => {
                state.filtroActivo = btn.getAttribute('data-slot-filter') || 'all';
                syncToolbarStateUI();
                renderMainTable();
            });
        });

        $('selectOrdenSlots')?.addEventListener('change', (e) => {
            state.ordenActivo = e.target.value;
            renderMainTable();
        });

        $('btnToggleWideScreen')?.addEventListener('click', () => applyWideScreenPreference(!state.wideMode));
        $('btnToggleExpandHeight')?.addEventListener('click', () => {
            state.expandedHeight = !state.expandedHeight;
            syncToolbarStateUI();
            const btn = $('btnToggleExpandHeight');
            if (btn) btn.textContent = state.expandedHeight ? '↕️ Compactar Alto' : `↕️ Desplegar ${state.rows.length} Filas`;
        });

        $('btnUndoSlots')?.addEventListener('click', undoLastAction);

        // Nube, Firma, Auditoría, Historial y Estadísticas
        $('btnGuardarNubeSlots')?.addEventListener('click', () => saveToSupabaseCloud(false));
        $('btnCerrarFirmarActa')?.addEventListener('click', toggleCerrarReabrirActa);
        $('btnVerBitacoraCambios')?.addEventListener('click', openBitacoraActaModal);
        $('btnCerrarBitacoraActa')?.addEventListener('click', () => {
            const m = $('modalBitacoraActa');
            if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
        });

        $('btnAbrirHistorialNube')?.addEventListener('click', openCloudHistoryModal);
        $('btnCerrarHistorialNube')?.addEventListener('click', closeCloudHistoryModal);
        $('btnRefrescarHistorialNube')?.addEventListener('click', refreshCloudHistoryList);
        $('histFiltroSala')?.addEventListener('change', refreshCloudHistoryList);
        $('histFiltroMes')?.addEventListener('change', refreshCloudHistoryList);
        $('btnTabHistLista')?.addEventListener('click', () => switchHistoryModalTab('lista'));
        $('btnTabHistStats')?.addEventListener('click', () => switchHistoryModalTab('stats'));

        $('histTabListaPane')?.addEventListener('click', (e) => {
            const loadBtn = e.target.closest('[data-hist-load]');
            if (loadBtn) { loadRecordByIdFromCloud(loadBtn.getAttribute('data-hist-load')); return; }
            const delBtn = e.target.closest('[data-hist-del]');
            if (delBtn) deleteRecordByIdFromCloud(delBtn.getAttribute('data-hist-del'));
        });

        // Padrón de máquinas
        $('btnAbrirPadronSlots')?.addEventListener('click', openPadronSlotsModal);
        $('btnCerrarPadronSlots')?.addEventListener('click', closePadronSlotsModal);
        $('btnGuardarPadronSlots')?.addEventListener('click', applyAndSavePadronSlots);
        $('btnAgregarMaquinaIndividual')?.addEventListener('click', addIndividualSlotToDraft);
        $('inputNuevoSlotNumero')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addIndividualSlotToDraft(); } });
        $('inputBuscarEnPadron')?.addEventListener('input', renderPadronVisualList);

        $('btnToggleModoTextoPadron')?.addEventListener('click', () => {
            padronTextMode = !padronTextMode;
            const vis = $('padronVisualContainer');
            const txt = $('padronTextoContainer');
            const ta = $('textareaPadronSlots');
            const btn = $('btnToggleModoTextoPadron');
            if (padronTextMode) {
                if (ta) ta.value = padronDraftItems.map(x => x.slot).join('\n');
                vis?.classList.add('hidden');
                txt?.classList.remove('hidden');
                if (btn) btn.textContent = '📋 Volver a Vista Interactiva';
            } else {
                const bySlot = new Map();
                padronDraftItems.forEach(it => bySlot.set(normalizeSearchText(it.slot), it));
                const seen = new Set();
                const rebuilt = [];
                (ta?.value || '').split(/[\r\n,;\t]+/).forEach(raw => {
                    const s = raw.trim();
                    const k = normalizeSearchText(s);
                    if (s && !seen.has(k)) {
                        seen.add(k);
                        const prev = bySlot.get(k);
                        rebuilt.push(prev ? Object.assign({}, prev, { slot: s }) : { uid: `txt_${s}`, originalSlot: null, slot: s, sourceRow: null });
                    }
                });
                if (rebuilt.length > 0) padronDraftItems = rebuilt;
                txt?.classList.add('hidden');
                vis?.classList.remove('hidden');
                if (btn) btn.textContent = '📝 Edición Masiva por Lista';
                renderPadronVisualList();
            }
        });

        $('padronVisualContainer')?.addEventListener('input', (e) => {
            const inp = e.target.closest('[data-padron-edit-idx]');
            if (!inp) return;
            const idx = Number(inp.getAttribute('data-padron-edit-idx'));
            if (padronDraftItems[idx]) {
                padronDraftItems[idx].slot = inp.value.trim();
                syncPadronPositionSelect();
            }
        });

        $('padronVisualContainer')?.addEventListener('click', (e) => {
            const upBtn = e.target.closest('[data-padron-move-up]');
            if (upBtn) {
                const idx = Number(upBtn.getAttribute('data-padron-move-up'));
                if (idx > 0 && idx < padronDraftItems.length) {
                    const tmp = padronDraftItems[idx - 1];
                    padronDraftItems[idx - 1] = padronDraftItems[idx];
                    padronDraftItems[idx] = tmp;
                    renderPadronVisualList();
                }
                return;
            }
            const downBtn = e.target.closest('[data-padron-move-down]');
            if (downBtn) {
                const idx = Number(downBtn.getAttribute('data-padron-move-down'));
                if (idx >= 0 && idx < padronDraftItems.length - 1) {
                    const tmp = padronDraftItems[idx + 1];
                    padronDraftItems[idx + 1] = padronDraftItems[idx];
                    padronDraftItems[idx] = tmp;
                    renderPadronVisualList();
                }
                return;
            }
            const delBtn = e.target.closest('[data-padron-del]');
            if (delBtn) {
                const idx = Number(delBtn.getAttribute('data-padron-del'));
                const targetItem = padronDraftItems[idx];
                if (!targetItem) return;
                if (padronDraftItems.length <= 1) { showToast('Debe quedar al menos 1 máquina.', 'warn'); return; }
                if (targetItem.sourceRow) {
                    const m = computeRowMetrics(targetItem.sourceRow);
                    if (m.subtotal > 0 || m.punta > 0) {
                        if (!confirm(`La máquina ${targetItem.slot} tiene valores cargados (${formatMoney(m.subtotal)}). ¿Quitarla igualmente?`)) return;
                    }
                }
                padronDraftItems.splice(idx, 1);
                renderPadronVisualList();
            }
        });

        $('btnRestaurarPadronOriginal')?.addEventListener('click', () => {
            if (!confirm('¿Restaurar el listado base de 175 máquinas?')) return;
            const mapExisting = new Map();
            state.rows.forEach(r => mapExisting.set(normalizeSearchText(r.slot), r));
            padronDraftItems = DEFAULT_SLOTS_ORDER.map((s, i) => ({
                uid: `base_${i}_${s}`,
                originalSlot: s,
                slot: s,
                sourceRow: mapExisting.get(normalizeSearchText(s)) || null
            }));
            if ($('textareaPadronSlots')) $('textareaPadronSlots').value = DEFAULT_SLOTS_ORDER.join('\n');
            renderPadronVisualList();
        });

        $('btnLimpiarPuntas')?.addEventListener('click', () => {
            if (isSheetLocked()) { showToast('Desbloquea la planilla primero.', 'warn'); return; }
            if (!confirm('¿Poner en $0 únicamente la columna Punta Preliminar de todas las máquinas?')) return;
            pushUndoSnapshot('Limpiar columna Punta Preliminar');
            state.rows.forEach(r => { r.punta = 0; });
            renderMainTable();
            recalculateAllMetrics();
            scheduleDraftSave();
            showToast('Columna Punta Preliminar reiniciada a $0.');
        });

        $('btnNuevaPlanillaSlots')?.addEventListener('click', startNewBlankSheet);
        $('btnGenerarActaCCTV')?.addEventListener('click', generateAndSendReportToBitacora);
        $('btnExportarExcelSlots')?.addEventListener('click', exportToNativeXlsx);
        $('btnExportarCSVSlots')?.addEventListener('click', exportToExcelCSV);
        $('btnImprimirSlots')?.addEventListener('click', () => window.print());

        $('btnCerrarActaPreview')?.addEventListener('click', () => {
            const m = $('modalActaPreview');
            if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
        });

        $('btnCopiarActaModal')?.addEventListener('click', async () => {
            const txt = $('textareaActaPreview')?.value || '';
            try { await navigator.clipboard.writeText(txt); showToast('📋 Acta copiada al portapapeles.', 'success'); } catch (e) {}
        });

        $('checkDetalleSoloDif')?.addEventListener('change', (e) => {
            state.detalleFiltroSoloDif = e.target.checked;
            renderCompactDetallesBlock();
        });

        document.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !['TEXTAREA'].includes(document.activeElement?.tagName)) {
                if (state.undoStack.length > 0 && !isSheetLocked()) {
                    e.preventDefault();
                    undoLastAction();
                }
            } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                if (!state.actaCerrada) saveToSupabaseCloud(false);
            }
        });
    }

    function init() {
        try {
            if (localStorage.getItem(WIDE_PREF_KEY) === '1') applyWideScreenPreference(true);
        } catch (e) {}

        const hadDraft = restoreDraftFromLocal();
        if (!hadDraft) {
            state.horaInicio = nowHHMM();
            syncToolbarStateUI();
            renderMainTable();
            recalculateAllMetrics(true);
        }

        bindAllEvents();
        hydrateCatalogsData();

        // Actualizar cronómetro de ritmo y ETA cada 15 segundos
        setInterval(() => updateLivePaceMetrics(), 15000);

        if (window.CCTVCatalogos && typeof window.CCTVCatalogos.onReady === 'function') {
            window.CCTVCatalogos.onReady(hydrateCatalogsData);
        }
        if (window.CCTVBitacora && typeof window.CCTVBitacora.onChange === 'function') {
            window.CCTVBitacora.onChange(() => fetchReincidenciasSala());
        }
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons();
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
