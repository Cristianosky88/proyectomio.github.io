/* ==========================================================================
   NÚCLEO FRONTEND UNIFICADO CCTV & SLOTS (js/global.js)
   Tema sincronizado, reloj en vivo y navegador rápido de módulos
   ========================================================================== */
(function () {
    'use strict';

    const THEME_KEY = 'cctv_theme';

    // =========================================================================
    // UTILIDADES UNIVERSALES DE TEXTO, NOMBRES PROPIOS Y NÚMEROS (es-AR)
    // =========================================================================
    const LOWERCASE_CONNECTORS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e', 'al', 'a', 'en', 'con', 'por']);
    const UPPERCASE_ACRONYMS = new Set(['dni', 'cctv', 'vip', 'srl', 'sa', 'sas', 'dvr', 'nvr', 'ups', 'led', 'tv', 'qr', 'id', 'rrhh', 'cuit', 'cuil']);

    function normalizarTextoUniversal(str) {
        return String(str == null ? '' : str)
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .trim();
    }

    function capitalizarPalabraIndividual(word, esPrimeraPalabra) {
        if (!word) return word;
        // Preservar números o códigos con dígitos (ej. legajos, Cám-03)
        if (/\d/.test(word)) return word;

        // Manejar iniciales con punto tipo "j.gomez" -> "J.Gomez" o "j." -> "J."
        if (word.indexOf('.') !== -1) {
            return word
                .split('.')
                .map(function (seg) {
                    if (!seg) return '';
                    const lowSeg = seg.toLowerCase();
                    if (UPPERCASE_ACRONYMS.has(lowSeg)) return lowSeg.toUpperCase();
                    return lowSeg.charAt(0).toUpperCase() + lowSeg.slice(1);
                })
                .join('.');
        }

        const cleanLow = normalizarTextoUniversal(word);
        const rawLow = word.toLowerCase();

        if (UPPERCASE_ACRONYMS.has(cleanLow)) {
            return rawLow.toUpperCase();
        }
        if (!esPrimeraPalabra && LOWERCASE_CONNECTORS.has(rawLow)) {
            return rawLow;
        }
        return rawLow.charAt(0).toUpperCase() + rawLow.slice(1);
    }

    function formatearNombrePropioUniversal(texto) {
        const raw = String(texto == null ? '' : texto).replace(/\s+/g, ' ').trim();
        if (!raw) return '';

        // Separar por delimitadores habituales de múltiples personas (, / ; + | - ) conservándolos
        const partes = raw.split(/(\s*[,/;+|]\s*|\s+-\s+)/);
        return partes.map(function (segmento, idx) {
            if (idx % 2 === 1) return segmento; // Es el separador
            const palabras = segmento.trim().split(' ');
            return palabras.map(function (pal, wIdx) {
                if (!pal) return '';
                // Soportar apellidos compuestos con guion corto sin espacios (ej: "perez-gomez")
                if (pal.indexOf('-') !== -1 && !/\d/.test(pal)) {
                    return pal.split('-').map(function (sub, sIdx) {
                        return capitalizarPalabraIndividual(sub, wIdx === 0 && sIdx === 0);
                    }).join('-');
                }
                return capitalizarPalabraIndividual(pal, wIdx === 0);
            }).join(' ');
        }).join('');
    }

    function parseNumeroArgentino(raw, opciones) {
        const esEntero = Boolean(opciones && opciones.entero);
        if (raw === null || raw === undefined) return 0;
        if (typeof raw === 'number') {
            if (!Number.isFinite(raw)) return 0;
            return esEntero ? Math.round(raw) : raw;
        }
        let s = String(raw).trim();
        if (!s || s === '-') return 0;
        const neg = s.charAt(0) === '-';
        s = s.replace(/[^0-9.,]/g, '');
        if (!s) return 0;

        const hasComma = s.indexOf(',') !== -1;
        const hasDot = s.indexOf('.') !== -1;

        if (hasComma && hasDot) {
            // El último separador define el decimal: "1.234.567,89" (es-AR) vs "1,234,567.89" (en-US)
            if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
                s = s.replace(/\./g, '').replace(',', '.');
            } else {
                s = s.replace(/,/g, '');
            }
        } else if (hasComma) {
            const parts = s.split(',');
            if (parts.length > 2) {
                s = parts.join('');
            } else if (esEntero && parts[1].length === 3 && parts[0] !== '0') {
                s = parts[0] + parts[1];
            } else {
                s = parts[0] + '.' + parts[1];
            }
        } else if (hasDot) {
            const parts = s.split('.');
            if (parts.length > 2) {
                // Múltiples puntos: "1.250.000" -> miles; si el último bloque tiene 1-2 dígitos -> centavos
                const last = parts[parts.length - 1];
                if (!esEntero && (last.length === 1 || last.length === 2)) {
                    const dec = parts.pop();
                    s = parts.join('') + '.' + dec;
                } else {
                    s = parts.join('');
                }
            } else {
                // Un solo punto: en Argentina 3 dígitos tras el punto (ej: "20.000", "145.500") es SIEMPRE miles (salvo "0.500")
                const intPart = parts[0] || '0';
                const fracPart = parts[1] || '';
                if (fracPart.length === 3 && intPart !== '0') {
                    s = intPart + fracPart;
                } else if (esEntero && fracPart.length === 0) {
                    s = intPart;
                } else {
                    s = intPart + '.' + fracPart;
                }
            }
        }

        let num = Number(s);
        if (!Number.isFinite(num)) return 0;
        if (neg) num = -num;
        return esEntero ? Math.round(num) : num;
    }

    const fmtNumeroInputAR = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    const fmtEnteroInputAR = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });

    function formatearNumeroArgentino(num, esEntero) {
        const val = Number(num) || 0;
        if (val === 0) return '';
        return esEntero ? fmtEnteroInputAR.format(Math.round(val)) : fmtNumeroInputAR.format(val);
    }

    window.CCTVTexto = {
        normalizar: normalizarTextoUniversal,
        formatearNombrePropio: formatearNombrePropioUniversal,
        parseNumeroAR: parseNumeroArgentino,
        formatearNumeroAR: formatearNumeroArgentino
    };

    // Campos de nombres de personas en los módulos donde se normalizan mayúsculas/minúsculas automáticamente al salir del campo
    const PERSON_NAME_INPUT_IDS = new Set([
        'tecnico', 'operador1', 'operador2', 'personal_argos', 'informante1', 'informante2', 'argos',
        'inputResponsables', 'asistente', 'd-personal', 'd-cliente', 'd-personal-cierre',
        'g-jefe', 'g-responsable', 'g-custodia', 'supervisor1', 'worker1', 'supervisor2', 'worker2',
        'controlInterno', 'policiaSaliente', 'policia', 'compSujeto', 'reporter-name',
        'nombre_llama', 'nombre_cliente', 'nombre_paga', 'nombre_descarga',
        'nombrePersonal', 'cliente', 'responsableDescarga',
        'nombreCliente', 'nombreGlobal', 'nombreEncOp', 'nombreEmpleado', 'nombrePersona'
    ]);

    function isPersonNameInput(el) {
        if (!el || el.tagName !== 'INPUT') return false;
        const type = (el.getAttribute('type') || 'text').toLowerCase();
        if (type !== 'text') return false;
        if (el.readOnly || el.disabled) return false;
        if (el.hasAttribute('data-proper-name')) return true;
        if (el.id && PERSON_NAME_INPUT_IDS.has(el.id)) return true;
        if (el.id && /^staffStep\d+$/i.test(el.id)) return true;
        return false;
    }

    let isDispatchingProperName = false;
    document.addEventListener('focusout', function (e) {
        if (isDispatchingProperName) return;
        const el = e.target;
        if (!isPersonNameInput(el)) return;
        const original = el.value;
        if (!original || !original.trim()) return;
        const formatted = formatearNombrePropioUniversal(original);
        if (formatted && formatted !== original) {
            isDispatchingProperName = true;
            try {
                el.value = formatted;
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            } finally {
                isDispatchingProperName = false;
            }
        }
    });

    const MODULES = [
        { group: 'General', href: 'index.html', label: 'Menú Principal', desc: 'Centro de Reportes', icon: 'layout-grid' },
        { group: 'General', href: 'bitacora.html', label: 'Bitácora Nube & Local', desc: 'Archivo Central de Reportes CCTV', icon: 'database' },
        { group: 'Pagos y Valores', href: 'conteo_slots.html', label: 'Conteo de Slots', desc: 'Recaudación, Billeteros y Punta', icon: 'coins' },
        { group: 'Pagos y Valores', href: 'palvar.html', label: 'Pal Var', desc: 'Pagos Altos Salas Varias', icon: 'ticket' },
        { group: 'Pagos y Valores', href: 'pagoaltoluxor.html', label: 'Pago Alto Luxor', desc: 'Redención Tickets Sala Luxor', icon: 'building-2' },
        { group: 'Pagos y Valores', href: 'palcap.html', label: 'Pal Cap', desc: 'Pagos y Tickets Caja Capital', icon: 'wallet-cards' },
        { group: 'Pagos y Valores', href: 'ddj.html', label: 'Declaración Jurada', desc: 'Generador de Acta DDJJ', icon: 'file-check-2' },
        { group: 'Pagos y Valores', href: 'iedin.html', label: 'Traslado de Valores', desc: 'Ingreso / Egreso Multidivisa', icon: 'banknote' },
        { group: 'Jackpots', href: 'jackpot.html', label: 'Jackpot Modelo 1', desc: 'Planilla Clásica de Premio Mayor', icon: 'trophy' },
        { group: 'Jackpots', href: 'Jackpot2.html', label: 'Jackpot Modelo 2', desc: 'Acta con Progresivo en Vivo', icon: 'zap' },
        { group: 'Jackpots', href: 'jackpotluxor.html', label: 'Jackpot Sala Luxor', desc: 'Arqueo de Billetes y Variantes', icon: 'coins' },
        { group: 'Seguridad y Accesos', href: 'ingreso.html', label: 'Ingreso Personal Externo', desc: 'Técnicos, Proveedores y Visitas', icon: 'user-plus' },
        { group: 'Seguridad y Accesos', href: 'Inpol.html', label: 'Adicional Policial', desc: 'Ingreso y Relevo Policial', icon: 'shield-check' },
        { group: 'Seguridad y Accesos', href: 'chk_bule.html', label: 'Botones Bulevard', desc: 'Chequeo Pulsadores Antipánico', icon: 'bell-ring' },
        { group: 'Seguridad y Accesos', href: 'chk_luxor.html', label: 'Botones Sala Luxor', desc: 'Chequeo Pulsadores Sala Luxor', icon: 'shield-alert' },
        { group: 'Técnica y Sala', href: 'cerado.html', label: 'Cerado de Máquinas', desc: 'RAM Clear y Asistencia Técnica', icon: 'wrench' },
        { group: 'Técnica y Sala', href: 'corte_luz.html', label: 'Corte de Suministro', desc: 'Cronología de Corte Eléctrico', icon: 'cloud-lightning' },
        { group: 'Técnica y Sala', href: 'audit_maq.html', label: 'Auditoría de Máquinas', desc: 'Bitácora Cronológica CCTV', icon: 'clipboard-check' },
        { group: 'CCTV y Herramientas', href: 'cam.html', label: 'Organizador de Cámaras', desc: 'Cortes de Video y Horarios DVR', icon: 'video' },
        { group: 'CCTV y Herramientas', href: 'desemp.html', label: 'Auditoría de Turno', desc: 'Asistencia, Cámaras y Descansos', icon: 'activity' },
        { group: 'CCTV y Herramientas', href: 'calculadora2.html', label: 'Calculadora Profesional', desc: 'Arqueo, Cuadre y Divisas', icon: 'calculator' }
    ];

    function getSavedTheme() {
        try {
            return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
        } catch (e) {
            return 'light';
        }
    }

    function syncThemeUI(isDark) {
        document.documentElement.classList.toggle('dark', isDark);

        // Sincronizar íconos heredados si existen en la página
        const sunSvg = document.getElementById('themeIconSun');
        const moonSvg = document.getElementById('themeIconMoon');
        const labelEl = document.getElementById('themeLabel');
        if (sunSvg && moonSvg) {
            sunSvg.classList.toggle('hidden', !isDark);
            moonSvg.classList.toggle('hidden', isDark);
        }
        if (labelEl) {
            labelEl.textContent = isDark ? 'Claro' : 'Oscuro';
        }
    }

    function applyTheme(theme) {
        const isDark = theme === 'dark';
        try {
            localStorage.setItem(THEME_KEY, isDark ? 'dark' : 'light');
        } catch (e) { }
        syncThemeUI(isDark);
    }

    function toggleThemeGlobal() {
        const next = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
        applyTheme(next);
    }

    // Exponer globalmente para todos los módulos
    window.CCTVTheme = { apply: applyTheme, toggle: toggleThemeGlobal, get: getSavedTheme };
    window.toggleTheme = toggleThemeGlobal;
    window.toggleDarkMode = toggleThemeGlobal;

    // Sincronizar entre pestañas abiertas
    window.addEventListener('storage', function (e) {
        if (e.key === THEME_KEY) {
            syncThemeUI(e.newValue === 'dark');
        }
    });

    // Reloj universal en tiempo real
    function updateUniversalClocks() {
        const now = new Date();
        const hh = String(now.getHours()).padStart(2, '0');
        const mm = String(now.getMinutes()).padStart(2, '0');
        const ss = String(now.getSeconds()).padStart(2, '0');
        const formatted = `${hh}:${mm}:${ss} Hs.`;

        document.querySelectorAll('[data-cctv-clock]').forEach(function (el) {
            el.textContent = formatted;
        });
    }

    // Menú desplegable universal de módulos
    function renderModuleSwitchers() {
        const rawFile = (window.location.pathname.split('/').pop() || 'index.html').split('?')[0].split('#')[0];
        const currentFile = rawFile || 'index.html';

        document.querySelectorAll('[data-cctv-nav]').forEach(function (container) {
            if (container.dataset.ready === '1') return;
            container.dataset.ready = '1';
            container.classList.add('relative', 'inline-flex', 'items-center', 'gap-2');

            const isBitacoraPage = currentFile.toLowerCase() === 'bitacora.html';
            const bitacoraBtnHtml = isBitacoraPage
                ? ''
                : '<a href="bitacora.html" title="Abrir Bitácora Central de Reportes (Local y Nube)" ' +
                'class="px-3 py-2 bg-slate-800 hover:bg-indigo-600 border border-slate-700 rounded-xl transition text-xs font-semibold text-slate-200 hover:text-white inline-flex items-center gap-1.5">' +
                '<i data-lucide="database" class="w-4 h-4 text-sky-400"></i>' +
                '<span class="hidden xl:inline">Bitácora</span>' +
                '<span data-cctv-bitacora-count class="hidden px-1.5 py-0.2 rounded-full bg-indigo-500/30 text-indigo-200 font-mono text-[10px]">0</span>' +
                '</a>';

            const groups = [];
            MODULES.forEach(function (m) {
                let g = groups.find(function (item) { return item.name === m.group; });
                if (!g) {
                    g = { name: m.group, items: [] };
                    groups.push(g);
                }
                g.items.push(m);
            });

            const groupsHtml = groups.map(function (g) {
                const itemsHtml = g.items.map(function (m) {
                    const isActive = m.href.toLowerCase() === currentFile.toLowerCase();
                    const itemCls = isActive
                        ? 'bg-indigo-600 text-white shadow-sm'
                        : 'text-slate-200 hover:bg-slate-800 hover:text-white';
                    const descCls = isActive ? 'text-indigo-200' : 'text-slate-400';
                    const iconCls = isActive ? 'text-white' : 'text-indigo-400';

                    return (
                        '<a href="' + m.href + '" data-nav-item="' + normalizarTextoUniversal(m.label + ' ' + m.desc + ' ' + m.group) + '" ' +
                        'class="flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition ' + itemCls + '">' +
                        '<span class="w-7 h-7 rounded-lg bg-slate-800/80 border border-slate-700/80 flex items-center justify-center shrink-0">' +
                        '<i data-lucide="' + m.icon + '" class="w-4 h-4 ' + iconCls + '"></i>' +
                        '</span>' +
                        '<span class="min-w-0 flex-1">' +
                        '<span class="block text-xs font-semibold truncate">' + m.label + '</span>' +
                        '<span class="block text-[10px] truncate ' + descCls + '">' + m.desc + '</span>' +
                        '</span>' +
                        '</a>'
                    );
                }).join('');

                return (
                    '<div data-nav-group class="mb-2 last:mb-0">' +
                    '<div class="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">' + g.name + '</div>' +
                    '<div class="space-y-0.5">' + itemsHtml + '</div>' +
                    '</div>'
                );
            }).join('');

            container.innerHTML =
                bitacoraBtnHtml +
                '<button type="button" data-cctv-nav-btn title="Cambiar de módulo (Alt+M)" ' +
                'class="px-3 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-xl transition text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer">' +
                '<i data-lucide="layout-grid" class="w-4 h-4 text-indigo-400"></i>' +
                '<span class="hidden sm:inline">Módulos</span>' +
                '<i data-lucide="chevron-down" class="w-3.5 h-3.5 text-slate-400"></i>' +
                '</button>' +
                '<div data-cctv-nav-panel class="hidden absolute right-0 mt-2 w-72 sm:w-80 rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl z-50 overflow-hidden fade-in">' +
                '<div class="p-2.5 border-b border-slate-800 bg-slate-950/60">' +
                '<div class="relative">' +
                '<input type="search" data-cctv-nav-search placeholder="Ir a módulo..." autocomplete="off" ' +
                'class="w-full bg-slate-900 border border-slate-700 text-slate-100 placeholder-slate-400 text-xs rounded-xl px-3 py-1.5 focus:outline-none focus:border-indigo-500" />' +
                '</div>' +
                '</div>' +
                '<div data-cctv-nav-list class="max-h-80 overflow-y-auto p-2">' +
                groupsHtml +
                '</div>' +
                '<div class="px-3 py-2 border-t border-slate-800 bg-slate-950/80 flex items-center justify-between gap-1.5 text-[11px]">' +
                '<span class="text-emerald-400 font-mono truncate max-w-[125px]" data-cctv-operator-email>Operador activo</span>' +
                '<div class="flex items-center gap-1 shrink-0">' +
                '<button type="button" data-cctv-chgpass-btn title="Cambiar mi contraseña" class="px-2 py-1 rounded-lg bg-slate-800 hover:bg-indigo-600 text-slate-300 hover:text-white font-semibold transition cursor-pointer">🔑 Clave</button>' +
                '<button type="button" data-cctv-logout-btn class="px-2 py-1 rounded-lg bg-slate-800 hover:bg-rose-600 text-slate-300 hover:text-white font-semibold transition cursor-pointer">Salir</button>' +
                '</div>' +
                '</div>' +
                '</div>';

            const chgPassBtn = container.querySelector('[data-cctv-chgpass-btn]');
            if (chgPassBtn) {
                chgPassBtn.addEventListener('click', function () {
                    closePanel();
                    if (window.CCTVAuthGate && typeof window.CCTVAuthGate.openChangePasswordModal === 'function') {
                        window.CCTVAuthGate.openChangePasswordModal();
                    }
                });
            }

            const logoutBtn = container.querySelector('[data-cctv-logout-btn]');
            if (logoutBtn) {
                logoutBtn.addEventListener('click', function () {
                    closePanel();
                    if (window.CCTVAuthGate && typeof window.CCTVAuthGate.logout === 'function') {
                        window.CCTVAuthGate.logout();
                    }
                });
            }

            const btn = container.querySelector('[data-cctv-nav-btn]');
            const panel = container.querySelector('[data-cctv-nav-panel]');
            const search = container.querySelector('[data-cctv-nav-search]');

            function closePanel() {
                panel.classList.add('hidden');
            }

            function togglePanel() {
                const willOpen = panel.classList.contains('hidden');
                document.querySelectorAll('[data-cctv-nav-panel]').forEach(function (p) {
                    p.classList.add('hidden');
                });
                if (willOpen) {
                    panel.classList.remove('hidden');
                    if (search) {
                        search.value = '';
                        filterItems('');
                        setTimeout(function () { search.focus(); }, 20);
                    }
                }
            }

            function filterItems(query) {
                const q = normalizarTextoUniversal(query || '');
                container.querySelectorAll('[data-nav-group]').forEach(function (grp) {
                    let visibleInGroup = 0;
                    grp.querySelectorAll('[data-nav-item]').forEach(function (link) {
                        const match = !q || link.getAttribute('data-nav-item').indexOf(q) !== -1;
                        link.classList.toggle('hidden', !match);
                        if (match) visibleInGroup++;
                    });
                    grp.classList.toggle('hidden', visibleInGroup === 0);
                });
            }

            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                togglePanel();
            });

            panel.addEventListener('click', function (e) {
                e.stopPropagation();
            });

            if (search) {
                search.addEventListener('input', function () {
                    filterItems(this.value);
                });
                search.addEventListener('keydown', function (e) {
                    if (e.key === 'Enter') {
                        const firstVisible = container.querySelector('[data-nav-item]:not(.hidden)');
                        if (firstVisible) {
                            window.location.href = firstVisible.getAttribute('href');
                        }
                    } else if (e.key === 'Escape') {
                        closePanel();
                    }
                });
            }

            document.addEventListener('click', closePanel);
            document.addEventListener('keydown', function (e) {
                if (e.key === 'Escape') {
                    closePanel();
                } else if (e.altKey && e.key.toLowerCase() === 'm') {
                    e.preventDefault();
                    togglePanel();
                }
            });
        });
    }

    // =========================================================================
    // MOTOR FLOTANTE UNIVERSAL DE AUTOCOMPLETADO DE PERSONAL A 1 LETRA
    // Cubre automáticamente todos los campos de personal que no posean menú propio
    // =========================================================================
    const GLOBAL_STAFF_FIELD_RULES = {
        // palvar.html
        'nombrePersona': { mode: 'name', syncInputRole: 'tipoCargo' },
        // pagoaltoluxor.html
        'nombreEncOp': { mode: 'name', syncSelectLuxorPago: 'cargoEncOp' },
        // chk_luxor.html
        'operador1': { mode: 'prefix_name', stripNativeList: true },
        'operador2': { mode: 'prefix_name', stripNativeList: true },
        'personal_argos': { mode: 'name', extraStorageHistoryKey: 'chkLuxorHistorial', extraHistoryProp: 'personalArgos' },
        // jackpotluxor.html
        'nombreGlobal': { mode: 'name', stripNativeList: true, syncSelectJpLuxor: 'rolGlobal' },
        'nom1': { mode: 'name', stripNativeList: true, syncSelectJpLuxor: 'rol1' },
        'nom3': { mode: 'name', stripNativeList: true, syncSelectJpLuxor: 'rol3' },
        'nom4': { mode: 'name', stripNativeList: true, syncSelectJpLuxor: 'rol4' },
        'nom5': { mode: 'name', stripNativeList: true, syncSelectJpLuxor: 'rol5' },
        'nom6': { mode: 'name', stripNativeList: true, syncSelectJpLuxor: 'rol6' },
        'nom7': { mode: 'name', stripNativeList: true, syncSelectJpLuxor: 'rol7' },
        // jackpot.html (campo descarga adicional)
        'nombre_descarga': { mode: 'name', markDatasetManual: true, syncSelectJpM1Descarga: 'quien_descarga' },
        // Jackpot2.html (campo descarga adicional)
        'responsableDescarga': { mode: 'prefix_name' },
        // ddj.html (cierre)
        'd-personal-cierre': { mode: 'ddjj_prefix' },
        // iedin.html (custodia múltiple)
        'g-custodia': { mode: 'name', multi: true },
        // ingreso.html (egreso / retiro)
        'worker2': { mode: 'name', multi: true },
        'company2': { mode: 'company' },
        // audit_maq.html (cabecera operador/autor)
        'reporter-name': { mode: 'name', syncInputRoleIfEmpty: 'reporter-role' }
    };

    let staffPopoverEl = null;
    let activeStaffInput = null;
    let activeStaffRule = null;
    let activeStaffMatches = [];
    let activeStaffIdx = 0;

    function escPopHtml(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function ensureStaffPopover() {
        if (staffPopoverEl) return staffPopoverEl;
        staffPopoverEl = document.createElement('div');
        staffPopoverEl.id = 'cctvGlobalStaffPopover';
        staffPopoverEl.className = 'hidden no-print';
        document.body.appendChild(staffPopoverEl);

        staffPopoverEl.addEventListener('mousedown', function (e) {
            const btn = e.target.closest('[data-gstaff-idx]');
            if (!btn) return;
            e.preventDefault();
            const idx = Number(btn.getAttribute('data-gstaff-idx'));
            applyGlobalStaffSelection(idx);
        });

        window.addEventListener('scroll', positionStaffPopover, true);
        window.addEventListener('resize', positionStaffPopover);
        return staffPopoverEl;
    }

    function hideStaffPopover() {
        if (staffPopoverEl) staffPopoverEl.classList.add('hidden');
        activeStaffMatches = [];
        activeStaffIdx = 0;
    }

    function positionStaffPopover() {
        if (!staffPopoverEl || staffPopoverEl.classList.contains('hidden') || !activeStaffInput) return;
        const rect = activeStaffInput.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) {
            hideStaffPopover();
            return;
        }
        const width = Math.max(rect.width, 250);
        const maxLeft = Math.max(8, window.innerWidth - width - 8);
        const left = Math.min(Math.max(8, rect.left), maxLeft);
        const spaceBelow = window.innerHeight - rect.bottom;
        staffPopoverEl.style.width = width + 'px';
        staffPopoverEl.style.left = left + 'px';
        if (spaceBelow < 180 && rect.top > 200) {
            staffPopoverEl.style.top = 'auto';
            staffPopoverEl.style.bottom = (window.innerHeight - rect.top + 4) + 'px';
        } else {
            staffPopoverEl.style.bottom = 'auto';
            staffPopoverEl.style.top = (rect.bottom + 4) + 'px';
        }
    }

    function splitMultiToken(rawVal, allowMulti) {
        const val = String(rawVal || '');
        if (!allowMulti) return { prefix: '', term: val };
        const m = val.match(/^(.*?(?:\s+y\s+|,\s*|\s*\/\s*|\s*;\s*))([^,\/;]*)$/i);
        if (m) return { prefix: m[1], term: m[2] };
        return { prefix: '', term: val };
    }

    function queryUnifiedCandidates(term, rule, prefixAlready) {
        const q = normalizarTextoUniversal(term);
        if (!q) return []; // Aparece inmediatamente al escribir 1 letra o número
        if (!window.CCTVCatalogos) return [];

        if (rule && rule.mode === 'company') {
            const comps = window.CCTVCatalogos.getPersonal('ingreso_empresas') || [];
            return comps
                .map(function (c) { return { nombre: String(c).trim(), cargoLimpio: 'Empresa / Proveedor', legajo: '', rolAbrev: '' }; })
                .filter(function (it) {
                    const n = normalizarTextoUniversal(it.nombre);
                    return n && n.indexOf(q) !== -1 && n !== q;
                })
                .slice(0, 10);
        }

        const dir = typeof window.CCTVCatalogos.getDirectorioUnificadoPersonal === 'function'
            ? window.CCTVCatalogos.getDirectorioUnificadoPersonal()
            : [];

        const extras = [];
        if (rule && rule.extraStorageHistoryKey && rule.extraHistoryProp) {
            try {
                const hist = JSON.parse(localStorage.getItem(rule.extraStorageHistoryKey) || '[]');
                if (Array.isArray(hist)) {
                    hist.forEach(function (h) {
                        const v = h && h[rule.extraHistoryProp];
                        if (v) extras.push({ nombre: formatearNombrePropioUniversal(v), cargoLimpio: 'Frecuente', legajo: '', rolAbrev: 'Op.', normNombre: normalizarTextoUniversal(v), palabras: normalizarTextoUniversal(v).split(/\s+/), normLegajo: '' });
                    });
                }
            } catch (e) {}
        }

        const pool = extras.concat(dir);
        const seen = new Set();
        const normPref = normalizarTextoUniversal(prefixAlready || '');
        const p1 = [];
        const p2 = [];
        const p3 = [];

        pool.forEach(function (item) {
            if (!item || !item.normNombre) return;
            if (seen.has(item.normNombre)) return;
            seen.add(item.normNombre);
            if (item.normNombre === q) return;
            if (normPref && normPref.indexOf(item.normNombre) !== -1) return;

            if (item.normNombre.indexOf(q) === 0 || (item.normLegajo && item.normLegajo.indexOf(q) === 0)) {
                p1.push(item);
            } else if (Array.isArray(item.palabras) && item.palabras.some(function (w) { return w.indexOf(q) === 0; })) {
                p2.push(item);
            } else if (item.normNombre.indexOf(q) !== -1 || (item.normCargo && item.normCargo.indexOf(q) !== -1)) {
                p3.push(item);
            }
        });

        return p1.concat(p2, p3).slice(0, 12);
    }

    function formatItemForRule(item, rule) {
        if (!item) return '';
        if (!rule || rule.mode === 'name' || rule.mode === 'company') return item.nombre;
        if (rule.mode === 'prefix_name') return (item.rolAbrev ? item.rolAbrev + ' ' : '') + item.nombre;
        if (rule.mode === 'ddjj_prefix') {
            if (item.esCaja) return 'Op. de Caja ' + item.nombre;
            if (item.rolAbrev === 'Enc.') return 'Enc. de Turno ' + item.nombre;
            if (item.rolAbrev === 'Sup.') return 'Supervisor de Control Interno ' + item.nombre;
            return 'Asist. de Sala ' + item.nombre;
        }
        return item.nombre;
    }

    function syncPairedRoleControl(item, rule) {
        if (!item || !rule) return;
        const cNorm = normalizarTextoUniversal(item.cargo || item.cargoLimpio || '');

        if (rule.syncInputRole) {
            const roleInp = document.getElementById(rule.syncInputRole);
            if (roleInp && item.cargoLimpio) {
                roleInp.value = item.cargoLimpio;
                roleInp.dispatchEvent(new Event('input', { bubbles: true }));
                roleInp.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }
        if (rule.syncInputRoleIfEmpty) {
            const roleInp = document.getElementById(rule.syncInputRoleIfEmpty);
            if (roleInp && !roleInp.value.trim() && item.cargoLimpio) {
                roleInp.value = item.cargoLimpio;
                roleInp.dispatchEvent(new Event('input', { bubbles: true }));
            }
        }
        if (rule.syncSelectLuxorPago) {
            const sel = document.getElementById(rule.syncSelectLuxorPago);
            if (sel) {
                let targetVal = 'Op.';
                if (/jefe.*caja|jefa.*caja/.test(cNorm)) targetVal = 'Jefe de Caja';
                else if (/cajera/.test(cNorm)) targetVal = 'Cajera';
                else if (/cajero/.test(cNorm)) targetVal = 'Cajero';
                else if (/asist|^as\b/.test(cNorm)) targetVal = 'As. de Sala';
                else if (/encarg|superv|jefe.*sala|^enc\b/.test(cNorm)) targetVal = 'Enc.';
                sel.value = targetVal;
                sel.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }
        if (rule.syncSelectJpLuxor) {
            const sel = document.getElementById(rule.syncSelectJpLuxor);
            if (sel) {
                let targetVal = 'Op.';
                if (/jefe.*sala/.test(cNorm)) targetVal = 'Jefe de Sala';
                else if (/superv|^sup\b/.test(cNorm)) targetVal = 'Sup.';
                else if (/encarg|^enc\b/.test(cNorm)) targetVal = 'Enc.';
                else if (/asist|^as\b/.test(cNorm)) targetVal = 'As.';
                sel.value = targetVal;
                sel.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }
        if (rule.syncSelectJpM1Descarga) {
            const sel = document.getElementById(rule.syncSelectJpM1Descarga);
            if (sel) {
                let targetVal = 'Asistente';
                if (/encargada/.test(cNorm)) targetVal = 'Encargada';
                else if (/encargado|^enc\b/.test(cNorm)) targetVal = 'Encargado';
                else if (/superv|^sup\b/.test(cNorm)) targetVal = 'Supervisor';
                else if (/operadora/.test(cNorm)) targetVal = 'Operadora';
                else if (/operador|^op\b/.test(cNorm)) targetVal = 'Operador';
                sel.value = targetVal;
                sel.dataset.manual = '1';
                sel.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }
    }

    function renderStaffPopoverForInput(inp, rule) {
        const pop = ensureStaffPopover();
        const seg = splitMultiToken(inp.value, Boolean(rule && rule.multi));
        const matches = queryUnifiedCandidates(seg.term, rule, seg.prefix);

        if (!matches.length) {
            hideStaffPopover();
            return;
        }

        activeStaffInput = inp;
        activeStaffRule = rule;
        activeStaffMatches = matches;
        if (activeStaffIdx >= matches.length || activeStaffIdx < 0) activeStaffIdx = 0;

        pop.innerHTML = matches.map(function (m, idx) {
            const activeCls = idx === activeStaffIdx ? ' is-active' : '';
            const legTxt = m.legajo ? ' · Leg. ' + escPopHtml(m.legajo) : '';
            const roleTxt = m.cargoLimpio || m.cargo || '';
            return (
                '<button type="button" data-gstaff-idx="' + idx + '" class="cctv-staff-opt' + activeCls + '">' +
                '<span class="font-semibold truncate">👤 ' + escPopHtml(formatItemForRule(m, rule)) +
                (legTxt ? '<span class="text-[10px] font-mono text-indigo-500 font-normal">' + legTxt + '</span>' : '') +
                '</span>' +
                (roleTxt ? '<span class="text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-300 shrink-0">' + escPopHtml(roleTxt) + '</span>' : '') +
                '</button>'
            );
        }).join('');

        pop.classList.remove('hidden');
        positionStaffPopover();
    }

    function applyGlobalStaffSelection(idx) {
        const item = activeStaffMatches[idx];
        const inp = activeStaffInput;
        const rule = activeStaffRule;
        if (!item || !inp) return;

        const seg = splitMultiToken(inp.value, Boolean(rule && rule.multi));
        const chosenText = formatItemForRule(item, rule);
        if (rule && rule.markDatasetManual) inp.dataset.manual = '1';

        inp.value = seg.prefix + chosenText;
        syncPairedRoleControl(item, rule);
        hideStaffPopover();

        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        inp.focus();
    }

    function resolveRuleForTargetInput(el) {
        if (!el || el.tagName !== 'INPUT' || el.readOnly || el.disabled) return null;
        const type = (el.getAttribute('type') || 'text').toLowerCase();
        if (type !== 'text' && type !== 'search') return null;
        if (el.id && GLOBAL_STAFF_FIELD_RULES[el.id]) {
            const rule = GLOBAL_STAFF_FIELD_RULES[el.id];
            if (rule.stripNativeList && el.hasAttribute('list')) {
                el.removeAttribute('list');
                el.setAttribute('autocomplete', 'off');
            }
            return rule;
        }
        if (el.hasAttribute('data-cctv-staff-ac')) {
            return { mode: el.getAttribute('data-cctv-staff-ac') || 'name', multi: el.hasAttribute('data-cctv-staff-multi') };
        }
        return null;
    }

    document.addEventListener('input', function (e) {
        const rule = resolveRuleForTargetInput(e.target);
        if (!rule) return;
        activeStaffIdx = 0;
        renderStaffPopoverForInput(e.target, rule);
    });

    document.addEventListener('focusin', function (e) {
        const rule = resolveRuleForTargetInput(e.target);
        if (!rule) {
            if (staffPopoverEl && !staffPopoverEl.contains(e.target)) hideStaffPopover();
            return;
        }
        if (e.target.value && e.target.value.trim()) {
            renderStaffPopoverForInput(e.target, rule);
        }
    });

    document.addEventListener('focusout', function (e) {
        if (activeStaffInput && e.target === activeStaffInput) {
            setTimeout(hideStaffPopover, 150);
        }
    });

    document.addEventListener('keydown', function (e) {
        if (!staffPopoverEl || staffPopoverEl.classList.contains('hidden') || !activeStaffMatches.length) return;
        if (document.activeElement !== activeStaffInput) return;

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            activeStaffIdx = (activeStaffIdx + 1) % activeStaffMatches.length;
            renderStaffPopoverForInput(activeStaffInput, activeStaffRule);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            activeStaffIdx = (activeStaffIdx - 1 + activeStaffMatches.length) % activeStaffMatches.length;
            renderStaffPopoverForInput(activeStaffInput, activeStaffRule);
        } else if (e.key === 'Enter' && activeStaffIdx >= 0 && activeStaffMatches[activeStaffIdx]) {
            e.preventDefault();
            applyGlobalStaffSelection(activeStaffIdx);
        } else if (e.key === 'Escape') {
            hideStaffPopover();
        }
    });

    function initGlobalUI() {
        syncThemeUI(getSavedTheme() === 'dark');
        renderModuleSwitchers();
        updateUniversalClocks();
        setInterval(updateUniversalClocks, 1000);

        // Enlazar botones de tema que usen data-cctv-theme-btn
        document.querySelectorAll('[data-cctv-theme-btn]').forEach(function (btn) {
            if (btn.dataset.bound === '1') return;
            btn.dataset.bound = '1';
            btn.addEventListener('click', toggleThemeGlobal);
        });

        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons();
        }
    }

    // Cargar motor central de Bitácora (Local + Supabase) automáticamente en todas las páginas
    function loadCloudBitacoraEngine() {
        if (window.CCTVBitacora) return;
        const existing = Array.from(document.scripts).some(function (s) {
            return (s.getAttribute('src') || '').indexOf('cloud-bitacora.js') !== -1;
        });
        if (existing) return;
        const script = document.createElement('script');
        script.src = 'js/cloud-bitacora.js';
        script.defer = true;
        document.head.appendChild(script);
    }

    // Inyectar regla crítica anti-caché y verificar si la sesión actual fue validada en este turno
    function injectCriticalAuthLockCSS() {
        if (document.getElementById('cctvCriticalAuthStyle')) return;
        const st = document.createElement('style');
        st.id = 'cctvCriticalAuthStyle';
        st.textContent =
            'html:not(.cctv-auth-unlocked) body{overflow:hidden!important;}' +
            'html:not(.cctv-auth-unlocked) body>*:not(#cctvAuthGateOverlay){visibility:hidden!important;pointer-events:none!important;user-select:none!important;}';
        (document.head || document.documentElement).appendChild(st);
    }

    function preUnlockIfCachedSession() {
        try {
            const rawUrl = String(window.location.hash || '') + String(window.location.search || '');
            if (/type=recovery|error_description=/i.test(rawUrl)) return;

            const rememberPc = localStorage.getItem('cctv_auth_remember_pc_v1') === '1';
            const tabVerified = sessionStorage.getItem('cctv_auth_tab_verified_v1') === '1';
            const shiftUntil = Number(localStorage.getItem('cctv_auth_shift_until_v1') || '0');
            const lastAct = Number(localStorage.getItem('cctv_auth_last_activity_v1') || '0');
            const idleExpired = !rememberPc && lastAct > 0 && (Date.now() - lastAct) > (45 * 60 * 1000);
            const shiftActive = shiftUntil > Date.now();
            if (idleExpired) return;
            if (!rememberPc && (!shiftActive && !tabVerified)) return;
            if (!rememberPc && shiftUntil > 0 && !shiftActive) return;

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
                        document.documentElement.classList.add('cctv-auth-unlocked');
                        return;
                    }
                }
            }
        } catch (e) {}
    }

    // Aplicar tema y pre-validación de sesión inmediatamente
    injectCriticalAuthLockCSS();
    syncThemeUI(getSavedTheme() === 'dark');
    preUnlockIfCachedSession();
    loadCloudBitacoraEngine();

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initGlobalUI);
    } else {
        initGlobalUI();
    }
})();
