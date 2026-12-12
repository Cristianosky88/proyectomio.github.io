/* ==========================================================================
   MOTOR CENTRAL DE BITÁCORA Y CONTROL DE ACCESO (SUPABASE AUTH + CLOUD)
   Archivo: js/cloud-bitacora.js
   - Protege todas las páginas solicitando Usuario y Contraseña (Supabase Auth)
   - Soporta recuperación por correo (PASSWORD_RECOVERY / token_hash) y cambio de clave
   - Verifica validez real del JWT contra el servidor, bloqueo por inactividad y anti-fuerza bruta
   - Sincroniza automáticamente cada reporte generado con public.reportes_cctv
   ========================================================================== */
(function () {
    'use strict';

    if (window.CCTVBitacora) return;

    const LOCAL_BITACORA_KEY = 'cctv_bitacora_central_v1';
    const STORAGE_SUPA_CREDS_KEY = 'auditoria_cctv_supabase_creds_v1';
    const SHARE_PREF_KEY = 'cctv_bitacora_share_pref_v1';
    const TAB_VERIFIED_KEY = 'cctv_auth_tab_verified_v1';
    const REMEMBER_PC_KEY = 'cctv_auth_remember_pc_v1';
    const SHIFT_UNTIL_KEY = 'cctv_auth_shift_until_v1';
    const LAST_ACTIVITY_KEY = 'cctv_auth_last_activity_v1';
    const LOGIN_THROTTLE_KEY = 'cctv_auth_throttle_v1';
    const SESSION_CATALOGS_KEY = 'cctv_private_catalogs_session_v1';
    const CUSTOM_PADRON_LOCAL_KEY = 'cctv_padron_personal_custom_v1';
    const SUPABASE_TABLE = 'reportes_cctv';
    const SUPABASE_CATALOGS_TABLE = 'catalogos_cctv';
    const MAX_LOCAL_ITEMS = 250;
    const SHIFT_DURATION_MS = 12 * 3600 * 1000;     // 12 horas máximas de turno
    const IDLE_TIMEOUT_MS = 45 * 60 * 1000;         // 45 min de inactividad sin "Mantener sesión"
    const RECOVERY_COOLDOWN_MS = 60 * 1000;         // 60 seg entre envíos de correo de recuperación

    // Capturar estado de URL inmediatamente antes de que el SDK de Supabase limpie el hash
    const initialRawHash = String(window.location.hash || '');
    const initialRawSearch = String(window.location.search || '');
    const initialSearchParams = (function () {
        try { return new URLSearchParams(initialRawSearch); } catch (e) { return null; }
    })();
    const initialHashParams = (function () {
        try {
            const clean = initialRawHash.startsWith('#') ? initialRawHash.slice(1) : initialRawHash;
            return new URLSearchParams(clean);
        } catch (e) {
            return null;
        }
    })();

    const initialTokenHash = initialSearchParams ? (initialSearchParams.get('token_hash') || '') : '';
    const initialQueryType = initialSearchParams ? (initialSearchParams.get('type') || '') : '';
    const initialHashType = initialHashParams ? (initialHashParams.get('type') || '') : '';
    const initialAuthErrorDesc = (initialHashParams && initialHashParams.get('error_description'))
        || (initialSearchParams && initialSearchParams.get('error_description'))
        || '';

    let recoveryModeActive = (
        initialHashType === 'recovery' ||
        initialQueryType === 'recovery' ||
        /[#&?]type=recovery\b/i.test(initialRawHash + initialRawSearch)
    );
    let pendingBannerMessage = '';
    let pendingBannerTone = 'error'; // 'error' | 'info' | 'success'
    let lastRecoveryRequestAt = 0;

    if (initialAuthErrorDesc) {
        pendingBannerMessage = translateAuthError(decodeURIComponent(initialAuthErrorDesc.replace(/\+/g, ' ')));
        pendingBannerTone = 'error';
    }

    // Asegurar estilos de bloqueo aun si css/global.css estaba en caché del navegador
    (function ensureCriticalLockStyle() {
        if (document.getElementById('cctvCriticalAuthStyle')) return;
        const st = document.createElement('style');
        st.id = 'cctvCriticalAuthStyle';
        st.textContent =
            'html:not(.cctv-auth-unlocked) body{overflow:hidden!important;}' +
            'html:not(.cctv-auth-unlocked) body>*:not(#cctvAuthGateOverlay){visibility:hidden!important;pointer-events:none!important;user-select:none!important;}';
        (document.head || document.documentElement).appendChild(st);
    })();

    const HISTORY_WATCH_MAP = {
        jackpot_m1_history: { modulo: 'Jackpot · Modelo 1', categoria: 'Jackpots', archivo: 'jackpot.html' },
        jackpot_m2_history_v1: { modulo: 'Jackpot · Modelo 2', categoria: 'Jackpots', archivo: 'Jackpot2.html' },
        jackpot_luxor_history_v1: { modulo: 'Jackpot · Sala Luxor', categoria: 'Jackpots', archivo: 'jackpotluxor.html', salaDefault: 'Sala Luxor' },
        ticketHistorial: { modulo: 'Pal Var · Pagos Altos', categoria: 'Pagos y Valores', archivo: 'palvar.html' },
        cctv_luxor_history: { modulo: 'Pago Alto · Sala Luxor', categoria: 'Pagos y Valores', archivo: 'pagoaltoluxor.html', salaDefault: 'Sala Luxor' },
        cctv_palcap_historial_v2: { modulo: 'Pal Cap · Caja Capital', categoria: 'Pagos y Valores', archivo: 'palcap.html', salaDefault: 'Casino Boulevard' },
        cctv_ddjj_historial_v2: { modulo: 'Declaración Jurada (DDJJ)', categoria: 'Pagos y Valores', archivo: 'ddj.html' },
        cctv_iedin_historial_v2: { modulo: 'Traslado de Valores', categoria: 'Pagos y Valores', archivo: 'iedin.html', salaDefault: 'Tesorería' },
        ingresoHistorial: { modulo: 'Ingreso Personal Externo', categoria: 'Seguridad y Accesos', archivo: 'ingreso.html' },
        cctv_policial_historial: { modulo: 'Adicional Policial', categoria: 'Seguridad y Accesos', archivo: 'Inpol.html' },
        chkBuleHistorial: { modulo: 'Botones Bulevard', categoria: 'Seguridad y Accesos', archivo: 'chk_bule.html', salaDefault: 'Casino Boulevard' },
        chkLuxorHistorial: { modulo: 'Botones Sala Luxor', categoria: 'Seguridad y Accesos', archivo: 'chk_luxor.html', salaDefault: 'Sala Luxor' },
        auditArchivedSessions_v1: { modulo: 'Auditoría de Máquinas', categoria: 'Técnica y Sala', archivo: 'audit_maq.html' },
        cctv_conteo_slots_historial_v1: { modulo: 'Conteo de Slots · Recaudación', categoria: 'Pagos y Valores', archivo: 'conteo_slots.html', salaDefault: 'Casino Boulevard' },
        cctv_autoexcluidos_historial_v1: { modulo: 'Autoexcluidos (ENREJA)', categoria: 'Seguridad y Accesos', archivo: 'auto.html', salaDefault: 'Casino Boulevard' }
    };

    const rawSetItem = Storage.prototype.setItem;
    let supabaseClient = window.__cctvSupabaseClientSingleton || null;
    let currentSession = null;
    let initPromise = null;
    let isSyncingQueue = false;
    let lastActivityWriteMs = 0;
    const listeners = [];
    const catalogListeners = [];
    let privateCatalogsMemory = null;
    let isFetchingCatalogs = false;
    let memoUnifiedStaffDir = null;
    let memoEmpresasExternas = null;
    let memoFlatCamarasMap = null;
    let memoTextoCamarasMap = null;

    function invalidateCatalogMemoCache() {
        memoUnifiedStaffDir = null;
        memoEmpresasExternas = null;
        memoFlatCamarasMap = null;
        memoTextoCamarasMap = null;
    }

    function isCatalogAccessAuthorized() {
        if (recoveryModeActive) return false;
        if (currentSession && currentSession.user) return true;
        if (document.documentElement.classList.contains('cctv-auth-unlocked')) return true;
        return Boolean(getCachedSessionUser());
    }

    function hydrateLocalCatalogsIfAuthorized() {
        if (!isCatalogAccessAuthorized()) return;
        try {
            const raw = sessionStorage.getItem(SESSION_CATALOGS_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object' && (parsed.padron_personal || parsed.camaras_cctv || parsed.padron_slots)) {
                    privateCatalogsMemory = parsed;
                }
            }
        } catch (e) { }
        try {
            const customRaw = localStorage.getItem(CUSTOM_PADRON_LOCAL_KEY);
            if (customRaw) {
                const customObj = JSON.parse(customRaw);
                if (customObj && Array.isArray(customObj.added) && customObj.added.length > 0) {
                    if (!privateCatalogsMemory) privateCatalogsMemory = { padron_personal: {} };
                    privateCatalogsMemory.padron_personal = mergeCustomOverlayIntoPadron(privateCatalogsMemory.padron_personal || {}, customObj);
                }
            }
        } catch (e) { }
        invalidateCatalogMemoCache();
    }

    // Restaurar catálogos en memoria únicamente si la pestaña/sesión actual está autenticada
    hydrateLocalCatalogsIfAuthorized();

    function buildFlatBoulevardCameraMap(porDvr) {
        const flat = {};
        if (!porDvr || typeof porDvr !== 'object') return flat;
        Object.keys(porDvr).forEach(dvr => {
            const arr = porDvr[dvr];
            if (!Array.isArray(arr)) return;
            const dvrNumMatch = String(dvr).match(/(\d+)/);
            const dvrNum = dvrNumMatch ? parseInt(dvrNumMatch[1], 10) : null;
            arr.forEach(entry => {
                const m = String(entry || '').match(/^(\d{3})\s*-\s*(.+)$/);
                if (m) {
                    const id = m[1];
                    const sector = m[2].trim();
                    flat[id] = {
                        id,
                        dvr,
                        dvrNum: dvrNum || parseInt(id[0], 10),
                        sector,
                        labelWithDvr: `${sector} (${dvr})`,
                        fullLabel: `${id} - ${sector}`
                    };
                }
            });
        });
        return flat;
    }

    function notifyCatalogListeners() {
        invalidateCatalogMemoCache();
        if (!privateCatalogsMemory || !isCatalogAccessAuthorized()) return;
        catalogListeners.forEach(fn => {
            try { fn(privateCatalogsMemory); } catch (e) { }
        });
        try {
            window.dispatchEvent(new CustomEvent('cctv-catalogos-ready', { detail: privateCatalogsMemory }));
        } catch (e) { }
    }

    async function fetchPrivateCatalogsFromCloud(clientParam) {
        if (isFetchingCatalogs || recoveryModeActive) return privateCatalogsMemory;
        const client = clientParam || supabaseClient;
        if (!client || !currentSession?.user) return privateCatalogsMemory;

        isFetchingCatalogs = true;
        try {
            const { data, error } = await client
                .from(SUPABASE_CATALOGS_TABLE)
                .select('clave, datos');

            if (!error && Array.isArray(data) && data.length > 0) {
                const map = {};
                data.forEach(row => {
                    if (row && row.clave) map[row.clave] = row.datos || {};
                });
                const localOverlay = getCustomPadronOverlay();
                if ((localOverlay.added && localOverlay.added.length > 0) || (localOverlay.removedNorms && localOverlay.removedNorms.length > 0)) {
                    map.padron_personal = mergeCustomOverlayIntoPadron(map.padron_personal || {}, localOverlay);
                }
                privateCatalogsMemory = map;
                try {
                    sessionStorage.setItem(SESSION_CATALOGS_KEY, JSON.stringify(map));
                } catch (e) { }
                notifyCatalogListeners();
                if (localOverlay.pendingSync && map.padron_personal) {
                    pushPadronPersonalToCloud(map.padron_personal, client);
                }
            }
        } catch (e) {
            // Si está sin red temporalmente, conserva la copia de sesión activa
        } finally {
            isFetchingCatalogs = false;
        }
        return privateCatalogsMemory;
    }

    function clearPrivateCatalogsCache() {
        privateCatalogsMemory = null;
        invalidateCatalogMemoCache();
        try {
            sessionStorage.removeItem(SESSION_CATALOGS_KEY);
            localStorage.removeItem('auditoria_cctv_catalogo_camaras_v2');
            localStorage.removeItem('cctv_autoexcluidos_draft_v1');
        } catch (e) { }
    }

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // Limpiar tokens sensibles de la barra de direcciones tras ser procesados
    function scrubSensitiveUrlParams() {
        try {
            const hasSensitiveHash = /access_token=|refresh_token=|type=recovery|error_description=|error_code=/i.test(window.location.hash || '');
            const hasSensitiveQuery = /token_hash=|code=|error_description=|type=recovery/i.test(window.location.search || '');
            if ((hasSensitiveHash || hasSensitiveQuery) && window.history && typeof window.history.replaceState === 'function') {
                window.history.replaceState(null, document.title, window.location.pathname);
            }
        } catch (e) { }
    }

    function getSafeRedirectUrl() {
        try {
            if (/^https?:$/i.test(window.location.protocol)) {
                const basePath = window.location.pathname.replace(/[^/]*$/, '');
                return window.location.origin + basePath + 'index.html';
            }
        } catch (e) { }
        return 'https://cristianosky88.github.io/index.html';
    }

    // Validación de fortaleza de contraseña (mínimo 8 caracteres, al menos 1 letra y 1 número)
    function validateStrongPassword(pwd) {
        const s = String(pwd || '');
        if (s.length < 8) {
            return { ok: false, msg: 'La nueva contraseña debe tener al menos 8 caracteres.' };
        }
        if (s.length > 72) {
            return { ok: false, msg: 'La contraseña no debe superar los 72 caracteres.' };
        }
        if (!/[A-Za-zÁÉÍÓÚáéíóúÑñ]/.test(s) || !/\d/.test(s)) {
            return { ok: false, msg: 'Por seguridad, incluye al menos una letra y un número en tu contraseña.' };
        }
        return { ok: true, msg: '' };
    }

    function scorePasswordStrength(pwd) {
        const s = String(pwd || '');
        if (!s) return { level: 0, label: 'Mín. 8 caracteres, letras y números', cls: 'text-slate-400' };
        let score = 0;
        if (s.length >= 8) score++;
        if (s.length >= 12) score++;
        if (/[a-z]/.test(s) && /[A-Z]/.test(s)) score++;
        if (/\d/.test(s)) score++;
        if (/[^A-Za-z0-9]/.test(s)) score++;

        if (s.length < 8 || !/[A-Za-z]/.test(s) || !/\d/.test(s)) {
            return { level: 1, label: 'Débil · requiere 8+ caracteres, letras y números', cls: 'text-rose-500' };
        }
        if (score <= 3) {
            return { level: 2, label: 'Aceptable · puedes sumar mayúsculas o símbolos', cls: 'text-amber-500' };
        }
        return { level: 3, label: 'Fuerte · contraseña segura', cls: 'text-emerald-500' };
    }

    // Control anti-fuerza bruta local
    function getThrottleState() {
        try {
            const parsed = JSON.parse(localStorage.getItem(LOGIN_THROTTLE_KEY) || 'null');
            if (parsed && typeof parsed === 'object') {
                return {
                    fails: Number(parsed.fails || 0),
                    lockUntil: Number(parsed.lockUntil || 0)
                };
            }
        } catch (e) { }
        return { fails: 0, lockUntil: 0 };
    }

    function recordFailedLoginAttempt() {
        const st = getThrottleState();
        const fails = st.fails + 1;
        let lockUntil = 0;
        if (fails >= 5) {
            const extraMultiplier = Math.min(4, fails - 4);
            lockUntil = Date.now() + extraMultiplier * 30 * 1000;
        }
        try {
            rawSetItem.call(localStorage, LOGIN_THROTTLE_KEY, JSON.stringify({ fails, lockUntil }));
        } catch (e) { }
        return { fails, lockUntil };
    }

    function clearFailedLoginAttempts() {
        try {
            localStorage.removeItem(LOGIN_THROTTLE_KEY);
        } catch (e) { }
    }

    function touchOperatorActivity(force) {
        const now = Date.now();
        if (!force && (now - lastActivityWriteMs) < 15000) return;
        lastActivityWriteMs = now;
        try {
            rawSetItem.call(localStorage, LAST_ACTIVITY_KEY, String(now));
        } catch (e) { }
    }

    function isGateTrustedInBrowser() {
        if (recoveryModeActive) return false;
        try {
            const remember = localStorage.getItem(REMEMBER_PC_KEY) === '1';
            if (remember) return true;

            const shiftUntil = Number(localStorage.getItem(SHIFT_UNTIL_KEY) || '0');
            const tabVerified = sessionStorage.getItem(TAB_VERIFIED_KEY) === '1';
            if (!tabVerified && shiftUntil <= Date.now()) return false;
            if (shiftUntil > 0 && shiftUntil <= Date.now()) return false;

            const lastAct = Number(localStorage.getItem(LAST_ACTIVITY_KEY) || '0');
            if (lastAct > 0 && (Date.now() - lastAct) > IDLE_TIMEOUT_MS) {
                return false;
            }
            return true;
        } catch (e) {
            return false;
        }
    }

    // Lectura rápida del token en localStorage para evitar parpadeos al cambiar de página
    function getCachedSessionUser() {
        if (recoveryModeActive || initialAuthErrorDesc) return null;
        if (!isGateTrustedInBrowser()) return null;
        try {
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && /^sb-.*-auth-token$/.test(k)) {
                    const parsed = JSON.parse(localStorage.getItem(k) || 'null');
                    const expMs = parsed && parsed.expires_at ? Number(parsed.expires_at) * 1000 : 0;
                    if (
                        parsed &&
                        typeof parsed.access_token === 'string' &&
                        parsed.access_token.split('.').length === 3 &&
                        parsed.user &&
                        parsed.user.id &&
                        (!expMs || expMs > Date.now() - 30000)
                    ) {
                        return parsed.user;
                    }
                }
            }
        } catch (e) { }
        return null;
    }

    function updateOperatorLabels(email) {
        const cleanEmail = email || '';
        const shortUser = cleanEmail.includes('@') ? cleanEmail.split('@')[0] : cleanEmail;
        document.querySelectorAll('[data-cctv-operator-email]').forEach(el => {
            el.textContent = cleanEmail || 'Sin sesión';
        });
        document.querySelectorAll('[data-cctv-operator-short]').forEach(el => {
            el.textContent = shortUser || 'Operador';
        });
    }

    function translateAuthError(msg) {
        const m = String(msg || '');
        if (/invalid login credentials/i.test(m)) {
            return 'Usuario o contraseña incorrectos. Verifica tus datos e intenta nuevamente.';
        }
        if (/email logins are disabled/i.test(m)) {
            return 'El inicio de sesión por Email está desactivado en Supabase (Authentication → Providers → Email).';
        }
        if (/email not confirmed/i.test(m)) {
            return 'Tu cuenta aún no fue confirmada por correo electrónico.';
        }
        if (/expired|invalid.*link|otp_expired/i.test(m)) {
            return 'El enlace de recuperación expiró o ya fue utilizado. Solicita uno nuevo debajo.';
        }
        if (/same password|different from the old/i.test(m)) {
            return 'La nueva contraseña debe ser diferente a la contraseña anterior.';
        }
        if (/weak_password|pwned|known to be weak|compromised/i.test(m)) {
            return 'Esta contraseña aparece en filtraciones públicas conocidas. Elige una combinación más segura.';
        }
        if (/too many requests|rate limit|over_email_send_rate_limit|for security purposes/i.test(m)) {
            return 'Demasiadas solicitudes seguidas. Aguarda 60 segundos antes de volver a intentar.';
        }
        if (/fetch|network|failed to load/i.test(m)) {
            return 'Sin conexión con el servidor de autenticación. Verifica tu acceso a internet.';
        }
        return m || 'No se pudo completar la operación de autenticación.';
    }

    // =========================================================================
    // PORTÓN GLOBAL DE AUTENTICACIÓN + RECUPERACIÓN (#cctvAuthGateOverlay)
    // =========================================================================
    function showGateBanner(text, tone) {
        const box = document.getElementById('cctvGateBanner');
        if (!box) {
            pendingBannerMessage = text || '';
            pendingBannerTone = tone || 'error';
            return;
        }
        if (!text) {
            box.classList.add('hidden');
            box.textContent = '';
            return;
        }
        box.textContent = text;
        if (tone === 'success') {
            box.className = 'p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-700 dark:text-emerald-300';
        } else if (tone === 'info') {
            box.className = 'p-3 rounded-xl bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 text-xs font-semibold text-sky-700 dark:text-sky-300';
        } else {
            box.className = 'p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300';
        }
    }

    function switchGateView(viewName) {
        const overlay = ensureAuthOverlayMounted();
        if (!overlay) return;
        const loginForm = document.getElementById('cctvGateForm');
        const forgotForm = document.getElementById('cctvGateForgotForm');
        const resetForm = document.getElementById('cctvGateResetForm');
        const subtitle = document.getElementById('cctvGateSubtitle');

        if (loginForm) loginForm.classList.toggle('hidden', viewName !== 'login');
        if (forgotForm) forgotForm.classList.toggle('hidden', viewName !== 'forgot');
        if (resetForm) resetForm.classList.toggle('hidden', viewName !== 'reset');

        if (subtitle) {
            if (viewName === 'forgot') subtitle.textContent = 'Recuperación segura de contraseña';
            else if (viewName === 'reset') subtitle.textContent = 'Definir nueva contraseña de acceso';
            else subtitle.textContent = 'Acceso exclusivo para operadores';
        }

        if (viewName === 'forgot') {
            const loginEmail = (document.getElementById('cctvGateEmail')?.value || '').trim();
            const forgotEmail = document.getElementById('cctvForgotEmail');
            if (forgotEmail && loginEmail && !forgotEmail.value) {
                forgotEmail.value = loginEmail;
            }
            setTimeout(() => forgotEmail && forgotEmail.focus(), 30);
        } else if (viewName === 'reset') {
            const newPassInp = document.getElementById('cctvResetNewPass');
            setTimeout(() => newPassInp && newPassInp.focus(), 30);
        } else {
            const emailInp = document.getElementById('cctvGateEmail');
            setTimeout(() => emailInp && !emailInp.value && emailInp.focus(), 30);
        }
    }

    function ensureAuthOverlayMounted() {
        let overlay = document.getElementById('cctvAuthGateOverlay');
        if (overlay) return overlay;
        if (!document.body) return null;

        overlay = document.createElement('div');
        overlay.id = 'cctvAuthGateOverlay';
        overlay.className = 'no-print fixed inset-0 z-[9999] bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-4 transition-colors duration-200';
        overlay.innerHTML =
            '<div class="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden">' +
            '<div class="bg-slate-900 dark:bg-slate-950 border-b border-slate-800 px-6 py-5 flex items-center justify-between gap-3 text-white">' +
            '<div class="flex items-center gap-3">' +
            '<div class="bg-indigo-600 p-2.5 rounded-xl shadow-sm shrink-0 flex items-center justify-center">' +
            '<svg xmlns="http://www.w3.org/2000/svg" class="w-6 h-6 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10"/><path d="m9 12 2 2 4-4"/></svg>' +
            '</div>' +
            '<div>' +
            '<h2 class="text-base sm:text-lg font-bold leading-tight text-white">Centro de Reportes CCTV</h2>' +
            '<p id="cctvGateSubtitle" class="text-[11px] text-slate-400 uppercase tracking-wider">Acceso exclusivo para operadores</p>' +
            '</div>' +
            '</div>' +
            '<button type="button" id="cctvGateThemeBtn" title="Cambiar modo claro / oscuro" class="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 transition cursor-pointer">' +
            '<svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>' +
            '</button>' +
            '</div>' +

            '<div class="px-6 pt-5">' +
            '<div id="cctvGateBanner" class="hidden"></div>' +
            '</div>' +

            // VISTA 1: LOGIN
            '<form id="cctvGateForm" class="p-6 pt-4 space-y-4">' +
            '<div>' +
            '<label for="cctvGateEmail" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Usuario (Correo registrado)</label>' +
            '<input type="email" id="cctvGateEmail" autocomplete="username" required maxlength="160" placeholder="operador@correo.com" ' +
            'class="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 outline-none transition" />' +
            '</div>' +
            '<div>' +
            '<div class="flex items-center justify-between mb-1.5">' +
            '<label for="cctvGatePass" class="text-xs font-semibold text-slate-700 dark:text-slate-300">Contraseña</label>' +
            '<div class="flex items-center gap-3">' +
            '<button type="button" id="cctvGateTogglePass" class="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer">Mostrar</button>' +
            '</div>' +
            '</div>' +
            '<input type="password" id="cctvGatePass" autocomplete="current-password" required maxlength="72" placeholder="••••••••" ' +
            'class="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 rounded-xl px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-white placeholder-slate-400 outline-none transition" />' +
            '</div>' +
            '<div class="flex items-center justify-between gap-2 flex-wrap">' +
            '<label class="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer select-none">' +
            '<input type="checkbox" id="cctvGateRemember" class="rounded border-slate-300 dark:border-slate-700 text-indigo-600 focus:ring-indigo-500" />' +
            '<span>Mantener sesión en este equipo</span>' +
            '</label>' +
            '<button type="button" id="cctvGateOpenForgotBtn" class="text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer">¿Olvidaste tu clave?</button>' +
            '</div>' +
            '<button type="submit" id="cctvGateSubmitBtn" class="w-full py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold shadow-md transition flex items-center justify-center gap-2 cursor-pointer">' +
            '<span>Ingresar al Sistema</span>' +
            '</button>' +
            '<p class="text-[11px] text-center text-slate-400 dark:text-slate-500 pt-1">Autenticación cifrada mediante Supabase Auth · Bloqueo automático por inactividad</p>' +
            '</form>' +

            // VISTA 2: SOLICITAR RECUPERACIÓN POR EMAIL
            '<form id="cctvGateForgotForm" class="hidden p-6 pt-4 space-y-4">' +
            '<p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">' +
            'Ingresa tu correo registrado. Te enviaremos un enlace seguro de un solo uso para restablecer tu contraseña.' +
            '</p>' +
            '<div>' +
            '<label for="cctvForgotEmail" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Correo del operador</label>' +
            '<input type="email" id="cctvForgotEmail" autocomplete="email" required maxlength="160" placeholder="operador@correo.com" ' +
            'class="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder-slate-400 outline-none transition" />' +
            '</div>' +
            '<button type="submit" id="cctvForgotSubmitBtn" class="w-full py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-sm font-bold shadow-md transition cursor-pointer">' +
            'Enviar enlace de recuperación' +
            '</button>' +
            '<button type="button" id="cctvForgotBackBtn" class="w-full py-2 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 transition cursor-pointer">' +
            '← Volver al inicio de sesión' +
            '</button>' +
            '</form>' +

            // VISTA 3: CREAR NUEVA CONTRASEÑA (PASSWORD_RECOVERY)
            '<form id="cctvGateResetForm" class="hidden p-6 pt-4 space-y-4">' +
            '<div class="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-xs text-indigo-800 dark:text-indigo-200">' +
            'Enlace de recuperación verificado. Define una nueva contraseña segura para tu cuenta.' +
            '</div>' +
            '<div>' +
            '<label for="cctvResetNewPass" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Nueva contraseña</label>' +
            '<input type="password" id="cctvResetNewPass" autocomplete="new-password" required minlength="8" maxlength="72" placeholder="Mínimo 8 caracteres (letras y números)" ' +
            'class="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 rounded-xl px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-white placeholder-slate-400 outline-none transition" />' +
            '<p id="cctvResetStrengthHint" class="text-[11px] text-slate-400 mt-1">Mín. 8 caracteres, letras y números</p>' +
            '</div>' +
            '<div>' +
            '<label for="cctvResetConfirmPass" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Confirmar nueva contraseña</label>' +
            '<input type="password" id="cctvResetConfirmPass" autocomplete="new-password" required minlength="8" maxlength="72" placeholder="Repite la nueva contraseña" ' +
            'class="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 rounded-xl px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-white placeholder-slate-400 outline-none transition" />' +
            '</div>' +
            '<button type="submit" id="cctvResetSubmitBtn" class="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold shadow-md transition cursor-pointer">' +
            'Guardar Nueva Contraseña e Ingresar' +
            '</button>' +
            '<button type="button" id="cctvResetCancelBtn" class="w-full py-2 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 transition cursor-pointer">' +
            'Cancelar recuperación' +
            '</button>' +
            '</form>' +
            '</div>';

        document.body.appendChild(overlay);

        if (pendingBannerMessage) {
            showGateBanner(pendingBannerMessage, pendingBannerTone);
            pendingBannerMessage = '';
        }

        const themeBtn = document.getElementById('cctvGateThemeBtn');
        if (themeBtn) {
            themeBtn.addEventListener('click', function () {
                if (window.CCTVTheme && typeof window.CCTVTheme.toggle === 'function') {
                    window.CCTVTheme.toggle();
                }
            });
        }

        const passInput = document.getElementById('cctvGatePass');
        const togglePassBtn = document.getElementById('cctvGateTogglePass');
        if (passInput && togglePassBtn) {
            togglePassBtn.addEventListener('click', function () {
                const isHidden = passInput.type === 'password';
                passInput.type = isHidden ? 'text' : 'password';
                togglePassBtn.textContent = isHidden ? 'Ocultar' : 'Mostrar';
                passInput.focus();
            });
        }

        const openForgotBtn = document.getElementById('cctvGateOpenForgotBtn');
        if (openForgotBtn) {
            openForgotBtn.addEventListener('click', function () {
                showGateBanner('', 'info');
                switchGateView('forgot');
            });
        }

        const backToLoginBtn = document.getElementById('cctvForgotBackBtn');
        if (backToLoginBtn) {
            backToLoginBtn.addEventListener('click', function () {
                showGateBanner('', 'info');
                switchGateView('login');
            });
        }

        const resetPassInp = document.getElementById('cctvResetNewPass');
        const resetStrengthHint = document.getElementById('cctvResetStrengthHint');
        if (resetPassInp && resetStrengthHint) {
            resetPassInp.addEventListener('input', function () {
                const info = scorePasswordStrength(resetPassInp.value);
                resetStrengthHint.textContent = info.label;
                resetStrengthHint.className = 'text-[11px] mt-1 font-medium ' + info.cls;
            });
        }

        const cancelResetBtn = document.getElementById('cctvResetCancelBtn');
        if (cancelResetBtn) {
            cancelResetBtn.addEventListener('click', async function () {
                recoveryModeActive = false;
                scrubSensitiveUrlParams();
                await logoutGlobal();
                switchGateView('login');
            });
        }

        // SUBMIT 1: LOGIN CON PROTECCIÓN ANTI-FUERZA BRUTA
        const form = document.getElementById('cctvGateForm');
        if (form) {
            form.addEventListener('submit', async function (e) {
                e.preventDefault();
                const throttle = getThrottleState();
                if (throttle.lockUntil > Date.now()) {
                    const waitSec = Math.ceil((throttle.lockUntil - Date.now()) / 1000);
                    showGateBanner(`Protección activa por intentos fallidos. Espera ${waitSec}s antes de reintentar.`, 'error');
                    return;
                }

                const submitBtn = document.getElementById('cctvGateSubmitBtn');
                const email = (document.getElementById('cctvGateEmail').value || '').trim().toLowerCase();
                const password = document.getElementById('cctvGatePass').value || '';

                showGateBanner('', 'error');
                submitBtn.disabled = true;
                submitBtn.innerHTML = '<span>Verificando credenciales...</span>';

                const client = await ensureSupabaseReady();
                if (!client) {
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = '<span>Ingresar al Sistema</span>';
                    showGateBanner('No se pudo conectar con el servicio de autenticación. Verifica tu conexión a internet.', 'error');
                    return;
                }

                const { data, error } = await client.auth.signInWithPassword({ email, password });
                submitBtn.disabled = false;
                submitBtn.innerHTML = '<span>Ingresar al Sistema</span>';

                if (error || !data?.session) {
                    const failInfo = recordFailedLoginAttempt();
                    let errMsg = translateAuthError(error ? error.message : '');
                    if (failInfo.lockUntil > Date.now()) {
                        const waitSec = Math.ceil((failInfo.lockUntil - Date.now()) / 1000);
                        errMsg += ` (Bloqueo temporal preventivo por ${waitSec}s).`;
                    }
                    showGateBanner(errMsg, 'error');
                    return;
                }

                clearFailedLoginAttempts();
                recoveryModeActive = false;
                currentSession = data.session;
                try {
                    sessionStorage.setItem(TAB_VERIFIED_KEY, '1');
                    rawSetItem.call(localStorage, SHIFT_UNTIL_KEY, String(Date.now() + SHIFT_DURATION_MS));
                    touchOperatorActivity(true);
                    const remember = Boolean(document.getElementById('cctvGateRemember')?.checked);
                    rawSetItem.call(localStorage, REMEMBER_PC_KEY, remember ? '1' : '0');
                } catch (errStorage) { }
                document.getElementById('cctvGatePass').value = '';
                applyGateState(true, data.session.user?.email || email);
                syncPendingToCloud();
            });
        }

        // SUBMIT 2: ENVIAR ENLACE DE RECUPERACIÓN
        const forgotForm = document.getElementById('cctvGateForgotForm');
        if (forgotForm) {
            forgotForm.addEventListener('submit', async function (e) {
                e.preventDefault();
                const now = Date.now();
                if (now - lastRecoveryRequestAt < RECOVERY_COOLDOWN_MS) {
                    const sec = Math.ceil((RECOVERY_COOLDOWN_MS - (now - lastRecoveryRequestAt)) / 1000);
                    showGateBanner(`Ya se envió una solicitud reciente. Aguarda ${sec}s antes de pedir otro correo.`, 'info');
                    return;
                }

                const email = (document.getElementById('cctvForgotEmail').value || '').trim().toLowerCase();
                if (!email) return;

                const btn = document.getElementById('cctvForgotSubmitBtn');
                btn.disabled = true;
                btn.textContent = 'Enviando enlace seguro...';
                showGateBanner('', 'info');

                const client = await ensureSupabaseReady();
                if (!client) {
                    btn.disabled = false;
                    btn.textContent = 'Enviar enlace de recuperación';
                    showGateBanner('No se pudo conectar con Supabase Auth. Verifica tu conexión a internet.', 'error');
                    return;
                }

                const { error } = await client.auth.resetPasswordForEmail(email, {
                    redirectTo: getSafeRedirectUrl()
                });

                btn.disabled = false;
                btn.textContent = 'Enviar enlace de recuperación';

                if (error) {
                    showGateBanner(translateAuthError(error.message), 'error');
                    return;
                }

                lastRecoveryRequestAt = Date.now();
                showGateBanner(
                    'Si el correo pertenece a un operador registrado, recibirás en breve un enlace para restablecer tu clave (revisa también Correo no deseado / Spam).',
                    'success'
                );
            });
        }

        // SUBMIT 3: GUARDAR NUEVA CONTRASEÑA DESDE ENLACE DE RECUPERACIÓN
        const resetForm = document.getElementById('cctvGateResetForm');
        if (resetForm) {
            resetForm.addEventListener('submit', async function (e) {
                e.preventDefault();
                const newPassword = document.getElementById('cctvResetNewPass').value || '';
                const confirmPassword = document.getElementById('cctvResetConfirmPass').value || '';

                if (newPassword !== confirmPassword) {
                    showGateBanner('Las contraseñas no coinciden. Verifica ambos campos.', 'error');
                    return;
                }

                const check = validateStrongPassword(newPassword);
                if (!check.ok) {
                    showGateBanner(check.msg, 'error');
                    return;
                }

                const btn = document.getElementById('cctvResetSubmitBtn');
                btn.disabled = true;
                btn.textContent = 'Actualizando contraseña...';
                showGateBanner('', 'error');

                const client = await ensureSupabaseReady();
                if (!client) {
                    btn.disabled = false;
                    btn.textContent = 'Guardar Nueva Contraseña e Ingresar';
                    showGateBanner('Sin conexión con Supabase Auth.', 'error');
                    return;
                }

                const { data, error } = await client.auth.updateUser({ password: newPassword });
                btn.disabled = false;
                btn.textContent = 'Guardar Nueva Contraseña e Ingresar';

                if (error) {
                    showGateBanner(translateAuthError(error.message), 'error');
                    return;
                }

                recoveryModeActive = false;
                clearFailedLoginAttempts();
                scrubSensitiveUrlParams();
                document.getElementById('cctvResetNewPass').value = '';
                document.getElementById('cctvResetConfirmPass').value = '';

                const { data: sessionData } = await client.auth.getSession();
                currentSession = sessionData?.session || currentSession;
                const userEmail = data?.user?.email || currentSession?.user?.email || '';

                try {
                    sessionStorage.setItem(TAB_VERIFIED_KEY, '1');
                    rawSetItem.call(localStorage, SHIFT_UNTIL_KEY, String(Date.now() + SHIFT_DURATION_MS));
                    touchOperatorActivity(true);
                } catch (errS) { }

                switchGateView('login');
                applyGateState(true, userEmail);
                showCapturePillCustom('🔐 Contraseña actualizada con éxito');
                syncPendingToCloud();
            });
        }

        if (recoveryModeActive) {
            switchGateView('reset');
        } else if (initialAuthErrorDesc) {
            switchGateView('forgot');
        }

        return overlay;
    }

    // =========================================================================
    // MODAL DE CAMBIO DE CONTRASEÑA PARA OPERADORES CON SESIÓN ACTIVA
    // =========================================================================
    function openChangePasswordModal() {
        let modal = document.getElementById('cctvChangePassModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'cctvChangePassModal';
            modal.className = 'no-print fixed inset-0 z-[9998] bg-slate-950/75 backdrop-blur-sm hidden items-center justify-center p-4';
            modal.innerHTML =
                '<div class="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-5 space-y-4">' +
                '<div class="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">' +
                '<h3 class="text-sm font-bold text-slate-900 dark:text-white">🔐 Cambiar Contraseña de Operador</h3>' +
                '<button type="button" id="cctvCloseChangePassBtn" class="text-slate-400 hover:text-slate-700 dark:hover:text-white text-xs font-bold cursor-pointer">✕</button>' +
                '</div>' +
                '<div id="cctvChangePassAlert" class="hidden"></div>' +
                '<form id="cctvChangePassForm" class="space-y-3">' +
                '<div>' +
                '<label for="cctvChgNewPass" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Nueva contraseña</label>' +
                '<input type="password" id="cctvChgNewPass" autocomplete="new-password" required minlength="8" maxlength="72" placeholder="Mín. 8 caracteres, letras y números" ' +
                'class="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-slate-900 dark:text-white outline-none focus:border-indigo-500" />' +
                '<p id="cctvChgPassHint" class="text-[11px] text-slate-400 mt-1">Mín. 8 caracteres, letras y números</p>' +
                '</div>' +
                '<div>' +
                '<label for="cctvChgConfirmPass" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Confirmar nueva contraseña</label>' +
                '<input type="password" id="cctvChgConfirmPass" autocomplete="new-password" required minlength="8" maxlength="72" placeholder="Repite la nueva contraseña" ' +
                'class="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-slate-900 dark:text-white outline-none focus:border-indigo-500" />' +
                '</div>' +
                '<div class="flex justify-end gap-2 pt-2">' +
                '<button type="button" id="cctvCancelChangePassBtn" class="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">Cancelar</button>' +
                '<button type="submit" id="cctvSubmitChangePassBtn" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-bold text-white cursor-pointer">Actualizar Contraseña</button>' +
                '</div>' +
                '</form>' +
                '</div>';
            document.body.appendChild(modal);

            const closeFn = function () {
                modal.classList.add('hidden');
                modal.classList.remove('flex');
                document.getElementById('cctvChangePassForm')?.reset();
                document.getElementById('cctvChangePassAlert')?.classList.add('hidden');
            };

            document.getElementById('cctvCloseChangePassBtn').addEventListener('click', closeFn);
            document.getElementById('cctvCancelChangePassBtn').addEventListener('click', closeFn);

            const chgInput = document.getElementById('cctvChgNewPass');
            const chgHint = document.getElementById('cctvChgPassHint');
            chgInput.addEventListener('input', function () {
                const info = scorePasswordStrength(chgInput.value);
                chgHint.textContent = info.label;
                chgHint.className = 'text-[11px] mt-1 font-medium ' + info.cls;
            });

            document.getElementById('cctvChangePassForm').addEventListener('submit', async function (e) {
                e.preventDefault();
                const alertBox = document.getElementById('cctvChangePassAlert');
                const p1 = document.getElementById('cctvChgNewPass').value || '';
                const p2 = document.getElementById('cctvChgConfirmPass').value || '';

                const showModalMsg = function (txt, ok) {
                    alertBox.textContent = txt;
                    alertBox.className = ok
                        ? 'p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-700 dark:text-emerald-300'
                        : 'p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300';
                };

                if (p1 !== p2) {
                    showModalMsg('Las contraseñas no coinciden.', false);
                    return;
                }
                const chk = validateStrongPassword(p1);
                if (!chk.ok) {
                    showModalMsg(chk.msg, false);
                    return;
                }

                const btn = document.getElementById('cctvSubmitChangePassBtn');
                btn.disabled = true;
                btn.textContent = 'Guardando...';

                const client = await ensureSupabaseReady();
                if (!client) {
                    btn.disabled = false;
                    btn.textContent = 'Actualizar Contraseña';
                    showModalMsg('Sin conexión con Supabase Auth.', false);
                    return;
                }

                const { error } = await client.auth.updateUser({ password: p1 });
                btn.disabled = false;
                btn.textContent = 'Actualizar Contraseña';

                if (error) {
                    showModalMsg(translateAuthError(error.message), false);
                    return;
                }

                closeFn();
                showCapturePillCustom('🔐 Contraseña actualizada correctamente');
            });
        }

        modal.classList.remove('hidden');
        modal.classList.add('flex');
        setTimeout(() => document.getElementById('cctvChgNewPass')?.focus(), 30);
    }

    async function openRecoveryPrompt(prefillEmail) {
        await logoutGlobal();
        const emailInp = document.getElementById('cctvForgotEmail');
        if (emailInp && prefillEmail) {
            emailInp.value = String(prefillEmail).trim();
        }
        switchGateView('forgot');
    }

    function applyGateState(unlocked, email) {
        if (unlocked && !recoveryModeActive) {
            document.documentElement.classList.add('cctv-auth-unlocked');
            const overlay = document.getElementById('cctvAuthGateOverlay');
            if (overlay) overlay.classList.add('hidden');
            updateOperatorLabels(email || '');
            if (!privateCatalogsMemory) hydrateLocalCatalogsIfAuthorized();
        } else {
            document.documentElement.classList.remove('cctv-auth-unlocked');
            updateOperatorLabels('');
            const overlay = ensureAuthOverlayMounted();
            if (overlay) {
                overlay.classList.remove('hidden');
                if (recoveryModeActive) {
                    switchGateView('reset');
                }
            }
        }
    }

    async function logoutGlobal(reasonMsg) {
        recoveryModeActive = false;
        clearPrivateCatalogsCache();
        try {
            sessionStorage.removeItem(TAB_VERIFIED_KEY);
            localStorage.removeItem(REMEMBER_PC_KEY);
            localStorage.removeItem(SHIFT_UNTIL_KEY);
            localStorage.removeItem(LAST_ACTIVITY_KEY);
        } catch (e) { }
        try {
            const client = await ensureSupabaseReady();
            if (client) {
                await client.auth.signOut();
            }
        } catch (e) { }
        currentSession = null;
        applyGateState(false, '');
        if (reasonMsg) {
            showGateBanner(reasonMsg, 'info');
            switchGateView('login');
        }
        notifyListeners();
    }

    // Pre-desbloqueo instantáneo solo si existe un JWT bien formado y NO estamos en recuperación
    const initialCachedUser = getCachedSessionUser();
    if (initialCachedUser) {
        document.documentElement.classList.add('cctv-auth-unlocked');
    }

    // =========================================================================
    // VIGILANCIA DE INACTIVIDAD Y VENCIMIENTO DE TURNO
    // =========================================================================
    ['pointerdown', 'keydown', 'touchstart'].forEach(evtName => {
        window.addEventListener(evtName, () => {
            if (currentSession?.user && !recoveryModeActive) {
                touchOperatorActivity(false);
            }
        }, { passive: true });
    });

    setInterval(() => {
        if (!currentSession?.user || recoveryModeActive) return;
        if (!isGateTrustedInBrowser()) {
            logoutGlobal('Tu sesión se bloqueó automáticamente por inactividad o fin de turno.');
        }
    }, 30000);

    // =========================================================================
    // UTILIDADES Y MOTOR DE BITÁCORA
    // =========================================================================
    function genClientUid() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') {
            return window.crypto.randomUUID();
        }
        return 'cctv-' + Date.now() + '-' + Math.random().toString(16).slice(2, 10);
    }

    function todayISO() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function nowHHMM() {
        const d = new Date();
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }

    function getSharePreference() {
        try {
            const v = localStorage.getItem(SHARE_PREF_KEY);
            return v === null ? true : v === '1';
        } catch (e) {
            return true;
        }
    }

    function setSharePreference(shared) {
        try {
            rawSetItem.call(localStorage, SHARE_PREF_KEY, shared ? '1' : '0');
        } catch (e) { }
    }

    function getLocalEntries() {
        try {
            const raw = localStorage.getItem(LOCAL_BITACORA_KEY);
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch (e) {
            return [];
        }
    }

    function saveLocalEntries(list) {
        const trimmed = list.slice(0, MAX_LOCAL_ITEMS);
        try {
            rawSetItem.call(localStorage, LOCAL_BITACORA_KEY, JSON.stringify(trimmed));
        } catch (e) { }
        updateHeaderBadges();
        notifyListeners();
    }

    function getPendingCount() {
        return getLocalEntries().filter(it => !it.synced).length;
    }

    function updateHeaderBadges() {
        const allLocal = getLocalEntries();
        const countStr = String(allLocal.length);
        document.querySelectorAll('[data-cctv-bitacora-count]').forEach(el => {
            el.textContent = countStr;
            el.classList.toggle('hidden', allLocal.length === 0);
        });
    }

    function notifyListeners() {
        const state = {
            localEntries: getLocalEntries(),
            pendingCount: getPendingCount(),
            session: currentSession,
            ready: Boolean(supabaseClient)
        };
        listeners.forEach(fn => {
            try { fn(state); } catch (e) { }
        });
    }

    function extractTextFromModuleEntry(entry) {
        if (!entry || typeof entry !== 'object') return '';
        const direct = entry.texto ||
            entry.acta_texto ||
            entry.texto_reporte ||
            entry.fullText ||
            entry.text ||
            entry.contenido ||
            entry.resumenTexto ||
            entry.reporte ||
            '';
        if (String(direct).trim()) return String(direct).trim();
        if (Array.isArray(entry.logs)) {
            return entry.logs
                .map(l => (l && typeof l === 'object') ? (l.text || l.texto || '') : String(l || ''))
                .map(s => String(s).trim())
                .filter(Boolean)
                .join('\n\n');
        }
        return '';
    }

    function inferSalaFromText(text, fallback) {
        if (fallback) return fallback;
        const t = String(text || '');
        if (/luxor/i.test(t)) return 'Sala Luxor';
        if (/boulevard|bulevard/i.test(t)) return 'Casino Boulevard';
        if (/salvador\s+mazza/i.test(t)) return 'Slots Salvador Mazza';
        if (/lajitas/i.test(t)) return 'Slots Lajitas';
        if (/mosconi/i.test(t)) return 'Slots Mosconi';
        if (/refinor/i.test(t)) return 'Slots Refinor';
        if (/tesoro|tesorer[ií]a/i.test(t)) return 'Tesorería';
        return 'General';
    }

    function extractHoraFromEntry(entry, text) {
        const direct = entry.horaAviso || entry.hora || entry.horaInicio || entry.horaReg || entry.time1 || entry.hora1 || '';
        if (direct && /^\d{1,2}:\d{2}/.test(String(direct))) return String(direct).slice(0, 5);
        const m = String(text || '').match(/A las\s+(\d{1,2}:\d{2})\s*Hs/i);
        return m ? m[1] : nowHHMM();
    }

    function buildReferenciaFromEntry(entry, meta) {
        const parts = [];
        if (entry.maquina) parts.push(`Máq. ${entry.maquina}`);
        if (entry.monto || entry.importe || entry.total || entry.divisas) {
            const rawVal = entry.monto || entry.importe || entry.divisas || entry.total;
            const valStr = typeof rawVal === 'number'
                ? `$${rawVal.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                : String(rawVal);
            parts.push(valStr.startsWith('$') || /USD|EUR/i.test(valStr) ? valStr : `$${valStr}`);
        }
        if (entry.cliente && entry.cliente !== 'Sin especificar' && entry.cliente !== 'Sin nombre') {
            parts.push(String(entry.cliente));
            if (entry.acceso) parts.push(String(entry.acceso));
        } else if (entry.policia) {
            parts.push(String(entry.policia));
        } else if (entry.worker1 || entry.company1) {
            parts.push([entry.company1, entry.worker1].filter(Boolean).join(' · '));
        } else if (entry.informante1 || entry.argos) {
            parts.push([entry.informante1, entry.argos ? `Argos: ${entry.argos}` : ''].filter(Boolean).join(' · '));
        } else if (entry.operador1 || entry.personalArgos) {
            parts.push([entry.operador1, entry.personalArgos ? `Argos: ${entry.personalArgos}` : ''].filter(Boolean).join(' · '));
        } else if (entry.empleado) {
            parts.push(String(entry.empleado));
        } else if (entry.nombre) {
            parts.push([entry.cargo, entry.nombre].filter(Boolean).join(' '));
            if (entry.cantidad) parts.push(`${entry.cantidad} tkt.`);
        } else if (entry.equipo && entry.sala) {
            parts.push(`${entry.sala} (${entry.cantidad || 0} ev.) · ${entry.equipo}`);
        } else if (entry.responsable) {
            parts.push(String(entry.responsable));
        } else if (entry.summary || entry.resumen) {
            return String(entry.summary || entry.resumen).slice(0, 90);
        } else if (entry.sala && entry.cantidad) {
            parts.push(`${entry.sala} (${entry.cantidad} ev.)`);
        }
        if (parts.length > 0) return parts.join(' · ').slice(0, 110);
        return meta.modulo;
    }

    function showCapturePillCustom(messageText, showBitacoraLink) {
        if (!document.body) return;
        let pill = document.getElementById('cctvBitacoraAutoPill');
        if (!pill) {
            pill = document.createElement('div');
            pill.id = 'cctvBitacoraAutoPill';
            pill.className = 'no-print fixed bottom-4 left-4 z-50 transition-all duration-300 opacity-0 translate-y-4 pointer-events-auto';
            document.body.appendChild(pill);
        }

        const linkHtml = showBitacoraLink
            ? '<a href="bitacora.html" class="underline text-indigo-300 hover:text-white font-semibold">Ver Bitácora</a>'
            : '';

        pill.innerHTML =
            '<div class="bg-slate-900 text-white border border-slate-700 px-3.5 py-2 rounded-xl shadow-2xl flex items-center gap-2.5 text-xs">' +
            '<span class="font-semibold text-emerald-400">' + escapeHtml(messageText) + '</span>' +
            linkHtml +
            '</div>';

        requestAnimationFrame(() => {
            pill.classList.remove('opacity-0', 'translate-y-4');
            pill.classList.add('opacity-100', 'translate-y-0');
        });

        clearTimeout(pill._hideTimer);
        pill._hideTimer = setTimeout(() => {
            pill.classList.remove('opacity-100', 'translate-y-0');
            pill.classList.add('opacity-0', 'translate-y-4');
        }, 3200);
    }

    function showCapturePill(cloudSaved) {
        const page = (window.location.pathname.split('/').pop() || '').toLowerCase();
        if (page === 'bitacora.html') return;
        const badgeTxt = cloudSaved ? '☁️ Guardado en Bitácora Nube' : '💾 Guardado en Bitácora de Turno';
        showCapturePillCustom(badgeTxt, true);
    }

    function loadScriptOnce(src) {
        return new Promise((resolve, reject) => {
            const existing = Array.from(document.scripts).find(s => (s.getAttribute('src') || '').indexOf(src) !== -1);
            if (existing) {
                if (src.indexOf('supabase-config.js') !== -1 && window.SUPABASE_CONFIG) return resolve();
                if (src.indexOf('supabase-js') !== -1 && window.supabase) return resolve();
                existing.addEventListener('load', () => resolve());
                existing.addEventListener('error', () => reject(new Error('No se pudo cargar ' + src)));
                setTimeout(resolve, 600);
                return;
            }
            const s = document.createElement('script');
            s.src = src;
            s.async = true;
            s.onload = () => resolve();
            s.onerror = () => reject(new Error('No se pudo cargar ' + src));
            document.head.appendChild(s);
        });
    }

    // Seguridad: js/supabase-config.js siempre tiene prioridad absoluta sobre localStorage
    // para impedir que terceros redirijan el login a un servidor Supabase ajeno
    function isValidSupabaseHttpsUrl(u) {
        return /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(String(u || '').trim());
    }

    function getSupabaseCreds() {
        if (window.SUPABASE_CONFIG && isValidSupabaseHttpsUrl(window.SUPABASE_CONFIG.url) && window.SUPABASE_CONFIG.anonKey) {
            const officialUrl = window.SUPABASE_CONFIG.url.trim().replace(/\/+$/, '');
            const officialKey = window.SUPABASE_CONFIG.anonKey.trim();
            try {
                const raw = localStorage.getItem(STORAGE_SUPA_CREDS_KEY);
                if (raw) {
                    const p = JSON.parse(raw);
                    if (!p || String(p.url || '').trim().replace(/\/+$/, '') !== officialUrl) {
                        localStorage.removeItem(STORAGE_SUPA_CREDS_KEY);
                    }
                }
            } catch (e) { }
            return { url: officialUrl, anonKey: officialKey };
        }
        try {
            const raw = localStorage.getItem(STORAGE_SUPA_CREDS_KEY);
            if (raw) {
                const p = JSON.parse(raw);
                if (p && isValidSupabaseHttpsUrl(p.url) && p.anonKey) {
                    return { url: p.url.trim().replace(/\/+$/, ''), anonKey: String(p.anonKey).trim() };
                }
            }
        } catch (e) { }
        return { url: '', anonKey: '' };
    }

    async function verifyActiveUserOnServer(client) {
        if (!client || !navigator.onLine || recoveryModeActive) return;
        try {
            const { data, error } = await client.auth.getUser();
            if (error || !data?.user) {
                const status = error && Number(error.status || 0);
                if (status === 401 || status === 403 || /invalid|expired|not_found|jwt/i.test(String(error?.message || ''))) {
                    await logoutGlobal('Tu sesión venció o fue revocada. Ingresa nuevamente.');
                }
            }
        } catch (e) {
            // Fallo transitorio de red: mantener sesión local vigente hasta reconectar
        }
    }

    async function ensureSupabaseReady() {
        if (supabaseClient) return supabaseClient;
        if (window.__cctvSupabaseClientSingleton) {
            supabaseClient = window.__cctvSupabaseClientSingleton;
            return supabaseClient;
        }
        if (initPromise) return initPromise;

        initPromise = (async function () {
            try {
                if (!window.SUPABASE_CONFIG) {
                    await loadScriptOnce('js/supabase-config.js').catch(() => { });
                }
                const creds = getSupabaseCreds();
                if (!creds.url || !creds.anonKey) {
                    applyGateState(false, '');
                    return null;
                }

                if (!window.supabase || typeof window.supabase.createClient !== 'function') {
                    await loadScriptOnce('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2');
                }
                if (!window.supabase || typeof window.supabase.createClient !== 'function') {
                    applyGateState(false, '');
                    return null;
                }

                supabaseClient = window.__cctvSupabaseClientSingleton || window.supabase.createClient(creds.url, creds.anonKey);
                window.__cctvSupabaseClientSingleton = supabaseClient;

                // Registrar listener antes de verificar OTP/sesión para capturar PASSWORD_RECOVERY
                supabaseClient.auth.onAuthStateChange((eventName, session) => {
                    currentSession = session || null;

                    if (eventName === 'PASSWORD_RECOVERY') {
                        recoveryModeActive = true;
                        scrubSensitiveUrlParams();
                        applyGateState(false, '');
                        switchGateView('reset');
                        notifyListeners();
                        return;
                    }

                    if (recoveryModeActive) {
                        applyGateState(false, '');
                        switchGateView('reset');
                        notifyListeners();
                        return;
                    }

                    if (currentSession?.user && isGateTrustedInBrowser()) {
                        applyGateState(true, currentSession.user.email || '');
                        fetchPrivateCatalogsFromCloud(supabaseClient);
                        syncPendingToCloud();
                    } else {
                        clearPrivateCatalogsCache();
                        applyGateState(false, '');
                    }
                    notifyListeners();
                });

                // Si llegó un token_hash de recuperación PKCE por query string, canjearlo ahora
                if (initialTokenHash && initialQueryType === 'recovery') {
                    recoveryModeActive = true;
                    const { data: otpData, error: otpErr } = await supabaseClient.auth.verifyOtp({
                        type: 'recovery',
                        token_hash: initialTokenHash
                    });
                    scrubSensitiveUrlParams();
                    if (otpErr) {
                        recoveryModeActive = false;
                        applyGateState(false, '');
                        showGateBanner(translateAuthError(otpErr.message), 'error');
                        switchGateView('forgot');
                        return supabaseClient;
                    }
                    currentSession = otpData?.session || currentSession;
                    applyGateState(false, '');
                    switchGateView('reset');
                    return supabaseClient;
                }

                const { data } = await supabaseClient.auth.getSession();
                currentSession = data?.session || null;

                if (initialAuthErrorDesc) {
                    scrubSensitiveUrlParams();
                }

                if (recoveryModeActive) {
                    scrubSensitiveUrlParams();
                    if (currentSession?.user) {
                        applyGateState(false, '');
                        switchGateView('reset');
                    } else {
                        recoveryModeActive = false;
                        applyGateState(false, '');
                        showGateBanner('El enlace de recuperación expiró o ya fue utilizado. Solicita uno nuevo aquí.', 'error');
                        switchGateView('forgot');
                    }
                    return supabaseClient;
                }

                if (currentSession?.user && isGateTrustedInBrowser()) {
                    applyGateState(true, currentSession.user.email || '');
                    fetchPrivateCatalogsFromCloud(supabaseClient);
                    verifyActiveUserOnServer(supabaseClient);
                } else {
                    clearPrivateCatalogsCache();
                    applyGateState(false, '');
                }

                notifyListeners();
                if (currentSession?.user && !recoveryModeActive) {
                    syncPendingToCloud();
                }
                return supabaseClient;
            } catch (e) {
                const cached = getCachedSessionUser();
                if (cached && !recoveryModeActive) {
                    applyGateState(true, cached.email || '');
                } else {
                    applyGateState(false, '');
                }
                return null;
            } finally {
                initPromise = null;
            }
        })();

        return initPromise;
    }

    async function pushSingleItemToCloud(item) {
        const client = await ensureSupabaseReady();
        if (!client || !currentSession?.user || recoveryModeActive) return false;

        const payload = {
            created_by: currentSession.user.id,
            operator_email: currentSession.user.email || '',
            client_uid: String(item.client_uid || '').slice(0, 128),
            fecha_reporte: item.fecha_reporte || todayISO(),
            hora_evento: String(item.hora_evento || '').slice(0, 30),
            categoria: String(item.categoria || 'General').slice(0, 100),
            modulo: String(item.modulo || '').slice(0, 150),
            origen_archivo: String(item.origen_archivo || '').slice(0, 150),
            sala: String(item.sala || 'General').slice(0, 150),
            referencia: String(item.referencia || '').slice(0, 500),
            acta_texto: String(item.acta_texto || '').slice(0, 50000),
            notas: String(item.notas || '').slice(0, 4000),
            es_compartido: item.es_compartido !== false,
            datos_extra: item.datos_extra || {}
        };

        try {
            const { data, error } = await client
                .from(SUPABASE_TABLE)
                .upsert(payload, { onConflict: 'created_by,client_uid' })
                .select('id')
                .single();

            if (error || !data) return false;

            const list = getLocalEntries();
            const idx = list.findIndex(x => x.client_uid === item.client_uid);
            if (idx !== -1) {
                list[idx].synced = true;
                list[idx].cloud_id = data.id;
                list[idx].operator_email = currentSession.user.email || '';
                saveLocalEntries(list);
            }
            return true;
        } catch (e) {
            return false;
        }
    }

    async function syncPendingToCloud() {
        if (isSyncingQueue || !navigator.onLine || recoveryModeActive) return { uploaded: 0 };
        const client = await ensureSupabaseReady();
        if (!client || !currentSession?.user) return { uploaded: 0 };

        const list = getLocalEntries();
        const pending = list.filter(x => !x.synced && x.acta_texto);
        if (pending.length === 0) return { uploaded: 0 };

        isSyncingQueue = true;
        let uploaded = 0;
        try {
            const payloads = pending.map(item => ({
                created_by: currentSession.user.id,
                operator_email: currentSession.user.email || '',
                client_uid: String(item.client_uid || '').slice(0, 128),
                fecha_reporte: item.fecha_reporte || todayISO(),
                hora_evento: String(item.hora_evento || '').slice(0, 30),
                categoria: String(item.categoria || 'General').slice(0, 100),
                modulo: String(item.modulo || '').slice(0, 150),
                origen_archivo: String(item.origen_archivo || '').slice(0, 150),
                sala: String(item.sala || 'General').slice(0, 150),
                referencia: String(item.referencia || '').slice(0, 500),
                acta_texto: String(item.acta_texto || '').slice(0, 50000),
                notas: String(item.notas || '').slice(0, 4000),
                es_compartido: item.es_compartido !== false,
                datos_extra: item.datos_extra || {}
            }));

            const { data, error } = await client
                .from(SUPABASE_TABLE)
                .upsert(payloads, { onConflict: 'created_by,client_uid' })
                .select('id,client_uid');

            if (!error && Array.isArray(data)) {
                const mapByUid = {};
                data.forEach(r => { mapByUid[r.client_uid] = r.id; });
                const updatedList = getLocalEntries().map(entry => {
                    if (mapByUid[entry.client_uid]) {
                        uploaded++;
                        return Object.assign({}, entry, {
                            synced: true,
                            cloud_id: mapByUid[entry.client_uid],
                            operator_email: currentSession.user.email || entry.operator_email || ''
                        });
                    }
                    return entry;
                });
                saveLocalEntries(updatedList);
            }
        } catch (e) {
            // Reintento automático cuando vuelva internet
        } finally {
            isSyncingQueue = false;
        }
        return { uploaded };
    }

    async function registrar(datos, silentPill) {
        if (!datos || typeof datos !== 'object') return null;
        const rawActa = datos.acta_texto || datos.texto_reporte || datos.texto || '';
        if (!String(rawActa).trim()) return null;

        const actaLimpia = String(rawActa).trim().slice(0, 50000);
        const list = getLocalEntries();

        if (list.length > 0 && list[0].acta_texto === actaLimpia && (Date.now() - (list[0].timestamp_ms || 0)) < 90000) {
            return list[0];
        }

        const record = {
            client_uid: datos.client_uid || genClientUid(),
            cloud_id: null,
            synced: false,
            timestamp_ms: Date.now(),
            created_at: new Date().toISOString(),
            fecha_reporte: datos.fecha_reporte || datos.fecha_evento || todayISO(),
            hora_evento: String(datos.hora_evento || extractHoraFromEntry({}, actaLimpia)).slice(0, 30),
            categoria: String(datos.categoria || 'General').slice(0, 100),
            modulo: String(datos.modulo || 'Reporte CCTV').slice(0, 150),
            origen_archivo: String(datos.origen_archivo || (window.location.pathname.split('/').pop() || '')).slice(0, 150),
            sala: String(inferSalaFromText(actaLimpia, datos.sala || '')).slice(0, 150),
            referencia: String(datos.referencia || datos.resumen || datos.modulo || 'Reporte CCTV').slice(0, 500),
            acta_texto: actaLimpia,
            notas: String(datos.notas || '').slice(0, 4000),
            es_compartido: datos.es_compartido !== undefined ? Boolean(datos.es_compartido) : getSharePreference(),
            operator_email: currentSession?.user?.email || '',
            datos_extra: datos.datos_extra || {}
        };

        list.unshift(record);
        saveLocalEntries(list);

        const cloudOk = await pushSingleItemToCloud(record);
        if (!silentPill) {
            showCapturePill(cloudOk);
        }
        return record;
    }

    Storage.prototype.setItem = function (key, value) {
        const watchMeta = (this === window.localStorage) ? HISTORY_WATCH_MAP[key] : null;
        let prevTexts = null;

        if (watchMeta) {
            try {
                const prevRaw = this.getItem(key);
                const prevArr = prevRaw ? JSON.parse(prevRaw) : [];
                if (Array.isArray(prevArr)) {
                    prevTexts = new Set(prevArr.map(extractTextFromModuleEntry).filter(Boolean));
                }
            } catch (e) {
                prevTexts = new Set();
            }
        }

        rawSetItem.apply(this, arguments);

        if (watchMeta) {
            try {
                const nextArr = JSON.parse(value);
                if (Array.isArray(nextArr) && nextArr.length > 0) {
                    const newest = nextArr[0];
                    const newestText = extractTextFromModuleEntry(newest);
                    if (newestText && (!prevTexts || !prevTexts.has(newestText))) {
                        const extraMeta = (newest.metaCloud && typeof newest.metaCloud === 'object' && !Array.isArray(newest.metaCloud))
                            ? newest.metaCloud
                            : {};
                        registrar({
                            categoria: watchMeta.categoria,
                            modulo: watchMeta.modulo,
                            origen_archivo: watchMeta.archivo,
                            sala: newest.sala || newest.salaObjetivo || newest.lugar || watchMeta.salaDefault || '',
                            hora_evento: extractHoraFromEntry(newest, newestText),
                            referencia: buildReferenciaFromEntry(newest, watchMeta),
                            acta_texto: newestText,
                            datos_extra: Object.assign({ sourceKey: key }, extraMeta)
                        });
                    }
                }
            } catch (e) { }
        }
    };

    window.addEventListener('online', () => {
        if (supabaseClient && currentSession?.user) {
            verifyActiveUserOnServer(supabaseClient);
        }
        syncPendingToCloud();
    });

    // Sincronizar cierre/inicio de sesión y cambios de padrón de personal entre pestañas abiertas
    window.addEventListener('storage', (e) => {
        if (e.key && /^sb-.*-auth-token$/.test(e.key)) {
            const cached = getCachedSessionUser();
            if (cached && !recoveryModeActive) {
                applyGateState(true, cached.email || '');
            } else {
                currentSession = null;
                applyGateState(false, '');
            }
        } else if (e.key === CUSTOM_PADRON_LOCAL_KEY) {
            if (!isCatalogAccessAuthorized()) return;
            try {
                const overlay = getCustomPadronOverlay();
                if (!privateCatalogsMemory) privateCatalogsMemory = { padron_personal: {} };
                privateCatalogsMemory.padron_personal = mergeCustomOverlayIntoPadron(privateCatalogsMemory.padron_personal || {}, overlay);
                try { sessionStorage.setItem(SESSION_CATALOGS_KEY, JSON.stringify(privateCatalogsMemory)); } catch (errS) { }
                notifyCatalogListeners();
            } catch (err) { }
        }
    });

    function buildUnifiedStaffDirectory(padronObj) {
        if (!padronObj || typeof padronObj !== 'object') return [];

        const ROLE_PREFIX_RE = /^(?:Supervisor(?:a)?\s+de\s+Control\s+Interno|Supervisor(?:a)?\s+de\s+Seguridad|Control\s+Interno|Jefe(?:a)?\s+de\s+Caja|Jefe(?:a)?\s+de\s+Tesoro|Jefe(?:a)?\s+de\s+Sala|Encargado(?:a)?\s+de\s+Turno|Enc\.?\s+de\s+Turno|Encargado(?:a)?|Enc\.?|Asistente\s+de\s+Sala|Asist\.?\s+de\s+Sala|As\.?\s+de\s+Sala|Asistente\s+de\s+Caja|Asist\.?\s+de\s+Caja|Asistente|Asist\.?|As\.?|Operador(?:a)?\s+de\s+Caja|Op\.?\s+de\s+Caja|Operador(?:a)?\s+de\s+CCTV|Operador(?:a)?|Op\.?|Cajero(?:a)?|Supervisor(?:a)?|Sup\.?|T[eé]cnico(?:a)?|T[eé]c\.?|Of\.?\s*Principal|Of\.?\s*Auxiliar|Of\.?\s*Subinspector|Subof\.?\s*Mayor|Subof\.?\s*Principal|Subof\.?|Sgto\.?\s*Ayte\.?|Sgto\.?\s*1ro\.?|Sgto\.?|Cabo\s*1ro\.?|Cabo|Agte\.?|Comisario|Subcomisario|Of\.?)\s+/i;

        const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
        const toTitle = (s) => {
            if (window.CCTVTexto && typeof window.CCTVTexto.formatearNombrePropio === 'function') {
                return window.CCTVTexto.formatearNombrePropio(s);
            }
            return String(s || '').trim().toLowerCase().replace(/(?:^|\s|-|\.)\S/g, c => c.toUpperCase());
        };

        const mapByNorm = new Map();

        function upsertPerson(rawName, rawCargo, rawLegajo, grupoKey) {
            let cleanName = String(rawName || '').replace(/\s+/g, ' ').trim();
            if (!cleanName) return;
            // Ignorar nombres genéricos de empresas o instituciones
            if (/empresa|tesorer[ií]a\s+central|caudales|transportadora|personal\s+de\s+argos/i.test(cleanName)) return;

            let extractedRole = String(rawCargo || '').trim();
            const prefMatch = cleanName.match(ROLE_PREFIX_RE);
            if (prefMatch) {
                if (!extractedRole) extractedRole = prefMatch[0].trim();
                cleanName = cleanName.slice(prefMatch[0].length).trim();
            }

            // Limpiar sufijos eventuales de legajo
            let legajo = String(rawLegajo || '').trim();
            const legMatch = cleanName.match(/^(.*?)\s+-\s+(\d{2,8})$/);
            if (legMatch) {
                cleanName = legMatch[1].trim();
                if (!legajo) legajo = legMatch[2];
            }

            const properName = toTitle(cleanName);
            const key = norm(properName);
            if (!key || key.length < 2) return;

            const existing = mapByNorm.get(key);
            if (existing) {
                if (!existing.legajo && legajo) existing.legajo = legajo;
                if ((!existing.cargo || existing.cargo.length < extractedRole.length) && extractedRole) {
                    existing.cargo = extractedRole;
                }
                if (grupoKey && !existing.grupos.includes(grupoKey)) {
                    existing.grupos.push(grupoKey);
                }
                return;
            }

            mapByNorm.set(key, {
                nombre: properName,
                legajo,
                cargo: extractedRole,
                grupos: grupoKey ? [grupoKey] : []
            });
        }

        // 1. Padrón completo con legajo y función (desemp_raw)
        if (Array.isArray(padronObj.desemp_raw)) {
            padronObj.desemp_raw.forEach(line => {
                const [izq, der] = String(line || '').split(' / ');
                const idxG = izq.lastIndexOf(' - ');
                const nom = idxG !== -1 ? izq.slice(0, idxG) : izq;
                const leg = idxG !== -1 ? izq.slice(idxG + 3) : '';
                const car = String(der || '').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').trim();
                upsertPerson(nom, car, leg, 'desemp_raw');
            });
        }

        // 2. Todos los grupos específicos por módulo (excluyendo ingreso_empresas que son razones sociales)
        const PERSON_GROUPS = [
            'jackpot_m1_sala', 'jackpot_m1_caja', 'jackpot_m2_sala', 'jackpot_m2_caja',
            'palcap_caja', 'tesoro_staff', 'tesoro_responsables', 'ddjj_personal',
            'informantes_bule', 'corte_luz', 'tecnicos_cerado', 'ingreso_supervisores',
            'ingreso_workers', 'inpol_informantes', 'inpol_oficiales', 'audit_maq'
        ];

        PERSON_GROUPS.forEach(gk => {
            const arr = padronObj[gk];
            if (!Array.isArray(arr)) return;
            arr.forEach(item => {
                if (!item) return;
                if (typeof item === 'string') {
                    upsertPerson(item, '', '', gk);
                } else if (typeof item === 'object') {
                    const n = item.nombre || item.texto || item.name || '';
                    const c = item.cargo || item.rol || item.detalle || '';
                    upsertPerson(n, c, item.legajo || '', gk);
                }
            });
        });

        // 3. Enriquecer metadatos estandarizados de cargo y rol corto para cada módulo
        return Array.from(mapByNorm.values()).map(p => {
            const cNorm = norm(p.cargo);
            let cargoSinSala = String(p.cargo || '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
            let rolAbrev = 'Op.';
            let cargoEstandar = cargoSinSala || 'Asistente de Sala';

            if (/jefa\s+de\s+caja/.test(cNorm)) { rolAbrev = 'Jefe de Caja'; cargoEstandar = 'Jefa de Caja'; }
            else if (/jefe\s+de\s+caja/.test(cNorm)) { rolAbrev = 'Jefe de Caja'; cargoEstandar = 'Jefe de Caja'; }
            else if (/cajera/.test(cNorm)) { rolAbrev = 'Cajera'; cargoEstandar = 'Cajera'; }
            else if (/cajero/.test(cNorm)) { rolAbrev = 'Cajero'; cargoEstandar = 'Cajero'; }
            else if (/caja/.test(cNorm)) { rolAbrev = 'Op.'; cargoEstandar = cargoSinSala || 'Operador de Caja'; }
            else if (/control\s+interno|seguridad|superv|sup\b/.test(cNorm)) { rolAbrev = 'Sup.'; cargoEstandar = cargoSinSala || 'Supervisor'; }
            else if (/jefe\s+de\s+sala/.test(cNorm)) { rolAbrev = 'Jefe de Sala'; cargoEstandar = 'Jefe de Sala'; }
            else if (/encargada/.test(cNorm)) { rolAbrev = 'Enc.'; cargoEstandar = 'Encargada'; }
            else if (/encargado|enc\b/.test(cNorm)) { rolAbrev = 'Enc.'; cargoEstandar = 'Encargado'; }
            else if (/tecnic|tec\b|slot/.test(cNorm) && p.grupos.includes('tecnicos_cerado')) { rolAbrev = 'Téc.'; cargoEstandar = cargoSinSala || 'Técnico'; }
            else if (/sgto|cabo|oficial|subof|agte|comisario/.test(cNorm) || p.grupos.includes('inpol_oficiales')) { rolAbrev = 'Of.'; cargoEstandar = cargoSinSala || 'Efectivo Policial'; }
            else if (/asist|^as\b/.test(cNorm)) { rolAbrev = 'As.'; cargoEstandar = 'Asistente de Sala'; }
            else if (/operador|cctv|^op\b/.test(cNorm)) { rolAbrev = 'Op.'; cargoEstandar = cargoSinSala || 'Operador'; }

            const salaMatch = String(p.cargo || '').match(/\(([^)]+)\)/);
            const salaExtraida = salaMatch ? salaMatch[1].trim() : '';
            const normNombre = norm(p.nombre);
            const palabras = normNombre.split(/[\s-]+/).filter(Boolean);
            return {
                nombre: p.nombre,
                legajo: p.legajo,
                cargo: p.cargo || cargoEstandar,
                cargoLimpio: cargoEstandar,
                sala: salaExtraida,
                rolAbrev,
                conPrefijo: `${rolAbrev} ${p.nombre}`,
                grupos: p.grupos,
                esCaja: /caja|cajer|tesor/.test(cNorm) || p.grupos.some(g => /caja|tesoro/.test(g)),
                esTecnico: /tecnic|mantenim/.test(cNorm) || p.grupos.includes('tecnicos_cerado'),
                esPolicia: /sgto|cabo|oficial|subof|agte|comisario|policial/.test(cNorm) || p.grupos.includes('inpol_oficiales'),
                normNombre,
                normLegajo: norm(p.legajo),
                normCargo: cNorm,
                palabras
            };
        }).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    }

    // =========================================================================
    // GESTIÓN UNIFICADA DE PADRÓN DE PERSONAL (ALTA INDIVIDUAL + CARGA MASIVA)
    // Sincroniza en tiempo real con Supabase (public.catalogos_cctv) y respaldo local
    // =========================================================================
    function normPadronStr(s) {
        return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
    }

    function formatProperPadronName(s) {
        const clean = String(s || '').replace(/\s+/g, ' ').trim();
        if (!clean) return '';
        if (window.CCTVTexto && typeof window.CCTVTexto.formatearNombrePropio === 'function') {
            return window.CCTVTexto.formatearNombrePropio(clean);
        }
        return clean.toLowerCase().replace(/(?:^|\s|-|\.)\S/g, c => c.toUpperCase());
    }

    function getRolePrefixRegex() {
        return /^(?:Supervisor(?:a)?\s+de\s+Control\s+Interno|Supervisor(?:a)?\s+de\s+Seguridad|Control\s+Interno|Jefe(?:a)?\s+de\s+Caja|Jefe(?:a)?\s+de\s+Tesoro|Jefe(?:a)?\s+de\s+Sala|Encargado(?:a)?\s+de\s+Turno|Enc\.?\s+de\s+Turno|Encargado(?:a)?|Enc\.?|Asistente\s+de\s+Sala|Asist\.?\s+de\s+Sala|As\.?\s+de\s+Sala|Asistente\s+de\s+Caja|Asist\.?\s+de\s+Caja|Asistente|Asist\.?|As\.?|Operador(?:a)?\s+de\s+Caja|Op\.?\s+de\s+Caja|Operador(?:a)?\s+de\s+CCTV|Operador(?:a)?|Op\.?|Cajero(?:a)?|Supervisor(?:a)?|Sup\.?|T[eé]cnico(?:a)?\s+de\s+Slots|T[eé]cnico(?:a)?|T[eé]c\.?|Of\.?\s*Principal|Of\.?\s*Auxiliar|Of\.?\s*Subinspector|Subof\.?\s*Mayor|Subof\.?\s*Principal|Subof\.?|Sgto\.?\s*Ayte\.?|Sgto\.?\s*1ro\.?|Sgto\.?|Sargento|Cabo\s*1ro\.?|Cabo|Agte\.?|Agente|Comisario|Subcomisario|Of\.?)\s+/i;
    }

    function extractCleanPersonKey(rawVal) {
        const rawStr = (rawVal && typeof rawVal === 'object')
            ? (rawVal.nombre || rawVal.texto || rawVal.name || '')
            : rawVal;
        let s = String(rawStr || '').split(' / ')[0].trim();
        s = s.replace(getRolePrefixRegex(), '').trim();
        const mLeg = s.match(/^(.*?)\s+-\s+\d{2,8}$/);
        if (mLeg) s = mLeg[1].trim();
        return normPadronStr(s);
    }

    function getCustomPadronOverlay() {
        try {
            const raw = localStorage.getItem(CUSTOM_PADRON_LOCAL_KEY);
            if (!raw) return { added: [], removedNorms: [], pendingSync: false };
            const parsed = JSON.parse(raw);
            return {
                added: Array.isArray(parsed?.added) ? parsed.added : [],
                removedNorms: Array.isArray(parsed?.removedNorms) ? parsed.removedNorms : [],
                pendingSync: Boolean(parsed?.pendingSync)
            };
        } catch (e) {
            return { added: [], removedNorms: [], pendingSync: false };
        }
    }

    function saveCustomPadronOverlay(overlayObj) {
        try {
            rawSetItem.call(localStorage, CUSTOM_PADRON_LOCAL_KEY, JSON.stringify({
                added: Array.isArray(overlayObj?.added) ? overlayObj.added : [],
                removedNorms: Array.isArray(overlayObj?.removedNorms) ? overlayObj.removedNorms : [],
                pendingSync: Boolean(overlayObj?.pendingSync)
            }));
        } catch (e) { }
    }

    function removePersonFromPadronObj(padron, normTarget, esEmpresa) {
        if (!padron || !normTarget) return false;
        let removedAny = false;

        if (esEmpresa) {
            if (Array.isArray(padron.ingreso_empresas)) {
                const before = padron.ingreso_empresas.length;
                padron.ingreso_empresas = padron.ingreso_empresas.filter(c => normPadronStr(c) !== normTarget);
                if (padron.ingreso_empresas.length !== before) removedAny = true;
            }
            return removedAny;
        }

        if (Array.isArray(padron.desemp_raw)) {
            const before = padron.desemp_raw.length;
            padron.desemp_raw = padron.desemp_raw.filter(line => extractCleanPersonKey(line) !== normTarget);
            if (padron.desemp_raw.length !== before) removedAny = true;
        }

        const groups = [
            'jackpot_m1_sala', 'jackpot_m1_caja', 'jackpot_m2_sala', 'jackpot_m2_caja',
            'palcap_caja', 'tesoro_staff', 'tesoro_responsables', 'ddjj_personal',
            'informantes_bule', 'corte_luz', 'tecnicos_cerado', 'ingreso_supervisores',
            'ingreso_workers', 'inpol_informantes', 'inpol_oficiales', 'audit_maq'
        ];
        groups.forEach(gk => {
            if (!Array.isArray(padron[gk])) return;
            const before = padron[gk].length;
            padron[gk] = padron[gk].filter(item => {
                if (!item) return false;
                if (typeof item === 'string') return extractCleanPersonKey(item) !== normTarget;
                if (typeof item === 'object') {
                    const n = item.nombre || item.texto || item.name || '';
                    return extractCleanPersonKey(n) !== normTarget;
                }
                return true;
            });
            if (padron[gk].length !== before) removedAny = true;
        });
        return removedAny;
    }

    function sanitizeCatalogText(val, maxLen) {
        return String(val == null ? '' : val)
            .replace(/[\u0000-\u001F\u007F<>]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, maxLen || 120);
    }

    function applySingleEntryToPadronObj(padron, rawEntry, knownNormSetOpt) {
        if (!padron || typeof padron !== 'object' || !rawEntry) return { status: 'skipped', item: null };

        let rawName = sanitizeCatalogText(rawEntry.nombre, 120);
        let rawCargo = sanitizeCatalogText(rawEntry.cargo, 80);
        let rawLegajo = sanitizeCatalogText(rawEntry.legajo, 20).replace(/[^\dA-Za-z-]/g, '');
        let rawSala = sanitizeCatalogText(rawEntry.sala, 80).replace(/[()]/g, '').trim();
        const isCompany = Boolean(rawEntry.esEmpresa) || /^empresa\s*\/\s*proveedor$/i.test(rawCargo);

        if (!rawName || rawName.length < 2) return { status: 'skipped', item: null };

        // Caso Empresa / Proveedor externo
        if (isCompany) {
            const compName = formatProperPadronName(rawName);
            const compNorm = normPadronStr(compName);
            if (!Array.isArray(padron.ingreso_empresas)) padron.ingreso_empresas = [];
            const existsComp = padron.ingreso_empresas.some(c => normPadronStr(c) === compNorm);
            if (existsComp) return { status: 'skipped', item: { nombre: compName, cargo: 'Empresa / Proveedor', legajo: '', sala: rawSala, esEmpresa: true } };
            padron.ingreso_empresas.push(compName);
            return { status: 'added', item: { nombre: compName, cargo: 'Empresa / Proveedor', legajo: '', sala: rawSala, esEmpresa: true } };
        }

        // Extraer prefijo de cargo/jerarquía si vino pegado al nombre
        const prefMatch = rawName.match(getRolePrefixRegex());
        if (prefMatch) {
            const detectedPref = prefMatch[0].trim();
            rawName = rawName.slice(prefMatch[0].length).trim();
            if (!rawCargo || /^asistente\s+de\s+sala$/i.test(rawCargo) || /^efectivo\s+policial$/i.test(rawCargo)) {
                rawCargo = detectedPref;
            }
        }

        // Extraer legajo si vino al final del nombre ("Apellido Nombre - 1234")
        const legInName = rawName.match(/^(.*?)\s+-\s+(\d{2,8})$/);
        if (legInName) {
            rawName = legInName[1].trim();
            if (!rawLegajo) rawLegajo = legInName[2];
        }

        // Extraer sala si vino entre paréntesis en el cargo ("Cajero (Sala Luxor)")
        const salaInCargo = rawCargo.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
        if (salaInCargo) {
            rawCargo = salaInCargo[1].trim();
            if (!rawSala) rawSala = salaInCargo[2].trim();
        }

        const properName = formatProperPadronName(rawName);
        const normName = normPadronStr(properName);
        if (!normName || normName.length < 2) return { status: 'skipped', item: null };

        const cargoFinal = rawCargo || 'Asistente de Sala';
        const cNorm = normPadronStr(cargoFinal);
        const isPolice = /efectivo\s+policial|polic[ií]a|^(?:sgto|sargento|cabo|subof|oficial|of\.?|agte|agente|comisario|subcomisario)\b/i.test(cNorm);

        const cleanEntry = {
            nombre: properName,
            cargo: cargoFinal,
            legajo: rawLegajo,
            sala: rawSala,
            esEmpresa: false,
            esPolicia: isPolice
        };

        // Caso Efectivo Policial -> inpol_oficiales
        if (isPolice) {
            if (!Array.isArray(padron.inpol_oficiales)) padron.inpol_oficiales = [];
            let rankPrefix = cargoFinal;
            if (/efectivo\s+policial|polic[ií]a/i.test(rankPrefix)) rankPrefix = 'Of.';
            const fullPoliceLabel = `${rankPrefix} ${properName}`.replace(/\s+/g, ' ').trim();
            const existingIdx = padron.inpol_oficiales.findIndex(x => extractCleanPersonKey(x) === normName);
            if (existingIdx !== -1) {
                if (rawEntry.overwrite && padron.inpol_oficiales[existingIdx] !== fullPoliceLabel) {
                    padron.inpol_oficiales[existingIdx] = fullPoliceLabel;
                    return { status: 'updated', item: cleanEntry };
                }
                return { status: 'skipped', item: cleanEntry };
            }
            padron.inpol_oficiales.push(fullPoliceLabel);
            return { status: 'added', item: cleanEntry };
        }

        // Caso Personal General (Sala, Control Interno, Encargados, Caja, Tesorería, CCTV, Técnicos, Externos) -> desemp_raw
        if (!Array.isArray(padron.desemp_raw)) padron.desemp_raw = [];
        const izq = rawLegajo ? `${properName} - ${rawLegajo}` : properName;
        const der = rawSala ? `${cargoFinal} (${rawSala})` : cargoFinal;
        const formattedLine = `${izq} / ${der}`;

        const existingDesempIdx = padron.desemp_raw.findIndex(line => extractCleanPersonKey(line) === normName);
        let resultStatus = 'added';

        if (existingDesempIdx !== -1) {
            const oldLine = String(padron.desemp_raw[existingDesempIdx] || '');
            const hasMoreInfo = (rawLegajo && !/\s-\s\d+/.test(oldLine)) || Boolean(rawEntry.overwrite);
            if (hasMoreInfo && oldLine !== formattedLine) {
                padron.desemp_raw[existingDesempIdx] = formattedLine;
                resultStatus = 'updated';
            } else {
                // Verificar si ya existía también en el directorio global
                resultStatus = 'skipped';
            }
        } else {
            // Uso O(1) con Set precalculado en cargas masivas (evita O(N^2))
            const alreadyInOtherGroup = knownNormSetOpt
                ? knownNormSetOpt.has(normName)
                : buildUnifiedStaffDirectory(padron).some(p => p.normNombre === normName);
            padron.desemp_raw.push(formattedLine);
            if (knownNormSetOpt) knownNormSetOpt.add(normName);
            resultStatus = alreadyInOtherGroup ? (rawEntry.overwrite ? 'updated' : 'added') : 'added';
        }

        // Sincronizar también en grupos específicos si corresponde
        if (/tecnic|mantenim/i.test(cNorm)) {
            if (!Array.isArray(padron.tecnicos_cerado)) padron.tecnicos_cerado = [];
            if (!padron.tecnicos_cerado.some(t => extractCleanPersonKey(t) === normName)) {
                padron.tecnicos_cerado.push({
                    nombre: `Téc. ${properName}`,
                    detalle: der
                });
            }
        }
        if (/externo|proveedor/i.test(cNorm)) {
            if (!Array.isArray(padron.ingreso_workers)) padron.ingreso_workers = [];
            if (!padron.ingreso_workers.some(w => extractCleanPersonKey(w) === normName)) {
                padron.ingreso_workers.push(properName);
            }
        }

        return { status: resultStatus, item: cleanEntry };
    }

    function mergeCustomOverlayIntoPadron(basePadron, overlayParam) {
        const cloned = JSON.parse(JSON.stringify(basePadron && typeof basePadron === 'object' ? basePadron : {}));
        const overlay = overlayParam || getCustomPadronOverlay();

        if (Array.isArray(overlay.removedNorms)) {
            overlay.removedNorms.forEach(rem => {
                if (typeof rem === 'string') {
                    removePersonFromPadronObj(cloned, rem, false);
                    removePersonFromPadronObj(cloned, rem, true);
                } else if (rem && rem.norm) {
                    removePersonFromPadronObj(cloned, rem.norm, Boolean(rem.esEmpresa));
                }
            });
        }

        if (Array.isArray(overlay.added)) {
            overlay.added.forEach(entry => {
                applySingleEntryToPadronObj(cloned, Object.assign({}, entry, { overwrite: true }));
            });
        }
        return cloned;
    }

    async function pushPadronPersonalToCloud(padronDatos, clientParam) {
        const client = clientParam || await ensureSupabaseReady();
        if (!client || !currentSession?.user || !padronDatos) return false;
        try {
            const payloadDatos = Object.assign({}, padronDatos, {
                updated_at: new Date().toISOString()
            });
            const { error } = await client
                .from(SUPABASE_CATALOGS_TABLE)
                .upsert({
                    clave: 'padron_personal',
                    descripcion: 'Padrón unificado de personal operativo, sala, caja, seguridad, técnicos y adicionales',
                    datos: payloadDatos
                }, { onConflict: 'clave' });

            if (!error) {
                const ov = getCustomPadronOverlay();
                if (ov.pendingSync) {
                    ov.pendingSync = false;
                    saveCustomPadronOverlay(ov);
                }
                return true;
            }
        } catch (e) { }
        return false;
    }

    // Parser inteligente de líneas para Carga Masiva (Excel TSV, CSV, desemp_raw, WhatsApp, listas numeradas)
    const KNOWN_ROLE_KEYWORDS_RE = /\b(?:control\s+interno|supervisor(?:a)?|encargado(?:a)?|enc\.|asistente|asist\.|cajero(?:a)?|jefe(?:a)?|operador(?:a)?|cctv|t[eé]cnico(?:a)?|tesorer[ií]a|tesoro|recepci[oó]n|seguridad|argos|sgto\.?|sargento|cabo|oficial|subof\.?|agente|agte\.?|comisario|polic[ií]a|externo|mantenimiento|limpieza|gastronom[ií]a|mozo|barman)\b/i;
    const KNOWN_SALA_KEYWORDS_RE = /\b(?:casino\s+boulevard|bulevard|boulevard|sala\s+luxor|luxor|salvador\s+mazza|lajitas|mosconi|refinor|sala\s+vip|tesorer[ií]a)\b/i;
    const HEADER_LINE_SKIP_RE = /^(?:nombre(?:s)?|apellido(?:\s+y\s+nombre)?|legajo|cargo|funci[oó]n|sector|sala|personal|empleado)(?:\s*[\t;,|/ -]\s*(?:nombre(?:s)?|apellido(?:\s+y\s+nombre)?|legajo|cargo|funci[oó]n|sector|sala|personal|empleado))*$/i;

    function parseLineaPersonalMasivo(rawLine, defaults) {
        const defCargo = (defaults && defaults.cargo) ? String(defaults.cargo).trim() : 'Asistente de Sala';
        const defSala = (defaults && defaults.sala) ? String(defaults.sala).trim() : '';
        const forceCompany = Boolean(defaults && defaults.esEmpresa) || /^empresa\s*\/\s*proveedor$/i.test(defCargo);

        let line = String(rawLine || '').replace(/\r/g, '').trim();
        if (!line) return null;

        // Quitar viñetas o numeración inicial ("1. ", "2) ", "- ", "• ")
        line = line.replace(/^\s*(?:[-•*▪‣]+|\d{1,3}[.)\]:])\s+/, '').trim();
        if (!line || HEADER_LINE_SKIP_RE.test(normPadronStr(line))) return null;

        if (forceCompany) {
            return {
                nombre: formatProperPadronName(line),
                cargo: 'Empresa / Proveedor',
                legajo: '',
                sala: defSala,
                esEmpresa: true
            };
        }

        let nombre = '';
        let cargo = '';
        let legajo = '';
        let sala = '';

        // 1. Formato nativo desemp_raw: "APELLIDO NOMBRE - 1234 / Cargo (Sala)"
        if (line.includes(' / ')) {
            const [izq, der] = line.split(' / ');
            const idxG = izq.lastIndexOf(' - ');
            if (idxG !== -1 && /^\d{2,8}$/.test(izq.slice(idxG + 3).trim())) {
                nombre = izq.slice(0, idxG).trim();
                legajo = izq.slice(idxG + 3).trim();
            } else {
                nombre = izq.trim();
            }
            let restDer = String(der || '').trim();
            const mSala = restDer.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
            if (mSala) {
                cargo = mSala[1].trim();
                sala = mSala[2].trim();
            } else {
                cargo = restDer;
            }
        }
        // 2. Columnas pegadas desde Excel / Planilla (Tabulador) o separadores ; |
        else if (/[\t;|]/.test(line)) {
            const cols = line.split(/[\t;|]+/).map(c => c.trim()).filter(Boolean);
            cols.forEach(col => {
                if (!legajo && /^(?:leg(?:ajo)?\.?\s*)?(\d{2,8})$/i.test(col)) {
                    legajo = col.replace(/\D/g, '');
                } else if (!sala && KNOWN_SALA_KEYWORDS_RE.test(col) && !KNOWN_ROLE_KEYWORDS_RE.test(col)) {
                    sala = col;
                } else if (!cargo && KNOWN_ROLE_KEYWORDS_RE.test(col) && nombre) {
                    cargo = col;
                } else if (!nombre && !/^\d+$/.test(col)) {
                    // Si la primera columna es un cargo claro y hay más columnas, guardarla como cargo
                    if (!cargo && cols.length >= 2 && KNOWN_ROLE_KEYWORDS_RE.test(col) && col.split(/\s+/).length <= 4 && /^(?:control|supervisor|encargad|asistent|cajer|operador|jefe|tecnic|sgto|cabo|oficial)/i.test(normPadronStr(col))) {
                        cargo = col;
                    } else {
                        nombre = col;
                    }
                } else if (!cargo) {
                    cargo = col;
                } else if (!sala) {
                    sala = col;
                }
            });
        }
        // 3. Separado por guion con espacios "Apellido Nombre - Cargo" o "1234 - Apellido Nombre - Cargo"
        else if (/\s+[-–—]\s+/.test(line)) {
            const parts = line.split(/\s+[-–—]\s+/).map(p => p.trim()).filter(Boolean);
            parts.forEach(p => {
                if (!legajo && /^(?:leg(?:ajo)?\.?\s*)?\d{2,8}$/i.test(p)) {
                    legajo = p.replace(/\D/g, '');
                } else if (!sala && KNOWN_SALA_KEYWORDS_RE.test(p) && !KNOWN_ROLE_KEYWORDS_RE.test(p)) {
                    sala = p;
                } else if (!cargo && nombre && (KNOWN_ROLE_KEYWORDS_RE.test(p) || parts.length >= 2)) {
                    cargo = p;
                } else if (!nombre) {
                    nombre = p;
                }
            });
        }
        // 4. Coma: puede ser "Apellido, Nombre" o "Apellido Nombre, Cargo"
        else if (line.includes(',')) {
            const parts = line.split(',').map(p => p.trim()).filter(Boolean);
            if (parts.length === 2 && KNOWN_ROLE_KEYWORDS_RE.test(parts[1])) {
                nombre = parts[0];
                cargo = parts[1];
            } else if (parts.length >= 3) {
                // Ej: "Apellido, Nombre, Cargo" o "Apellido Nombre, Cargo, Legajo"
                if (KNOWN_ROLE_KEYWORDS_RE.test(parts[1])) {
                    nombre = parts[0];
                    cargo = parts[1];
                    if (/^\d{2,8}$/.test(parts[2])) legajo = parts[2];
                    else sala = parts[2];
                } else {
                    nombre = `${parts[0]} ${parts[1]}`;
                    if (/^\d{2,8}$/.test(parts[2])) legajo = parts[2];
                    else cargo = parts[2];
                }
            } else {
                // "Apellido, Nombre" -> "Apellido Nombre"
                nombre = parts.join(' ');
            }
        }
        // 5. Línea simple ("Castaño Pablo" o "Enc. Moisés Ariel" o "Castaño Pablo (Sala Luxor)")
        else {
            const mSalaEnd = line.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
            if (mSalaEnd) {
                nombre = mSalaEnd[1].trim();
                if (KNOWN_SALA_KEYWORDS_RE.test(mSalaEnd[2])) {
                    sala = mSalaEnd[2].trim();
                } else {
                    cargo = mSalaEnd[2].trim();
                }
            } else {
                nombre = line;
            }
        }

        // Extraer prefijo de cargo si quedó dentro de nombre
        const prefM = nombre.match(getRolePrefixRegex());
        if (prefM) {
            const prefRole = prefM[0].trim();
            const restName = nombre.slice(prefM[0].length).trim();
            if (restName.length >= 2) {
                nombre = restName;
                if (!cargo) cargo = prefRole;
            }
        }

        nombre = formatProperPadronName(nombre.replace(/,/g, ' '));
        if (!nombre || nombre.length < 2 || /^\d+$/.test(nombre)) return null;

        return {
            nombre,
            cargo: cargo || defCargo,
            legajo: legajo || '',
            sala: sala || defSala,
            esEmpresa: false
        };
    }

    function parseTextoPersonalMasivo(rawText, defaults) {
        const lines = String(rawText || '').split(/\n+/);
        const validos = [];
        const omitidos = [];
        const seenInBatch = new Set();

        lines.forEach((raw, idx) => {
            const trimmed = String(raw || '').trim();
            if (!trimmed) return;
            const parsed = parseLineaPersonalMasivo(trimmed, defaults);
            if (!parsed) {
                omitidos.push({ linea: idx + 1, texto: trimmed, motivo: 'Encabezado o formato inválido' });
                return;
            }
            const key = (parsed.esEmpresa ? 'emp:' : 'per:') + normPadronStr(parsed.nombre);
            if (seenInBatch.has(key)) {
                omitidos.push({ linea: idx + 1, texto: trimmed, motivo: 'Repetido en la misma lista' });
                return;
            }
            seenInBatch.add(key);
            validos.push(parsed);
        });

        return { validos, omitidos };
    }

    async function agregarPersonalMasivoCatalogo(entriesArray, options) {
        if (!isCatalogAccessAuthorized() || !Array.isArray(entriesArray) || entriesArray.length === 0) {
            return { ok: false, cloudSaved: false, addedCount: 0, updatedCount: 0, skippedCount: 0, items: [] };
        }

        const boundedEntries = entriesArray.slice(0, 1000);
        if (!privateCatalogsMemory) privateCatalogsMemory = { padron_personal: {} };
        const currentPadron = JSON.parse(JSON.stringify(privateCatalogsMemory.padron_personal || {}));
        const overlay = getCustomPadronOverlay();
        const overwrite = Boolean(options && options.overwrite);

        // Precalcular conjunto O(1) una sola vez para cargas masivas instantáneas
        const knownNormSet = new Set(buildUnifiedStaffDirectory(currentPadron).map(p => p.normNombre));

        let addedCount = 0;
        let updatedCount = 0;
        let skippedCount = 0;
        const processedItems = [];

        boundedEntries.forEach(rawEntry => {
            const entryWithFlag = Object.assign({}, rawEntry, { overwrite });
            const res = applySingleEntryToPadronObj(currentPadron, entryWithFlag, knownNormSet);
            if (res.item) {
                const normKey = normPadronStr(res.item.nombre);
                // Quitar de lista de eliminados si estaba
                overlay.removedNorms = (overlay.removedNorms || []).filter(r => {
                    const rn = typeof r === 'string' ? r : r?.norm;
                    return rn !== normKey;
                });

                if (res.status === 'added' || res.status === 'updated') {
                    if (res.status === 'added') addedCount++;
                    else updatedCount++;
                    processedItems.push(res.item);

                    const existingOvIdx = overlay.added.findIndex(a => normPadronStr(a.nombre) === normKey && Boolean(a.esEmpresa) === Boolean(res.item.esEmpresa));
                    const storedItem = Object.assign({}, res.item, { updatedAt: Date.now() });
                    if (existingOvIdx !== -1) overlay.added[existingOvIdx] = storedItem;
                    else overlay.added.push(storedItem);
                } else {
                    skippedCount++;
                    processedItems.push(res.item);
                }
            } else {
                skippedCount++;
            }
        });

        overlay.pendingSync = true;
        saveCustomPadronOverlay(overlay);

        privateCatalogsMemory = Object.assign({}, privateCatalogsMemory, { padron_personal: currentPadron });
        try { sessionStorage.setItem(SESSION_CATALOGS_KEY, JSON.stringify(privateCatalogsMemory)); } catch (e) { }
        notifyCatalogListeners();

        const cloudSaved = await pushPadronPersonalToCloud(currentPadron);
        return {
            ok: true,
            cloudSaved,
            addedCount,
            updatedCount,
            skippedCount,
            items: processedItems
        };
    }

    async function eliminarPersonalCatalogo(nombre, esEmpresa) {
        const normTarget = extractCleanPersonKey(nombre) || normPadronStr(nombre);
        if (!normTarget) return { ok: false, cloudSaved: false };

        if (!privateCatalogsMemory) privateCatalogsMemory = { padron_personal: {} };
        const currentPadron = JSON.parse(JSON.stringify(privateCatalogsMemory.padron_personal || {}));
        const removed = removePersonFromPadronObj(currentPadron, normTarget, Boolean(esEmpresa));

        const overlay = getCustomPadronOverlay();
        overlay.added = (overlay.added || []).filter(a => !(normPadronStr(a.nombre) === normTarget && Boolean(a.esEmpresa) === Boolean(esEmpresa)));
        if (!overlay.removedNorms.some(r => (typeof r === 'string' ? r : r?.norm) === normTarget)) {
            overlay.removedNorms.push({ norm: normTarget, esEmpresa: Boolean(esEmpresa) });
        }
        overlay.pendingSync = true;
        saveCustomPadronOverlay(overlay);

        privateCatalogsMemory = Object.assign({}, privateCatalogsMemory, { padron_personal: currentPadron });
        try { sessionStorage.setItem(SESSION_CATALOGS_KEY, JSON.stringify(privateCatalogsMemory)); } catch (e) { }
        notifyCatalogListeners();

        const cloudSaved = await pushPadronPersonalToCloud(currentPadron);
        return { ok: removed || true, cloudSaved };
    }

    window.CCTVCatalogos = {
        isLoaded: () => Boolean(privateCatalogsMemory && isCatalogAccessAuthorized()),
        getPersonal: (grupo) => {
            if (!isCatalogAccessAuthorized()) return [];
            const p = privateCatalogsMemory && privateCatalogsMemory.padron_personal;
            if (!p || !grupo) return [];
            return Array.isArray(p[grupo]) ? p[grupo].slice() : [];
        },
        getEmpresasExternas: () => {
            if (!isCatalogAccessAuthorized()) return [];
            if (memoEmpresasExternas) return memoEmpresasExternas.slice();
            const p = privateCatalogsMemory && privateCatalogsMemory.padron_personal;
            if (!p || !Array.isArray(p.ingreso_empresas)) return [];
            memoEmpresasExternas = p.ingreso_empresas.slice().sort((a, b) => String(a).localeCompare(String(b), 'es'));
            return memoEmpresasExternas.slice();
        },
        getDirectorioUnificadoPersonal: () => {
            if (!isCatalogAccessAuthorized()) return [];
            if (memoUnifiedStaffDir) return memoUnifiedStaffDir;
            const p = privateCatalogsMemory && privateCatalogsMemory.padron_personal;
            memoUnifiedStaffDir = buildUnifiedStaffDirectory(p);
            return memoUnifiedStaffDir;
        },
        parseLineaPersonalMasivo,
        parseTextoPersonalMasivo,
        agregarPersonal: async (personaObj, options) => {
            if (!personaObj || !isCatalogAccessAuthorized()) return { ok: false, cloudSaved: false, addedCount: 0 };
            return agregarPersonalMasivoCatalogo([personaObj], options || { overwrite: true });
        },
        agregarPersonalMasivo: agregarPersonalMasivoCatalogo,
        eliminarPersonal: async (nombre, esEmpresa) => {
            if (!isCatalogAccessAuthorized()) return { ok: false, cloudSaved: false };
            return eliminarPersonalCatalogo(nombre, esEmpresa);
        },
        savePadronPersonal: async (nuevoPadron) => {
            if (!nuevoPadron || typeof nuevoPadron !== 'object' || !isCatalogAccessAuthorized()) return false;
            privateCatalogsMemory = Object.assign({}, privateCatalogsMemory || {}, { padron_personal: nuevoPadron });
            try { sessionStorage.setItem(SESSION_CATALOGS_KEY, JSON.stringify(privateCatalogsMemory)); } catch (e) { }
            notifyCatalogListeners();
            return pushPadronPersonalToCloud(nuevoPadron);
        },
        getCamarasBoulevardPorDvr: () => {
            if (!isCatalogAccessAuthorized()) return {};
            const c = privateCatalogsMemory && privateCatalogsMemory.camaras_cctv;
            if (!c || !c.boulevard_por_dvr || typeof c.boulevard_por_dvr !== 'object') return {};
            return JSON.parse(JSON.stringify(c.boulevard_por_dvr));
        },
        getMapaCamarasBoulevard: () => {
            if (!isCatalogAccessAuthorized()) return {};
            if (memoFlatCamarasMap) return memoFlatCamarasMap;
            const c = privateCatalogsMemory && privateCatalogsMemory.camaras_cctv;
            if (!c || !c.boulevard_por_dvr) return {};
            memoFlatCamarasMap = buildFlatBoulevardCameraMap(c.boulevard_por_dvr);
            return memoFlatCamarasMap;
        },
        getMapaTextoCamarasBoulevard: () => {
            if (!isCatalogAccessAuthorized()) return {};
            if (memoTextoCamarasMap) return memoTextoCamarasMap;
            const flat = window.CCTVCatalogos.getMapaCamarasBoulevard();
            const out = {};
            Object.keys(flat).forEach(id => {
                out[id] = flat[id].labelWithDvr;
            });
            memoTextoCamarasMap = out;
            return out;
        },
        getSlotsOrdenSala: () => {
            if (!isCatalogAccessAuthorized()) return [];
            const s = privateCatalogsMemory && privateCatalogsMemory.padron_slots;
            if (!s || !Array.isArray(s.slots_orden_sala)) return [];
            return s.slots_orden_sala.map(x => String(x).trim()).filter(Boolean);
        },
        saveSlotsOrdenSala: async (listaSlots) => {
            const client = await ensureSupabaseReady();
            if (!client || !currentSession?.user || !Array.isArray(listaSlots)) return false;
            const clean = listaSlots.map(x => String(x || '').trim()).filter(Boolean);
            const datos = Object.assign({}, (privateCatalogsMemory && privateCatalogsMemory.padron_slots) || {}, {
                slots_orden_sala: clean,
                updated_at: new Date().toISOString()
            });
            try {
                const { error } = await client
                    .from(SUPABASE_CATALOGS_TABLE)
                    .upsert({
                        clave: 'padron_slots',
                        descripcion: 'Padrón y orden físico de máquinas tragamonedas para Conteo de Slots',
                        datos
                    }, { onConflict: 'clave' });
                if (!error) {
                    privateCatalogsMemory = Object.assign({}, privateCatalogsMemory || {}, { padron_slots: datos });
                    try { sessionStorage.setItem(SESSION_CATALOGS_KEY, JSON.stringify(privateCatalogsMemory)); } catch (e) { }
                    notifyCatalogListeners();
                    return true;
                }
            } catch (e) { }
            return false;
        },
        saveCamarasBoulevardPorDvr: async (nuevoPorDvr) => {
            const client = await ensureSupabaseReady();
            if (!client || !currentSession?.user || !nuevoPorDvr) return false;
            const datos = Object.assign({}, (privateCatalogsMemory && privateCatalogsMemory.camaras_cctv) || {}, {
                boulevard_por_dvr: nuevoPorDvr
            });
            try {
                const { error } = await client
                    .from(SUPABASE_CATALOGS_TABLE)
                    .upsert({
                        clave: 'camaras_cctv',
                        descripcion: 'Catálogo interno de cámaras y equipos DVR por sala',
                        datos
                    }, { onConflict: 'clave' });
                if (!error) {
                    privateCatalogsMemory = Object.assign({}, privateCatalogsMemory || {}, { camaras_cctv: datos });
                    try { sessionStorage.setItem(SESSION_CATALOGS_KEY, JSON.stringify(privateCatalogsMemory)); } catch (e) { }
                    notifyCatalogListeners();
                    return true;
                }
            } catch (e) { }
            return false;
        },
        refresh: () => fetchPrivateCatalogsFromCloud(supabaseClient),
        onReady: (fn) => {
            if (typeof fn !== 'function') return;
            catalogListeners.push(fn);
            if (privateCatalogsMemory) {
                try { fn(privateCatalogsMemory); } catch (e) { }
            }
        }
    };

    window.CCTVAuthGate = {
        logout: logoutGlobal,
        openChangePasswordModal,
        openRecoveryPrompt,
        isUnlocked: () => document.documentElement.classList.contains('cctv-auth-unlocked')
    };

    window.CCTVBitacora = {
        SUPABASE_TABLE,
        LOCAL_BITACORA_KEY,
        registrar,
        getLocalEntries,
        saveLocalEntries,
        getPendingCount,
        getSharePreference,
        setSharePreference,
        ensureSupabaseReady,
        syncPendingToCloud,
        openChangePasswordModal,
        openRecoveryPrompt,
        logout: logoutGlobal,
        getSession: () => currentSession,
        getClient: () => supabaseClient,
        onChange: (fn) => {
            if (typeof fn === 'function') listeners.push(fn);
        }
    };

    function bootGateAndBitacora() {
        const cached = getCachedSessionUser();
        if (cached && !recoveryModeActive) {
            applyGateState(true, cached.email || '');
        } else {
            ensureAuthOverlayMounted();
        }
        updateHeaderBadges();
        ensureSupabaseReady();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bootGateAndBitacora);
    } else {
        bootGateAndBitacora();
    }
})();
