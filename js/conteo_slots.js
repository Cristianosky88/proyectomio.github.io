/* ==========================================================================
   MOTOR DE CONTEO DE SLOTS & CONCILIACIÓN DE PUNTA (js/conteo_slots.js)
   - Réplica mejorada de planilla de Recaudación / Arqueo de Billeteros
   - Sincronización en tiempo real con Supabase (public.conteos_slots)
   - Integración con Catálogo Privado (padron_slots + padron_personal) y Bitácora CCTV
   ========================================================================== */
(function () {
    'use strict';

    const SUPABASE_SLOTS_TABLE = 'conteos_slots';
    const DRAFT_STORAGE_KEY = 'cctv_conteo_slots_draft_v1';
    const LOCAL_HISTORY_KEY = 'cctv_conteo_slots_historial_v1';
    const WIDE_PREF_KEY = 'cctv_conteo_slots_wide_v1';
    const DENOMS = [20000, 10000, 2000, 1000, 500, 200, 100, 50, 10];
    const MAX_UNDO_STEPS = 25;

    // Orden físico de recorrido de las 175 máquinas del archivo original (respaldo si aún carga el catálogo)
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

    function todayISO() {
        const d = new Date();
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    function nowHHMM() {
        const d = new Date();
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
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
            if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
                s = s.replace(/\./g, '').replace(',', '.');
            } else {
                s = s.replace(/,/g, '');
            }
        } else if (s.includes(',')) {
            const parts = s.split(',');
            if (parts.length > 2) {
                s = parts.join('');
            } else if (isInteger && parts[1].length === 3 && parts[0] !== '0') {
                s = parts[0] + parts[1];
            } else {
                s = parts[0] + '.' + parts[1];
            }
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
                if (fracPart.length === 3 && intPart !== '0') {
                    s = intPart + fracPart;
                } else {
                    s = intPart + '.' + fracPart;
                }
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

    function createEmptyRow(slotId, orderIndex) {
        const denomsObj = {};
        DENOMS.forEach(d => { denomsObj[d] = 0; });
        return {
            slot: String(slotId).trim(),
            orden: orderIndex,
            denoms: denomsObj,
            punta: 0,
            obs: ''
        };
    }

    function buildInitialRows(slotList) {
        const list = (Array.isArray(slotList) && slotList.length > 0) ? slotList : DEFAULT_SLOTS_ORDER;
        return list.map((s, idx) => createEmptyRow(s, idx));
    }

    // Estado central reactivo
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
        esCompartido: true,
        umbralAlerta: 1, // Cualquier diferencia >= $1 resalta en semáforo; ajustable por el operador
        filtroActivo: 'all', // 'all' | 'counted' | 'pending' | 'diff' | 'ok' | 'obs'
        ordenActivo: 'recorrido', // 'recorrido' | 'slot' | 'diff_desc' | 'subtotal_desc'
        busqueda: '',
        detalleFiltroSoloDif: false,
        wideMode: false,
        expandedHeight: false,
        rows: buildInitialRows(DEFAULT_SLOTS_ORDER),
        undoStack: [],
        dirtyCloud: false,
        isSavingCloud: false
    };

    let draftSaveTimer = null;
    let cloudAutoSyncTimer = null;

    function $(id) {
        return document.getElementById(id);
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

    function pushUndoSnapshot(label) {
        const snap = {
            label: label || 'Cambio',
            modoEntrada: state.modoEntrada,
            rows: JSON.parse(JSON.stringify(state.rows))
        };
        state.undoStack.push(snap);
        if (state.undoStack.length > MAX_UNDO_STEPS) {
            state.undoStack.shift();
        }
        updateUndoButtonUI();
    }

    function undoLastAction() {
        if (state.modoLectura) {
            showToast('Desactiva el MODO LECTURA para deshacer cambios.', 'warn');
            return;
        }
        if (state.undoStack.length === 0) {
            showToast('No hay acciones previas para deshacer.');
            return;
        }
        const snap = state.undoStack.pop();
        state.modoEntrada = snap.modoEntrada;
        state.rows = snap.rows;
        updateUndoButtonUI();
        syncToolbarStateUI();
        renderMainTable();
        recalculateAllMetrics();
        scheduleDraftSave();
        showToast(`↩️ Deshecho: ${snap.label}`);
    }

    function updateUndoButtonUI() {
        const btn = $('btnUndoSlots');
        const badge = $('undoCountBadge');
        if (btn) btn.disabled = state.undoStack.length === 0 || state.modoLectura;
        if (badge) badge.textContent = String(state.undoStack.length);
    }

    // Cálculo matemático de una fila según modoEntrada ('billetes' vs 'pesos')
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
                if (rawVal > 0 && rawVal % d !== 0) {
                    invalidDenom = true;
                }
                totalBilletesFila += rawVal / d;
            }
        }

        const punta = Number(row.punta) || 0;
        const hasObs = Boolean(row.obs && row.obs.trim());
        const isCounted = hasAnyDenom;
        const isActiveForDiff = isCounted || punta > 0;
        const diff = isActiveForDiff ? (subtotal - punta) : 0;
        const umbral = Math.max(0.01, Number(state.umbralAlerta) || 1);
        const hasDiff = isActiveForDiff && Math.abs(diff) >= umbral;

        return {
            subtotal,
            punta,
            diff,
            totalBilletesFila,
            isCounted,
            isActiveForDiff,
            hasDiff,
            hasObs,
            invalidDenom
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
        let maquinasContadas = 0;
        let maquinasConPunta = 0;
        let maquinasConDiferencia = 0;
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

            if (m.isCounted) maquinasContadas++;
            if (m.punta > 0) maquinasConPunta++;
            if (m.hasDiff) maquinasConDiferencia++;
            else if (m.isActiveForDiff) maquinasCuadradas++;
            if (m.hasObs) maquinasConObs++;
        }

        return {
            totalMaquinas: state.rows.length,
            maquinasContadas,
            maquinasPendientes: Math.max(0, state.rows.length - maquinasContadas),
            maquinasConPunta,
            maquinasConDiferencia,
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
            case 'counted': return metrics.isCounted;
            case 'pending': return !metrics.isCounted;
            case 'diff': return metrics.hasDiff;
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
        } else {
            indices.sort((a, b) => a.row.orden - b.row.orden);
        }
        return indices;
    }

    // Renderizado completo de la tabla principal
    function renderMainTable() {
        const tbody = $('tbodyConteoSlots');
        if (!tbody) return;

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
                m.isCounted ? 'row-counted' : '',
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
                        ${state.modoLectura ? 'readonly tabindex="-1"' : ''}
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
            }

            return `<tr data-tr-idx="${idx}" class="${rowClasses}">
                <td class="sticky-slot-col px-2.5 py-1 text-left whitespace-nowrap">
                    <div class="flex items-center justify-between gap-1.5">
                        <span class="text-[10px] font-mono text-slate-400 dark:text-slate-500">${visPos + 1}.</span>
                        <span class="font-mono font-bold text-xs text-slate-800 dark:text-slate-100">${escapeHtml(row.slot)}</span>
                        <span data-status-dot="${idx}" class="w-2 h-2 rounded-full ${m.hasDiff ? 'bg-rose-500' : (m.isCounted ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700')}"></span>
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
                        title="Punta Preliminar Sistema · Slot ${escapeHtml(row.slot)} (miles con punto, centavos con coma)"
                        ${state.modoLectura ? 'readonly tabindex="-1"' : ''}
                        class="slot-cell-input ${puntaVal > 0 ? 'has-nonzero' : ''}">
                </td>
                <td data-diff-cell="${idx}" class="px-2 py-1 text-right font-mono text-xs whitespace-nowrap ${diffBadgeClass}">
                    ${diffText}
                </td>
                <td class="p-0.5">
                    <input type="text" maxlength="220"
                        data-row-idx="${idx}" data-col-type="obs" data-nav-col="${DENOMS.length + 1}"
                        value="${escapeHtml(row.obs)}"
                        placeholder="Sin novedad..."
                        ${state.modoLectura ? 'readonly tabindex="-1"' : ''}
                        class="slot-obs-input ${m.hasObs ? 'font-semibold text-amber-700 dark:text-amber-300' : ''}">
                </td>
            </tr>`;
        });

        tbody.innerHTML = htmlRows.join('');
    }

    // Actualización quirúrgica de una sola fila al tipear (0 lag en 175 máquinas)
    function updateSingleRowDOM(idx) {
        const row = state.rows[idx];
        if (!row) return;
        const m = computeRowMetrics(row);
        const tr = document.querySelector(`tr[data-tr-idx="${idx}"]`);
        if (!tr) return;

        tr.classList.toggle('row-counted', m.isCounted);
        tr.classList.toggle('row-has-diff', m.hasDiff);

        const dot = tr.querySelector(`[data-status-dot="${idx}"]`);
        if (dot) {
            dot.className = `w-2 h-2 rounded-full ${m.hasDiff ? 'bg-rose-500' : (m.isCounted ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700')}`;
        }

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
            }
            diffCell.className = `px-2 py-1 text-right font-mono text-xs whitespace-nowrap ${diffBadgeClass}`;
            diffCell.textContent = diffText;
        }
    }

    function recalculateAllMetrics() {
        const s = computeGlobalSummary();

        // KPIs principales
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
            if (s.maquinasConDiferencia > 0) {
                kpiDifCard.classList.add('border-rose-300', 'dark:border-rose-800');
            } else if (s.maquinasContadas > 0) {
                kpiDifCard.classList.add('border-emerald-300', 'dark:border-emerald-800');
            } else {
                kpiDifCard.classList.add('border-slate-200', 'dark:border-slate-800');
            }
        }
        if (kpiDifSub) {
            kpiDifSub.textContent = s.maquinasConDiferencia > 0
                ? `⚠️ ${s.maquinasConDiferencia} máquina(s) con desvío vs Punta`
                : (s.maquinasContadas > 0 ? '✅ Sin desvíos sobre máquinas conciliadas' : 'Esperando carga de conteo o punta');
        }

        if ($('kpiProgresoContadas')) $('kpiProgresoContadas').textContent = `${s.maquinasContadas} / ${s.totalMaquinas}`;
        const pct = s.totalMaquinas > 0 ? Math.round((s.maquinasContadas / s.totalMaquinas) * 100) : 0;
        if ($('kpiProgresoBar')) $('kpiProgresoBar').style.width = `${pct}%`;
        if ($('kpiProgresoSub')) $('kpiProgresoSub').textContent = `${pct}% completado · ${s.maquinasPendientes} en $0`;

        // Contadores en píldoras de filtro
        if ($('badgeFilterAll')) $('badgeFilterAll').textContent = String(s.totalMaquinas);
        if ($('badgeFilterCounted')) $('badgeFilterCounted').textContent = String(s.maquinasContadas);
        if ($('badgeFilterPending')) $('badgeFilterPending').textContent = String(s.maquinasPendientes);
        if ($('badgeFilterDiff')) $('badgeFilterDiff').textContent = String(s.maquinasConDiferencia);
        if ($('badgeFilterOk')) $('badgeFilterOk').textContent = String(s.maquinasCuadradas);
        if ($('badgeFilterObs')) $('badgeFilterObs').textContent = String(s.maquinasConObs);
        if ($('btnAbrirPadronSlots')) $('btnAbrirPadronSlots').textContent = `⚙️ Padrón Slots (${s.totalMaquinas})`;
        if ($('btnToggleExpandHeight') && !state.expandedHeight) {
            $('btnToggleExpandHeight').textContent = `↕️ Desplegar ${s.totalMaquinas} Filas`;
        }

        // Fila sticky de totales por columna en el encabezado de la tabla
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

        renderFajosBreakdown(s);
        renderCompactDetallesBlock();
    }

    // Tabla de Fajos de Tesorería (100 billetes = 1 fajo)
    function renderFajosBreakdown(summary) {
        const tbody = $('tbodyArqueoFajos');
        if (!tbody) return;
        const rowsHtml = DENOMS.map(d => {
            const bills = Math.round(summary.colBillCounts[d] || 0);
            const money = summary.colMoneyTotals[d] || 0;
            const fajos = Math.floor(bills / 100);
            const pico = bills % 100;
            const pctMoney = summary.totalContado > 0 ? ((money / summary.totalContado) * 100).toFixed(1) : '0.0';
            return `<tr class="border-b border-slate-100 dark:border-slate-800/80 ${bills > 0 ? '' : 'opacity-50'}">
                <td class="py-1.5 px-3 font-mono font-bold text-xs text-slate-800 dark:text-slate-200">$${fmtInt.format(d)}</td>
                <td class="py-1.5 px-3 text-right font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-400">${fmtInt.format(bills)}</td>
                <td class="py-1.5 px-3 text-right font-mono text-xs">${fajos > 0 ? `<span class="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 font-bold">${fajos} fajos</span>` : '<span class="text-slate-400">0</span>'}</td>
                <td class="py-1.5 px-3 text-right font-mono text-xs text-slate-600 dark:text-slate-300">${pico} u.</td>
                <td class="py-1.5 px-3 text-right font-mono text-xs font-bold text-slate-900 dark:text-white">${formatMoney(money)}</td>
                <td class="py-1.5 px-3 text-right font-mono text-[11px] text-slate-500">${pctMoney}%</td>
            </tr>`;
        });
        tbody.innerHTML = rowsHtml.join('');
    }

    // Bloque "DETALLES DE CONTEOS" idéntico y mejorado respecto al bloque inferior del Excel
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
                if (m.hasDiff || m.hasObs) items.push({ row, m });
            } else if (m.isActiveForDiff || m.hasObs) {
                items.push({ row, m });
            }
        }

        if (items.length === 0) {
            tbody.innerHTML = `<tr><td colspan="4" class="py-6 text-center text-xs text-slate-400">No hay máquinas ${state.detalleFiltroSoloDif ? 'con diferencias u observaciones' : 'cargadas todavía'} para mostrar en el resumen.</td></tr>`;
            return;
        }

        tbody.innerHTML = items.map(({ row, m }) => {
            const difClass = m.hasDiff
                ? (m.diff < 0 ? 'text-rose-600 dark:text-rose-400 font-bold' : 'text-amber-600 dark:text-amber-400 font-bold')
                : 'text-emerald-600 dark:text-emerald-400 font-semibold';
            return `<tr class="border-b border-slate-100 dark:border-slate-800/70 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <td class="py-1.5 px-2.5 font-mono text-xs font-bold text-slate-800 dark:text-slate-200">${escapeHtml(row.slot)}</td>
                <td class="py-1.5 px-2.5 text-right font-mono text-xs text-slate-800 dark:text-slate-200">${formatMoney(m.subtotal)}</td>
                <td class="py-1.5 px-2.5 text-right font-mono text-xs ${difClass}">${m.hasDiff ? formatSignedMoney(m.diff) : '$0'}</td>
                <td class="py-1.5 px-2.5 text-xs text-slate-500 dark:text-slate-400 truncate max-w-[180px]" title="${escapeHtml(row.obs)}">${escapeHtml(row.obs || '—')}</td>
            </tr>`;
        }).join('');
    }

    function syncToolbarStateUI() {
        if ($('inputFechaConteo')) $('inputFechaConteo').value = state.fechaConteo;
        if ($('selectSalaConteo')) $('selectSalaConteo').value = state.sala;
        if ($('selectTurnoConteo')) $('selectTurnoConteo').value = state.turno;
        if ($('inputHoraInicio')) $('inputHoraInicio').value = state.horaInicio;
        if ($('inputHoraFin')) $('inputHoraFin').value = state.horaFin;
        if ($('inputResponsables')) $('inputResponsables').value = state.responsables;
        if ($('inputNotasGenerales')) $('inputNotasGenerales').value = state.notasGenerales;
        if ($('inputUmbralAlerta')) $('inputUmbralAlerta').value = fmtARS.format(Number(state.umbralAlerta) || 0);
        if ($('checkCompartirEquipo')) $('checkCompartirEquipo').checked = Boolean(state.esCompartido);
        if ($('selectOrdenSlots')) $('selectOrdenSlots').value = state.ordenActivo;
        if ($('inputBuscarSlot')) $('inputBuscarSlot').value = state.busqueda;

        // Botón MODO: LECTURA vs MODO: CARGA DE DATOS
        const btnModo = $('btnToggleModoLectura');
        const sheetWrap = $('slotsSheetWrapper');
        if (btnModo) {
            if (state.modoLectura) {
                btnModo.innerHTML = '🔒 MODO: LECTURA';
                btnModo.className = 'px-3.5 py-2 rounded-xl text-xs font-extrabold tracking-wide bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/50 hover:bg-amber-500/30 transition cursor-pointer';
            } else {
                btnModo.innerHTML = '✏️ MODO: CARGA DE DATOS';
                btnModo.className = 'px-3.5 py-2 rounded-xl text-xs font-extrabold tracking-wide bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/25 transition cursor-pointer';
            }
        }
        if (sheetWrap) {
            sheetWrap.classList.toggle('modo-lectura-activo', state.modoLectura);
            sheetWrap.classList.toggle('sheet-expanded', state.expandedHeight);
        }

        // Selector Modo Entrada (Billetes vs Pesos)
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
                ? 'Ingresando CANTIDAD de billetes (ej: 5 en $20.000 = $100.000) · Punta admite miles (20.000) y centavos (145,50)'
                : 'Ingresando MONTO en pesos · Admite miles con punto (20.000) y centavos con coma (145,50)';
        }

        // Píldoras de filtro activas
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

        // Estado de sincronización en nube
        updateCloudBadgeUI();
        updateUndoButtonUI();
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

    // Persistencia de borrador local instantáneo
    function scheduleDraftSave() {
        state.dirtyCloud = true;
        updateCloudBadgeUI();
        clearTimeout(draftSaveTimer);
        draftSaveTimer = setTimeout(() => {
            try {
                const payload = serializeCurrentState();
                localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
            } catch (e) {}
        }, 220);

        // Si ya existe registro en la nube para esta planilla, autosincronizar tras 4s de inactividad
        if (state.cloudId) {
            clearTimeout(cloudAutoSyncTimer);
            cloudAutoSyncTimer = setTimeout(() => {
                if (state.dirtyCloud && !state.isSavingCloud) {
                    saveToSupabaseCloud(true);
                }
            }, 4000);
        }
    }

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
            esCompartido: state.esCompartido,
            umbralAlerta: state.umbralAlerta,
            rows: state.rows,
            savedAt: new Date().toISOString()
        };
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
        state.modoLectura = Boolean(rec.modo_lectura ?? rec.modoLectura ?? false);
        state.esCompartido = rec.es_compartido !== undefined ? Boolean(rec.es_compartido) : Boolean(rec.esCompartido ?? true);
        if (rec.umbralAlerta !== undefined) state.umbralAlerta = Number(rec.umbralAlerta) || 1;

        const incomingRows = Array.isArray(rec.detalle_maquinas) ? rec.detalle_maquinas : (Array.isArray(rec.rows) ? rec.rows : []);
        if (incomingRows.length > 0) {
            state.rows = incomingRows.map((r, idx) => {
                const denomsObj = {};
                DENOMS.forEach(d => {
                    denomsObj[d] = Number(r.denoms && r.denoms[d]) || 0;
                });
                return {
                    slot: String(r.slot || '').trim() || `SLOT-${idx + 1}`,
                    orden: typeof r.orden === 'number' ? r.orden : idx,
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
        recalculateAllMetrics();
    }

    // Conversión segura entre modo Billetes y modo Pesos
    function switchModoEntrada(targetMode) {
        if (targetMode === state.modoEntrada) return;
        if (state.modoLectura) {
            showToast('Desactiva el MODO LECTURA para cambiar el modo de entrada.', 'warn');
            return;
        }

        const hasValues = state.rows.some(r => DENOMS.some(d => (Number(r.denoms[d]) || 0) > 0));
        pushUndoSnapshot(`Cambio modo a ${targetMode}`);

        if (hasValues) {
            // Convertir automáticamente manteniendo el mismo valor económico en pesos
            state.rows.forEach(r => {
                DENOMS.forEach(d => {
                    const v = Number(r.denoms[d]) || 0;
                    if (v <= 0) return;
                    if (state.modoEntrada === 'billetes' && targetMode === 'pesos') {
                        r.denoms[d] = v * d;
                    } else if (state.modoEntrada === 'pesos' && targetMode === 'billetes') {
                        r.denoms[d] = Math.round((v / d) * 100) / 100;
                    }
                });
            });
        }

        state.modoEntrada = targetMode;
        syncToolbarStateUI();
        renderMainTable();
        recalculateAllMetrics();
        scheduleDraftSave();
        showToast(targetMode === 'billetes'
            ? 'Modo Cantidad de Billetes activado (valores convertidos).'
            : 'Modo Monto en Pesos ($) activado (valores convertidos).');
    }

    // =========================================================================
    // CONEXIÓN A SUPABASE: GUARDAR, LISTAR, CARGAR Y ELIMINAR CONTEOS DIARIOS
    // =========================================================================
    async function getSupabaseAuthenticatedClient() {
        if (!window.CCTVBitacora || typeof window.CCTVBitacora.ensureSupabaseReady !== 'function') {
            return null;
        }
        const client = await window.CCTVBitacora.ensureSupabaseReady();
        const session = window.CCTVBitacora.getSession && window.CCTVBitacora.getSession();
        if (!client || !session || !session.user) return null;
        return client;
    }

    async function saveToSupabaseCloud(silentAuto = false) {
        if (state.isSavingCloud) return;
        const client = await getSupabaseAuthenticatedClient();
        if (!client) {
            if (!silentAuto) showToast('Debes tener sesión activa para guardar en Supabase.', 'error');
            return;
        }

        state.isSavingCloud = true;
        updateCloudBadgeUI('☁️ Guardando...');

        const summary = computeGlobalSummary();
        // Compactar detalle_maquinas manteniendo orden exacto de las 175 máquinas
        const detalleCompacto = state.rows.map((r, i) => ({
            slot: r.slot,
            orden: typeof r.orden === 'number' ? r.orden : i,
            denoms: r.denoms,
            punta: Number(r.punta) || 0,
            obs: (r.obs || '').trim()
        }));

        const payload = {
            fecha_conteo: state.fechaConteo || todayISO(),
            hora_inicio: (state.horaInicio || '').slice(0, 20),
            hora_fin: (state.horaFin || '').slice(0, 20),
            sala: (state.sala || 'Casino Boulevard').slice(0, 120),
            turno: (state.turno || 'Recaudación Diaria').slice(0, 100),
            responsables: (state.responsables || '').slice(0, 400),
            modo_entrada: state.modoEntrada === 'pesos' ? 'pesos' : 'billetes',
            modo_lectura: Boolean(state.modoLectura),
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
                billetes: summary.colBillCounts
            },
            detalle_maquinas: detalleCompacto
        };

        try {
            let result;
            if (state.cloudId) {
                result = await client
                    .from(SUPABASE_SLOTS_TABLE)
                    .update(payload)
                    .eq('id', state.cloudId)
                    .select('id, updated_at')
                    .maybeSingle();

                // Si el registro pertenecía a otro operador o fue eliminado, crear copia propia
                if (!result.error && !result.data) {
                    result = await client
                        .from(SUPABASE_SLOTS_TABLE)
                        .insert(payload)
                        .select('id, updated_at')
                        .single();
                }
            } else {
                result = await client
                    .from(SUPABASE_SLOTS_TABLE)
                    .insert(payload)
                    .select('id, updated_at')
                    .single();
            }

            if (result.error) throw result.error;
            if (result.data && result.data.id) {
                state.cloudId = result.data.id;
            }
            state.dirtyCloud = false;
            try {
                localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(serializeCurrentState()));
            } catch (e) {}
            updateCloudBadgeUI();
            if (!silentAuto) {
                showToast('☁️ Conteo guardado y sincronizado en Supabase.', 'success');
            }
        } catch (err) {
            updateCloudBadgeUI('⚠️ Error al sincronizar');
            if (!silentAuto) {
                showToast('Error al guardar en Supabase: ' + (err.message || 'Verifica tu conexión'), 'error');
            }
        } finally {
            state.isSavingCloud = false;
        }
    }

    async function openCloudHistoryModal() {
        const modal = $('modalHistorialNube');
        if (!modal) return;
        modal.classList.remove('hidden');
        modal.classList.add('flex');
        await refreshCloudHistoryList();
    }

    function closeCloudHistoryModal() {
        const modal = $('modalHistorialNube');
        if (!modal) return;
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }

    async function refreshCloudHistoryList() {
        const container = $('cloudHistoryListContainer');
        if (!container) return;
        container.innerHTML = `<div class="py-10 text-center text-sm text-slate-400">Consultando conteos en Supabase...</div>`;

        const client = await getSupabaseAuthenticatedClient();
        if (!client) {
            container.innerHTML = `<div class="py-8 text-center text-sm text-rose-500">Inicia sesión para consultar el historial en la nube.</div>`;
            return;
        }

        const salaFilter = $('histFiltroSala') ? $('histFiltroSala').value : 'TODAS';
        const mesFilter = $('histFiltroMes') ? $('histFiltroMes').value : '';

        try {
            let query = client
                .from(SUPABASE_SLOTS_TABLE)
                .select('id, created_at, updated_at, created_by, operator_email, fecha_conteo, hora_inicio, hora_fin, sala, turno, responsables, modo_lectura, es_compartido, total_maquinas, maquinas_contadas, maquinas_con_diferencia, total_contado, total_punta, total_diferencia')
                .order('fecha_conteo', { ascending: false })
                .order('updated_at', { ascending: false })
                .limit(90);

            if (salaFilter && salaFilter !== 'TODAS') {
                query = query.eq('sala', salaFilter);
            }
            if (mesFilter && /^\d{4}-\d{2}$/.test(mesFilter)) {
                const [yy, mm] = mesFilter.split('-').map(Number);
                const lastDay = new Date(yy, mm, 0).getDate();
                query = query.gte('fecha_conteo', `${mesFilter}-01`).lte('fecha_conteo', `${mesFilter}-${String(lastDay).padStart(2, '0')}`);
            }

            const { data, error } = await query;
            if (error) throw error;

            if (!Array.isArray(data) || data.length === 0) {
                container.innerHTML = `<div class="py-10 text-center text-sm text-slate-500 dark:text-slate-400">No hay conteos registrados para ese filtro todavía.</div>`;
                return;
            }

            const myUid = window.CCTVBitacora.getSession()?.user?.id || '';
            // KPI resumen del período listado
            const sumPeriodo = data.reduce((acc, r) => acc + (Number(r.total_contado) || 0), 0);
            const sumDifPeriodo = data.reduce((acc, r) => acc + (Number(r.total_diferencia) || 0), 0);
            if ($('histResumenPeriodo')) {
                $('histResumenPeriodo').textContent = `${data.length} jornadas listadas · Recaudación acumulada: ${formatMoney(sumPeriodo)} · Dif. acumulada: ${formatSignedMoney(sumDifPeriodo)}`;
            }

            container.innerHTML = data.map(item => {
                const isActive = state.cloudId === item.id;
                const isMine = item.created_by === myUid;
                const dif = Number(item.total_diferencia) || 0;
                const nDif = Number(item.maquinas_con_diferencia) || 0;
                const difBadge = nDif > 0
                    ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300">⚠️ ${nDif} con dif (${formatSignedMoney(dif)})</span>`
                    : `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">✅ Cuadrado ($0)</span>`;

                return `<div class="p-3.5 rounded-xl border ${isActive ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/30' : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'} flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div class="space-y-1">
                        <div class="flex flex-wrap items-center gap-2">
                            <span class="font-mono font-extrabold text-sm text-slate-900 dark:text-white">${escapeHtml(item.fecha_conteo)}</span>
                            <span class="text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">${escapeHtml(item.sala)}</span>
                            <span class="text-xs text-slate-500">${escapeHtml(item.turno || '')}</span>
                            ${item.modo_lectura ? '<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-600 dark:text-amber-300">🔒 Cerrado</span>' : ''}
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
                            📂 Abrir Planilla
                        </button>
                        ${isMine ? `<button type="button" data-hist-del="${escapeHtml(item.id)}"
                            class="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-300 hover:bg-rose-100 border border-rose-200 dark:border-rose-800 transition cursor-pointer" title="Eliminar registro">
                            🗑️
                        </button>` : ''}
                    </div>
                </div>`;
            }).join('');
        } catch (err) {
            container.innerHTML = `<div class="py-8 text-center text-sm text-rose-500">Error al consultar historial: ${escapeHtml(err.message || 'Error')}</div>`;
        }
    }

    async function loadRecordByIdFromCloud(id) {
        const client = await getSupabaseAuthenticatedClient();
        if (!client || !id) return;
        try {
            const { data, error } = await client
                .from(SUPABASE_SLOTS_TABLE)
                .select('*')
                .eq('id', id)
                .single();
            if (error) throw error;
            applyLoadedRecord(data, true);
            try {
                localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(serializeCurrentState()));
            } catch (e) {}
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
    // ASISTENTE INTELIGENTE "↓ CARGAR ↓" (PUNTA PRELIMINAR / BLOQUE EXCEL)
    // =========================================================================
    function openCargarPuntaModal() {
        if (state.modoLectura) {
            showToast('Desactiva el MODO LECTURA antes de importar datos.', 'warn');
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

    // Separador inteligente de filas importadas (protege comas decimales tipo 145.200,50)
    function splitSmartImportColumns(line) {
        const s = String(line || '').trim();
        if (!s) return [];
        if (s.includes('\t')) return s.split('\t').map(c => c.replace(/^"|"$/g, '').trim());
        if (s.includes(';')) return s.split(';').map(c => c.replace(/^"|"$/g, '').trim());
        // Si solo tiene coma, verificar si es "SLOT,Monto" (ej: "120550,145000" o "120550,\"145.200,50\"") vs un único monto decimal "145.200,50"
        const mPair = s.match(/^([A-Za-z0-9_-]{3,12})\s*,\s*"?([0-9.$,\s-]+)"?$/);
        if (mPair && !s.startsWith('0,') && (mPair[1].length >= 4 || /^slot/i.test(mPair[1]))) {
            return [mPair[1].trim(), mPair[2].trim()];
        }
        return [s.replace(/^"|"$/g, '').trim()];
    }

    function processBulkPuntaImport() {
        const rawText = ($('textareaImportPunta')?.value || '').trim();
        const mode = $('selectModoImportacion')?.value || 'auto';
        if (!rawText) {
            showToast('Pega primero la columna de Punta o los pares SLOT + Punta.', 'warn');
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

        renderMainTable();
        recalculateAllMetrics();
        scheduleDraftSave();
        closeCargarPuntaModal();
        if ($('textareaImportPunta')) $('textareaImportPunta').value = '';

        if (matchedBySlot > 0) {
            const extra = unmatchedSlots.length > 0 ? ` (${unmatchedSlots.length} N° fuera de padrón)` : '';
            showToast(`✅ Punta cargada por código de máquina en ${matchedBySlot} slots${extra}.`, 'success');
        } else {
            showToast(`✅ Punta cargada secuencialmente en ${sequentialApplied} máquinas.`, 'success');
        }
    }

    // Pegado directo tipo Excel (Ctrl+V) parado sobre cualquier celda de la tabla
    function handleGridPaste(e) {
        if (state.modoLectura) return;
        const target = e.target;
        if (!target || !target.hasAttribute('data-row-idx')) return;

        const clip = (e.clipboardData || window.clipboardData)?.getData('text');
        if (!clip || (!clip.includes('\n') && !clip.includes('\t'))) return; // pegado normal de 1 valor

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

        renderMainTable();
        recalculateAllMetrics();
        scheduleDraftSave();
        showToast(`📋 Bloque pegado correctamente (${cellsUpdated} celdas actualizadas).`, 'success');
    }

    // Navegación por teclado estilo Excel (Enter / Flechas)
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
    // ADMINISTRADOR INTERACTIVO DE MÁQUINAS (AGREGAR, MODIFICAR, MOVER, ELIMINAR)
    // =========================================================================
    let padronDraftItems = []; // [{ uid, originalSlot, slot }]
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
        if ([...sel.options].some(o => o.value === prevVal)) {
            sel.value = prevVal;
        } else {
            sel.value = '__END__';
        }
    }

    function renderPadronVisualList() {
        const cont = $('padronVisualContainer');
        const lbl = $('padronCountLabel');
        if (lbl) lbl.textContent = `${padronDraftItems.length} máquinas en padrón`;
        syncPadronPositionSelect();
        if (!cont) return;

        const q = ($('inputBuscarEnPadron')?.value || '').trim().toLowerCase();
        const filtered = padronDraftItems
            .map((item, idx) => ({ item, idx }))
            .filter(({ item }) => !q || item.slot.toLowerCase().includes(q) || (item.originalSlot && item.originalSlot.toLowerCase().includes(q)));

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
                        title="Edita el número de máquina aquí para renombrarla sin perder sus datos"
                        class="w-36 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-mono font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500">
                    ${renamedBadge}
                </div>
                <div class="flex items-center gap-1 shrink-0">
                    <button type="button" data-padron-move-up="${idx}" ${idx === 0 ? 'disabled' : ''}
                        title="Subir posición en el recorrido"
                        class="px-2 py-1 rounded-lg text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 disabled:opacity-30 hover:bg-slate-100 cursor-pointer">↑</button>
                    <button type="button" data-padron-move-down="${idx}" ${idx === padronDraftItems.length - 1 ? 'disabled' : ''}
                        title="Bajar posición en el recorrido"
                        class="px-2 py-1 rounded-lg text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 disabled:opacity-30 hover:bg-slate-100 cursor-pointer">↓</button>
                    <button type="button" data-padron-del="${idx}"
                        title="Eliminar esta máquina del padrón"
                        class="px-2 py-1 rounded-lg text-xs bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70 hover:bg-rose-100 cursor-pointer">🗑️</button>
                </div>
            </div>`;
        }).join('');
    }

    function openPadronSlotsModal() {
        if (state.modoLectura) {
            showToast('Desactiva el MODO LECTURA para editar el padrón de máquinas.', 'warn');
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
        if (padronDraftItems.some(x => x.slot.toLowerCase() === nuevo.toLowerCase())) {
            showToast(`La máquina ${nuevo} ya existe en el padrón.`, 'warn');
            return;
        }

        const newItem = { uid: `new_${Date.now()}`, originalSlot: null, slot: nuevo, sourceRow: null };
        const posVal = posSel ? posSel.value : '__END__';
        if (posVal === '__START__') {
            padronDraftItems.unshift(newItem);
        } else if (posVal === '__END__') {
            padronDraftItems.push(newItem);
        } else {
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
        showToast(`➕ Máquina ${nuevo} añadida a la lista. Pulsa Guardar Padrón para confirmar.`, 'success');
    }

    async function applyAndSavePadronSlots() {
        let finalDraft = [];

        if (padronTextMode) {
            const ta = $('textareaPadronSlots');
            const byCurrentSlot = new Map();
            padronDraftItems.forEach(it => byCurrentSlot.set(it.slot.toLowerCase(), it));

            const seen = new Set();
            (ta?.value || '').split(/[\r\n,;\t]+/).forEach(raw => {
                const s = raw.trim();
                if (s && !seen.has(s.toLowerCase())) {
                    seen.add(s.toLowerCase());
                    const prev = byCurrentSlot.get(s.toLowerCase());
                    finalDraft.push(prev ? Object.assign({}, prev, { slot: s }) : { uid: `txt_${s}`, originalSlot: null, slot: s, sourceRow: null });
                }
            });
        } else {
            const seen = new Set();
            for (let i = 0; i < padronDraftItems.length; i++) {
                const s = String(padronDraftItems[i].slot || '').trim();
                if (!s) {
                    showToast(`La fila #${i + 1} tiene el número de máquina vacío.`, 'error');
                    return;
                }
                const key = s.toLowerCase();
                if (seen.has(key)) {
                    showToast(`El número de máquina "${s}" está duplicado en el padrón.`, 'error');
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

        // Preservar datos tanto de máquinas intactas como de máquinas renombradas (sourceRow)
        const fallbackMapBySlot = new Map();
        state.rows.forEach(r => fallbackMapBySlot.set(r.slot.toLowerCase(), r));

        state.rows = finalDraft.map((item, idx) => {
            const prevRow = item.sourceRow || fallbackMapBySlot.get(item.slot.toLowerCase());
            if (prevRow) {
                const copyDenoms = {};
                DENOMS.forEach(d => { copyDenoms[d] = Number(prevRow.denoms[d]) || 0; });
                return {
                    slot: item.slot,
                    orden: idx,
                    denoms: copyDenoms,
                    punta: Number(prevRow.punta) || 0,
                    obs: String(prevRow.obs || '')
                };
            }
            return createEmptyRow(item.slot, idx);
        });

        const cleanSlotsList = state.rows.map(r => r.slot);
        renderMainTable();
        recalculateAllMetrics();
        scheduleDraftSave();

        let savedCloud = false;
        if (window.CCTVCatalogos && typeof window.CCTVCatalogos.saveSlotsOrdenSala === 'function') {
            savedCloud = await window.CCTVCatalogos.saveSlotsOrdenSala(cleanSlotsList);
        }

        closePadronSlotsModal();
        showToast(savedCloud
            ? `✅ Padrón actualizado (${cleanSlotsList.length} máquinas) y sincronizado en Supabase.`
            : `✅ Padrón aplicado en la planilla (${cleanSlotsList.length} máquinas).`, 'success');
    }

    // =========================================================================
    // GENERACIÓN DE ACTA FORMAL CCTV + REGISTRO EN BITÁCORA + EXPORTACIÓN CSV
    // =========================================================================
    function buildFormalCCTVReportText() {
        const s = computeGlobalSummary();
        const [yy, mm, dd] = (state.fechaConteo || todayISO()).split('-');
        const fechaLat = dd && mm && yy ? `${dd}/${mm}/${yy}` : state.fechaConteo;
        const horarioStr = (state.horaInicio || state.horaFin)
            ? `${state.horaInicio || '--:--'} a ${state.horaFin || '--:--'} Hs.`
            : 'Sin especificar';

        const diffRows = [];
        const obsRows = [];
        state.rows.forEach(r => {
            const m = computeRowMetrics(r);
            if (m.hasDiff) diffRows.push({ r, m });
            if (m.hasObs) obsRows.push({ r, m });
        });

        const lines = [
            `📊 ACTA DE CONTEO Y CONCILIACIÓN DE SLOTS — ${state.sala.toUpperCase()}`,
            `Fecha: ${fechaLat} | Operativo: ${state.turno} | Horario: ${horarioStr}`,
            state.responsables ? `Personal interviniente: ${state.responsables}` : null,
            `------------------------------------------------------------`,
            `• Máquinas relevadas: ${s.maquinasContadas} de ${s.totalMaquinas} (${Math.round((s.maquinasContadas / Math.max(1, s.totalMaquinas)) * 100)}%)`,
            `• Total Recaudado (Conteo Físico): ${formatMoney(s.totalContado)} (${fmtInt.format(s.totalBilletes)} billetes)`,
            `• Total Punta Preliminar (Sistema): ${formatMoney(s.totalPunta)}`,
            `• Diferencia Neta (Contado - Punta): ${formatSignedMoney(s.totalDiferencia)}`,
            `------------------------------------------------------------`,
            `DESGLOSE POR DENOMINACIÓN:`,
            ...DENOMS.filter(d => s.colMoneyTotals[d] > 0).map(d =>
                `  - $${fmtInt.format(d)}: ${fmtInt.format(s.colBillCounts[d])} billetes (${Math.floor(s.colBillCounts[d] / 100)} fajos + ${s.colBillCounts[d] % 100} u.) = ${formatMoney(s.colMoneyTotals[d])}`
            )
        ].filter(Boolean);

        if (diffRows.length > 0) {
            lines.push(`------------------------------------------------------------`);
            lines.push(`⚠️ MÁQUINAS CON DIFERENCIA CONTRA PUNTA (${diffRows.length}):`);
            diffRows.forEach(({ r, m }) => {
                lines.push(`  • Slot ${r.slot}: Contado ${formatMoney(m.subtotal)} | Punta ${formatMoney(m.punta)} | Dif: ${formatSignedMoney(m.diff)}${r.obs ? ` (${r.obs})` : ''}`);
            });
        } else {
            lines.push(`• Conciliación contra Punta Preliminar: SIN DIFERENCIAS ($0).`);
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

        // Mostrar modal de vista previa y copiar al portapapeles
        if ($('textareaActaPreview')) $('textareaActaPreview').value = texto;
        const modal = $('modalActaPreview');
        if (modal) {
            modal.classList.remove('hidden');
            modal.classList.add('flex');
        }

        try {
            await navigator.clipboard.writeText(texto);
        } catch (e) {}

        // Guardar respaldo del conteo en public.conteos_slots + registrar acta en Bitácora central
        await saveToSupabaseCloud(true);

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
            `Maquinas Contadas: ${s.maquinasContadas}/${s.totalMaquinas}`,
            `Total Contado: ${s.totalContado}`,
            `Total Punta: ${s.totalPunta}`,
            `Diferencia: ${s.totalDiferencia}`
        ].map(sanitizeCsvCell).join(sep));

        lines.push([
            'SLOT NO.',
            ...DENOMS.map(d => String(d)),
            'Subtotal',
            'Observaciones',
            'Dif. C/Punta',
            'Punta Preliminar'
        ].join(sep));

        // Fila de totales igual al Excel original
        lines.push([
            'TOTALES',
            ...DENOMS.map(d => String(state.modoEntrada === 'billetes' ? s.colBillCounts[d] : s.colMoneyTotals[d])),
            String(s.totalContado),
            '',
            String(s.totalDiferencia),
            String(s.totalPunta)
        ].map(sanitizeCsvCell).join(sep));

        state.rows.forEach(r => {
            const m = computeRowMetrics(r);
            lines.push([
                sanitizeCsvCell(r.slot),
                ...DENOMS.map(d => String(Number(r.denoms[d]) || 0)),
                String(m.subtotal),
                sanitizeCsvCell(r.obs || ''),
                String(m.diff),
                String(m.punta)
            ].join(sep));
        });

        const csvContent = '\uFEFF' + lines.join('\r\n');
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Conteo_Slots_${state.sala.replace(/\s+/g, '_')}_${state.fechaConteo}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast('📥 Planilla exportada a CSV compatible con Excel.', 'success');
    }

    function startNewBlankSheet() {
        if (!confirm('¿Iniciar una nueva planilla limpia para un nuevo conteo? (Si ya guardaste la actual en Supabase, quedará intacta en el Historial Nube).')) {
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
        state.rows = buildInitialRows(currentOrder);
        state.undoStack = [];
        state.dirtyCloud = false;

        syncToolbarStateUI();
        renderMainTable();
        recalculateAllMetrics();
        try {
            localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(serializeCurrentState()));
        } catch (e) {}
        showToast('✨ Nueva planilla de conteo iniciada.', 'success');
    }

    // =========================================================================
    // POBLADO PRIVADO DE AUTOCOMPLETADO DE PERSONAL Y PADRÓN DESDE SUPABASE
    // =========================================================================
    let responsablesCatalogList = []; // [{ nombre, norm }]
    let respActiveIndex = -1;

    function hydrateCatalogsData() {
        if (!window.CCTVCatalogos) return;

        // 1. Catálogo unificado de personal sin duplicados y con mayúsculas/minúsculas de Nombre Propio
        const byNorm = new Map();
        ['tesoro_staff', 'control_interno', 'supervisores', 'encargados', 'caja_empleados', 'desemp_raw'].forEach(grupo => {
            const arr = window.CCTVCatalogos.getPersonal(grupo);
            if (!Array.isArray(arr)) return;
            arr.forEach(item => {
                let rawNombre = typeof item === 'string' ? item : (item && (item.nombre || item.name));
                if (!rawNombre) return;
                // Si viene de desemp_raw ("APELLIDO NOMBRE - 1234 / Cargo"), tomar solo el nombre
                rawNombre = String(rawNombre).split(' / ')[0].replace(/\s+-\s+\d+\s*$/, '').trim();
                if (!rawNombre) return;
                const proper = formatProperName(rawNombre);
                const key = normalizeSearchText(proper);
                if (key && !byNorm.has(key)) {
                    byNorm.set(key, { nombre: proper, norm: key });
                }
            });
        });

        responsablesCatalogList = Array.from(byNorm.values())
            .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

        const datalist = $('datalistResponsablesSlots');
        if (datalist) {
            datalist.innerHTML = responsablesCatalogList
                .map(p => `<option value="${escapeHtml(p.nombre)}"></option>`)
                .join('');
        }

        // 2. Si la planilla está recién abierta en $0 y sin cloudId, sincronizar con padron_slots de Supabase
        const slotsCloud = window.CCTVCatalogos.getSlotsOrdenSala();
        if (slotsCloud.length > 0 && !state.cloudId) {
            const anyTouched = state.rows.some(r => r.punta > 0 || (r.obs && r.obs.trim()) || DENOMS.some(d => (Number(r.denoms[d]) || 0) > 0));
            if (!anyTouched && slotsCloud.join('|') !== state.rows.map(r => r.slot).join('|')) {
                state.rows = buildInitialRows(slotsCloud);
                renderMainTable();
                recalculateAllMetrics();
            }
        }
    }

    function getResponsablesMatches(fullInputVal) {
        const parts = String(fullInputVal || '').split(/([,;/])/);
        const lastToken = (parts[parts.length - 1] || '').trim();
        const q = normalizeSearchText(lastToken);
        if (!q) return [];

        const alreadyIncluded = new Set(
            parts.slice(0, -1)
                .filter((_, idx) => idx % 2 === 0)
                .map(s => normalizeSearchText(s))
                .filter(Boolean)
        );

        const starts = [];
        const contains = [];
        responsablesCatalogList.forEach(p => {
            if (alreadyIncluded.has(p.norm) || p.norm === q) return;
            if (p.norm.startsWith(q) || p.norm.split(/\s+/).some(w => w.startsWith(q))) {
                starts.push(p);
            } else if (p.norm.includes(q)) {
                contains.push(p);
            }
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
            return `<button type="button" data-resp-pick="${escapeHtml(p.nombre)}"
                class="w-full text-left px-3 py-2 text-xs font-semibold transition cursor-pointer ${cls}">
                👤 ${escapeHtml(p.nombre)}
            </button>`;
        }).join('');
        menu.classList.remove('hidden');
    }

    function pickResponsableFromDropdown(chosenName) {
        const inp = $('inputResponsables');
        const menu = $('dropdownResponsablesSlots');
        if (!inp || !chosenName) return;
        const parts = String(inp.value || '').split(/([,;/])/);
        parts[parts.length - 1] = (parts.length > 1 ? ' ' : '') + chosenName;
        const updated = formatProperName(parts.join('')) + ', ';
        inp.value = updated;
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
        if (mainCard) {
            mainCard.style.maxWidth = state.wideMode ? '97vw' : '';
        }
        const btn = $('btnToggleWideScreen');
        if (btn) {
            btn.textContent = state.wideMode ? '🗗 Vista Estándar' : '↔️ Pantalla Ancha';
        }
        try {
            localStorage.setItem(WIDE_PREF_KEY, state.wideMode ? '1' : '0');
        } catch (e) {}
    }

    // =========================================================================
    // ENLACE DE EVENTOS DOM
    // =========================================================================
    function bindAllEvents() {
        const tbody = $('tbodyConteoSlots');
        if (tbody) {
            // Resaltar fila en foco
            tbody.addEventListener('focusin', (e) => {
                const tr = e.target.closest('tr[data-tr-idx]');
                document.querySelectorAll('#tbodyConteoSlots tr.row-focused').forEach(el => el.classList.remove('row-focused'));
                if (tr) tr.classList.add('row-focused');
                if (e.target.classList.contains('slot-cell-input') && !state.modoLectura) {
                    e.target.select();
                }
                if (!state.modoLectura && e.target && e.target.hasAttribute('data-row-idx')) {
                    e.target._initialValueBeforeFocus = e.target.value;
                }
            });

            // Al salir de la celda: formatear puntos de miles (20.000) y comas decimales (145,50) estilo argentino
            tbody.addEventListener('focusout', (e) => {
                if (state.modoLectura) return;
                const inp = e.target;
                if (!inp || !inp.hasAttribute('data-row-idx')) return;
                const idx = Number(inp.getAttribute('data-row-idx'));
                const colType = inp.getAttribute('data-col-type');
                const row = state.rows[idx];
                if (!row) return;

                if (colType === 'denom') {
                    const denom = Number(inp.getAttribute('data-denom'));
                    const val = Number(row.denoms[denom]) || 0;
                    inp.value = formatCellInputAR(val, state.modoEntrada === 'billetes');
                } else if (colType === 'punta') {
                    const val = Number(row.punta) || 0;
                    inp.value = formatCellInputAR(val, false);
                }
            });

            // Actualización instantánea al tipear (permitiendo puntos de miles y coma decimal sin bloqueos)
            tbody.addEventListener('input', (e) => {
                if (state.modoLectura) return;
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

        // Campos de cabecera de la ficha
        const bindField = (id, prop, transform) => {
            const el = $(id);
            if (!el) return;
            el.addEventListener('input', () => {
                state[prop] = transform ? transform(el.value) : el.value;
                recalculateAllMetrics();
                scheduleDraftSave();
            });
            el.addEventListener('change', () => {
                state[prop] = transform ? transform(el.value) : el.value;
                recalculateAllMetrics();
                scheduleDraftSave();
            });
        };

        bindField('inputFechaConteo', 'fechaConteo');
        bindField('selectSalaConteo', 'sala');
        bindField('selectTurnoConteo', 'turno');
        bindField('inputHoraInicio', 'horaInicio');
        bindField('inputHoraFin', 'horaFin');
        bindField('inputResponsables', 'responsables', v => v.replace(/,\s*$/, '').trim());
        bindField('inputNotasGenerales', 'notasGenerales');
        bindField('inputUmbralAlerta', 'umbralAlerta', v => Math.max(0, parseFlexibleNumber(v, false)));

        $('inputUmbralAlerta')?.addEventListener('blur', (e) => {
            e.target.value = fmtARS.format(Number(state.umbralAlerta) || 0);
        });

        // Autocompletado inteligente multi-persona en #inputResponsables (insensible a mayúsculas/minúsculas/tildes)
        const inpResp = $('inputResponsables');
        const menuResp = $('dropdownResponsablesSlots');
        if (inpResp && menuResp) {
            inpResp.addEventListener('input', () => {
                respActiveIndex = 0;
                renderResponsablesDropdown();
            });
            inpResp.addEventListener('focus', () => {
                if (inpResp.value.trim()) renderResponsablesDropdown();
            });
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
                if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    respActiveIndex = (respActiveIndex + 1) % matches.length;
                    renderResponsablesDropdown();
                } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    respActiveIndex = (respActiveIndex - 1 + matches.length) % matches.length;
                    renderResponsablesDropdown();
                } else if (e.key === 'Enter' && matches[respActiveIndex]) {
                    e.preventDefault();
                    pickResponsableFromDropdown(matches[respActiveIndex].nombre);
                } else if (e.key === 'Escape') {
                    menuResp.classList.add('hidden');
                }
            });
            menuResp.addEventListener('mousedown', (e) => {
                const btn = e.target.closest('[data-resp-pick]');
                if (!btn) return;
                e.preventDefault();
                pickResponsableFromDropdown(btn.getAttribute('data-resp-pick'));
            });
        }

        $('btnSetHoraInicioNow')?.addEventListener('click', () => {
            state.horaInicio = nowHHMM();
            if ($('inputHoraInicio')) $('inputHoraInicio').value = state.horaInicio;
            recalculateAllMetrics();
            scheduleDraftSave();
        });

        $('btnSetHoraFinNow')?.addEventListener('click', () => {
            state.horaFin = nowHHMM();
            if ($('inputHoraFin')) $('inputHoraFin').value = state.horaFin;
            recalculateAllMetrics();
            scheduleDraftSave();
        });

        $('checkCompartirEquipo')?.addEventListener('change', (e) => {
            state.esCompartido = e.target.checked;
            scheduleDraftSave();
        });

        // Controles de barra de herramientas
        $('btnToggleModoLectura')?.addEventListener('click', () => {
            state.modoLectura = !state.modoLectura;
            syncToolbarStateUI();
            renderMainTable();
            scheduleDraftSave();
            showToast(state.modoLectura
                ? '🔒 MODO LECTURA activado: celdas protegidas contra edición accidental.'
                : '✏️ MODO CARGA DE DATOS activado.');
        });

        $('btnEntradaBilletes')?.addEventListener('click', () => switchModoEntrada('billetes'));
        $('btnEntradaPesos')?.addEventListener('click', () => switchModoEntrada('pesos'));

        $('btnOpenCargarPunta')?.addEventListener('click', openCargarPuntaModal);
        $('btnHeaderCargarPunta')?.addEventListener('click', openCargarPuntaModal);
        $('btnCloseCargarPunta')?.addEventListener('click', closeCargarPuntaModal);
        $('btnApplyImportPunta')?.addEventListener('click', processBulkPuntaImport);

        // Carga desde archivo CSV/TXT dentro del modal Cargar Punta
        $('inputFileImportPunta')?.addEventListener('change', (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
                if ($('textareaImportPunta')) {
                    $('textareaImportPunta').value = String(reader.result || '');
                    showToast(`📄 Archivo "${file.name}" leído. Revisa y pulsa Aplicar Importación.`);
                }
            };
            reader.readAsText(file);
        });

        // Búsqueda, filtros y orden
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

        $('btnToggleWideScreen')?.addEventListener('click', () => {
            applyWideScreenPreference(!state.wideMode);
        });

        $('btnToggleExpandHeight')?.addEventListener('click', () => {
            state.expandedHeight = !state.expandedHeight;
            syncToolbarStateUI();
            const btn = $('btnToggleExpandHeight');
            if (btn) btn.textContent = state.expandedHeight ? '↕️ Compactar Alto' : '↕️ Desplegar 175 Filas';
        });

        $('btnUndoSlots')?.addEventListener('click', undoLastAction);

        // Botones de Nube, Historial, Padrón, Reporte y Exportación
        $('btnGuardarNubeSlots')?.addEventListener('click', () => saveToSupabaseCloud(false));
        $('btnAbrirHistorialNube')?.addEventListener('click', openCloudHistoryModal);
        $('btnCerrarHistorialNube')?.addEventListener('click', closeCloudHistoryModal);
        $('btnRefrescarHistorialNube')?.addEventListener('click', refreshCloudHistoryList);
        $('histFiltroSala')?.addEventListener('change', refreshCloudHistoryList);
        $('histFiltroMes')?.addEventListener('change', refreshCloudHistoryList);

        $('cloudHistoryListContainer')?.addEventListener('click', (e) => {
            const loadBtn = e.target.closest('[data-hist-load]');
            if (loadBtn) {
                loadRecordByIdFromCloud(loadBtn.getAttribute('data-hist-load'));
                return;
            }
            const delBtn = e.target.closest('[data-hist-del]');
            if (delBtn) {
                deleteRecordByIdFromCloud(delBtn.getAttribute('data-hist-del'));
            }
        });

        $('btnAbrirPadronSlots')?.addEventListener('click', openPadronSlotsModal);
        $('btnCerrarPadronSlots')?.addEventListener('click', closePadronSlotsModal);
        $('btnGuardarPadronSlots')?.addEventListener('click', applyAndSavePadronSlots);
        $('btnAgregarMaquinaIndividual')?.addEventListener('click', addIndividualSlotToDraft);

        $('inputNuevoSlotNumero')?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                addIndividualSlotToDraft();
            }
        });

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
                // Sincronizar de vuelta desde el área de texto hacia la vista interactiva
                const bySlot = new Map();
                padronDraftItems.forEach(it => bySlot.set(it.slot.toLowerCase(), it));
                const seen = new Set();
                const rebuilt = [];
                (ta?.value || '').split(/[\r\n,;\t]+/).forEach(raw => {
                    const s = raw.trim();
                    if (s && !seen.has(s.toLowerCase())) {
                        seen.add(s.toLowerCase());
                        const prev = bySlot.get(s.toLowerCase());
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
                if (padronDraftItems.length <= 1) {
                    showToast('Debe quedar al menos 1 máquina en el padrón.', 'warn');
                    return;
                }
                if (targetItem.sourceRow) {
                    const m = computeRowMetrics(targetItem.sourceRow);
                    if (m.subtotal > 0 || m.punta > 0) {
                        if (!confirm(`La máquina ${targetItem.slot} tiene valores cargados en la planilla actual (${formatMoney(m.subtotal)}). ¿Quitarla igualmente?`)) {
                            return;
                        }
                    }
                }
                padronDraftItems.splice(idx, 1);
                renderPadronVisualList();
            }
        });

        $('btnRestaurarPadronOriginal')?.addEventListener('click', () => {
            if (!confirm('¿Restaurar el listado base de 175 máquinas? (Se conservarán los valores ya cargados en máquinas coincidentes).')) return;
            const mapExisting = new Map();
            state.rows.forEach(r => mapExisting.set(r.slot.toLowerCase(), r));
            padronDraftItems = DEFAULT_SLOTS_ORDER.map((s, i) => ({
                uid: `base_${i}_${s}`,
                originalSlot: s,
                slot: s,
                sourceRow: mapExisting.get(s.toLowerCase()) || null
            }));
            if ($('textareaPadronSlots')) {
                $('textareaPadronSlots').value = DEFAULT_SLOTS_ORDER.join('\n');
            }
            renderPadronVisualList();
        });

        $('btnLimpiarPuntas')?.addEventListener('click', () => {
            if (state.modoLectura) {
                showToast('Desactiva el MODO LECTURA primero.', 'warn');
                return;
            }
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
        $('btnExportarCSVSlots')?.addEventListener('click', exportToExcelCSV);
        $('btnImprimirSlots')?.addEventListener('click', () => window.print());

        $('btnCerrarActaPreview')?.addEventListener('click', () => {
            const modal = $('modalActaPreview');
            if (modal) {
                modal.classList.add('hidden');
                modal.classList.remove('flex');
            }
        });

        $('btnCopiarActaModal')?.addEventListener('click', async () => {
            const txt = $('textareaActaPreview')?.value || '';
            try {
                await navigator.clipboard.writeText(txt);
                showToast('📋 Texto del acta copiado al portapapeles.', 'success');
            } catch (e) {}
        });

        $('checkDetalleSoloDif')?.addEventListener('change', (e) => {
            state.detalleFiltroSoloDif = e.target.checked;
            renderCompactDetallesBlock();
        });

        // Atajo global Ctrl+Z para deshacer y Ctrl+S para guardar en Supabase
        document.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !['TEXTAREA'].includes(document.activeElement?.tagName)) {
                if (state.undoStack.length > 0 && !state.modoLectura) {
                    e.preventDefault();
                    undoLastAction();
                }
            } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                saveToSupabaseCloud(false);
            }
        });
    }

    function init() {
        try {
            if (localStorage.getItem(WIDE_PREF_KEY) === '1') {
                applyWideScreenPreference(true);
            }
        } catch (e) {}

        const hadDraft = restoreDraftFromLocal();
        if (!hadDraft) {
            state.horaInicio = nowHHMM();
            syncToolbarStateUI();
            renderMainTable();
            recalculateAllMetrics();
        }

        bindAllEvents();
        hydrateCatalogsData();

        if (window.CCTVCatalogos && typeof window.CCTVCatalogos.onReady === 'function') {
            window.CCTVCatalogos.onReady(hydrateCatalogsData);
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
