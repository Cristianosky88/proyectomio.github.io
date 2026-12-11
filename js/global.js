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
        'nombrePersonal', 'cliente', 'jefeCaja', 'responsableDescarga',
        'nombreCliente', 'nombreGlobal', 'nom1', 'nom3', 'nom4', 'nom5', 'nom6', 'nom7',
        'nombreEncOp', 'nombreEmpleado', 'nombrePersona',
        'clienteNombre', 'personalNombre', 'encargadoNombre', 'fichaEmpleado'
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
        { group: 'Seguridad y Accesos', href: 'auto.html', label: 'Autoexcluidos (ENREJA)', desc: 'Novedad y Revisión de Autoexclusión', icon: 'user-x' },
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

            const staffBtnHtml =
                '<button type="button" data-cctv-open-staff-btn title="Padrón de Personal · Alta Rápida y Carga Masiva (Alt+P)" ' +
                'class="px-3 py-2 bg-slate-800 hover:bg-emerald-600 border border-slate-700 rounded-xl transition text-xs font-semibold text-slate-200 hover:text-white inline-flex items-center gap-1.5 cursor-pointer">' +
                '<i data-lucide="users" class="w-4 h-4 text-emerald-400"></i>' +
                '<span class="hidden lg:inline">Personal</span>' +
                '<span data-cctv-staff-count class="hidden px-1.5 py-0.2 rounded-full bg-emerald-500/25 text-emerald-200 font-mono text-[10px]">0</span>' +
                '</button>';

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
                staffBtnHtml +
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
                '<span class="text-emerald-400 font-mono truncate max-w-[110px]" data-cctv-operator-email>Operador activo</span>' +
                '<div class="flex items-center gap-1 shrink-0">' +
                '<button type="button" data-cctv-nav-staff-btn title="Gestionar Padrón de Personal (Alt+P)" class="px-2 py-1 rounded-lg bg-slate-800 hover:bg-emerald-600 text-slate-300 hover:text-white font-semibold transition cursor-pointer">👥 Personal</button>' +
                '<button type="button" data-cctv-chgpass-btn title="Cambiar mi contraseña" class="px-2 py-1 rounded-lg bg-slate-800 hover:bg-indigo-600 text-slate-300 hover:text-white font-semibold transition cursor-pointer">🔑 Clave</button>' +
                '<button type="button" data-cctv-logout-btn class="px-2 py-1 rounded-lg bg-slate-800 hover:bg-rose-600 text-slate-300 hover:text-white font-semibold transition cursor-pointer">Salir</button>' +
                '</div>' +
                '</div>' +
                '</div>';

            const openStaffHeaderBtn = container.querySelector('[data-cctv-open-staff-btn]');
            if (openStaffHeaderBtn) {
                openStaffHeaderBtn.addEventListener('click', function () {
                    closePanel();
                    openGlobalStaffManagerModal({ tab: 'bulk' });
                });
            }

            const openStaffNavBtn = container.querySelector('[data-cctv-nav-staff-btn]');
            if (openStaffNavBtn) {
                openStaffNavBtn.addEventListener('click', function () {
                    closePanel();
                    openGlobalStaffManagerModal({ tab: 'bulk' });
                });
            }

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
                } else if (e.altKey && e.key.toLowerCase() === 'p') {
                    e.preventDefault();
                    closePanel();
                    openGlobalStaffManagerModal({ tab: 'bulk' });
                }
            });
        });
    }

    // =========================================================================
    // MOTOR FLOTANTE UNIVERSAL DE AUTOCOMPLETADO DE PERSONAL A 1 LETRA
    // Cubre automáticamente todos los campos de personal que no posean menú propio
    // =========================================================================
    const GLOBAL_STAFF_FIELD_RULES = {
        // auto.html
        'personalNombre': { mode: 'name', syncInputRole: 'personalRol' },
        'encargadoNombre': { mode: 'name', syncInputRoleShort: 'encargadoRol', preferSupervisors: true },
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
            const quickAddBtn = e.target.closest('[data-gstaff-quick-add]');
            if (quickAddBtn) {
                e.preventDefault();
                const termToSave = quickAddBtn.getAttribute('data-gstaff-quick-add') || '';
                const targetInput = activeStaffInput;
                hideStaffPopover();
                openGlobalStaffManagerModal({
                    tab: termToSave ? 'single' : 'bulk',
                    prefillName: termToSave,
                    targetInput: targetInput
                });
                return;
            }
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
        const width = Math.max(rect.width, 260);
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

        let combined = p1.concat(p2, p3);
        if (rule && rule.preferSupervisors) {
            combined.sort(function (a, b) {
                const aSup = /^(?:Enc\.|Sup\.|Jefe de Sala)$/i.test(a.rolAbrev || '') ? 1 : 0;
                const bSup = /^(?:Enc\.|Sup\.|Jefe de Sala)$/i.test(b.rolAbrev || '') ? 1 : 0;
                return bSup - aSup;
            });
        }
        return combined.slice(0, 12);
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
        if (rule.syncInputRoleShort) {
            const roleInp = document.getElementById(rule.syncInputRoleShort);
            if (roleInp) {
                let shortVal = item.rolAbrev || 'Enc.';
                if (/jefe.*sala/.test(cNorm)) shortVal = 'Jefe de Sala';
                else if (/encarg/.test(cNorm)) shortVal = 'Enc.';
                else if (/superv|control\s+interno/.test(cNorm)) shortVal = 'Sup.';
                roleInp.value = shortVal;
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
        const cleanTerm = String(seg.term || '').trim();
        const matches = queryUnifiedCandidates(cleanTerm, rule, seg.prefix);

        const canOfferQuickAdd = cleanTerm.length >= 3 && !/\d{3,}/.test(cleanTerm);

        if (!matches.length && !canOfferQuickAdd) {
            hideStaffPopover();
            return;
        }

        activeStaffInput = inp;
        activeStaffRule = rule;
        activeStaffMatches = matches;
        if (activeStaffIdx >= matches.length || activeStaffIdx < 0) activeStaffIdx = 0;

        const itemsHtml = matches.map(function (m, idx) {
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

        const formattedPreview = formatearNombrePropioUniversal(cleanTerm);
        const quickAddHtml = canOfferQuickAdd
            ? '<button type="button" data-gstaff-quick-add="' + escPopHtml(formattedPreview) + '" class="cctv-staff-opt bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold">' +
                '<span class="truncate">➕ Guardar «' + escPopHtml(formattedPreview) + '» en Padrón...</span>' +
                '<span class="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/70 text-emerald-800 dark:text-emerald-200 shrink-0">Supabase / Masivo</span>' +
              '</button>'
            : '';

        pop.innerHTML = itemsHtml + quickAddHtml;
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
        if (!staffPopoverEl || staffPopoverEl.classList.contains('hidden')) return;
        if (document.activeElement !== activeStaffInput) return;

        if (e.key === 'Escape') {
            hideStaffPopover();
            return;
        }
        if (!activeStaffMatches.length) return;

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
        }
    });

    // =========================================================================
    // GESTOR GLOBAL DE PERSONAL (CARGA MASIVA + ALTA RÁPIDA + PADRÓN SUPABASE)
    // Disponible en todos los módulos mediante botón de barra superior, Alt+P,
    // autocompletado y botones "+ Personal" junto a los campos de personal.
    // =========================================================================
    const INLINE_STAFF_BUTTON_TARGETS = {
        // auto.html
        'personalNombre': { defaultCargo: 'Control Interno', roleInputId: 'personalRol', fillMode: 'name' },
        'encargadoNombre': { defaultCargo: 'Encargado', roleInputId: 'encargadoRol', fillMode: 'name', shortRole: true },
        // desemp.html
        'fichaEmpleado': { defaultCargo: 'Asistente de Sala', roleInputId: 'fichaCargo', fillMode: 'desemp_ficha' },
        'inputBuscarPersonalArmador': { defaultCargo: 'Asistente de Sala', fillMode: 'name' },
        // jackpot.html
        'nombre_llama': { defaultCargo: 'Asistente de Sala', fillMode: 'name' },
        'nombre_paga': { defaultCargo: 'Cajera', fillMode: 'name' },
        // Jackpot2.html
        'nombrePersonal': { defaultCargo: 'Asistente de Sala', fillMode: 'prefix_name' },
        'jefeCaja': { defaultCargo: 'Jefe de Caja', fillMode: 'prefix_name' },
        // jackpotluxor.html
        'nombreGlobal': { defaultCargo: 'Asistente de Sala', fillMode: 'name' },
        // palvar.html
        'nombrePersona': { defaultCargo: 'Cajera', roleInputId: 'tipoCargo', fillMode: 'name' },
        // pagoaltoluxor.html
        'nombreEncOp': { defaultCargo: 'Operador de Caja', fillMode: 'name' },
        // palcap.html
        'nombreEmpleado': { defaultCargo: 'Cajera', fillMode: 'name' },
        // ddj.html
        'd-personal': { defaultCargo: 'Asistente de Sala', fillMode: 'ddjj_prefix' },
        // iedin.html
        'g-jefe': { defaultCargo: 'Jefe de Caja', fillMode: 'prefix_name' },
        'g-responsable': { defaultCargo: 'Control Interno', fillMode: 'full_role_name' },
        'g-custodia': { defaultCargo: 'Control Interno', fillMode: 'name', multi: true },
        // ingreso.html
        'supervisor1': { defaultCargo: 'Control Interno', fillMode: 'prefix_name' },
        'worker1': { defaultCargo: 'Personal Externo', fillMode: 'name', multi: true },
        'company1': { defaultCargo: 'Empresa / Proveedor', fillMode: 'company' },
        // Inpol.html
        'controlInterno': { defaultCargo: 'Control Interno', fillMode: 'full_role_name' },
        'policia': { defaultCargo: 'Sgto.', fillMode: 'police_rank_name', multi: true },
        // chk_bule.html
        'informante1': { defaultCargo: 'Control Interno', fillMode: 'full_role_name' },
        'argos': { defaultCargo: 'Operador', fillMode: 'prefix_name' },
        // chk_luxor.html
        'operador1': { defaultCargo: 'Operador', fillMode: 'prefix_name' },
        'personal_argos': { defaultCargo: 'Operador', fillMode: 'name' },
        // cerado.html
        'tecnico': { defaultCargo: 'Técnico de Slots', fillMode: 'name' },
        // corte_luz.html
        'asistente': { defaultCargo: 'Asistente de Sala', fillMode: 'full_role_name' },
        // audit_maq.html
        'compSujeto': { defaultCargo: 'Técnico de Slots', fillMode: 'full_role_name', multi: true },
        'reporter-name': { defaultCargo: 'Control Interno', roleInputId: 'reporter-role', fillMode: 'name' },
        // conteo_slots.html
        'inputResponsables': { defaultCargo: 'Tesorería', fillMode: 'name', multi: true }
    };

    const QUICK_CARGO_PRESETS = [
        'Asistente de Sala',
        'Control Interno',
        'Supervisor de Control Interno',
        'Encargado',
        'Encargada',
        'Jefe de Sala',
        'Cajera',
        'Cajero',
        'Jefe de Caja',
        'Operador de Caja',
        'Tesorería',
        'Técnico de Slots',
        'Operador de CCTV',
        'Sgto.',
        'Cabo',
        'Of. Principal',
        'Agte.',
        'Personal Externo',
        'Empresa / Proveedor'
    ];

    const SALA_PRESETS = [
        '',
        'Casino Boulevard',
        'Sala Luxor',
        'Slots Salvador Mazza',
        'Slots Lajitas',
        'Slots Mosconi',
        'Slots Refinor',
        'Tesorería',
        'Sala VIP'
    ];

    let staffModalContext = {
        targetInput: null,
        targetConfig: null,
        activeTab: 'bulk',
        dirFilterCat: 'ALL'
    };

    function inferAbbrevFromCargo(cargo) {
        const c = normalizarTextoUniversal(cargo || '');
        if (/jefe.*caja|jefa.*caja/.test(c)) return 'Jefe de Caja';
        if (/cajera/.test(c)) return 'Cajera';
        if (/cajero/.test(c)) return 'Cajero';
        if (/jefe.*sala/.test(c)) return 'Jefe de Sala';
        if (/encarg/.test(c)) return 'Enc.';
        if (/control\s+interno|superv|^sup\b/.test(c)) return 'Sup.';
        if (/tecnic|^tec\b/.test(c)) return 'Téc.';
        if (/sgto|sargento|cabo|oficial|subof|agte|comisario|polic/.test(c)) return 'Of.';
        if (/asist|^as\b/.test(c)) return 'As.';
        return 'Op.';
    }

    function formatSavedPersonForTargetInput(person, cfg) {
        if (!person) return '';
        const mode = (cfg && cfg.fillMode) || 'name';
        const cargo = person.cargoLimpio || person.cargo || 'Asistente de Sala';
        const abrev = person.rolAbrev || inferAbbrevFromCargo(cargo);
        const cNorm = normalizarTextoUniversal(cargo);

        if (mode === 'company' || person.esEmpresa) return person.nombre;
        if (mode === 'desemp_ficha') return person.legajo ? (person.nombre + ' - ' + person.legajo) : person.nombre;
        if (mode === 'prefix_name') return abrev + ' ' + person.nombre;
        if (mode === 'police_rank_name') {
            const rank = /efectivo\s+policial|polic/i.test(cargo) ? 'Of.' : cargo;
            return rank + ' ' + person.nombre;
        }
        if (mode === 'ddjj_prefix') {
            if (/caja|cajer|tesor/.test(cNorm)) return 'Op. de Caja ' + person.nombre;
            if (abrev === 'Enc.') return 'Enc. de Turno ' + person.nombre;
            if (abrev === 'Sup.') return 'Supervisor de Control Interno ' + person.nombre;
            return 'Asist. de Sala ' + person.nombre;
        }
        if (mode === 'full_role_name') {
            return cargo + ' ' + person.nombre;
        }
        return person.nombre;
    }

    function applyPersonIntoTargetField(person) {
        const inp = staffModalContext.targetInput;
        if (!inp || !person) return;
        const cfg = staffModalContext.targetConfig || (inp.id && INLINE_STAFF_BUTTON_TARGETS[inp.id]) || {};
        const rule = inp.id && GLOBAL_STAFF_FIELD_RULES[inp.id];

        const formattedText = formatSavedPersonForTargetInput(person, cfg);
        if (cfg.multi) {
            const seg = splitMultiToken(inp.value, true);
            const currentClean = normalizarTextoUniversal(seg.term);
            const personClean = normalizarTextoUniversal(person.nombre);
            if (seg.prefix) {
                inp.value = seg.prefix + formattedText;
            } else if (inp.value.trim() && currentClean !== personClean && inp.value.indexOf(person.nombre) === -1 && seg.term.trim().length > 2 && normalizarTextoUniversal(inp.value) !== currentClean) {
                inp.value = inp.value.trim() + ', ' + formattedText;
            } else {
                inp.value = formattedText;
            }
        } else {
            inp.value = formattedText;
        }

        if (cfg.roleInputId) {
            const roleInp = document.getElementById(cfg.roleInputId);
            if (roleInp) {
                const cargoStr = person.cargoLimpio || person.cargo || '';
                roleInp.value = cfg.shortRole ? inferAbbrevFromCargo(cargoStr) : cargoStr;
                roleInp.dispatchEvent(new Event('input', { bubbles: true }));
                roleInp.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }
        if (rule) {
            syncPairedRoleControl(Object.assign({}, person, {
                cargoLimpio: person.cargoLimpio || person.cargo || '',
                rolAbrev: person.rolAbrev || inferAbbrevFromCargo(person.cargo || '')
            }), rule);
        }

        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        try { inp.focus(); } catch (e) {}
    }

    function updateStaffCountBadges() {
        if (!window.CCTVCatalogos || typeof window.CCTVCatalogos.getDirectorioUnificadoPersonal !== 'function') return;
        const dir = window.CCTVCatalogos.getDirectorioUnificadoPersonal() || [];
        const comps = typeof window.CCTVCatalogos.getEmpresasExternas === 'function' ? window.CCTVCatalogos.getEmpresasExternas() : [];
        const total = dir.length;
        document.querySelectorAll('[data-cctv-staff-count]').forEach(function (el) {
            el.textContent = String(total);
            el.classList.toggle('hidden', total === 0);
        });
        const dirTabBadge = document.getElementById('cctvStaffDirTabCount');
        if (dirTabBadge) dirTabBadge.textContent = String(total + comps.length);
    }

    function injectInlineStaffAddButtons() {
        Object.keys(INLINE_STAFF_BUTTON_TARGETS).forEach(function (id) {
            const inp = document.getElementById(id);
            if (!inp || inp.dataset.staffBtnInjected === '1') return;
            inp.dataset.staffBtnInjected = '1';

            let label = document.querySelector('label[for="' + id + '"]');
            if (!label && inp.parentElement) {
                const candidate = inp.parentElement.querySelector(':scope > label');
                if (candidate) label = candidate;
                else if (inp.parentElement.parentElement) {
                    const parentLabel = inp.parentElement.parentElement.querySelector(':scope > label');
                    if (parentLabel) label = parentLabel;
                }
            }
            if (!label) return;
            if (label.querySelector('input, select, textarea, [data-cctv-inline-staff-btn]')) return;

            // Si el label ya está dentro de un contenedor flex con otros botones a la derecha, insertarlo ahí;
            // de lo contrario, convertir el label en flex justify-between de forma limpia.
            const parentIsFlexRow = label.parentElement &&
                label.parentElement !== inp.parentElement &&
                label.parentElement.classList.contains('flex') &&
                label.parentElement.classList.contains('justify-between');

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.setAttribute('data-cctv-inline-staff-btn', id);
            btn.title = 'Agregar nuevo personal o cargar lista masiva en Supabase';
            btn.className = 'no-print inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70 transition cursor-pointer shrink-0 select-none';
            btn.innerHTML = '<span>+ Personal</span>';

            btn.addEventListener('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                const cfg = INLINE_STAFF_BUTTON_TARGETS[id] || {};
                let currentTyped = String(inp.value || '').trim();
                if (cfg.multi && currentTyped) {
                    currentTyped = splitMultiToken(currentTyped, true).term.trim();
                }
                let initialRole = cfg.defaultCargo || 'Asistente de Sala';
                if (cfg.roleInputId) {
                    const rVal = (document.getElementById(cfg.roleInputId)?.value || '').trim();
                    if (rVal && rVal.length > 2 && rVal !== 'Enc.') initialRole = rVal;
                }
                openGlobalStaffManagerModal({
                    tab: currentTyped ? 'single' : 'bulk',
                    prefillName: currentTyped,
                    prefillCargo: initialRole,
                    targetInput: inp,
                    targetConfig: cfg
                });
            });

            if (parentIsFlexRow) {
                label.parentElement.appendChild(btn);
            } else {
                label.classList.remove('block');
                label.classList.add('flex', 'items-center', 'justify-between', 'gap-2');
                label.appendChild(btn);
            }
        });
    }

    function ensureGlobalStaffManagerModal() {
        let modal = document.getElementById('cctvStaffManagerModal');
        if (modal) return modal;

        const cargoOptionsHtml = QUICK_CARGO_PRESETS.map(function (c) {
            return '<option value="' + escPopHtml(c) + '">' + escPopHtml(c) + '</option>';
        }).join('');

        const salaOptionsHtml = SALA_PRESETS.map(function (s) {
            return '<option value="' + escPopHtml(s) + '">' + (s ? escPopHtml(s) : 'Sin sala específica (General)') + '</option>';
        }).join('');

        const quickChipsHtml = [
            'Control Interno', 'Asistente de Sala', 'Encargado', 'Encargada',
            'Cajera', 'Cajero', 'Jefe de Caja', 'Técnico de Slots', 'Sgto.', 'Empresa / Proveedor'
        ].map(function (c) {
            return '<button type="button" data-staff-chip-cargo="' + escPopHtml(c) + '" class="px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-indigo-100 dark:bg-slate-800 dark:hover:bg-indigo-900/60 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition cursor-pointer">' + escPopHtml(c) + '</button>';
        }).join('');

        modal = document.createElement('div');
        modal.id = 'cctvStaffManagerModal';
        modal.className = 'no-print fixed inset-0 z-[9995] bg-slate-950/75 backdrop-blur-sm hidden items-center justify-center p-3 sm:p-5';
        modal.innerHTML =
            '<div class="w-full max-w-3xl max-h-[92vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">' +
                // Header
                '<div class="bg-slate-900 dark:bg-slate-950 border-b border-slate-800 px-5 py-4 flex items-center justify-between gap-3 text-white shrink-0">' +
                    '<div class="flex items-center gap-3 min-w-0">' +
                        '<div class="bg-emerald-600 p-2 rounded-xl shadow-sm shrink-0 flex items-center justify-center">' +
                            '<svg xmlns="http://www.w3.org/2000/svg" class="w-5 h-5 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" x2="19" y1="8" y2="14"/><line x1="22" x2="16" y1="11" y2="11"/></svg>' +
                        '</div>' +
                        '<div class="min-w-0">' +
                            '<h3 class="text-sm sm:text-base font-bold leading-tight text-white truncate">Padrón Unificado de Personal · Supabase</h3>' +
                            '<p id="cctvStaffModalSubtitle" class="text-[11px] text-slate-400 truncate">Disponible al instante en todos los módulos y archivos del sistema</p>' +
                        '</div>' +
                    '</div>' +
                    '<button type="button" id="cctvCloseStaffModalBtn" class="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-bold cursor-pointer">✕</button>' +
                '</div>' +

                // Tabs
                '<div class="px-5 pt-3 pb-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2 shrink-0">' +
                    '<button type="button" data-staff-tab="bulk" class="px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer">⚡ Carga Masiva (Pegar Lista)</button>' +
                    '<button type="button" data-staff-tab="single" class="px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer">👤 Alta Rápida (1 a 1)</button>' +
                    '<button type="button" data-staff-tab="directory" class="px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5">📋 Listado del Padrón <span id="cctvStaffDirTabCount" class="px-1.5 py-0.2 rounded-full bg-slate-200 dark:bg-slate-800 text-[10px] font-mono">0</span></button>' +
                '</div>' +

                // Banner de estado
                '<div id="cctvStaffModalAlertWrapper" class="px-5 pt-3 hidden shrink-0">' +
                    '<div id="cctvStaffModalAlert" class="p-3 rounded-xl text-xs font-semibold"></div>' +
                '</div>' +

                // Body scrollable
                '<div class="p-5 overflow-y-auto flex-1 space-y-4">' +

                    // TAB 1: CARGA MASIVA
                    '<div id="cctvStaffViewBulk" class="space-y-4">' +
                        '<div class="p-3.5 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800/70 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">' +
                            '<p class="font-bold text-indigo-800 dark:text-indigo-300 mb-1">💡 Pegá todo el listado de una sola vez (sin cargar uno por uno):</p>' +
                            '<p>Acepta <b>solo nombres</b> (1 por renglón aplicando el cargo elegido abajo), columnas copiadas directo de <b>Excel / Planilla</b>, o combinaciones como <code class="font-mono bg-white/80 dark:bg-slate-900 px-1.5 py-0.5 rounded">Castaño Pablo - Control Interno</code>, <code class="font-mono bg-white/80 dark:bg-slate-900 px-1.5 py-0.5 rounded">Moisés Ariel / Encargado</code> o <code class="font-mono bg-white/80 dark:bg-slate-900 px-1.5 py-0.5 rounded">1045 ; Gómez Juan ; Cajero</code>.</p>' +
                        '</div>' +

                        '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">' +
                            '<div>' +
                                '<label for="cctvBulkDefaultCargo" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Cargo por defecto (si la línea trae solo el nombre)</label>' +
                                '<input type="text" id="cctvBulkDefaultCargo" list="cctvModalCargosList" value="Asistente de Sala" placeholder="Ej: Control Interno, Cajera, Encargado..." ' +
                                'class="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-indigo-500" />' +
                            '</div>' +
                            '<div>' +
                                '<label for="cctvBulkDefaultSala" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Sala / Objetivo por defecto (opcional)</label>' +
                                '<select id="cctvBulkDefaultSala" class="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-indigo-500">' +
                                    salaOptionsHtml +
                                '</select>' +
                            '</div>' +
                        '</div>' +

                        '<div>' +
                            '<div class="flex items-center justify-between gap-2 mb-1.5">' +
                                '<label for="cctvBulkTextarea" class="text-xs font-semibold text-slate-700 dark:text-slate-300">Listado de personal a incorporar</label>' +
                                '<div class="flex items-center gap-2">' +
                                    '<button type="button" id="cctvBulkPasteBtn" class="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 transition cursor-pointer">📋 Pegar portapapeles</button>' +
                                    '<button type="button" id="cctvBulkClearBtn" class="px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 transition cursor-pointer">Limpiar</button>' +
                                '</div>' +
                            '</div>' +
                            '<textarea id="cctvBulkTextarea" rows="6" placeholder="Ejemplo:&#10;Castaño Pablo - Control Interno&#10;Moisés Ariel - Encargado&#10;López María - Cajera&#10;Villalba Rodrigo - 1420 / Asistente de Sala (Casino Boulevard)" ' +
                            'class="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl p-3 text-xs font-mono text-slate-900 dark:text-white outline-none focus:border-indigo-500 resize-y"></textarea>' +
                        '</div>' +

                        '<div id="cctvBulkPreviewBox" class="hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 overflow-hidden">' +
                            '<div class="px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">' +
                                '<span id="cctvBulkPreviewSummary" class="font-bold text-slate-700 dark:text-slate-200">Vista previa</span>' +
                                '<label class="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">' +
                                    '<input type="checkbox" id="cctvBulkOverwriteChk" checked class="rounded text-indigo-600" />' +
                                    '<span>Actualizar cargo/legajo si ya existe</span>' +
                                '</label>' +
                            '</div>' +
                            '<div id="cctvBulkPreviewList" class="max-h-40 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800 text-xs"></div>' +
                        '</div>' +

                        '<div class="flex flex-wrap items-center justify-end gap-2.5 pt-1">' +
                            '<button type="button" id="cctvBulkSubmitBtn" class="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold shadow-md transition cursor-pointer">' +
                                '☁️ Guardar Lote en Padrón (Supabase)' +
                            '</button>' +
                        '</div>' +
                    '</div>' +

                    // TAB 2: ALTA INDIVIDUAL RÁPIDA
                    '<form id="cctvStaffViewSingle" class="hidden space-y-4">' +
                        '<div>' +
                            '<span class="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">1 clic para elegir cargo rápido:</span>' +
                            '<div class="flex flex-wrap gap-1.5">' + quickChipsHtml + '</div>' +
                        '</div>' +

                        '<div class="grid grid-cols-1 sm:grid-cols-12 gap-3.5">' +
                            '<div class="sm:col-span-7">' +
                                '<label for="cctvSingleNombre" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Apellido y Nombre (o Razón Social) *</label>' +
                                '<input type="text" id="cctvSingleNombre" required data-proper-name placeholder="Ej: Castaño Pablo" ' +
                                'class="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-indigo-500" />' +
                            '</div>' +
                            '<div class="sm:col-span-5">' +
                                '<label for="cctvSingleCargo" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Cargo / Sector / Jerarquía *</label>' +
                                '<input type="text" id="cctvSingleCargo" required list="cctvModalCargosList" value="Asistente de Sala" placeholder="Ej: Control Interno" ' +
                                'class="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-indigo-500" />' +
                            '</div>' +
                            '<div class="sm:col-span-5">' +
                                '<label for="cctvSingleLegajo" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Legajo <span class="font-normal text-slate-400">(opcional)</span></label>' +
                                '<input type="text" id="cctvSingleLegajo" placeholder="Ej: 1420" ' +
                                'class="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs font-mono text-slate-900 dark:text-white outline-none focus:border-indigo-500" />' +
                            '</div>' +
                            '<div class="sm:col-span-7">' +
                                '<label for="cctvSingleSala" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Sala habitual <span class="font-normal text-slate-400">(opcional)</span></label>' +
                                '<select id="cctvSingleSala" class="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-indigo-500">' +
                                    salaOptionsHtml +
                                '</select>' +
                            '</div>' +
                        '</div>' +

                        '<div class="flex flex-wrap items-center justify-end gap-2.5 pt-2">' +
                            '<button type="button" id="cctvSingleSaveAndNextBtn" class="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold transition cursor-pointer">' +
                                '+ Guardar y Cargar Otro' +
                            '</button>' +
                            '<button type="submit" id="cctvSingleSubmitBtn" class="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs sm:text-sm font-bold shadow-md transition cursor-pointer">' +
                                '☁️ Guardar en Padrón' +
                            '</button>' +
                        '</div>' +
                    '</form>' +

                    // TAB 3: LISTADO / DIRECTORIO ACTUAL
                    '<div id="cctvStaffViewDirectory" class="hidden space-y-3">' +
                        '<div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5">' +
                            '<div class="sm:col-span-7">' +
                                '<input type="search" id="cctvDirSearchInput" placeholder="Buscar por apellido, nombre, legajo o cargo..." autocomplete="off" ' +
                                'class="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-indigo-500" />' +
                            '</div>' +
                            '<div class="sm:col-span-5">' +
                                '<select id="cctvDirCatSelect" class="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white outline-none focus:border-indigo-500">' +
                                    '<option value="ALL">Todos los sectores</option>' +
                                    '<option value="SALA">Sala / Encargados / Asistentes</option>' +
                                    '<option value="SEGURIDAD">Control Interno / Supervisores</option>' +
                                    '<option value="CAJA">Caja / Tesorería</option>' +
                                    '<option value="TECNICA">Técnicos / Slots</option>' +
                                    '<option value="POLICIA">Adicional Policial</option>' +
                                    '<option value="EMPRESAS">Empresas / Proveedores</option>' +
                                '</select>' +
                            '</div>' +
                        '</div>' +

                        '<div id="cctvDirListContainer" class="max-h-72 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 bg-slate-50/50 dark:bg-slate-950/50"></div>' +

                        '<div class="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">' +
                            '<span id="cctvDirFooterCount" class="text-slate-500 dark:text-slate-400">0 registros</span>' +
                            '<div class="flex items-center gap-2">' +
                                '<button type="button" id="cctvDirCopyBtn" class="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 font-semibold text-slate-700 dark:text-slate-200 transition cursor-pointer">Copiar listado</button>' +
                                '<button type="button" id="cctvDirExportCsvBtn" class="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 font-semibold text-slate-700 dark:text-slate-200 transition cursor-pointer">Exportar CSV</button>' +
                            '</div>' +
                        '</div>' +
                    '</div>' +

                '</div>' +
                '<datalist id="cctvModalCargosList">' + cargoOptionsHtml + '</datalist>' +
            '</div>';

        document.body.appendChild(modal);

        function showStaffAlert(msg, tone) {
            const wrap = document.getElementById('cctvStaffModalAlertWrapper');
            const box = document.getElementById('cctvStaffModalAlert');
            if (!msg) {
                wrap.classList.add('hidden');
                return;
            }
            box.textContent = msg;
            if (tone === 'success') {
                box.className = 'p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-700 dark:text-emerald-300';
            } else if (tone === 'error') {
                box.className = 'p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300';
            } else {
                box.className = 'p-3 rounded-xl bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 text-xs font-semibold text-sky-700 dark:text-sky-300';
            }
            wrap.classList.remove('hidden');
        }

        function closeStaffModal() {
            modal.classList.add('hidden');
            modal.classList.remove('flex');
            showStaffAlert('');
        }

        document.getElementById('cctvCloseStaffModalBtn').addEventListener('click', closeStaffModal);
        modal.addEventListener('click', function (e) {
            if (e.target === modal) closeStaffModal();
        });

        // Cambio de pestañas
        modal.querySelectorAll('[data-staff-tab]').forEach(function (tabBtn) {
            tabBtn.addEventListener('click', function () {
                switchStaffModalTab(tabBtn.getAttribute('data-staff-tab'));
            });
        });

        // Chips de cargo rápido en Alta Individual
        modal.querySelectorAll('[data-staff-chip-cargo]').forEach(function (chip) {
            chip.addEventListener('click', function () {
                const cargoInp = document.getElementById('cctvSingleCargo');
                if (cargoInp) {
                    cargoInp.value = chip.getAttribute('data-staff-chip-cargo') || '';
                }
                document.getElementById('cctvSingleNombre')?.focus();
            });
        });

        // Vista previa en vivo para Carga Masiva
        function refreshBulkPreview() {
            const txt = document.getElementById('cctvBulkTextarea').value || '';
            const defCargo = document.getElementById('cctvBulkDefaultCargo').value || 'Asistente de Sala';
            const defSala = document.getElementById('cctvBulkDefaultSala').value || '';
            const box = document.getElementById('cctvBulkPreviewBox');
            const summary = document.getElementById('cctvBulkPreviewSummary');
            const listEl = document.getElementById('cctvBulkPreviewList');
            const submitBtn = document.getElementById('cctvBulkSubmitBtn');

            if (!txt.trim() || !window.CCTVCatalogos || typeof window.CCTVCatalogos.parseTextoPersonalMasivo !== 'function') {
                box.classList.add('hidden');
                submitBtn.textContent = '☁️ Guardar Lote en Padrón (Supabase)';
                return;
            }

            const parsed = window.CCTVCatalogos.parseTextoPersonalMasivo(txt, { cargo: defCargo, sala: defSala });
            const dir = window.CCTVCatalogos.getDirectorioUnificadoPersonal() || [];
            const comps = (window.CCTVCatalogos.getEmpresasExternas && window.CCTVCatalogos.getEmpresasExternas()) || [];
            const existingSet = new Set(dir.map(function (p) { return 'per:' + p.normNombre; }).concat(comps.map(function (c) { return 'emp:' + normalizarTextoUniversal(c); })));

            if (parsed.validos.length === 0) {
                box.classList.add('hidden');
                submitBtn.textContent = '☁️ Guardar Lote en Padrón (Supabase)';
                return;
            }

            let nuevos = 0;
            let existentes = 0;
            listEl.innerHTML = parsed.validos.slice(0, 80).map(function (it) {
                const k = (it.esEmpresa ? 'emp:' : 'per:') + normalizarTextoUniversal(it.nombre);
                const exists = existingSet.has(k);
                if (exists) existentes++;
                else nuevos++;
                const badge = exists
                    ? '<span class="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">Ya registrado</span>'
                    : '<span class="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 text-[10px] font-semibold">Nuevo</span>';
                const extraMeta = [it.legajo ? 'Leg. ' + it.legajo : '', it.cargo, it.sala ? '(' + it.sala + ')' : ''].filter(Boolean).join(' · ');
                return (
                    '<div class="px-3.5 py-1.5 flex items-center justify-between gap-2">' +
                        '<div class="min-w-0 truncate"><span class="font-semibold text-slate-800 dark:text-slate-100">' + escPopHtml(it.nombre) + '</span>' +
                        '<span class="text-slate-500 dark:text-slate-400 ml-2">' + escPopHtml(extraMeta) + '</span></div>' +
                        badge +
                    '</div>'
                );
            }).join('');

            // Contar resto si supera 80
            if (parsed.validos.length > 80) {
                parsed.validos.slice(80).forEach(function (it) {
                    const k = (it.esEmpresa ? 'emp:' : 'per:') + normalizarTextoUniversal(it.nombre);
                    if (existingSet.has(k)) existentes++;
                    else nuevos++;
                });
            }

            summary.textContent = 'Detectados: ' + parsed.validos.length + ' registros (' + nuevos + ' nuevos' + (existentes ? ', ' + existentes + ' existentes' : '') + ')';
            submitBtn.textContent = '☁️ Guardar ' + parsed.validos.length + ' registro' + (parsed.validos.length === 1 ? '' : 's') + ' en Padrón';
            box.classList.remove('hidden');
        }

        ['cctvBulkTextarea', 'cctvBulkDefaultCargo', 'cctvBulkDefaultSala'].forEach(function (id) {
            const el = document.getElementById(id);
            if (el) {
                el.addEventListener('input', refreshBulkPreview);
                el.addEventListener('change', refreshBulkPreview);
            }
        });
        modal._refreshBulkPreview = refreshBulkPreview;
        modal._showStaffAlert = showStaffAlert;
        modal._closeStaffModal = closeStaffModal;

        document.getElementById('cctvBulkPasteBtn').addEventListener('click', async function () {
            const ta = document.getElementById('cctvBulkTextarea');
            if (!navigator.clipboard || !navigator.clipboard.readText) {
                ta.focus();
                showStaffAlert('Presiona Ctrl+V dentro del cuadro para pegar tu listado.', 'info');
                return;
            }
            try {
                const clip = await navigator.clipboard.readText();
                if (clip && clip.trim()) {
                    ta.value = ta.value.trim() ? (ta.value.trim() + '\n' + clip.trim()) : clip.trim();
                    refreshBulkPreview();
                    showStaffAlert('Listado pegado correctamente. Revisa la vista previa debajo y confirma.', 'info');
                }
            } catch (e) {
                ta.focus();
                showStaffAlert('Permiso de portapapeles bloqueado por el navegador: usa Ctrl+V directamente en el cuadro.', 'info');
            }
        });

        document.getElementById('cctvBulkClearBtn').addEventListener('click', function () {
            document.getElementById('cctvBulkTextarea').value = '';
            refreshBulkPreview();
            showStaffAlert('');
        });

        // GUARDAR CARGA MASIVA
        document.getElementById('cctvBulkSubmitBtn').addEventListener('click', async function () {
            const txt = (document.getElementById('cctvBulkTextarea').value || '').trim();
            if (!txt) {
                showStaffAlert('Pega o escribe al menos una línea con el nombre del personal.', 'error');
                document.getElementById('cctvBulkTextarea').focus();
                return;
            }
            if (!window.CCTVCatalogos || typeof window.CCTVCatalogos.agregarPersonalMasivo !== 'function') {
                showStaffAlert('El motor de catálogos aún se está iniciando. Intenta en 1 segundo.', 'error');
                return;
            }

            const defCargo = document.getElementById('cctvBulkDefaultCargo').value || 'Asistente de Sala';
            const defSala = document.getElementById('cctvBulkDefaultSala').value || '';
            const overwrite = Boolean(document.getElementById('cctvBulkOverwriteChk').checked);
            const parsed = window.CCTVCatalogos.parseTextoPersonalMasivo(txt, { cargo: defCargo, sala: defSala });

            if (!parsed.validos.length) {
                showStaffAlert('No se detectaron nombres válidos en el texto ingresado.', 'error');
                return;
            }

            const btn = document.getElementById('cctvBulkSubmitBtn');
            btn.disabled = true;
            btn.textContent = 'Sincronizando con Supabase...';

            const res = await window.CCTVCatalogos.agregarPersonalMasivo(parsed.validos, { overwrite: overwrite });
            btn.disabled = false;
            document.getElementById('cctvBulkTextarea').value = '';
            refreshBulkPreview();
            updateStaffCountBadges();
            renderDirectoryTabList();

            const syncMsg = res.cloudSaved ? 'sincronizado en Supabase Nube' : 'guardado localmente (pendiente de red/permiso nube)';
            showStaffAlert(
                '✅ Padrón actualizado (' + syncMsg + '): ' + res.addedCount + ' nuevos, ' + res.updatedCount + ' actualizados' +
                (res.skippedCount ? ', ' + res.skippedCount + ' sin cambios.' : '.'),
                'success'
            );

            if (staffModalContext.targetInput && res.items && res.items.length > 0) {
                applyPersonIntoTargetField(res.items[0]);
                if (res.items.length === 1) {
                    setTimeout(closeStaffModal, 550);
                }
            }
        });

        // GUARDAR ALTA INDIVIDUAL
        async function saveSinglePerson(keepOpenForNext) {
            const nombreInp = document.getElementById('cctvSingleNombre');
            const cargoInp = document.getElementById('cctvSingleCargo');
            const legajoInp = document.getElementById('cctvSingleLegajo');
            const salaSel = document.getElementById('cctvSingleSala');

            const nombre = formatearNombrePropioUniversal(nombreInp.value || '');
            const cargo = (cargoInp.value || '').trim() || 'Asistente de Sala';
            const legajo = (legajoInp.value || '').trim();
            const sala = (salaSel.value || '').trim();

            if (!nombre || nombre.length < 2) {
                showStaffAlert('Ingresa el Apellido y Nombre del personal.', 'error');
                nombreInp.focus();
                return;
            }
            if (!window.CCTVCatalogos || typeof window.CCTVCatalogos.agregarPersonal !== 'function') {
                showStaffAlert('El motor de catálogos aún no está disponible.', 'error');
                return;
            }

            const submitBtn = document.getElementById('cctvSingleSubmitBtn');
            submitBtn.disabled = true;
            const prevTxt = submitBtn.textContent;
            submitBtn.textContent = 'Guardando...';

            const res = await window.CCTVCatalogos.agregarPersonal({
                nombre: nombre,
                cargo: cargo,
                legajo: legajo,
                sala: sala,
                esEmpresa: /^empresa\s*\/\s*proveedor$/i.test(cargo)
            }, { overwrite: true });

            submitBtn.disabled = false;
            submitBtn.textContent = prevTxt;
            updateStaffCountBadges();
            renderDirectoryTabList();

            const savedItem = (res.items && res.items[0]) || { nombre: nombre, cargo: cargo, legajo: legajo, sala: sala };

            if (keepOpenForNext) {
                nombreInp.value = '';
                legajoInp.value = '';
                nombreInp.focus();
                showStaffAlert('✅ «' + savedItem.nombre + '» guardado (' + (res.cloudSaved ? 'Supabase' : 'Local') + '). Listo para cargar el siguiente.', 'success');
                return;
            }

            if (staffModalContext.targetInput) {
                applyPersonIntoTargetField(savedItem);
                closeStaffModal();
            } else {
                nombreInp.value = '';
                legajoInp.value = '';
                showStaffAlert('✅ «' + savedItem.nombre + '» incorporado al Padrón (' + (res.cloudSaved ? 'Supabase Nube' : 'Local') + ').', 'success');
            }
        }

        document.getElementById('cctvStaffViewSingle').addEventListener('submit', function (e) {
            e.preventDefault();
            saveSinglePerson(false);
        });
        document.getElementById('cctvSingleSaveAndNextBtn').addEventListener('click', function () {
            saveSinglePerson(true);
        });

        // DIRECTORIO: BUSCAR, USAR, EDITAR, ELIMINAR, EXPORTAR
        document.getElementById('cctvDirSearchInput').addEventListener('input', renderDirectoryTabList);
        document.getElementById('cctvDirCatSelect').addEventListener('change', renderDirectoryTabList);

        document.getElementById('cctvDirListContainer').addEventListener('click', async function (e) {
            const useBtn = e.target.closest('[data-dir-use]');
            if (useBtn) {
                const payload = JSON.parse(useBtn.getAttribute('data-dir-use'));
                applyPersonIntoTargetField(payload);
                closeStaffModal();
                return;
            }
            const editBtn = e.target.closest('[data-dir-edit]');
            if (editBtn) {
                const payload = JSON.parse(editBtn.getAttribute('data-dir-edit'));
                document.getElementById('cctvSingleNombre').value = payload.nombre || '';
                document.getElementById('cctvSingleCargo').value = payload.esEmpresa ? 'Empresa / Proveedor' : (payload.cargoLimpio || payload.cargo || 'Asistente de Sala');
                document.getElementById('cctvSingleLegajo').value = payload.legajo || '';
                document.getElementById('cctvSingleSala').value = payload.sala || '';
                switchStaffModalTab('single');
                return;
            }
            const delBtn = e.target.closest('[data-dir-del]');
            if (delBtn) {
                const payload = JSON.parse(delBtn.getAttribute('data-dir-del'));
                if (!window.CCTVCatalogos || typeof window.CCTVCatalogos.eliminarPersonal !== 'function') return;
                delBtn.disabled = true;
                delBtn.textContent = '...';
                const res = await window.CCTVCatalogos.eliminarPersonal(payload.nombre, Boolean(payload.esEmpresa));
                updateStaffCountBadges();
                renderDirectoryTabList();
                showStaffAlert('🗑️ «' + payload.nombre + '» eliminado del padrón' + (res.cloudSaved ? ' en Supabase.' : '.'), 'info');
            }
        });

        document.getElementById('cctvDirCopyBtn').addEventListener('click', async function () {
            const rows = getFilteredDirectoryRows();
            if (!rows.length) return;
            const txt = rows.map(function (r) {
                return [r.nombre, r.legajo ? 'Leg. ' + r.legajo : '', r.cargoLimpio || r.cargo, r.sala ? '(' + r.sala + ')' : ''].filter(Boolean).join(' - ');
            }).join('\n');
            try {
                await navigator.clipboard.writeText(txt);
                showStaffAlert('📋 Listado de ' + rows.length + ' registros copiado al portapapeles.', 'success');
            } catch (e) {}
        });

        document.getElementById('cctvDirExportCsvBtn').addEventListener('click', function () {
            const rows = getFilteredDirectoryRows();
            if (!rows.length) return;
            const csvLines = ['"Apellido y Nombre";"Legajo";"Cargo";"Sala"'].concat(rows.map(function (r) {
                const esc = function (v) { return '"' + String(v || '').replace(/"/g, '""') + '"'; };
                return [esc(r.nombre), esc(r.legajo), esc(r.cargoLimpio || r.cargo), esc(r.sala)].join(';');
            }));
            const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'Padron_Personal_CCTV_' + new Date().toISOString().slice(0, 10) + '.csv';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        });

        return modal;
    }

    function getFilteredDirectoryRows() {
        if (!window.CCTVCatalogos) return [];
        const q = normalizarTextoUniversal(document.getElementById('cctvDirSearchInput')?.value || '');
        const cat = document.getElementById('cctvDirCatSelect')?.value || 'ALL';
        const dir = (typeof window.CCTVCatalogos.getDirectorioUnificadoPersonal === 'function'
            ? window.CCTVCatalogos.getDirectorioUnificadoPersonal()
            : []).slice();
        const comps = (typeof window.CCTVCatalogos.getEmpresasExternas === 'function'
            ? window.CCTVCatalogos.getEmpresasExternas()
            : []).map(function (c) {
                return {
                    nombre: c,
                    legajo: '',
                    cargo: 'Empresa / Proveedor',
                    cargoLimpio: 'Empresa / Proveedor',
                    sala: '',
                    esEmpresa: true,
                    normNombre: normalizarTextoUniversal(c),
                    normLegajo: '',
                    normCargo: 'empresa proveedor'
                };
            });

        const all = dir.concat(comps);
        return all.filter(function (p) {
            if (cat === 'EMPRESAS' && !p.esEmpresa) return false;
            if (cat !== 'ALL' && cat !== 'EMPRESAS' && p.esEmpresa) return false;
            if (cat === 'CAJA' && !p.esCaja) return false;
            if (cat === 'TECNICA' && !p.esTecnico) return false;
            if (cat === 'POLICIA' && !p.esPolicia) return false;
            if (cat === 'SEGURIDAD' && !(/control\s+interno|superv|seguridad/.test(p.normCargo || '') || p.rolAbrev === 'Sup.')) return false;
            if (cat === 'SALA' && (p.esCaja || p.esTecnico || p.esPolicia || /control\s+interno|superv/.test(p.normCargo || ''))) return false;

            if (!q) return true;
            return (p.normNombre && p.normNombre.indexOf(q) !== -1) ||
                (p.normLegajo && p.normLegajo.indexOf(q) !== -1) ||
                (p.normCargo && p.normCargo.indexOf(q) !== -1) ||
                (p.sala && normalizarTextoUniversal(p.sala).indexOf(q) !== -1);
        });
    }

    function renderDirectoryTabList() {
        const container = document.getElementById('cctvDirListContainer');
        const footerCount = document.getElementById('cctvDirFooterCount');
        if (!container) return;

        const rows = getFilteredDirectoryRows();
        if (footerCount) {
            footerCount.textContent = rows.length + ' registro' + (rows.length === 1 ? '' : 's') + ' encontrados';
        }

        if (!rows.length) {
            container.innerHTML = '<p class="py-8 text-center text-xs text-slate-400 italic">No hay personal que coincida con el filtro. Usa «Carga Masiva» o «Alta Rápida» para incorporar.</p>';
            return;
        }

        const hasTarget = Boolean(staffModalContext.targetInput);
        const slice = rows.slice(0, 120);
        container.innerHTML = slice.map(function (p) {
            const serialized = escPopHtml(JSON.stringify({
                nombre: p.nombre,
                cargo: p.cargo,
                cargoLimpio: p.cargoLimpio,
                legajo: p.legajo,
                sala: p.sala,
                rolAbrev: p.rolAbrev,
                esEmpresa: Boolean(p.esEmpresa)
            }));
            const useBtnHtml = hasTarget
                ? '<button type="button" data-dir-use="' + serialized + '" class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold transition cursor-pointer">Usar</button>'
                : '';

            return (
                '<div class="px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-white dark:hover:bg-slate-900 transition">' +
                    '<div class="min-w-0">' +
                        '<div class="flex items-center gap-2 flex-wrap">' +
                            '<span class="text-xs font-bold text-slate-800 dark:text-slate-100">' + (p.esEmpresa ? '🏢 ' : '👤 ') + escPopHtml(p.nombre) + '</span>' +
                            (p.legajo ? '<span class="text-[10px] font-mono px-1.5 py-0.2 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300">Leg. ' + escPopHtml(p.legajo) + '</span>' : '') +
                        '</div>' +
                        '<p class="text-[11px] text-slate-500 dark:text-slate-400 truncate">' +
                            escPopHtml(p.cargoLimpio || p.cargo || '') +
                            (p.sala ? ' · ' + escPopHtml(p.sala) : '') +
                        '</p>' +
                    '</div>' +
                    '<div class="flex items-center gap-1.5 shrink-0">' +
                        useBtnHtml +
                        '<button type="button" data-dir-edit="' + serialized + '" class="px-2 py-1 rounded-lg bg-slate-100 hover:bg-indigo-100 dark:bg-slate-800 dark:hover:bg-indigo-900/50 text-slate-600 dark:text-slate-300 text-[11px] font-semibold transition cursor-pointer" title="Editar cargo o legajo">Editar</button>' +
                        '<button type="button" data-dir-del="' + serialized + '" class="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 text-rose-600 dark:text-rose-400 text-[11px] font-semibold transition cursor-pointer" title="Quitar del padrón">Quitar</button>' +
                    '</div>' +
                '</div>'
            );
        }).join('') + (rows.length > 120
            ? '<p class="py-2 text-center text-[11px] text-slate-400">Mostrando primeros 120 de ' + rows.length + ' (usa el buscador para filtrar más rápido).</p>'
            : '');
    }

    function switchStaffModalTab(tabName) {
        const modal = ensureGlobalStaffManagerModal();
        staffModalContext.activeTab = tabName || 'bulk';

        modal.querySelectorAll('[data-staff-tab]').forEach(function (btn) {
            const active = btn.getAttribute('data-staff-tab') === staffModalContext.activeTab;
            btn.className = active
                ? 'px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white shadow-sm transition cursor-pointer inline-flex items-center gap-1.5'
                : 'px-3.5 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 transition cursor-pointer inline-flex items-center gap-1.5';
        });

        document.getElementById('cctvStaffViewBulk')?.classList.toggle('hidden', staffModalContext.activeTab !== 'bulk');
        document.getElementById('cctvStaffViewSingle')?.classList.toggle('hidden', staffModalContext.activeTab !== 'single');
        document.getElementById('cctvStaffViewDirectory')?.classList.toggle('hidden', staffModalContext.activeTab !== 'directory');

        if (staffModalContext.activeTab === 'bulk') {
            modal._refreshBulkPreview && modal._refreshBulkPreview();
            setTimeout(function () { document.getElementById('cctvBulkTextarea')?.focus(); }, 30);
        } else if (staffModalContext.activeTab === 'single') {
            setTimeout(function () { document.getElementById('cctvSingleNombre')?.focus(); }, 30);
        } else if (staffModalContext.activeTab === 'directory') {
            renderDirectoryTabList();
            setTimeout(function () { document.getElementById('cctvDirSearchInput')?.focus(); }, 30);
        }
    }

    function openGlobalStaffManagerModal(options) {
        const opts = options || {};
        const modal = ensureGlobalStaffManagerModal();

        staffModalContext.targetInput = opts.targetInput || null;
        staffModalContext.targetConfig = opts.targetConfig || (opts.targetInput && opts.targetInput.id ? INLINE_STAFF_BUTTON_TARGETS[opts.targetInput.id] : null);

        const subtitle = document.getElementById('cctvStaffModalSubtitle');
        const singleSubmit = document.getElementById('cctvSingleSubmitBtn');
        if (staffModalContext.targetInput) {
            if (subtitle) subtitle.textContent = 'Al guardar o elegir una persona se completará automáticamente en el campo activo';
            if (singleSubmit) singleSubmit.textContent = '☁️ Guardar y Usar en Campo';
        } else {
            if (subtitle) subtitle.textContent = 'Disponible al instante en todos los módulos y archivos del sistema';
            if (singleSubmit) singleSubmit.textContent = '☁️ Guardar en Padrón';
        }

        if (opts.prefillCargo) {
            const bc = document.getElementById('cctvBulkDefaultCargo');
            const sc = document.getElementById('cctvSingleCargo');
            if (bc) bc.value = opts.prefillCargo;
            if (sc) sc.value = opts.prefillCargo;
        }
        if (opts.prefillSala !== undefined) {
            const bs = document.getElementById('cctvBulkDefaultSala');
            const ss = document.getElementById('cctvSingleSala');
            if (bs) bs.value = opts.prefillSala;
            if (ss) ss.value = opts.prefillSala;
        }
        if (opts.prefillName !== undefined) {
            const sn = document.getElementById('cctvSingleNombre');
            if (sn) sn.value = formatearNombrePropioUniversal(opts.prefillName);
        }

        modal._showStaffAlert && modal._showStaffAlert('');
        updateStaffCountBadges();

        modal.classList.remove('hidden');
        modal.classList.add('flex');
        switchStaffModalTab(opts.tab || (opts.prefillName ? 'single' : 'bulk'));
    }

    window.CCTVPersonalModal = {
        open: openGlobalStaffManagerModal,
        openBulk: function (opts) { openGlobalStaffManagerModal(Object.assign({}, opts, { tab: 'bulk' })); },
        openSingle: function (opts) { openGlobalStaffManagerModal(Object.assign({}, opts, { tab: 'single' })); },
        openDirectory: function (opts) { openGlobalStaffManagerModal(Object.assign({}, opts, { tab: 'directory' })); }
    };

    window.addEventListener('cctv-catalogos-ready', function () {
        updateStaffCountBadges();
        const modal = document.getElementById('cctvStaffManagerModal');
        if (modal && !modal.classList.contains('hidden') && staffModalContext.activeTab === 'directory') {
            renderDirectoryTabList();
        }
    });

    function initGlobalUI() {
        syncThemeUI(getSavedTheme() === 'dark');
        renderModuleSwitchers();
        injectInlineStaffAddButtons();
        updateStaffCountBadges();
        if (window.CCTVCatalogos && typeof window.CCTVCatalogos.onReady === 'function') {
            window.CCTVCatalogos.onReady(updateStaffCountBadges);
        }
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
